// meetview.js — the "Google Meet" style view for meeting-room calls.
//
// Outside rooms, video tiles are a small strip over the map. When your meeting-room call
// connects, this switches on a full-screen view over the map instead:
//   - a header: meeting title, room, how many people, the time
//   - everyone's tiles in a grid, as big as fits ("gallery")
//   - when someone shares their screen: the screen big, people in a column ("presenting")
//
// It reuses the same tile elements (#video-strip) and shared screens (#screen-stage):
// it just adds classes to <body> and works out the tile size; style.css does the rest.
//   body.in-meeting         you're in a meeting-room call
//   body.meeting-minimised  you pressed "Show map" (the call keeps going)
//   body.meeting-view       the view is showing (in a meeting and not minimised)
//   body.presenting         ...and someone is sharing their screen

const MEET_GAP = 10;      // px between tiles
const MEET_ASPECT = 4 / 3; // our cameras capture 4:3
const MEET_SIDE_W = 220;  // width of the people column while someone presents

function initMeetView(scene) {
  const body = document.body;
  const strip = document.getElementById("video-strip");
  const stage = document.getElementById("screen-stage");
  const titleEl = document.getElementById("meet-title");
  const subEl = document.getElementById("meet-sub");
  const clockEl = document.getElementById("meet-clock");
  const viewBtn = document.getElementById("view-btn");
  const leaveBtn = document.getElementById("leave-btn");

  let roomId = null; // the room whose call we're in, or null

  // Called by meeting.js when the room call connects (id) or ends (null)
  function setRoom(id) {
    if (id === roomId) return;
    roomId = id;
    body.classList.toggle("in-meeting", !!id);
    body.classList.remove("meeting-minimised"); // entering a room always opens the view
    update();
  }

  const isOpen = () => !!roomId && !body.classList.contains("meeting-minimised");

  function update() {
    body.classList.toggle("meeting-view", isOpen());
    body.classList.toggle("presenting", isOpen() && stage.children.length > 0);
    viewBtn.textContent = isOpen() ? "🗺️ Show map" : "▦ Meeting view";
    viewBtn.title = isOpen() ? "See the office (you stay in the call)" : "Back to the meeting";
    header();
    layout();
  }

  // ---------- Header ----------
  function header() {
    if (!roomId) return;
    const roomName = ZONE_NAMES[roomId] || "Meeting";
    // If a scheduled meeting is on in this room right now, show its title
    const now = Date.now();
    const scheduled = scene.schedule?.list().find((m) => m.room === roomId && m.start <= now && now < m.end);
    const room = scene.video?.meeting.room;
    const people = room ? room.remoteParticipants.size + 1 : 1;
    titleEl.textContent = scheduled ? scheduled.title : roomName;
    subEl.textContent = `${scheduled ? roomName + " · " : ""}${people} ${people === 1 ? "person" : "people"}`;
    clockEl.textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  setInterval(() => roomId && header(), 1000);

  // ---------- Tile sizes ----------
  // Gallery: try every number of columns and keep the one that gives the biggest tiles.
  // Tiles have a fixed size and the strip wraps them and centres each row, so a last,
  // shorter row sits in the middle (like Meet).
  function layout() {
    if (!isOpen()) {
      strip.style.removeProperty("--tile-w");
      strip.style.removeProperty("--tile-h");
      return;
    }
    if (body.classList.contains("presenting")) {
      setTile(MEET_SIDE_W, MEET_SIDE_W / MEET_ASPECT);
      return;
    }
    const n = Math.max(1, strip.children.length);
    const W = strip.clientWidth, H = strip.clientHeight;
    let best = { w: 0, h: 0 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      // As wide as the columns allow, but not so tall that the rows don't fit
      const w = Math.min((W - MEET_GAP * (cols - 1)) / cols, ((H - MEET_GAP * (rows - 1)) / rows) * MEET_ASPECT);
      if (w > best.w) best = { w, h: w / MEET_ASPECT };
    }
    setTile(Math.floor(best.w), Math.floor(best.h));
  }

  function setTile(w, h) {
    strip.style.setProperty("--tile-w", `${w}px`);
    strip.style.setProperty("--tile-h", `${h}px`);
  }

  // Re-do the layout when people come or go, someone starts/stops sharing, or the window
  // (or the sidebar) changes size
  new MutationObserver(update).observe(strip, { childList: true });
  new MutationObserver(update).observe(stage, { childList: true });
  new ResizeObserver(layout).observe(strip);

  // ---------- Buttons ----------
  viewBtn.addEventListener("click", () => {
    body.classList.toggle("meeting-minimised");
    update();
    viewBtn.blur();
  });
  leaveBtn.addEventListener("click", () => {
    body.classList.add("meeting-minimised"); // watch yourself walk out
    update();
    scene.leaveRoom();
    leaveBtn.blur();
  });

  return { setRoom, isOpen };
}
