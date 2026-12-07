// video.js — proximity video & audio using WebRTC.
//
// The idea:
//   - Every ~200ms we decide who we should be in a call with.
//   - Private rooms (meeting room, huddle room): everyone in the SAME room is in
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

function initVideo(socket, scene) {
  const strip = document.getElementById("video-strip");
  const micBtn = document.getElementById("mic-btn");
  const camBtn = document.getElementById("cam-btn");

  const peers = {}; // other player's id -> { pc, tile, video, stream, queue }
  let localStream = null;

  // Make video tiles smaller as more people join, so 20 fit on screen
  new MutationObserver(() => {
    const n = strip.children.length;
    strip.dataset.size = n > 12 ? "small" : n > 6 ? "medium" : "large";
  }).observe(strip, { childList: true });

  // ---------- 1. Get our camera + mic ----------
  async function startMedia() {
    // Try camera + mic, then mic only, then nothing (you can still see/hear others)
    const attempts = [{ audio: true, video: { width: 320, height: 240 } }, { audio: true }];
    for (const constraints of attempts) {
      try {
        localStream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        console.warn("getUserMedia failed:", constraints, err.name);
      }
    }

    if (localStream) {
      const { tile, video } = addTile("me", "You", true);
      video.srcObject = localStream;
      tile.classList.toggle("has-video", localStream.getVideoTracks().length > 0);
    }
    updateButtons();
  }

  // Mute/unmute just switches the track off; the call keeps running
  function toggleTrack(kind) {
    const track = localStream?.getTracks().find((t) => t.kind === kind);
    if (!track) return;
    track.enabled = !track.enabled;
    updateButtons();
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
  }

  micBtn.addEventListener("click", () => { toggleTrack("audio"); micBtn.blur(); });
  camBtn.addEventListener("click", () => { toggleTrack("video"); camBtn.blur(); });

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
    const label = document.createElement("span");
    label.className = "video-name";
    label.textContent = name;
    tile.append(video, label);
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
    const stream = new MediaStream();
    video.srcObject = stream;

    // queue: signal messages for one call are handled strictly one after another.
    // (WebRTC breaks if e.g. a "candidate" is processed before the "offer" is finished.)
    const peer = { pc, tile, video, stream, queue: Promise.resolve() };
    peers[id] = peer;

    // Our browser found a possible network route → send it to the other side
    pc.onicecandidate = (e) => {
      if (e.candidate) send(id, { type: "candidate", candidate: e.candidate.toJSON() });
    };

    // Their audio/video arrived → show it in their tile
    pc.ontrack = (e) => {
      stream.addTrack(e.track);
      tile.classList.toggle("has-video", stream.getVideoTracks().length > 0);
    };

    // The connection broke for good (e.g. network change) → clean up
    pc.onconnectionstatechange = () => {
      tile.dataset.state = pc.connectionState;
      if (pc.connectionState === "failed") closePeer(id, true);
    };

    return peer;
  }

  // Send our mic/camera on this call. With no camera/mic, ask to *receive* only.
  function addLocalMedia(pc) {
    if (localStream) {
      localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    } else if (pc.getTransceivers().length === 0) {
      pc.addTransceiver("audio", { direction: "recvonly" });
      pc.addTransceiver("video", { direction: "recvonly" });
    }
  }

  // We start the call: create an "offer" describing what media we can send/receive
  function call(id) {
    const peer = createPeer(id);
    addLocalMedia(peer.pc);
    run(id, peer, async () => {
      await peer.pc.setLocalDescription(await peer.pc.createOffer());
      send(id, { type: "offer", sdp: peer.pc.localDescription.toJSON() });
    });
  }

  function closePeer(id, notifyOther) {
    const peer = peers[id];
    if (!peer) return;
    peer.pc.close();
    peer.tile.remove();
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
        await pc.setRemoteDescription(data.sdp);
        addLocalMedia(pc); // after the offer, so our tracks reuse the slots it created
        await pc.setLocalDescription(await pc.createAnswer());
        send(from, { type: "answer", sdp: pc.localDescription.toJSON() });
      } else if (data.type === "answer") {
        await pc.setRemoteDescription(data.sdp);
      } else if (data.type === "candidate") {
        await pc.addIceCandidate(data.candidate);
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
    const myRoom = privateRoomAt(me.sprite.x, me.sprite.y); // "m", "h" or null

    // In a private room → the LiveKit meeting call handles everything (busy = stay out)
    meeting.setRoom(myRoom && me.status !== "busy" ? myRoom : null);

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

  // The meeting-room call (LiveKit) shares our camera and tile helpers
  const meeting = initMeeting(socket, scene, {
    getLocalStream: () => localStream,
    addTile,
    notice: (text) => scene.ui.addNotice(text),
  });

  // What game.js can use
  return { startMedia, updateProximity, closePeer, closeAll, peers, meeting };
}
