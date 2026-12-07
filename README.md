# Virtual Office

A small browser-based virtual office for teams of 20–30 people. Everyone gets an avatar on a 2D office map, walks around in real time, chats, and shows a status. Proximity video and audio, where you hear and see people only when you're near them, is coming next.

> **Status:** Step 2 of 8 done. Multiplayer movement, chat and status work. See the [Roadmap](#roadmap).

## Features

- Walk around a shared office with arrow keys or WASD; walls and desks block you
- See everyone else move live, with name labels
- Text chat: press **Enter** to type, **Escape** to cancel. Messages also pop up as a speech bubble over the sender's head
- Status: Available 🟢 / Busy 🔴 / Away 🟡, shown as a dot next to each name
- Late joiners see the last 50 chat messages and everyone's current status
- The top bar shows which room you're in and how many people are online

---

## Tech stack

| Layer | Technology | Why |
|---|---|---|
| Server | **Node.js** + **Express** | Serves the game files to the browser |
| Real-time communication | **Socket.io** (WebSockets) | Keeps an open connection to every player so position updates arrive instantly |
| Game / rendering | **Phaser 3** | 2D game framework: tilemaps, sprites, physics, collisions, camera |
| Map | Text-based map (`public/map.js`); a **Tiled** map will replace it later | Easy to read and edit |
| Audio / video (planned) | **WebRTC** (built into browsers) | Direct peer-to-peer calls between nearby players |

Everything is JavaScript, on both the server and the browser.

---

## Architecture

```mermaid
flowchart LR
    subgraph Browser_A["Browser (Player A)"]
        PA[Phaser game + chat UI<br/>game.js, ui.js, map.js]
    end
    subgraph Browser_B["Browser (Player B)"]
        PB[Phaser game + chat UI<br/>game.js, ui.js, map.js]
    end
    subgraph Server["Node.js server (server.js)"]
        EX[Express<br/>serves HTML/JS files]
        IO[Socket.io<br/>players, chat history,<br/>broadcasting]
    end

    PA -- "HTTP: load page" --> EX
    PB -- "HTTP: load page" --> EX
    PA <-- "WebSocket: join / move / chat / status" --> IO
    PB <-- "WebSocket: join / move / chat / status" --> IO
```

### How it works

1. **Loading the page:** the browser requests `http://localhost:3000`. **Express** sends back `index.html`, which loads Phaser, the Socket.io client, `map.js` and `game.js`.
2. **Joining:** the player types a name. The browser opens a **WebSocket** connection with Socket.io and sends a `join` event. The server adds the player to its `players` list, sends the new player everyone's positions (`init`), and tells everyone else that someone arrived (`playerJoined`).
3. **Moving:** Phaser reads the keyboard and moves the avatar. Walls and desks block movement. Up to 20 times a second, the browser sends a `move` event with its new position, and the server passes it on to all other players (`playerMoved`).
4. **Chatting:** pressing Enter focuses the chat box (and pauses movement, so typing "w" doesn't walk you upward). Sending emits a `chat` event. The server cleans the text, stores it in a short history, and sends it to **everyone**, including the sender, so all screens show the same messages in the same order.
5. **Status:** picking Busy/Away emits `setStatus`. The server checks it's a known value, saves it, and broadcasts `playerStatus` so every screen recolours that person's dot.
6. **Showing other players smoothly:** updates arrive about every 50 ms, but the screen redraws about 60 times a second. Instead of jumping other avatars to each new position, the game **interpolates**: it glides them a little closer to their target position every frame.
7. **Leaving:** when a tab closes, Socket.io fires `disconnect`. The server removes the player and broadcasts `playerLeft`.

### Server is the source of truth

The server holds the single official list of who is online and where they are. Browsers only *display* that list. This matters for:
- **Late joiners**, who get the full current state the moment they connect
- **Reconnects**, where a player who drops and reconnects is re-synced automatically
- **Validation**, since the server ignores malformed messages (and will later reject impossible moves)

### Socket.io events

| Event | Direction | Data | Meaning |
|---|---|---|---|
| `join` | client → server | `name` | "I'm here, this is my name" |
| `init` | server → new client | `{ selfId, players, chatHistory }` | Your id, everyone online, and recent chat |
| `playerJoined` | server → others | `{ id, name, x, y, color, status }` | Someone new arrived |
| `move` | client → server | `{ x, y }` | My new position |
| `playerMoved` | server → others | `{ id, x, y }` | Someone else moved |
| `chat` | client → server | `text` | Send a chat message |
| `chat` | server → all | `{ id, name, color, text, time }` | A chat message (to everyone, sender included) |
| `chatError` | server → sender | `text` | Your message was rejected (e.g. sending too fast) |
| `setStatus` | client → server | `"available"`, `"busy"` or `"away"` | Change my status |
| `playerStatus` | server → all | `{ id, status }` | Someone's status changed |
| `playerLeft` | server → all | `id` | Someone disconnected |

---

## Project structure

```
ashproj/
├── server.js          # Node server: Express (files) + Socket.io (real-time)
├── package.json       # Project info + dependencies + "npm start" script
└── public/            # Everything the browser loads
    ├── index.html     # Page: join screen, HUD, loads the scripts
    ├── style.css      # Styling for join screen and HUD
    ├── map.js         # Office layout as text (# wall, D desk, m meeting room…)
    ├── ui.js          # Chat panel + status picker (plain HTML, outside the game)
    └── game.js        # Phaser game: map, movement, networking, avatars, bubbles
```

---

## Running locally

Requirements: [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install     # download dependencies (express, socket.io, phaser)
npm start       # start the server
```

Open **http://localhost:3000** in two or more browser tabs, join with different names, and walk around with arrow keys or WASD.

---

## Design decisions

- **Throttled updates (20/sec, not 60/sec):** sending every frame would triple network traffic for no visible gain. Interpolation hides the gap.
- **Only send when moving:** a player standing still sends nothing.
- **Phaser served from `node_modules`:** no dependency on an outside CDN, so it works offline.
- **Graphics drawn in code:** tiles and avatars are generated at startup, so step 1 needs no image files. A real pixel-art tileset will replace them.
- **Chat safety (XSS):** messages are inserted with `textContent`, never `innerHTML`, so a message like `<img src=x onerror=...>` shows up as text instead of running as code in everyone's browser.
- **Server-side validation:** the server trims messages, caps them at 300 characters, and only accepts the three known statuses. It never trusts the browser.
- **Rate limiting:** at most one message every 500 ms per person. Rejected messages trigger a "slow down" notice instead of disappearing silently.
- **Bounded chat history:** only the last 50 messages are kept in memory, so memory use can't grow forever.
- **Keyboard sharing:** Phaser normally captures keys like W/A/S/D and space. That's turned off, and movement pauses while the chat box or status picker has focus.
- **Reconnects:** after a dropped connection, the client re-joins, keeps its position, reloads chat history without duplicates, and re-sends its status.
- **Zones read from the map:** the HUD shows "Meeting Room" or "Lounge" based on the tile under you. The same logic will decide who can hear whom.

---

## Roadmap

- [x] **Step 1:** Node server, office map, multiplayer movement with collisions
- [x] **Step 2:** Text chat + player status (available / busy / away)
- [ ] **Step 3:** Proximity video/audio with WebRTC (connect when near, hang up when far)
- [ ] **Step 4:** Meeting-room zones: everyone in the room hears each other
- [ ] **Step 5:** Screen sharing
- [ ] **Step 6:** Real pixel-art map made in Tiled + walking animations
- [ ] **Step 7:** One unique feature (e.g. focus-mode desks)
- [ ] **Step 8:** Deploy, load-test with 30 bot players, record metrics

---

## Changelog

### Step 2: chat and status
- `server.js`: new `chat` and `setStatus` events; message cleaning (trim, 300-char cap), anti-spam (500 ms gap) with a `chatError` notice, last-50 chat history sent on join, status validation
- `ui.js` (new): chat panel, Enter/Escape to open and close chat, status picker, XSS-safe message rendering
- `game.js`: all avatars (yours and others) now live in one `players` list; status dot next to each name; speech bubbles for 4 seconds; movement pauses while typing; join/leave notices in chat
- `index.html` / `style.css`: chat panel, status dropdown, empty favicon (removes a 404 error)

### Step 1: multiplayer movement
- Set up the Node.js project with Express, Socket.io and Phaser
- `server.js`: serves files, tracks players, relays `join` / `move` / `disconnect`
- `map.js`: 30×20 office with open desks, a meeting room and a lounge
- `game.js`: tilemap, keyboard movement, wall/desk collisions, camera follow, name labels, interpolation for other players, zone label in the HUD, automatic re-join after reconnect
- `index.html` / `style.css`: join screen and HUD (current zone + online count)
