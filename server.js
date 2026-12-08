// server.js — the "source of truth" for who is in the office and where they are.
const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");
const { AccessToken } = require("livekit-server-sdk");
const fs = require("fs");
// The same map code the browser uses, fed the same Tiled map file
const { loadOfficeMap, privateRoomAt, randomSpawn, PRIVATE_ROOMS, ZONE_NAMES } = require("./public/map.js");
loadOfficeMap(JSON.parse(fs.readFileSync(path.join(__dirname, "public/assets/office.tmj"), "utf8")));
const { validLook } = require("./public/avatar.js"); // checks a character look is valid
const { createScheduler } = require("./scheduler.js"); // scheduled meetings

const app = express();
const server = http.createServer(app); // Socket.io needs a raw HTTP server to attach to
const io = new Server(server);
const PORT = process.env.PORT || 3000;

// Serve our game files, and Phaser straight from node_modules (no CDN needed)
app.use(express.static(path.join(__dirname, "public")));
app.use("/lib/phaser", express.static(path.join(__dirname, "node_modules/phaser/dist")));
app.use("/lib/livekit", express.static(path.join(__dirname, "node_modules/livekit-client/dist")));

// LiveKit media server (used for meeting rooms). These defaults match `livekit-server --dev`.
// When deployed, set these as environment variables instead. Never put real secrets in code.
const LIVEKIT_URL = process.env.LIVEKIT_URL || "ws://localhost:7880";
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || "devkey";
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || "secret";
// Prefix for LiveKit room names, so two copies of the office (e.g. a test copy and
// your real one) can share one LiveKit server without ending up in each other's calls.
const LIVEKIT_ROOM_PREFIX = process.env.LIVEKIT_ROOM_PREFIX || "office";

// All connected players, keyed by socket id: { id, name, x, y, color }
const players = {};

// New players appear at a random free spot in the map's Spawn area (randomSpawn, in map.js),
// so people don't all land on the same tile and start a video call instantly.
const COLORS = [0xe63946, 0x2a9d8f, 0xf4a261, 0x457b9d, 0x9b5de5, 0x06d6a0, 0xef476f, 0x118ab2];

// Give each new player the first colour nobody is using (random if all 8 are taken)
function pickColor() {
  const used = Object.values(players).map((p) => p.color);
  return COLORS.find((c) => !used.includes(c)) ?? COLORS[Math.floor(Math.random() * COLORS.length)];
}

// Chat settings
const STATUSES = ["available", "busy", "away"];
const MAX_MESSAGE_LENGTH = 300;
const MAX_HISTORY = 50;          // remember the last 50 messages for people who join later
const MIN_CHAT_GAP_MS = 500;     // anti-spam: at most 2 messages per second per person
const MIN_WAVE_GAP_MS = 2000;    // anti-spam: at most one wave every 2 seconds per person
const chatHistory = [];

// Scheduled meetings (see scheduler.js)
const scheduler = createScheduler({ io, players, rooms: PRIVATE_ROOMS, roomNames: ZONE_NAMES });

// Checks a chat message (group or private). Returns the cleaned text, or null if it
// should be dropped. Shared so both kinds of chat follow exactly the same rules.
function cleanMessage(socket, p, text) {
  const clean = String(text || "").trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!clean) return null;                                 // ignore empty messages
  const now = Date.now();
  if (now - p.lastChatAt < MIN_CHAT_GAP_MS) {              // too fast: drop it, but tell the sender
    socket.emit("chatError", "You're sending messages too fast — wait a moment.");
    return null;
  }
  p.lastChatAt = now;
  return clean;
}

io.on("connection", (socket) => {
  // 1. A player joins with a name and a character look: { name, look }
  socket.on("join", (data) => {
    const name = typeof data === "string" ? data : data?.name; // (older clients sent just the name)
    const cleanName = String(name || "").trim().slice(0, 20) || "Guest";
    const spawn = randomSpawn();
    players[socket.id] = {
      id: socket.id,
      name: cleanName,
      x: spawn.x,
      y: spawn.y,
      color: pickColor(),
      look: validLook(data?.look), // never trust the browser: bad or missing look → random
      status: "available",
      lastChatAt: 0,
    };

    // Tell the new player about everyone (including themselves) and recent chat...
    socket.emit("init", { selfId: socket.id, players, chatHistory });
    // ...and tell everyone else that someone new arrived.
    socket.broadcast.emit("playerJoined", players[socket.id]);
    scheduler.welcome(socket, players[socket.id]); // the meeting calendar, and anything starting now
    console.log(`+ ${cleanName} joined (${Object.keys(players).length} online)`);
  });

  // 2. A player moved — store it and relay to everyone else
  socket.on("move", (pos) => {
    const p = players[socket.id];
    if (!p || !pos || typeof pos.x !== "number" || typeof pos.y !== "number") return; // ignore junk
    p.x = pos.x;
    p.y = pos.y;
    socket.broadcast.emit("playerMoved", { id: socket.id, x: p.x, y: p.y });
  });

  // 3. A player sent a chat message — clean it up and send it to everyone
  socket.on("chat", (text) => {
    const p = players[socket.id];
    if (!p) return;

    const clean = cleanMessage(socket, p, text);
    if (!clean) return;

    const message = { id: p.id, name: p.name, color: p.color, text: clean, time: Date.now() };
    chatHistory.push(message);
    if (chatHistory.length > MAX_HISTORY) chatHistory.shift(); // drop the oldest

    io.emit("chat", message); // io.emit = everyone, including the sender
  });

  // 3b. A private message to one person. Only the two of them receive it,
  //     and it is NOT stored in history (it's private).
  socket.on("dm", (msg) => {
    const p = players[socket.id];
    if (!p || !msg || typeof msg !== "object") return;
    const target = players[msg.to];
    if (!target || target.id === p.id) {
      socket.emit("chatError", "That person isn't in the office any more.");
      return;
    }

    const clean = cleanMessage(socket, p, msg.text);
    if (!clean) return;

    const dm = {
      from: p.id, fromName: p.name, color: p.color,
      to: target.id, toName: target.name,
      text: clean, time: Date.now(),
    };
    io.to(target.id).emit("dm", dm); // to them
    socket.emit("dm", dm);           // and back to the sender, so it shows in their chat too
  });

  // Wave at someone: they get a notification, and everyone sees a 👋 above the waver's head
  socket.on("wave", (toId) => {
    const p = players[socket.id];
    const target = players[toId];
    if (!p || !target || target.id === p.id) return;
    const now = Date.now();
    if (now - (p.lastWaveAt || 0) < MIN_WAVE_GAP_MS) return; // no wave spam
    p.lastWaveAt = now;
    io.to(target.id).emit("waved", { from: p.id, name: p.name });
    io.emit("emote", { id: p.id, emoji: "👋" });
  });

  // Schedule a meeting / cancel one you organised. The reply tells the browser how it went.
  socket.on("scheduleMeeting", (data, reply) => {
    const p = players[socket.id];
    if (!p || typeof reply !== "function") return;
    reply(scheduler.schedule(p, data));
  });
  socket.on("cancelMeeting", (id, reply) => {
    const p = players[socket.id];
    if (!p) return;
    const ok = scheduler.cancel(p, id);
    if (typeof reply === "function") reply({ ok });
  });

  // 4. A player changed their status (available / busy / away)
  socket.on("setStatus", (status) => {
    const p = players[socket.id];
    if (!p || !STATUSES.includes(status)) return;          // only allow known statuses
    p.status = status;
    io.emit("playerStatus", { id: p.id, status });
  });

  // 5. WebRTC signaling: pass video-call setup messages from one player to another.
  //    The server doesn't read or understand them; it's just the postman.
  //    (The video itself never goes through the server; it flows browser-to-browser.)
  socket.on("signal", (msg) => {
    if (!msg || typeof msg !== "object") return;               // junk would crash the server
    const { to, data } = msg;
    if (!players[socket.id] || !players[to] || !data) return;  // both must be in the office
    io.to(to).emit("signal", { from: socket.id, data });      // io.to(id) = just that one player
  });

  // 6. "Can I join the call in this room?" → if they're really standing in it, give them
  //    a LiveKit access token: a signed pass that only works for that one room, for a short time.
  //    The browser shows it to the LiveKit server, which checks our signature.
  socket.on("roomToken", async (roomId, reply) => {
    if (typeof reply !== "function") return;
    const p = players[socket.id];
    if (!p || !PRIVATE_ROOMS.includes(roomId)) return reply({ error: "Unknown room" });
    // Check with OUR copy of their position, not what the browser claims
    if (privateRoomAt(p.x, p.y) !== roomId) return reply({ error: "You're not in that room" });

    try {
      const token = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
        identity: p.id, // LiveKit knows each person by their socket id…
        name: p.name,   // …and shows this name
        ttl: "10m",     // the pass is only valid for joining in the next 10 minutes
      });
      token.addGrant({ roomJoin: true, room: `${LIVEKIT_ROOM_PREFIX}-${roomId}`, canPublish: true, canSubscribe: true });
      reply({ url: LIVEKIT_URL, token: await token.toJwt(), roomName: ZONE_NAMES[roomId] });
    } catch (err) {
      console.error("Could not create LiveKit token:", err);
      reply({ error: "Server error" });
    }
  });

  // 7. A player left (closed tab, lost wifi, etc.)
  socket.on("disconnect", () => {
    const p = players[socket.id];
    if (!p) return;
    delete players[socket.id];
    io.emit("playerLeft", socket.id);
    console.log(`- ${p.name} left (${Object.keys(players).length} online)`);
  });
});

// PORT=0 means "any free port" (used by the tests), so print the port we actually got
server.listen(PORT, () => console.log(`Office running at http://localhost:${server.address().port}`));
