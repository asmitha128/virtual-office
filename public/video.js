// video.js — proximity video & audio using WebRTC.
//
// The idea:
//   - Every ~200ms we decide who we should be in a call with.
//   - Private rooms (the meeting room): everyone in the SAME room is in
//     one call, however far apart; nobody outside can hear in, even right by the wall.
//     Those calls go through the LiveKit media server (meeting.js), so 20+ people work.
//   - Everywhere else: closer than CONNECT_DISTANCE → peer-to-peer call (this file);
//     further than DISCONNECT_DISTANCE → hang up. The gap stops calls flickering at the edge.
//
// WebRTC sends video/audio DIRECTLY between browsers (peer-to-peer).
// But to set up a call, the two browsers first need to swap a few messages
// ("offer", "answer", "candidate"). They can't reach each other yet, so those
// go through our server as "signal" events. This is called SIGNALING.

const CONNECT_DISTANCE = 120;    // px (~4 tiles)
const DISCONNECT_DISTANCE = 170; // px (~5 tiles)
const FULL_VOLUME_DISTANCE = 60; // closer than this = full volume
const MAX_PEERS = 6;             // peer-to-peer gets heavy beyond ~6 calls per person (rooms use LiveKit instead)

// STUN server: a free public service that tells your browser its public internet
// address, so the other browser knows where to send video.
const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];

// The 3 fixed slots in every peer-to-peer call (see fillSlots)
const SLOT_AUDIO = 0;
const SLOT_CAMERA = 1;
const SLOT_SCREEN = 2;

// If you're sharing and stop being in any call, sharing stops after this long.
// (Not instantly: walking from a hallway chat into a meeting room briefly leaves
// you in no call while the room call connects.)
const SHARE_GRACE_MS = 5000;

// A microphone with a line through it (the muted badge on video tiles)
const MIC_OFF_ICON =
  '<svg viewBox="0 0 24 24"><path d="M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-.4 1.5M9 9v2a3 3 0 0 0 4.5 2.6M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.5 11a6.4 6.4 0 0 1-.6 2.7M12 17.5V21M4 4l16 16"/></svg>';

function initVideo(socket, scene) {
  const strip = document.getElementById("video-strip");
  const micBtn = document.getElementById("mic-btn");
  const camBtn = document.getElementById("cam-btn");
  const shareBtn = document.getElementById("share-btn");
  const stage = document.getElementById("screen-stage");

  const peers = {}; // other player's id -> { pc, tile, video, stream, screenStream, queue }
  let localStream = null;
  let screenTrack = null; // our screen while we're sharing, otherwise null
  let notInCallSince = 0; // while sharing: when we stopped being in any call (0 = we're in one)

  // Make video tiles smaller as more people join, so 20 fit on screen
  new MutationObserver(() => {
    const n = strip.children.length;
    strip.dataset.size = n > 12 ? "small" : n > 6 ? "medium" : "large";
  }).observe(strip, { childList: true });

  // ---------- 1. Get our camera + mic ----------
  async function startMedia() {
    // Try camera + mic, then mic only, then nothing (you can still see/hear others)
    // 640x480: sharp enough for big tiles in the meeting view. Peer-to-peer calls send it at
    // half size (limitCamera), since those tiles are small.
    const attempts = [{ audio: true, video: { width: 640, height: 480 } }, { audio: true }];
    for (const constraints of attempts) {
      try {
        localStream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        console.warn("getUserMedia failed:", constraints, err.name);
      }
    }

    if (localStream) {
      const { video } = addTile("me", "You", true);
      video.srcObject = localStream;
      showMyMediaState();
    }
    updateButtons();
  }

  // Mute/unmute just switches the track off; the call keeps running.
  // Everyone we're in a call with is told, so their screen shows a muted mic or our face.
  function toggleTrack(kind) {
    const track = localStream?.getTracks().find((t) => t.kind === kind);
    if (!track) return;
    track.enabled = !track.enabled;
    showMyMediaState();
    meeting.setMuted(kind, !track.enabled); // the room call (LiveKit tells the others)
    for (const id of Object.keys(peers)) sendMediaState(id); // nearby calls
    updateButtons();
  }

  // Is our mic / camera on? (false if we don't have one)
  function myMediaState() {
    const audio = localStream?.getAudioTracks()[0];
    const video = localStream?.getVideoTracks()[0];
    return { mic: !!audio?.enabled, cam: !!video?.enabled };
  }

  // Our own tile: muted badge, and our face instead of a black picture when the camera is off
  function showMyMediaState() {
    const tile = strip.querySelector('.video-tile[data-id="me"]');
    if (!tile) return;
    const { mic, cam } = myMediaState();
    tile.classList.toggle("mic-off", !mic);
    tile.classList.toggle("has-video", cam);
  }

  function sendMediaState(id) {
    send(id, { type: "media", ...myMediaState() });
  }

  function updateButtons() {
    const audio = localStream?.getAudioTracks()[0];
    const video = localStream?.getVideoTracks()[0];
    micBtn.textContent = !audio ? "🎤 No mic" : audio.enabled ? "🎤 Mic on" : "🔇 Mic off";
    camBtn.textContent = !video ? "📷 No camera" : video.enabled ? "📷 Cam on" : "🚫 Cam off";
    micBtn.disabled = !audio;
    camBtn.disabled = !video;
    micBtn.classList.toggle("off", !!audio && !audio.enabled);
    camBtn.classList.toggle("off", !!video && !video.enabled);
    shareBtn.textContent = screenTrack ? "⏹ Stop sharing" : "🖥️ Share screen";
    shareBtn.classList.toggle("off", !!screenTrack);

    // You can only START sharing when someone could see it (you can always stop)
    const supported = !!navigator.mediaDevices?.getDisplayMedia; // e.g. phones can't share
    shareBtn.disabled = !supported || (!screenTrack && !inACall());
    shareBtn.title = !supported
      ? "Your browser can't share its screen"
      : shareBtn.disabled
        ? "Walk up to someone, or into a meeting room, to share your screen"
        : "";
  }

  // Are we in a call? Either with someone nearby, or in a meeting room's call
  // (in a room you can share even before anyone else arrives).
  function inACall() {
    return Object.keys(peers).length > 0 || meeting.room !== null;
  }

  // Runs every 200ms: keep the button right, and stop sharing to nobody
  function checkSharing() {
    updateButtons();
    if (!screenTrack || inACall()) {
      notInCallSince = 0;
      return;
    }
    if (!notInCallSince) notInCallSince = Date.now();
    if (Date.now() - notInCallSince >= SHARE_GRACE_MS) {
      notInCallSince = 0;
      stopShare();
      scene.ui.addNotice("Screen sharing stopped: you're not in a call with anyone.");
    }
  }

  micBtn.addEventListener("click", () => { toggleTrack("audio"); micBtn.blur(); });
  camBtn.addEventListener("click", () => { toggleTrack("video"); camBtn.blur(); });
  shareBtn.addEventListener("click", () => {
    if (screenTrack) stopShare();
    else if (inACall()) startShare();
    shareBtn.blur();
  });

  // ---------- Screen sharing ----------
  // Your screen goes to everyone you're in a call with: nearby people (peer-to-peer)
  // and everyone in your meeting room (LiveKit).
  async function startShare() {
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      screenTrack = display.getVideoTracks()[0];
    } catch (err) {
      console.warn("Screen share cancelled:", err.name); // e.g. you pressed Cancel in the picker
      return;
    }
    screenTrack.contentHint = "detail";               // sharp text matters more than smooth motion
    screenTrack.addEventListener("ended", stopShare); // Chrome's own "Stop sharing" bar
    updateButtons();

    // Put the screen into every current call's reserved screen slot
    for (const [id, peer] of Object.entries(peers)) {
      run(id, peer, async () => {
        const slot = peer.pc.getTransceivers()[SLOT_SCREEN];
        if (!slot || !screenTrack) return;
        await slot.sender.replaceTrack(screenTrack);
        send(id, { type: "screen", on: true });
      });
    }
    meeting.publishScreen(screenTrack);
  }

  function stopShare() {
    if (!screenTrack) return;
    const track = screenTrack;
    screenTrack = null;
    for (const [id, peer] of Object.entries(peers)) {
      run(id, peer, async () => {
        await peer.pc.getTransceivers()[SLOT_SCREEN]?.sender.replaceTrack(null);
        send(id, { type: "screen", on: false });
      });
    }
    meeting.unpublishScreen(track);
    track.stop();
    updateButtons();
  }

  // The big panel showing other people's shared screens. Click one for fullscreen.
  function showScreen(key, name) {
    let el = [...stage.children].find((c) => c.dataset.key === key);
    if (!el) {
      el = document.createElement("div");
      el.className = "screen-tile";
      el.dataset.key = key;
      el.title = "Click for fullscreen";
      const video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true; // screens carry no sound here
      const label = document.createElement("span");
      label.className = "video-name";
      label.textContent = `🖥️ ${name}'s screen`;
      el.append(video, label);
      el.addEventListener("click", () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()));
      stage.append(el);
    }
    return el.querySelector("video");
  }

  function hideScreen(key) {
    [...stage.children].find((c) => c.dataset.key === key)?.remove();
  }

  // ---------- 2. Video tiles on screen ----------
  function addTile(id, name, isMe) {
    const tile = document.createElement("div");
    tile.className = "video-tile";
    tile.dataset.id = id;
    const video = document.createElement("video");
    video.autoplay = true;
    video.playsInline = true;
    video.muted = isMe; // never play your own mic back to yourself (echo!)
    if (isMe) video.classList.add("mirror");

    // Shown instead of the video when their camera is off: their character's face in a circle
    const face = document.createElement("div");
    face.className = "tile-face";
    const player = isMe ? null : scene.players[id];
    const look = isMe ? chosenLook() : player?.look;
    if (look) face.style.backgroundImage = faceUrl(look);
    face.style.backgroundColor = isMe ? "#3d4ad9" : toCssColor(player?.color ?? 0x5c6bc0);

    // Muted-mic badge (shown when the tile has the "mic-off" class)
    const mic = document.createElement("span");
    mic.className = "tile-mic";
    mic.title = "Microphone off";
    mic.innerHTML = MIC_OFF_ICON;

    const label = document.createElement("span");
    label.className = "video-name";
    label.textContent = name;
    tile.append(face, video, mic, label);
    strip.append(tile);
    return { tile, video };
  }

  // ---------- 3. Creating and closing calls ----------
  function send(to, data) {
    socket.emit("signal", { to, data });
  }

  function createPeer(id) {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const name = scene.players[id]?.name ?? "Someone";
    const { tile, video } = addTile(id, name, false);
    const stream = new MediaStream();       // their mic + camera
    const screenStream = new MediaStream(); // their screen (when they share)
    video.srcObject = stream;

    // queue: signal messages for one call are handled strictly one after another.
    // (WebRTC breaks if e.g. a "candidate" is processed before the "offer" is finished.)
    const peer = { pc, tile, video, stream, screenStream, queue: Promise.resolve() };
    peers[id] = peer;

    // Our browser found a possible network route → send it to the other side
    pc.onicecandidate = (e) => {
      if (e.candidate) send(id, { type: "candidate", candidate: e.candidate.toJSON() });
    };

    // Their audio/video arrived. Which slot it came in tells us what it is.
    pc.ontrack = (e) => {
      const slot = pc.getTransceivers().indexOf(e.transceiver);
      if (slot === SLOT_SCREEN) {
        screenStream.addTrack(e.track); // shown when they tell us they're sharing
      } else {
        stream.addTrack(e.track);
        if (slot === SLOT_CAMERA) {
          // The camera slot always exists, even for people without a camera, so only
          // show video once frames actually arrive ("muted" = nothing arriving yet)
          const update = () => tile.classList.toggle("has-video", !e.track.muted);
          e.track.addEventListener("unmute", update);
          e.track.addEventListener("mute", update);
          update();
        }
      }
    };

    // The connection broke for good (e.g. network change) → clean up
    pc.onconnectionstatechange = () => {
      tile.dataset.state = pc.connectionState;
      if (pc.connectionState === "failed") closePeer(id, true);
    };

    return peer;
  }

  // Every call has 3 fixed "slots" (transceivers), always in this order:
  //   0 = microphone, 1 = camera, 2 = screen (empty until someone shares)
  // Reserving the screen slot from the start means sharing later is just
  // "put the screen in slot 2" (replaceTrack): no need to renegotiate the call.
  // An empty slot (no mic, no camera, not sharing) simply sends nothing.

  function myTrackFor(slot) {
    if (slot === SLOT_AUDIO) return localStream?.getAudioTracks()[0] ?? null;
    if (slot === SLOT_CAMERA) return localStream?.getVideoTracks()[0] ?? null;
    return screenTrack;
  }

  // Peer-to-peer tiles are small, so send our camera at half size (320x240) and a modest
  // bitrate: with up to 6 calls at once, that keeps our upload light.
  // (The meeting-room call sends full size; LiveKit picks the size each viewer needs.)
  async function limitCamera(pc) {
    const sender = pc.getTransceivers()[SLOT_CAMERA]?.sender;
    const params = sender?.getParameters();
    if (!params?.encodings?.length) return;
    params.encodings[0].scaleResolutionDownBy = 2;
    params.encodings[0].maxBitrate = 300000;
    await sender.setParameters(params).catch((err) => console.warn("Could not limit camera", err));
  }

  // Both sides: put our tracks into the slots
  async function fillSlots(pc) {
    const slots = pc.getTransceivers();
    for (const slot of [SLOT_AUDIO, SLOT_CAMERA, SLOT_SCREEN]) {
      if (!slots[slot]) continue;
      slots[slot].direction = "sendrecv";
      await slots[slot].sender.replaceTrack(myTrackFor(slot));
    }
  }

  // We start the call: create the 3 slots, then an "offer" describing them
  function call(id) {
    const peer = createPeer(id);
    run(id, peer, async () => {
      peer.pc.addTransceiver("audio", { direction: "sendrecv" });
      peer.pc.addTransceiver("video", { direction: "sendrecv" });
      peer.pc.addTransceiver("video", { direction: "sendrecv" });
      await fillSlots(peer.pc);
      await peer.pc.setLocalDescription(await peer.pc.createOffer());
      await limitCamera(peer.pc);
      send(id, { type: "offer", sdp: peer.pc.localDescription.toJSON() });
      sendMediaState(id);
      if (screenTrack) send(id, { type: "screen", on: true }); // already sharing when they walked up
    });
  }

  function closePeer(id, notifyOther) {
    const peer = peers[id];
    if (!peer) return;
    peer.pc.close();
    peer.tile.remove();
    hideScreen(`p2p-${id}`);
    delete peers[id];
    if (notifyOther) send(id, { type: "hangup" });
  }

  function closeAll() {
    Object.keys(peers).forEach((id) => closePeer(id, false));
    meeting.leaveNow();
  }

  // Run a step for one call, after the previous steps for that call have finished
  function run(id, peer, step) {
    peer.queue = peer.queue.then(step).catch((err) => {
      console.warn("WebRTC error with", id, err);
      closePeer(id, true);
    });
  }

  // ---------- 4. Messages from the other browser (via the server) ----------
  socket.on("signal", ({ from, data }) => {
    if (data.type === "offer") {
      if (peers[from]) closePeer(from, false); // replace any old, stale call
      const inRoom = scene.me && privateRoomAt(scene.me.sprite.x, scene.me.sprite.y);
      if (inRoom || !canTalkTo(from) || Object.keys(peers).length >= MAX_PEERS) {
        send(from, { type: "hangup" });        // politely decline
        return;
      }
      createPeer(from);
    }

    const peer = peers[from];
    if (!peer) return; // e.g. a late "candidate" for a call we already closed
    const pc = peer.pc;

    run(from, peer, async () => {
      if (data.type === "offer") {
        await pc.setRemoteDescription(data.sdp); // this creates the 3 slots on our side
        await fillSlots(pc);
        await pc.setLocalDescription(await pc.createAnswer());
        await limitCamera(pc);
        send(from, { type: "answer", sdp: pc.localDescription.toJSON() });
        sendMediaState(from);
        if (screenTrack) send(from, { type: "screen", on: true });
      } else if (data.type === "answer") {
        await pc.setRemoteDescription(data.sdp);
      } else if (data.type === "candidate") {
        await pc.addIceCandidate(data.candidate);
      } else if (data.type === "screen") {
        // They started/stopped sharing: show/hide their screen
        if (data.on) showScreen(`p2p-${from}`, scene.players[from]?.name ?? "Someone").srcObject = peer.screenStream;
        else hideScreen(`p2p-${from}`);
      } else if (data.type === "media") {
        // They muted/unmuted: show a muted-mic badge, or their face instead of a black picture
        peer.tile.classList.toggle("mic-off", !data.mic);
        peer.tile.classList.toggle("cam-off", !data.cam);
      } else if (data.type === "hangup") {
        closePeer(from, false);
      }
    });
  });

  // ---------- 5. Proximity: who should we be in a call with? ----------
  // Nobody calls or gets called while busy
  function canTalkTo(id) {
    return scene.me?.status !== "busy" && scene.players[id]?.status !== "busy";
  }

  function updateProximity() {
    const me = scene.me;
    if (!me) return;
    const myRoom = privateRoomAt(me.sprite.x, me.sprite.y); // e.g. "m", or null

    // In a private room → the LiveKit meeting call handles everything (busy = stay out)
    meeting.setRoom(myRoom && me.status !== "busy" ? myRoom : null);
    checkSharing();

    for (const [id, player] of Object.entries(scene.players)) {
      if (id === scene.selfId) continue;

      // Use the position the server last told us (same numbers the other browser
      // uses), not the smoothed on-screen position.
      const theirRoom = privateRoomAt(player.targetX, player.targetY);
      const d = Phaser.Math.Distance.Between(me.sprite.x, me.sprite.y, player.targetX, player.targetY);

      // Peer-to-peer only when BOTH of us are in open space (rooms use LiveKit,
      // and walls mean nobody outside a room can hear in)
      const bothOutside = !myRoom && !theirRoom;
      const shouldStart = bothOutside && d < CONNECT_DISTANCE;
      const shouldKeep = bothOutside && d <= DISCONNECT_DISTANCE;

      const peer = peers[id];
      if (!peer) {
        // Only ONE side may start the call, or both would call each other at once.
        // Rule: the player whose id sorts first calls. Both browsers agree on that.
        const iStart = scene.selfId < id;
        if (iStart && shouldStart && canTalkTo(id) && Object.keys(peers).length < MAX_PEERS) {
          call(id);
        }
      } else if (!shouldKeep || !canTalkTo(id)) {
        closePeer(id, true); // either side may hang up
      } else {
        // Closer = louder: full volume within 60px, fading to 20% at the edge
        const t = Phaser.Math.Clamp((d - FULL_VOLUME_DISTANCE) / (DISCONNECT_DISTANCE - FULL_VOLUME_DISTANCE), 0, 1);
        peer.video.volume = 1 - 0.8 * t;
      }
    }
  }

  // The Google-Meet-style view for room calls (meetview.js)
  const meetView = initMeetView(scene);

  // The meeting-room call (LiveKit) shares our camera and tile helpers
  const meeting = initMeeting(socket, scene, {
    onRoom: (id) => meetView.setRoom(id), // the room call connected (id) or ended (null)
    getLocalStream: () => localStream,
    getScreenTrack: () => screenTrack,
    showScreen,
    hideScreen,
    addTile,
    notice: (text) => scene.ui.addNotice(text),
  });

  // What game.js can use
  return { startMedia, updateProximity, closePeer, closeAll, peers, meeting, meetView };
}
