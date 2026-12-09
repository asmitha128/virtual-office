// game.js — the Phaser game: draws the office, moves you around, and shows everyone else.
const TILE = 32;
const SPEED = 160;          // pixels per second
const HITBOX_RADIUS = 11;   // our avatar's collision circle (22px wide; doors are 32px)
const SEND_INTERVAL = 50;   // send our position at most every 50ms (20 times a second)
const BUBBLE_TIME = 4000;   // chat bubbles disappear after 4 seconds
const PROXIMITY_CHECK_INTERVAL = 200; // check who's nearby 5 times a second (every frame is overkill)
const WALK_FRAME_MS = 130;  // how long each walking frame shows
const WALK_CYCLE = [1, 0, 2, 0]; // step, stand, other step, stand
const ARRIVE_DISTANCE = 48; // "Walk over" stops this close to the person (well inside call range)
const MIN_ZOOM = 0.6, MAX_ZOOM = 1.5; // how far the camera may zoom out / in to fit the building
const REPLAN_MS = 700;      // "Walk over" re-plans the route this often (the person may be moving)
const SIT_DELAY_MS = 300;   // stand still on a chair/sofa this long and you sit down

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
  // preload() runs before create(): Phaser downloads these files and waits for them
  preload() {
    this.load.tilemapTiledJSON("office", "assets/office.tmj");
    this.load.image("office-tiles", "assets/office-tiles.png");
  }

  create() {
    this.makeTextures();

    // map.js reads the same file to know where rooms and walls are
    loadOfficeMap(this.cache.tilemap.get("office").data);

    // Draw the Tiled map: every tile layer, 2x bigger (16px art → 32px tiles)
    this.map = this.make.tilemap({ key: "office" });
    const tilesets = [this.map.addTilesetImage("office-tiles", "office-tiles")];
    this.solidLayers = [];
    for (const name of ["Floor", "Rugs", "Walls", "Furniture", "Decor", "Above"]) {
      const layer = this.map.createLayer(name, tilesets, 0, 0).setScale(MAP_SCALE);
      // Tree tops and tall plants: drawn over people (depth 4–5), under name labels (10+)
      if (name === "Above") layer.setDepth(6);
      if (name === "Walls" || name === "Furniture") {
        // Every tile on these layers blocks you, except "walkable" ones (chairs)
        layer.setCollisionByExclusion([-1]);
        layer.forEachTile((t) => t.properties.walkable && t.setCollision(false));
        this.solidLayers.push(layer);
      }
    }

    // Room name signs on the floor, near the top of each room
    for (const zone of OFFICE.zones.filter((z) => z.id !== "office" && z.id !== "garden")) {
      this.add
        .text(zone.x + zone.width / 2, zone.y + 6, zone.name.toUpperCase(), {
          fontSize: "10px",
          fontFamily: "system-ui, sans-serif",
          fontStyle: "bold",
          color: "#ffffff",
          backgroundColor: "#00000055",
          padding: { x: 4, y: 1 },
        })
        .setOrigin(0.5, 0)
        .setDepth(1);
    }

    // The edges of the world (the map is drawn 2x, so its real size is 2x the Tiled size).
    // You can walk around the garden, but not off the map.
    const worldWidth = this.map.widthInPixels * MAP_SCALE;
    const worldHeight = this.map.heightInPixels * MAP_SCALE;
    this.physics.world.setBounds(0, 0, worldWidth, worldHeight);

    // Camera: stay inside the map, and zoom so the whole building fits on screen.
    // Worked out again whenever the window (or the sidebar) changes size.
    this.cameras.main.setBounds(0, 0, worldWidth, worldHeight);
    this.fitCamera();
    this.scale.on("resize", () => this.fitCamera());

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
    this.schedule = initSchedule(this.socket, this); // scheduled meetings (schedule.js)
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
      this.socket.emit("join", { name: playerName, look: chosenLook() });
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

    // Someone waved at us: a notification with a shortcut to walk over to them
    this.socket.on("waved", ({ from, name }) => {
      this.ui.toast(`👋 ${name} waved at you`, { action: "Walk over", onAction: () => this.walkTo(from) });
    });

    // A little emoji that pops up above someone's head (e.g. when they wave)
    this.socket.on("emote", ({ id, emoji }) => this.showEmote(id, emoji));

    this.socket.on("playerStatus", ({ id, status }) => {
      const player = this.players[id];
      if (!player) return;
      player.status = status; // video.js reads this: nobody calls busy people
      player.dot.setFillStyle(STATUS_COLORS[status]);
      this.ui.refreshPeople();
    });
  }

  // ---------- Adding / removing avatars ----------
  addPlayer(p, isMe) {
    if (this.players[p.id]) return;

    // Each player has two parts:
    //  - "sprite": an invisible round body. Its position is THE position (sent to the server, used
    //    for distances and rooms). Ours has physics, so walls and desks stop it.
    //  - "char": the pixel-art person you see, standing on that body and drawn 2x.
    const sprite = isMe ? this.physics.add.sprite(p.x, p.y, "avatar") : this.add.sprite(p.x, p.y, "avatar");
    sprite.setVisible(false);

    const look = validLook(p.look);
    const char = this.add.sprite(p.x, p.y, this.avatarTexture(look), "down-0").setScale(MAP_SCALE).setOrigin(0.5, 1);

    // Name tag: a rounded dark pill with a status dot and the name
    const label = this.add
      .text(0, 0, isMe ? `${p.name} (you)` : p.name, {
        fontSize: "11px",
        fontFamily: "system-ui, sans-serif",
        fontStyle: "600",
        color: "#ffffff",
        padding: { left: 16, right: 7, top: 3, bottom: 3 }, // room on the left for the dot
        resolution: 2, // sharper text when the camera is zoomed in
      })
      .setOrigin(0.5, 1)
      .setDepth(10.1);
    const labelBg = this.add.graphics().setDepth(10);
    labelBg.fillStyle(isMe ? 0x3d4ad9 : 0x1f2330, 0.82);
    labelBg.fillRoundedRect(-label.width / 2, -label.height, label.width, label.height, label.height / 2);

    // Small coloured dot inside the tag = status
    const dot = this.add.circle(0, 0, 3.5, STATUS_COLORS[p.status] ?? STATUS_COLORS.available).setDepth(10.2);

    const player = {
      id: p.id, name: p.name, status: p.status ?? "available", color: p.color,
      sprite, char, look, dir: "down", walkTime: 0,
      label, labelBg, dot, bubble: null, targetX: p.x, targetY: p.y,
    };

    // Click someone else's character → menu with "Message"
    if (!isMe) {
      char.setInteractive({ useHandCursor: true });
      char.on("pointerdown", (pointer) => this.ui.openPlayerMenu(this.players[p.id], pointer.event));
    }

    if (isMe) {
      // Round hitbox, centred in the 28px avatar image
      sprite.body.setCircle(HITBOX_RADIUS, 14 - HITBOX_RADIUS, 14 - HITBOX_RADIUS);
      sprite.setCollideWorldBounds(true);
      player.collider = this.physics.add.collider(sprite, this.solidLayers); // can't walk through walls/desks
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
    player.char.destroy();
    player.label.destroy();
    player.labelBg.destroy();
    player.dot.destroy();
    delete this.players[id];
  }

  // The sprite sheet for a look, made once and then reused by everyone with that look.
  // Frames are named "down-0", "left-2", ... (direction-frame).
  avatarTexture(look) {
    const key = "avatar-" + lookKey(look);
    if (!this.textures.exists(key)) {
      const texture = this.textures.addCanvas(key, makeAvatarSheet(look));
      const { W, H, DIRS, FRAMES } = AVATAR;
      DIRS.forEach((dir, row) => {
        for (let f = 0; f < FRAMES; f++) texture.add(`${dir}-${f}`, 0, f * W, row * H, W, H);
      });
    }
    return key;
  }

  // Face the way you're going, and step through the walking frames while moving.
  // Standing still in the middle of a seat = sitting, facing the way the seat faces.
  animate(player, dx, dy, moving, delta) {
    const sitDir = moving ? null : this.seatUnder(player);
    if (sitDir) {
      player.dir = sitDir;
      player.walkTime = 0;
      player.char.setFrame(`${sitDir}-${AVATAR.SIT}`);
      return;
    }
    if (dx !== 0 || dy !== 0) {
      player.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
    }
    player.walkTime = moving ? player.walkTime + delta : 0;
    const frame = moving ? WALK_CYCLE[Math.floor(player.walkTime / WALK_FRAME_MS) % WALK_CYCLE.length] : 0;
    player.char.setFrame(`${player.dir}-${frame}`);
  }

  // Is this player sitting? Yes if they're in the middle (±3px) of a seat tile.
  // Returns the way the seat faces ("down", "left", ...) or null.
  // Everyone works this out from positions alone, so sitting needs no extra network messages.
  seatUnder(player) {
    const { x, y } = player.sprite;
    const col = Math.floor(x / TILE), row = Math.floor(y / TILE);
    const dir = seatAt(col, row); // from map.js
    if (!dir) return null;
    const centred = Math.abs(x - (col + 0.5) * TILE) <= 3 && Math.abs(y - (row + 0.5) * TILE) <= 3;
    return centred ? dir : null;
  }

  // We've stood still on a seat for a moment: slide into the middle of it (which makes us sit)
  settleIntoSeat(delta) {
    const me = this.me;
    me.stillTime = (me.stillTime || 0) + delta;
    const { x, y } = me.sprite;
    const col = Math.floor(x / TILE), row = Math.floor(y / TILE);
    if (me.stillTime < SIT_DELAY_MS || !seatAt(col, row)) return;
    const cx = (col + 0.5) * TILE, cy = (row + 0.5) * TILE;
    if (x === cx && y === cy) return; // already sitting
    const close = Math.abs(cx - x) < 0.5 && Math.abs(cy - y) < 0.5;
    const nx = close ? cx : Phaser.Math.Linear(x, cx, 0.3);
    const ny = close ? cy : Phaser.Math.Linear(y, cy, 0.3);
    me.sprite.body.reset(nx, ny);
  }

  // Keep the character, name, dot and chat bubble on the body
  positionTag(player) {
    const { sprite, char, label, labelBg, dot, bubble } = player;
    // The body is a circle around the feet; the character stands on it
    char.setPosition(sprite.x, sprite.y + 12);
    // Further down the screen = drawn in front, so people overlap correctly
    char.setDepth(4 + sprite.y / 10000);
    label.setPosition(sprite.x, sprite.y - 38);
    labelBg.setPosition(label.x, label.y);
    dot.setPosition(label.x - label.width / 2 + 9, label.y - label.height / 2);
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
  update(time, delta) {
    const me = this.me;
    if (!me) return;

    // --- Move ourselves (unless we're typing in the chat box) ---
    let dx = 0;
    let dy = 0;
    if (!this.ui.isTyping()) {
      dx = (this.cursors.right.isDown || this.wasd.D.isDown ? 1 : 0) - (this.cursors.left.isDown || this.wasd.A.isDown ? 1 : 0);
      dy = (this.cursors.down.isDown || this.wasd.S.isDown ? 1 : 0) - (this.cursors.up.isDown || this.wasd.W.isDown ? 1 : 0);
    }
    // Pressing any movement key takes back control from "Walk over"
    if ((dx !== 0 || dy !== 0) && this.autoWalk) this.stopWalking();
    // "Walk over": the autopilot steers instead of the keys
    if (this.autoWalk) [dx, dy] = this.autoWalkStep(time, delta);

    const velocity = new Phaser.Math.Vector2(dx, dy).normalize().scale(SPEED); // normalize so diagonal isn't faster

    // Corner sliding: walking straight into a wall with a doorway partly in front
    // of you nudges you sideways into the doorway, so you don't have to line up perfectly.
    if (!this.autoWalk) {
      if (dx === 0 && dy !== 0) velocity.x = this.slideTowardGap(me.sprite.x, me.sprite.y, dy, "vertical");
      if (dy === 0 && dx !== 0) velocity.y = this.slideTowardGap(me.sprite.y, me.sprite.x, dx, "horizontal");
    }

    me.sprite.setVelocity(velocity.x, velocity.y);
    if (dx === 0 && dy === 0) this.settleIntoSeat(delta);
    else me.stillTime = 0;

    // Walking animation: face the keys you press; step only if you actually moved
    // (walking into a wall = facing it, standing still)
    const movedSinceLastFrame = Math.abs(me.sprite.x - (me.lastX ?? me.sprite.x)) + Math.abs(me.sprite.y - (me.lastY ?? me.sprite.y)) > 0.5;
    this.animate(me, dx, dy, (dx !== 0 || dy !== 0) && movedSinceLastFrame, delta);
    me.lastX = me.sprite.x;
    me.lastY = me.sprite.y;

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
        const dx = player.targetX - player.sprite.x;
        const dy = player.targetY - player.sprite.y;
        const moving = Math.abs(dx) + Math.abs(dy) > 1;
        player.sprite.x = Phaser.Math.Linear(player.sprite.x, player.targetX, 0.25);
        player.sprite.y = Phaser.Math.Linear(player.sprite.y, player.targetY, 0.25);
        this.animate(player, moving ? dx : 0, moving ? dy : 0, moving, delta);
      }
      this.positionTag(player);
    }

    this.updateZoneLabel();
  }

  // ---------- "Walk over" autopilot ----------
  // Walk to another player by yourself: find a route around walls and desks (A*, in map.js),
  // follow it tile by tile, re-plan now and then (they might move), stop right next to them.
  walkTo(id) {
    const target = this.players[id];
    if (!target || id === this.selfId) return;
    this.autoWalk = { id, path: [], plannedAt: -Infinity };
  }

  // Walk to a tile (e.g. a free chair) instead of a person. "name" is for the "can't get there" message.
  walkToTile(col, row, name) {
    this.autoWalk = { tile: [col, row], name, path: [], plannedAt: -Infinity };
  }

  // Go to a room and sit on the nearest free chair in it (used by "Join" on a meeting)
  goToRoom(roomId) {
    const me = this.me;
    if (!me) return;
    if (zoneAt(me.sprite.x, me.sprite.y)?.id === roomId && this.seatUnder(me)) return; // already seated there
    const tileOf = (p) => `${Math.floor(p.targetX / TILE)},${Math.floor(p.targetY / TILE)}`;
    const taken = new Set(Object.values(this.players).filter((p) => p !== me).map(tileOf));
    const free = seatsIn(roomId).filter(([c, r]) => !taken.has(`${c},${r}`));
    const dist = ([c, r]) => Math.hypot((c + 0.5) * TILE - me.sprite.x, (r + 0.5) * TILE - me.sprite.y);
    free.sort((a, b) => dist(a) - dist(b));
    const seat = free[0];
    const roomName = ZONE_NAMES[roomId] || "the room";
    if (!seat) {
      this.ui.toast(`No free seats in ${roomName}`);
      return;
    }
    this.walkToTile(seat[0], seat[1], roomName);
  }

  // Zoom so the building (OFFICE.view) fits in the game area, a little cut off at most.
  // Never closer than 1.5x (too zoomed in to see much), never further than 0.6x (too small to see people).
  fitCamera() {
    const cam = this.cameras.main;
    const v = OFFICE.view;
    const fit = Math.min(cam.width / v.width, cam.height / v.height);
    cam.setZoom(Phaser.Math.Clamp(fit, MIN_ZOOM, MAX_ZOOM));
  }

  // "Leave" in a meeting: walk out of the room to the nearest spot clear of it.
  // Search outwards from where we stand (breadth-first: nearest tiles first) for a walkable
  // tile at least 4 tiles away from the room, so we end up past the doorway, not in it.
  leaveRoom() {
    const me = this.me;
    const zone = me && zoneAt(me.sprite.x, me.sprite.y);
    if (!zone?.private) return;
    const c0 = zone.x / TILE, c1 = (zone.x + zone.width) / TILE - 1;
    const r0 = zone.y / TILE, r1 = (zone.y + zone.height) / TILE - 1;
    const awayFromRoom = (c, r) => Math.max(c0 - c, c - c1, r0 - r, r - r1) >= 4;

    const start = [Math.floor(me.sprite.x / TILE), Math.floor(me.sprite.y / TILE)];
    const seen = new Set([start.join()]);
    const queue = [start];
    while (queue.length && seen.size < 4000) {
      const [c, r] = queue.shift();
      if (awayFromRoom(c, r)) {
        this.walkToTile(c, r, "the door");
        return;
      }
      for (const [dc, dr] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
        const next = [c + dc, r + dr];
        if (!seen.has(next.join()) && isWalkableTile(...next)) {
          seen.add(next.join());
          queue.push(next);
        }
      }
    }
    this.ui.toast("Can't find the way out");
  }

  stopWalking() {
    this.autoWalk = null;
  }

  // Returns the direction to walk this frame, as [dx, dy] (or [0, 0] when done)
  autoWalkStep(time, delta) {
    const me = this.me.sprite;
    const walk = this.autoWalk;
    // How far we move in one frame. On a slow or busy computer frames come less often, so each
    // step is bigger; "close enough" must be at least one step, or we'd overshoot back and forth.
    const reach = Math.max(4, (SPEED * delta) / 1000);
    const tileOf = (v) => Math.floor(v / TILE);

    // Where are we going? A person (who may move) or a fixed tile
    let goalX, goalY, goalName;
    if (walk.tile) {
      goalX = (walk.tile[0] + 0.5) * TILE;
      goalY = (walk.tile[1] + 0.5) * TILE;
      goalName = walk.name;
    } else {
      const target = this.players[walk.id];
      if (!target) {
        this.stopWalking();
        return [0, 0];
      }
      goalX = target.targetX;
      goalY = target.targetY;
      goalName = target.name;
    }
    const toX = goalX - me.x, toY = goalY - me.y;

    // Arrived? At a person: stop next to them and turn to face them. At a tile: stop once we're
    // standing on it (if it's a seat, settleIntoSeat() then slides us to its middle and sits us down).
    const onGoalTile = walk.tile && tileOf(me.x) === walk.tile[0] && tileOf(me.y) === walk.tile[1];
    if (walk.tile ? onGoalTile || Math.hypot(toX, toY) < reach : Math.hypot(toX, toY) <= ARRIVE_DISTANCE) {
      this.stopWalking();
      if (!walk.tile) this.me.dir = Math.abs(toX) > Math.abs(toY) ? (toX < 0 ? "left" : "right") : toY < 0 ? "up" : "down";
      return [0, 0];
    }

    // (Re-)plan the route from the tile we're on to the goal's tile
    if (time - walk.plannedAt > REPLAN_MS || walk.path.length === 0) {
      const path = findPath(tileOf(me.x), tileOf(me.y), tileOf(goalX), tileOf(goalY));
      walk.plannedAt = time;
      if (!path) {
        this.stopWalking();
        this.ui.toast(`Can't find a way to ${goalName}`);
        return [0, 0];
      }
      walk.path = path;
    }

    // Head for the middle of the next tile on the route; once there, aim for the one after
    let [col, row] = walk.path[0];
    let wx = col * TILE + TILE / 2, wy = row * TILE + TILE / 2;
    if (Math.hypot(wx - me.x, wy - me.y) < reach) {
      walk.path.shift();
      if (walk.path.length === 0) return [Math.sign(toX), Math.sign(toY)];
      [col, row] = walk.path[0];
      wx = col * TILE + TILE / 2;
      wy = row * TILE + TILE / 2;
    }
    const dx = wx - me.x, dy = wy - me.y;
    // Small differences count as 0, so we walk straight instead of wobbling
    return [Math.abs(dx) > reach / 2 ? Math.sign(dx) : 0, Math.abs(dy) > reach / 2 ? Math.sign(dy) : 0];
  }

  // An emoji above someone's head that floats up and fades away
  showEmote(id, emoji) {
    const player = this.players[id];
    if (!player) return;
    const { x, y } = player.sprite;
    const text = this.add.text(x, y - 56, emoji, { fontSize: "26px" }).setOrigin(0.5).setDepth(13);
    this.tweens.add({ targets: text, y: y - 90, alpha: 0, duration: 2000, ease: "Sine.easeOut", onComplete: () => text.destroy() });
  }

  // ---------- Helpers ----------

  // Can you stand on this tile? (inside the map and not a wall/desk/plant)
  isWalkable(col, row) {
    return isWalkableTile(col, row); // from map.js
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
    let text = zoneAt(x, y)?.name || "Doorway";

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
    this.ui.refreshPeople();
  }

  // The invisible round body every player has (see addPlayer)
  makeTextures() {
    const g = this.make.graphics({ x: 0, y: 0, add: false });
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
  document.getElementById("controls").classList.remove("hidden");
  document.getElementById("sidebar").classList.remove("hidden");
  document.body.classList.add("in-office"); // makes room for the sidebar (see style.css)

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
