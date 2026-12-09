// meeting.js — the video call inside private rooms (the Meeting Room, or any zone marked private),
// through LiveKit: an SFU ("Selective Forwarding Unit") media server.
//
// Why not peer-to-peer like in open space? With P2P, your laptop uploads your
// video once PER PERSON. In a 20-person meeting that's 19 uploads at once, which
// is far too much. With an SFU, you upload ONCE to the media server and it
// forwards your video to everyone else.
//
//   Open space (2–5 people)  → peer-to-peer (video.js), no server cost
//   Private rooms (up to 20+) → LiveKit (this file)

const RETRY_AFTER_FAILURE_MS = 5000;

function initMeeting(socket, scene, media) {
  // media = helpers from video.js: { onRoom, getLocalStream, getScreenTrack, showScreen,
  //                                   hideScreen, addTile, notice }
  const { Room, RoomEvent, Track } = LivekitClient;

  let room = null;       // the LiveKit connection, or null
  let currentId = null;  // which private room that connection is for (e.g. "m")
  let wantedId = null;   // which room we SHOULD be in right now (or null)
  let working = false;   // a join/leave is in progress
  let retryAt = 0;       // after a failure, don't retry until this time
  let lastNotice = "";
  const tiles = {};      // participant identity (their socket id) -> { tile, video }

  // Called every 200ms by video.js with the room we're standing in (or null)
  function setRoom(id) {
    wantedId = id;
    sync();
  }

  // Joining/leaving takes time (network). This makes sure only one happens at a
  // time, and that we end up in whatever room is wanted *now*, even if the
  // player walked in and out quickly while we were still connecting.
  async function sync() {
    if (working) return;
    working = true;
    try {
      while (currentId !== wantedId) {
        if (room) await leave();
        if (!wantedId || Date.now() < retryAt) break;
        if (!(await join(wantedId))) break; // failed: try again later
      }
    } finally {
      working = false;
    }
  }

  async function join(id) {
    // 1. Ask our server for a pass. Send our latest position first, so the server
    //    agrees we're really in the room (messages arrive in the order sent).
    const me = scene.me;
    socket.emit("move", { x: Math.round(me.sprite.x), y: Math.round(me.sprite.y) });
    const res = await socket
      .timeout(5000)
      .emitWithAck("roomToken", id)
      .catch(() => ({ error: "the server didn't answer" }));
    if (res.error) return fail(`Couldn't join the room call: ${res.error}.`);

    // 2. Connect to LiveKit with that pass
    const r = new Room({
      adaptiveStream: true,              // download small video for small tiles, pause hidden ones
      dynacast: true,                    // don't send video qualities nobody is watching
      stopLocalTrackOnUnpublish: false,  // leaving must NOT switch off our camera (P2P calls use it too)
    });
    r.on(RoomEvent.ParticipantConnected, (p) => ensureTile(p))
      .on(RoomEvent.ParticipantDisconnected, (p) => removeTile(p.identity))
      .on(RoomEvent.TrackSubscribed, onTrackSubscribed)
      .on(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed)
      .on(RoomEvent.TrackUnpublished, onTrackUnpublished)
      .on(RoomEvent.ActiveSpeakersChanged, showSpeakers)
      .on(RoomEvent.TrackMuted, (pub, p) => showMuted(pub, p, true))
      .on(RoomEvent.TrackUnmuted, (pub, p) => showMuted(pub, p, false))
      .on(RoomEvent.Disconnected, () => {
        // Kicked out or network lost: clean up; sync() will rejoin if still in the room
        if (room === r) {
          clearTiles();
          room = null;
          currentId = null;
          media.onRoom(null);
        }
      });

    try {
      await r.connect(res.url, res.token);
    } catch (err) {
      console.warn("LiveKit connect failed:", err);
      return fail("Couldn't reach the meeting media server. Is livekit-server running?");
    }
    room = r;
    currentId = id;
    lastNotice = "";
    media.onRoom(id); // open the meeting view

    // 3. People already in the room
    for (const p of r.remoteParticipants.values()) ensureTile(p);

    // 4. Send our camera + mic (simulcast = also send smaller copies for small tiles)
    const stream = media.getLocalStream();
    for (const track of stream?.getTracks() ?? []) {
      const source = track.kind === "video" ? Track.Source.Camera : Track.Source.Microphone;
      try {
        const pub = await r.localParticipant.publishTrack(track, { source, simulcast: true });
        if (!track.enabled) await pub.mute(); // came in muted: tell the others
      } catch (err) {
        // We can still see and hear everyone else; they just won't get this track
        console.warn("Could not publish", track.kind, err);
      }
    }

    // Already sharing our screen when we walked in? Share it here too.
    if (media.getScreenTrack()) await publishScreen(media.getScreenTrack());
    return true;
  }

  async function leave() {
    const r = room;
    room = null;
    currentId = null;
    clearTiles();
    media.onRoom(null); // close the meeting view
    await r.disconnect(false); // false = keep our camera/mic running
  }

  function fail(message) {
    retryAt = Date.now() + RETRY_AFTER_FAILURE_MS;
    if (message !== lastNotice) media.notice(message); // don't repeat the same notice every retry
    lastNotice = message;
    return false;
  }

  // ---------- Tiles ----------
  function ensureTile(participant) {
    if (!tiles[participant.identity]) {
      const name = participant.name || scene.players[participant.identity]?.name || "Someone";
      tiles[participant.identity] = media.addTile(participant.identity, name, false);
    }
    return tiles[participant.identity];
  }

  function removeTile(identity) {
    tiles[identity]?.tile.remove();
    media.hideScreen(`lk-${identity}`);
    delete tiles[identity];
  }

  function clearTiles() {
    Object.keys(tiles).forEach(removeTile);
  }

  // Someone's audio or video arrived → play it in their tile
  function onTrackSubscribed(track, publication, participant) {
    const t = ensureTile(participant);
    if (publication.source === Track.Source.ScreenShare) {
      track.attach(media.showScreen(`lk-${participant.identity}`, participant.name || "Someone"));
      return;
    }
    track.attach(t.video); // audio and video both go into the same <video> element
    showMuted(publication, participant, publication.isMuted);
  }

  // Someone muted/unmuted their mic or camera (LiveKit tells everyone in the room).
  // Muted mic → a badge on their tile. Camera off → their face instead of a black picture.
  function showMuted(publication, participant, muted) {
    const tile = tiles[participant.identity]?.tile;
    if (!tile) return; // (our own tile is updated by video.js)
    if (publication.source === Track.Source.Microphone) tile.classList.toggle("mic-off", muted);
    if (publication.source === Track.Source.Camera) tile.classList.toggle("has-video", !muted);
  }

  // We pressed the mic or camera button: tell the room (kind = "audio" or "video")
  async function setMuted(kind, muted) {
    if (!room) return;
    for (const pub of room.localParticipant.trackPublications.values()) {
      if (pub.track?.mediaStreamTrack.kind !== kind || pub.source === Track.Source.ScreenShare) continue;
      try {
        if (muted) await pub.mute();
        else await pub.unmute();
      } catch (err) {
        console.warn("Could not tell the room about mute", err);
      }
    }
  }

  function onTrackUnsubscribed(track, publication, participant) {
    track.detach();
    if (publication.source === Track.Source.ScreenShare) {
      media.hideScreen(`lk-${participant.identity}`);
      return;
    }
    if (track.kind === Track.Kind.Video) tiles[participant.identity]?.tile.classList.remove("has-video");
  }

  // They stopped sharing. "Unsubscribed" (above) usually follows, but it can come much later,
  // so take their screen off the stage right away. (Hiding it twice is harmless.)
  function onTrackUnpublished(publication, participant) {
    if (publication.source === Track.Source.ScreenShare) media.hideScreen(`lk-${participant.identity}`);
  }

  // Green outline around whoever is talking right now
  function showSpeakers(speakers) {
    const speaking = new Set(speakers.map((p) => (p.identity === scene.selfId ? "me" : p.identity)));
    document.querySelectorAll("#video-strip .video-tile").forEach((tile) => {
      tile.classList.toggle("speaking", speaking.has(tile.dataset.id));
    });
  }

  // Screen sharing in the room call (called by video.js when you start/stop sharing).
  // Start and stop wait their turn in a queue: otherwise pressing Stop while the share
  // is still being published would find nothing to stop, and the share would stay on.
  let screenQueue = Promise.resolve();
  function inTurn(job) {
    screenQueue = screenQueue.then(job, job);
    return screenQueue;
  }

  function publishScreen(track) {
    return inTurn(async () => {
      if (!room) return; // not in a room right now; join() shares it if we walk in later
      try {
        await room.localParticipant.publishTrack(track, { source: Track.Source.ScreenShare });
      } catch (err) {
        console.warn("Could not share screen in the meeting:", err);
      }
    });
  }

  function unpublishScreen(track) {
    return inTurn(async () => {
      if (!room) return;
      try {
        await room.localParticipant.unpublishTrack(track, false);
      } catch (err) {
        console.warn("Could not stop screen share in the meeting:", err);
      }
    });
  }

  return {
    setRoom,
    setMuted,
    publishScreen,
    unpublishScreen,
    leaveNow: () => setRoom(null),
    get participantCount() {
      return room ? room.remoteParticipants.size + 1 : 0;
    },
    get room() {
      return room; // for debugging in the browser console
    },
  };
}
