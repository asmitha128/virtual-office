// game.js — the Phaser game: draws the office, moves you around, and shows everyone else.
const TILE = 32;
const SPEED = 160;          // pixels per second
const HITBOX_RADIUS = 11;   // our avatar's collision circle (22px wide; doors are 32px)
const SEND_INTERVAL = 50;   // send our position at most every 50ms (20 times a second)
const BUBBLE_TIME = 4000;   // chat bubbles disappear after 4 seconds
const PROXIMITY_CHECK_INTERVAL = 200; // check who's nearby 5 times a second (every frame is overkill)

let playerName = "";

class OfficeScene extends Phaser.Scene {
  constructor() {
    super("office");
    this.selfId = null;
    // Everyone, including us, keyed by socket id:
    // { id, name, status, sprite, label, dot, bubble, bubbleTimer, collider, targetX, targetY }
    this.players = {};
    this.lastSent = { x: 0, y: 0, time: 0 };
  }

  // Shortcut: our own entry in this.players
  get me() {
    return this.players[this.selfId];
  }

  // ---------- 1. Build the world ----------
  create() {
    this.makeTextures();

    // Turn the text map into numbers, then into a Phaser tilemap
    const data = OFFICE_MAP.map((row) => [...row].map((ch) => TILE_INDEX[ch]));
    this.map = this.make.tilemap({ data, tileWidth: TILE, tileHeight: TILE });
    const tileset = this.map.addTilesetImage("tiles", "tiles", TILE, TILE, 0, 0);
    this.layer = this.map.createLayer(0, tileset, 0, 0);
    this.layer.setCollision(SOLID_TILES);

    // Room name signs painted on the floor
    for (const sign of ROOM_SIGNS) {
      this.add
        .text(sign.col * TILE, sign.row * TILE, sign.text.toUpperCase(), {
          fontSize: "10px",
          fontFamily: "system-ui, sans-serif",
          fontStyle: "bold",
          color: "#3d405b",
        })
        .setOrigin(0.5)
        .setAlpha(0.6)
        .setDepth(1);
    }

    // Camera: stay inside the map, zoomed in a bit
    this.cameras.main.setBounds(0, 0, this.map.widthInPixels, this.map.heightInPixels);
    this.cameras.main.setZoom(1.5);

    // Keyboard: arrow keys + WASD
    this.cursors = this.input.keyboard.createCursorKeys();
    this.wasd = this.input.keyboard.addKeys("W,A,S,D");
    // By default Phaser "swallows" these keys so the browser never sees them.
    // Turn that off, otherwise you couldn't type W, A, S, D or space in the chat box.
    this.input.keyboard.disableGlobalCapture();

    this.connect();
  }

  // ---------- 2. Talk to the server ----------
  connect() {
    this.socket = io();
    this.ui = initUI(this.socket, this);
    this.video = initVideo(this.socket, this);

    // Ask for camera/mic first, so our first video call already includes them
    const mediaReady = this.video.startMedia();

    // Start/stop video calls based on distance. This uses a normal timer, not
    // Phaser's update(): browsers pause games in background tabs, but people still
    // need to get connected when someone walks up to them while the tab is hidden.
    setInterval(() => this.video.updateProximity(), PROXIMITY_CHECK_INTERVAL);

    // "connect" fires on first connection AND after any reconnect, so (re)join here
    this.socket.on("connect", async () => {
      await mediaReady;
      this.socket.emit("join", playerName);
    });

    // Server sends the full list of players + recent chat when we join
    this.socket.on("init", ({ selfId, players, chatHistory }) => {
      // If this is a reconnect, remember where we were standing
      const oldPos = this.me ? { x: this.me.sprite.x, y: this.me.sprite.y } : null;

      // Start fresh: hang up all calls (ids change after a reconnect), remove everyone,
      // then add everyone from the server's list
      this.video.closeAll();
      Object.keys(this.players).forEach((id) => this.removePlayer(id));
      this.selfId = selfId;
      for (const p of Object.values(players)) this.addPlayer(p, p.id === selfId);

      if (oldPos) {
        this.me.sprite.setPosition(oldPos.x, oldPos.y);
        this.socket.emit("move", { x: Math.round(oldPos.x), y: Math.round(oldPos.y) });
      }

      this.ui.loadHistory(chatHistory);
      this.ui.resendStatus();
      this.updateOnlineCount();
    });

    this.socket.on("playerJoined", (p) => {
      this.addPlayer(p, false);
      this.ui.addSystemMessage(`${p.name} joined`);
      this.updateOnlineCount();
    });

    this.socket.on("playerMoved", ({ id, x, y }) => {
      const player = this.players[id];
      if (!player) return;
      player.targetX = x; // don't jump there; update() glides toward it
      player.targetY = y;
    });

    this.socket.on("playerLeft", (id) => {
      const player = this.players[id];
      if (!player) return;
      this.ui.addSystemMessage(`${player.name} left`);
      this.ui.playerLeft(id, player.name);
      this.video.closePeer(id, false);
      this.removePlayer(id);
      this.updateOnlineCount();
    });

    this.socket.on("chat", (msg) => {
      this.ui.addMessage(msg);
      this.showBubble(msg.id, msg.text);
    });

    // Private message (one we received, or our own sent one echoed back).
    // No speech bubble here: bubbles are visible to everyone, private messages aren't.
    this.socket.on("dm", (dm) => this.ui.addDirectMessage(dm));

    this.socket.on("chatError", (text) => this.ui.addNotice(text));

    this.socket.on("playerStatus", ({ id, status }) => {
      const player = this.players[id];
      if (!player) return;
      player.status = status; // video.js reads this: nobody calls busy people
      player.dot.setFillStyle(STATUS_COLORS[status]);
    });
  }

  // ---------- Adding / removing avatars ----------
  addPlayer(p, isMe) {
    if (this.players[p.id]) return;

    // Our own avatar gets physics (so walls stop it); others are just pictures we move
    const sprite = isMe ? this.physics.add.sprite(p.x, p.y, "avatar") : this.add.sprite(p.x, p.y, "avatar");
    sprite.setTint(p.color).setDepth(isMe ? 5 : 4);

    const label = this.add
      .text(0, 0, isMe ? `${p.name} (you)` : p.name, {
        fontSize: "11px",
        fontFamily: "system-ui, sans-serif",
        color: "#ffffff",
        backgroundColor: "#000000aa",
        padding: { x: 4, y: 2 },
      })
      .setOrigin(0.5, 1)
      .setDepth(10);

    // Small coloured dot next to the name = status
    const dot = this.add.circle(0, 0, 4, STATUS_COLORS[p.status] ?? STATUS_COLORS.available).setDepth(11);
    dot.setStrokeStyle(1, 0x000000, 0.6);

    const player = {
      id: p.id, name: p.name, status: p.status ?? "available",
      sprite, label, dot, bubble: null, targetX: p.x, targetY: p.y,
    };

    // Click someone else's avatar → menu with "Message"
    if (!isMe) {
      sprite.setInteractive({ useHandCursor: true });
      sprite.on("pointerdown", (pointer) => this.ui.openPlayerMenu(this.players[p.id], pointer.event));
    }

    if (isMe) {
      // Round hitbox, centred in the 28px avatar image
      sprite.body.setCircle(HITBOX_RADIUS, 14 - HITBOX_RADIUS, 14 - HITBOX_RADIUS);
      player.collider = this.physics.add.collider(sprite, this.layer); // can't walk through walls/desks
      this.cameras.main.startFollow(sprite, true, 0.15, 0.15);
    }

    this.players[p.id] = player;
    this.positionTag(player);
  }

  removePlayer(id) {
    const player = this.players[id];
    if (!player) return;
    player.bubbleTimer?.remove();
    player.collider?.destroy();
    player.bubble?.destroy();
    player.sprite.destroy();
    player.label.destroy();
    player.dot.destroy();
    delete this.players[id];
  }

  // Keep the name, dot and chat bubble stuck above the avatar
  positionTag(player) {
    const { sprite, label, dot, bubble } = player;
    label.setPosition(sprite.x + 5, sprite.y - 14);
    dot.setPosition(label.x - label.width / 2 - 5, label.y - label.height / 2);
    if (bubble) bubble.setPosition(sprite.x, label.y - label.height - 4);
  }

  // Speech bubble above someone's head when they chat
  showBubble(id, text) {
    const player = this.players[id];
    if (!player) return;

    player.bubbleTimer?.remove();   // a new message replaces the old bubble
    player.bubble?.destroy();

    const short = text.length > 40 ? text.slice(0, 40) + "…" : text;
    player.bubble = this.add
      .text(0, 0, short, {
        fontSize: "11px",
        fontFamily: "system-ui, sans-serif",
        color: "#1d1f2b",
        backgroundColor: "#ffffff",
        padding: { x: 6, y: 4 },
      })
      .setOrigin(0.5, 1)
      .setDepth(12);
    this.positionTag(player);

    player.bubbleTimer = this.time.delayedCall(BUBBLE_TIME, () => {
      player.bubble?.destroy();
      player.bubble = null;
    });
  }

  // ---------- 3. Every frame ----------
  update(time) {
    const me = this.me;
    if (!me) return;

    // --- Move ourselves (unless we're typing in the chat box) ---
    let dx = 0;
    let dy = 0;
    if (!this.ui.isTyping()) {
      dx = (this.cursors.right.isDown || this.wasd.D.isDown ? 1 : 0) - (this.cursors.left.isDown || this.wasd.A.isDown ? 1 : 0);
      dy = (this.cursors.down.isDown || this.wasd.S.isDown ? 1 : 0) - (this.cursors.up.isDown || this.wasd.W.isDown ? 1 : 0);
    }
    const velocity = new Phaser.Math.Vector2(dx, dy).normalize().scale(SPEED); // normalize so diagonal isn't faster

    // Corner sliding: walking straight into a wall with a doorway partly in front
    // of you nudges you sideways into the doorway, so you don't have to line up perfectly.
    if (dx === 0 && dy !== 0) velocity.x = this.slideTowardGap(me.sprite.x, me.sprite.y, dy, "vertical");
    if (dy === 0 && dx !== 0) velocity.y = this.slideTowardGap(me.sprite.y, me.sprite.x, dx, "horizontal");

    me.sprite.setVelocity(velocity.x, velocity.y);

    // --- Tell the server, but not every frame (that would be 60 messages/sec) ---
    const x = Math.round(me.sprite.x);
    const y = Math.round(me.sprite.y);
    const moved = x !== this.lastSent.x || y !== this.lastSent.y;
    if (moved && time - this.lastSent.time >= SEND_INTERVAL) {
      this.socket.emit("move", { x, y });
      this.lastSent = { x, y, time };
    }

    // --- Smoothly glide other players toward their latest known position ---
    // We only get updates ~20x/sec, so snapping would look jittery. Interpolation fixes that.
    for (const player of Object.values(this.players)) {
      if (player !== me) {
        player.sprite.x = Phaser.Math.Linear(player.sprite.x, player.targetX, 0.25);
        player.sprite.y = Phaser.Math.Linear(player.sprite.y, player.targetY, 0.25);
      }
      this.positionTag(player);
    }

    this.updateZoneLabel();
  }

  // ---------- Helpers ----------

  // Can you stand on this tile? (inside the map and not a wall/desk/plant)
  isWalkable(col, row) {
    const ch = OFFICE_MAP[row]?.[col];
    return ch !== undefined && !SOLID_TILES.includes(TILE_INDEX[ch]);
  }

  // Corner sliding. Works for both directions:
  //   vertical   → side = x, along = y, returns a sideways x-velocity
  //   horizontal → side = y, along = x, returns a sideways y-velocity
  // "dir" is -1 or +1: which way along we're walking.
  slideTowardGap(side, along, dir, axis) {
    // The row (or column) of tiles just ahead of us
    const ahead = Math.floor((along + dir * (HITBOX_RADIUS + 2)) / TILE);
    // The two tiles our body overlaps sideways (left/right edge, or top/bottom edge)
    const a = Math.floor((side - HITBOX_RADIUS) / TILE);
    const b = Math.floor((side + HITBOX_RADIUS) / TILE);
    if (a === b) return 0; // we fit entirely within one tile column: nothing to fix

    const free = (n) => (axis === "vertical" ? this.isWalkable(n, ahead) : this.isWalkable(ahead, n));
    let target = null;
    if (free(a) && !free(b)) target = a * TILE + TILE / 2; // the gap is on the left/top side
    if (free(b) && !free(a)) target = b * TILE + TILE / 2; // the gap is on the right/bottom side
    if (target === null) return 0;                         // both free (open floor) or both blocked (wall)

    // Slide toward the middle of the gap; slow down as we arrive so we don't overshoot
    return Phaser.Math.Clamp((target - side) * 12, -SPEED, SPEED);
  }
  // Top-bar label: where am I? In a private room, also how many people are in it.
  updateZoneLabel() {
    const { x, y } = this.me.sprite;
    let text = ZONE_NAMES[tileCharAt(x, y)] || "Open Office";

    const room = privateRoomAt(x, y);
    if (room) {
      const here = Object.values(this.players).filter(
        (p) => p === this.me || privateRoomAt(p.targetX, p.targetY) === room
      ).length;
      text = `🔒 ${text} · ${here} here`;
    }

    if (text !== this.currentZone) {
      this.currentZone = text;
      document.getElementById("zone-label").textContent = text;
    }
  }

  updateOnlineCount() {
    const count = Object.keys(this.players).length;
    document.getElementById("online-count").textContent = `${count} online`;
  }

  // Draw simple tiles and the avatar in code, so we need no image files yet.
  // (Later: swap in a real pixel-art tileset from Kenney.nl or itch.io.)
  makeTextures() {
    const g = this.make.graphics({ x: 0, y: 0, add: false });
    const tile = (i, fn) => fn(i * TILE);

    // 0: floor
    tile(0, (x) => {
      g.fillStyle(0xe8dcc4).fillRect(x, 0, TILE, TILE);
      g.lineStyle(1, 0xd6c7aa).strokeRect(x + 0.5, 0.5, TILE - 1, TILE - 1);
    });
    // 1: wall
    tile(1, (x) => {
      g.fillStyle(0x3d405b).fillRect(x, 0, TILE, TILE);
      g.fillStyle(0x4a4e6d).fillRect(x, 0, TILE, 6);
    });
    // 2: desk (on floor) with a monitor
    tile(2, (x) => {
      g.fillStyle(0xe8dcc4).fillRect(x, 0, TILE, TILE);
      g.fillStyle(0x8d6e63).fillRect(x + 2, 6, TILE - 4, TILE - 10);
      g.fillStyle(0x263238).fillRect(x + 10, 9, 12, 8);
    });
    // 3: meeting room floor
    tile(3, (x) => {
      g.fillStyle(0xb9d6e8).fillRect(x, 0, TILE, TILE);
      g.lineStyle(1, 0xa5c6da).strokeRect(x + 0.5, 0.5, TILE - 1, TILE - 1);
    });
    // 4: plant (on rug)
    tile(4, (x) => {
      g.fillStyle(0xcdb9e6).fillRect(x, 0, TILE, TILE);
      g.fillStyle(0x795548).fillRect(x + 11, 20, 10, 9);
      g.fillStyle(0x2e7d32).fillCircle(x + 16, 14, 10);
    });
    // 5: lounge rug
    tile(5, (x) => {
      g.fillStyle(0xcdb9e6).fillRect(x, 0, TILE, TILE);
    });
    // 6: huddle room floor
    tile(6, (x) => {
      g.fillStyle(0xc8e6c9).fillRect(x, 0, TILE, TILE);
      g.lineStyle(1, 0xb2d8b4).strokeRect(x + 0.5, 0.5, TILE - 1, TILE - 1);
    });
    g.generateTexture("tiles", TILE * 7, TILE);
    g.clear();

    // Avatar: white circle with an outline — tinted per player
    g.fillStyle(0xffffff).fillCircle(14, 14, 12);
    g.lineStyle(2, 0x000000, 0.35).strokeCircle(14, 14, 12);
    g.generateTexture("avatar", 28, 28);
    g.destroy();
  }
}

// ---------- Start: wait for a name, then launch the game ----------
document.getElementById("join-form").addEventListener("submit", (e) => {
  e.preventDefault();
  playerName = document.getElementById("name-input").value.trim();
  if (!playerName) return;

  document.getElementById("join-screen").classList.add("hidden");
  document.getElementById("hud").classList.remove("hidden");

  // Saved on window so you can inspect it in the browser console (and tests can too)
  window.game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: "game",
    backgroundColor: "#1d1f2b",
    pixelArt: true,
    scale: { mode: Phaser.Scale.RESIZE, width: "100%", height: "100%" },
    physics: { default: "arcade", arcade: { debug: false } },
    scene: OfficeScene,
  });
});
