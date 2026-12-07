// server.js — the "source of truth" for who is in the office and where they are.
const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app); // Socket.io needs a raw HTTP server to attach to
const io = new Server(server);
const PORT = process.env.PORT || 3000;

// Serve our game files, and Phaser straight from node_modules (no CDN needed)
app.use(express.static(path.join(__dirname, "public")));
app.use("/lib/phaser", express.static(path.join(__dirname, "node_modules/phaser/dist")));

// All connected players, keyed by socket id: { id, name, x, y, color }
const players = {};

const TILE = 32;
const SPAWN = { x: 9 * TILE + TILE / 2, y: 9 * TILE + TILE / 2 }; // middle of the open office
const COLORS = [0xe63946, 0x2a9d8f, 0xf4a261, 0x457b9d, 0x9b5de5, 0x06d6a0, 0xef476f, 0x118ab2];

// Chat settings
const STATUSES = ["available", "busy", "away"];
const MAX_MESSAGE_LENGTH = 300;
const MAX_HISTORY = 50;          // remember the last 50 messages for people who join later
const MIN_CHAT_GAP_MS = 500;     // anti-spam: at most 2 messages per second per person
const chatHistory = [];

io.on("connection", (socket) => {
  // 1. A player joins with a name
  socket.on("join", (name) => {
    const cleanName = String(name || "").trim().slice(0, 20) || "Guest";
    players[socket.id] = {
      id: socket.id,
      name: cleanName,
      x: SPAWN.x,
      y: SPAWN.y,
      color: COLORS[Object.keys(players).length % COLORS.length],
      status: "available",
      lastChatAt: 0,
    };

    // Tell the new player about everyone (including themselves) and recent chat...
    socket.emit("init", { selfId: socket.id, players, chatHistory });
    // ...and tell everyone else that someone new arrived.
    socket.broadcast.emit("playerJoined", players[socket.id]);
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

    const clean = String(text || "").trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!clean) return;                                    // ignore empty messages
    const now = Date.now();
    if (now - p.lastChatAt < MIN_CHAT_GAP_MS) {            // too fast: drop it, but tell the sender
      socket.emit("chatError", "You're sending messages too fast — wait a moment.");
      return;
    }
    p.lastChatAt = now;

    const message = { id: p.id, name: p.name, color: p.color, text: clean, time: now };
    chatHistory.push(message);
    if (chatHistory.length > MAX_HISTORY) chatHistory.shift(); // drop the oldest

    io.emit("chat", message); // io.emit = everyone, including the sender
  });

  // 4. A player changed their status (available / busy / away)
  socket.on("setStatus", (status) => {
    const p = players[socket.id];
    if (!p || !STATUSES.includes(status)) return;          // only allow known statuses
    p.status = status;
    io.emit("playerStatus", { id: p.id, status });
  });

  // 5. A player left (closed tab, lost wifi, etc.)
  socket.on("disconnect", () => {
    const p = players[socket.id];
    if (!p) return;
    delete players[socket.id];
    io.emit("playerLeft", socket.id);
    console.log(`- ${p.name} left (${Object.keys(players).length} online)`);
  });
});

server.listen(PORT, () => console.log(`Office running at http://localhost:${PORT}`));
