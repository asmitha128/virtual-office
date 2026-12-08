# Virtual Office

A small browser-based virtual office for teams of 20–30 people. Everyone gets an avatar on a 2D office map and walks around in real time. **Walk up to someone and a video call starts automatically; walk away and it ends**, just like stopping by a colleague's desk.

> **Status:** Step 5 of 8 done. Movement, group and private chat, status, proximity video/audio, private meeting rooms (via a LiveKit media server) and screen sharing work. See the [Roadmap](#roadmap).

## Features

- Walk around a shared office with arrow keys or WASD; walls and desks block you
- **Proximity video & audio:** within ~4 tiles of someone, you see and hear them; the closer you are, the louder they are; move ~5 tiles away and the call ends
- **Private rooms for big meetings:** everyone inside the Meeting Room (or the Huddle Room) is in one call, however far apart they stand. Room calls run through a **LiveKit media server**, so large meetings don't overload anyone's laptop. Whoever is talking gets a green outline, and tiles shrink as more people join. Walls give privacy: nobody outside can hear in, even standing right by the wall. The top bar shows e.g. **🔒 Meeting Room · 3 here**
- **Screen sharing:** 🖥️ shares your screen with everyone you're in a call with, nearby people or your whole meeting room. Shared screens appear in a large panel; click for fullscreen. People who walk up (or into the room) while you're sharing see it straight away
- Mic and camera on/off buttons; people without a camera can still see and hear others
- Busy people get no calls
- See everyone else move live, with name labels
- Text chat: press **Enter** to type, **Escape** to cancel. Messages also pop up as a speech bubble over the sender's head
- Status: Available 🟢 / Busy 🔴 / Away 🟡, shown as a dot next to each name
- **Private messages:** click someone's avatar (or their name in chat) → **💬 Message**. Each private chat gets its own tab with an unread count
- Late joiners see the last 50 group-chat messages and everyone's current status
- The top bar shows which room you're in and how many people are online

---

## Tech stack

| Layer | Technology | Why |
|---|---|---|
| Server | **Node.js** + **Express** | Serves the game files to the browser |
| Real-time communication | **Socket.io** (WebSockets) | Keeps an open connection to every player so position updates arrive instantly |
| Game / rendering | **Phaser 3** | 2D game framework: tilemaps, sprites, physics, collisions, camera |
| Map | Text-based map (`public/map.js`); a **Tiled** map will replace it later | Easy to read and edit |
| Audio / video (open space) | **WebRTC** peer-to-peer (built into browsers) | Small walk-up conversations; video goes browser-to-browser, no server cost |
| Audio / video (meeting rooms) | **LiveKit** (open-source SFU media server) + `livekit-client` / `livekit-server-sdk` | Large meetings: each person uploads once, the media server forwards to everyone |

Everything is JavaScript, on both the server and the browser.

---

## Architecture

```mermaid
flowchart LR
    subgraph Browser_A["Browser (Player A)"]
        PA[Phaser game + chat UI + video<br/>game.js, ui.js, video.js, map.js]
    end
    subgraph Browser_B["Browser (Player B)"]
        PB[Phaser game + chat UI + video<br/>game.js, ui.js, video.js, map.js]
    end
    subgraph Server["Node.js server (server.js)"]
        EX[Express<br/>serves HTML/JS files]
        IO[Socket.io<br/>players, chat history,<br/>broadcasting, room passes]
    end
    LK[(LiveKit media server<br/>meeting-room calls)]

    PA -- "HTTP: load page" --> EX
    PB -- "HTTP: load page" --> EX
    PA <-- "WebSocket: join / move / chat / status / signal" --> IO
    PB <-- "WebSocket: join / move / chat / status / signal" --> IO
    PA <-. "WebRTC: video + audio (peer-to-peer, open space)" .-> PB
    PA <-. "WebRTC via SFU (inside rooms)" .-> LK
    PB <-. "WebRTC via SFU (inside rooms)" .-> LK
```

### How it works

1. **Loading the page:** the browser requests `http://localhost:3000`. **Express** sends back `index.html`, which loads Phaser, the Socket.io client, `map.js` and `game.js`.
2. **Joining:** the player types a name. The browser opens a **WebSocket** connection with Socket.io and sends a `join` event. The server adds the player to its `players` list, sends the new player everyone's positions (`init`), and tells everyone else that someone arrived (`playerJoined`).
3. **Moving:** Phaser reads the keyboard and moves the avatar. Walls and desks block movement. Up to 20 times a second, the browser sends a `move` event with its new position, and the server passes it on to all other players (`playerMoved`).
4. **Chatting:** pressing Enter focuses the chat box (and pauses movement, so typing "w" doesn't walk you upward). Sending emits a `chat` event. The server cleans the text, stores it in a short history, and sends it to **everyone**, including the sender, so all screens show the same messages in the same order.
5. **Private messages:** clicking an avatar opens a small menu; **Message** opens a tab for that person. Sending emits `dm` with the recipient's id. The server delivers it **only** to that person and back to the sender, and doesn't store it. The receiver's browser opens a tab automatically and shows an unread badge.
6. **Status:** picking Busy/Away emits `setStatus`. The server checks it's a known value, saves it, and broadcasts `playerStatus` so every screen recolours that person's dot.
7. **Proximity video:** see [How proximity video works](#how-proximity-video-works) below.
8. **Showing other players smoothly:** updates arrive about every 50 ms, but the screen redraws about 60 times a second. Instead of jumping other avatars to each new position, the game **interpolates**: it glides them a little closer to their target position every frame.
9. **Leaving:** when a tab closes, Socket.io fires `disconnect`. The server removes the player and broadcasts `playerLeft`.

### Server is the source of truth

The server holds the single official list of who is online and where they are. Browsers only *display* that list. This matters for:
- **Late joiners**, who get the full current state the moment they connect
- **Reconnects**, where a player who drops and reconnects is re-synced automatically
- **Validation**, since the server ignores malformed messages (and will later reject impossible moves)

### Two kinds of calls: peer-to-peer and SFU

| | Open space (walk up to someone) | Private rooms (Meeting / Huddle Room) |
|---|---|---|
| Technology | Peer-to-peer WebRTC (`video.js`) | LiveKit SFU (`meeting.js`) |
| Typical size | 2–5 people | Up to 20+ people |
| Your upload | One copy of your video **per person** | **One** copy, whatever the size |
| Server cost | None (video never touches a server) | A media server forwards the video |

**Why both?** Peer-to-peer is free and fast for small groups, but each person uploads their video once per participant. In a 20-person meeting that's 19 uploads per laptop, which is too much. An **SFU** (Selective Forwarding Unit) receives each person's video **once** and forwards it to everyone else. It also sends smaller versions to small tiles (*simulcast* + *adaptive stream*). So each case uses the tool that fits it.

**Joining a room call:**

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Our server
    participant L as LiveKit
    Note over B: Player walks into the Meeting Room
    B->>S: move (latest position)
    B->>S: roomToken("m")
    S->>S: Is this player really in room "m"? (server's own copy of their position)
    S-->>B: signed access token, valid for room "m" only, 10 minutes
    B->>L: connect(token)
    L->>L: Check the token's signature
    B->>L: publish camera + mic (once)
    L-->>B: everyone else's audio/video
    Note over B: Player walks out → disconnect, keep the camera on for open-space calls
```

The **access token** is a signed pass (a JWT) made with a secret only our server knows. The browser can't make or change one, so nobody can join a room's call without actually walking into the room.

### How screen sharing works

Your screen goes to **everyone you're currently in a call with**, using the same two paths as video:

- **In a room (LiveKit):** the screen is published as an extra track with source *ScreenShare*; LiveKit forwards it to everyone in the room. Walking into a room while sharing publishes it there automatically.
- **In open space (peer-to-peer):** adding a new track to a running call would normally require **renegotiating** the call (a new offer/answer). If both people did that at the same moment, the negotiations would collide. Instead, every call is created with **three fixed slots**, always in the same order:

  | Slot | Carries |
  |---|---|
  | 0 | Microphone |
  | 1 | Camera |
  | 2 | **Screen** (empty until someone shares) |

  Sharing just puts the screen into slot 2 with `replaceTrack()`, so no renegotiation is needed. A small `screen` signal message tells the other side to show or hide the panel. The receiver knows which incoming track is which from its slot number. An empty slot (no camera, not sharing) simply sends nothing.

**Who can share:** only someone who's in a call, meaning next to someone in open space, or inside a meeting room (even before others arrive, to get set up). Otherwise the button is disabled with a hint. If you're sharing and end up in no call at all (everyone walked away, or you walked off alone), sharing **stops automatically after 5 seconds**, with a note in chat. The grace period covers the moment when walking from a hallway chat into a meeting room briefly leaves you between calls. (Even without the button rule, a screen could only ever reach people you're in a call with, because it travels inside those calls.)

Sharing also stops when you click **Stop sharing** or Chrome's own "Stop sharing" bar. The screen track is marked `contentHint = "detail"`, so the encoder keeps text sharp rather than motion smooth.

### How proximity video works

**WebRTC** lets two browsers send video and audio **directly to each other**. Our server never touches the video, which keeps it cheap to run. But before two browsers can talk directly, they need to swap a few setup messages, and they can only do that through the server. This exchange is called **signaling**.

```mermaid
sequenceDiagram
    participant A as Asha's browser
    participant S as Server
    participant R as Ravi's browser
    Note over A,R: Asha and Ravi walk within ~4 tiles of each other
    A->>S: signal: offer ("here's what video/audio I can send")
    S->>R: signal: offer (from Asha)
    R->>S: signal: answer ("OK, here's mine")
    S->>A: signal: answer (from Ravi)
    A-)R: signal: candidates (possible network routes, via server)
    R-)A: signal: candidates (via server)
    A<<->>R: Video + audio flow directly, peer-to-peer
    Note over A,R: Ravi walks ~5 tiles away
    R->>S: signal: hangup
    S->>A: signal: hangup
```

- **Who should I be in a call with?** Every 200 ms each browser checks every other player:

  | Where are we? | Rule |
  |---|---|
  | Both in the **same private room** | One shared LiveKit call, at any distance |
  | One inside a private room, the other outside (or in a different room) | **No call**, even if they're right next to each other through the wall |
  | Both in open space (open office, lounge) | Closer than **120 px** (~4 tiles) → call. Further than **170 px** (~5 tiles) → hang up |

  In open space, the gap between the two numbers (*hysteresis*) stops calls flickering on and off when someone stands right at the edge. Which room a position belongs to comes straight from the map letters (`m` = Meeting Room, `h` = Huddle Room), via `privateRoomAt(x, y)` in `map.js`.
- **Who calls whom:** if both browsers started a call at the same moment, the two calls would collide. Rule: the player whose id sorts first makes the call; the other answers. Both browsers apply the same rule, so they always agree.
- **Volume by distance:** full volume within 60 px, fading to 20% at the edge, so a conversation across the room sounds further away.
- **Busy:** nobody starts or accepts a call with a busy person. Switching to busy ends your current calls.
- **Limit:** at most 6 peer-to-peer calls per person in open space. Rooms have no such limit, because they use LiveKit. In peer-to-peer, each browser uploads its video once *per call*, so large groups need a media server (see [Known limitations](#known-limitations)).
- **No camera?** The browser asks to receive only, so you can still see and hear others.
- **Background tabs:** browsers pause games in hidden tabs, so the proximity check runs on a normal timer instead of the game loop. You still get connected when someone walks up to you while the office tab is in the background.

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
| `dm` | client → server | `{ to, text }` | Private message to one player |
| `dm` | server → recipient + sender | `{ from, fromName, to, toName, color, text, time }` | A private message (only these two receive it) |
| `chatError` | server → sender | `text` | Your message was rejected (sending too fast, or the person left) |
| `setStatus` | client → server | `"available"`, `"busy"` or `"away"` | Change my status |
| `playerStatus` | server → all | `{ id, status }` | Someone's status changed |
| `roomToken` | client → server (with reply) | `"m"` or `"h"` → `{ url, token, roomName }` or `{ error }` | Ask for a LiveKit pass for the room you're standing in |
| `signal` | client → server | `{ to, data }` | WebRTC message for one player (`data.type`: `offer`, `answer`, `candidate`, `screen` or `hangup`) |
| `signal` | server → one client | `{ from, data }` | The same message, delivered to that player only |
| `playerLeft` | server → all | `id` | Someone disconnected |

---

## Project structure

```
ashproj/
├── server.js          # Node server: Express (files) + Socket.io (real-time)
├── package.json       # Project info, dependencies, and the start/dev/test scripts
├── tests/             # Automated end-to-end tests (npm test)
│   ├── helpers.js     # Starts servers, opens browsers, controls test players
│   └── *.test.js      # movement, chat, video, rooms, screen
└── public/            # Everything the browser loads
    ├── index.html     # Page: join screen, HUD, loads the scripts
    ├── style.css      # Styling for join screen and HUD
    ├── map.js         # Office layout as text (# wall, D desk, m/h private rooms…) + room helpers
    ├── ui.js          # Chat panel (group + private tabs), status picker, avatar menu
    ├── video.js       # Camera/mic, peer-to-peer calls in open space, video tiles
    ├── meeting.js     # Room calls through LiveKit (join/leave as you walk in/out)
    └── game.js        # Phaser game: map, movement, networking, avatars, bubbles
```

---

## Running locally

Requirements: [Node.js](https://nodejs.org) 18 or newer, and [LiveKit server](https://docs.livekit.io/home/self-hosting/local/) for meeting rooms (`brew install livekit` on macOS).

```bash
livekit-server --dev   # terminal 1: media server for meeting rooms (port 7880)
```

```bash
npm install     # terminal 2: download dependencies
npm start       # start the server
# or, while developing:
npm run dev     # same, but restarts automatically whenever you save a file
```

Run the automated tests with `npm test` (see [Testing](#testing)).

Open **http://localhost:3000** in two or more browser tabs, join with different names, and walk around with arrow keys or WASD. Allow camera and microphone access when asked, then walk two avatars next to each other to start a video call.

### Configuration

| Environment variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port for the office server |
| `LIVEKIT_URL` | `ws://localhost:7880` | Where browsers reach LiveKit |
| `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | `devkey` / `secret` | Must match LiveKit. The defaults only work with `livekit-server --dev`; use real values when deployed and never commit them |
| `LIVEKIT_ROOM_PREFIX` | `office` | Prefix for LiveKit room names, so two copies of the office (e.g. tests and real use) can share one LiveKit server |

> Tip: with two tabs on one laptop you'll hear echo. Mute one tab's mic, or test with a friend on another laptop on the same Wi-Fi (open `http://<your-laptop-ip>:3000`; browsers only allow the camera on `localhost` or HTTPS, so on another laptop the camera works only after deployment).

---

## Testing

The project has **48 automated end-to-end tests**. They open real Chrome browsers (one per simulated person, each with a fake camera and microphone), move avatars around, and check what every person sees and hears.

```bash
npm test
```

| Test file | What it checks |
|---|---|
| `tests/movement.test.js` | Players see each other move; walls; walking through every door off-centre (corner sliding); leaving |
| `tests/chat.test.js` | Group chat and bubbles; typing doesn't move you; XSS-safe rendering; anti-spam; history and statuses for late joiners; private messages reach only the recipient |
| `tests/video.test.js` | Peer-to-peer calls start when near and end when far; volume by distance; busy; people without a camera; leaving |
| `tests/rooms.test.js` | Room passes refused outside the room; one LiveKit call per room at any distance; wall privacy; separate rooms; switching between LiveKit and P2P; busy |
| `tests/screen.test.js` | Sharing only when in a call; reaches exactly the people in the call; late joiners; Chrome's stop bar; auto-stop when alone; sharing in rooms via LiveKit |

How the tests are built:
- **No interference:** each test file starts its own office server on a random free port, with its own LiveKit room names, so tests never touch a running office.
- **LiveKit:** tests use a running LiveKit server if there is one, otherwise start a temporary one. If LiveKit isn't installed, the room tests are **skipped** with a message saying why.
- **No fixed waits:** tests wait *until* something is true (e.g. "Asha is connected to Ravi", up to 10 s) instead of sleeping a fixed time, so they're fast and don't fail randomly on a slow machine.
- Built with Node's built-in test runner (`node:test`) and `puppeteer-core`, which drives the installed Google Chrome (set `CHROME_PATH` if it's somewhere unusual).

## Design decisions

- **Throttled updates (20/sec, not 60/sec):** sending every frame would triple network traffic for no visible gain. Interpolation hides the gap.
- **Only send when moving:** a player standing still sends nothing.
- **Phaser served from `node_modules`:** no dependency on an outside CDN, so it works offline.
- **Graphics drawn in code:** tiles and avatars are generated at startup, so step 1 needs no image files. A real pixel-art tileset will replace them.
- **Chat safety (XSS):** messages are inserted with `textContent`, never `innerHTML`, so a message like `<img src=x onerror=...>` shows up as text instead of running as code in everyone's browser.
- **Server-side validation:** the server trims messages, caps them at 300 characters, and only accepts the three known statuses. It never trusts the browser.
- **Private means private:** private messages go only to the two people involved, are never stored on the server, and never appear as a speech bubble (bubbles are visible to everyone nearby).
- **One set of rules for all chat:** group and private messages pass through the same server function (`cleanMessage`) for trimming, the length cap and rate limiting, so the two can't drift apart.
- **Rate limiting:** at most one message every 500 ms per person. Rejected messages trigger a "slow down" notice instead of disappearing silently.
- **Bounded chat history:** only the last 50 messages are kept in memory, so memory use can't grow forever.
- **Keyboard sharing:** Phaser normally captures keys like W/A/S/D and space. That's turned off, and movement pauses while the chat box or status picker has focus.
- **Reconnects:** after a dropped connection, the client re-joins, keeps its position, reloads chat history without duplicates, and re-sends its status.
- **Spread-out spawn points:** new players appear at a random spot in the corridor, not all on one tile, so joining doesn't instantly put everyone in one big call.
- **Crash-proof signal relay:** the server checks every `signal` message's shape before using it, because a single bad message could otherwise crash the server for everyone.
- **Ordered WebRTC steps:** messages for one call are processed strictly one after another (a promise queue), so a network-route message can never be applied before the offer it belongs to.
- **Corner sliding:** doors are one tile (32 px) wide and the avatar's hitbox is 22 px, so walking straight through needs near-perfect alignment. When you walk into a wall and a doorway is partly in front of you, the game slides you sideways into it, as many classic 2D games do. On open floor and against solid walls it does nothing.
- **Zones read from the map:** the HUD shows "Meeting Room" or "Lounge" based on the tile under you. The same logic will decide who can hear whom.

---

## Roadmap

- [x] **Step 1:** Node server, office map, multiplayer movement with collisions
- [x] **Step 2:** Text chat + player status (available / busy / away)
- [x] **Step 3:** Proximity video/audio with WebRTC (connect when near, hang up when far)
- [x] **Extra:** Private messages (click an avatar → Message)
- [x] **Step 4:** Private rooms: everyone in the room hears each other; walls give privacy
- [x] **Step 5:** Screen sharing (peer-to-peer and in rooms)
- [ ] **Step 6:** Real pixel-art map made in Tiled + walking animations
- [ ] **Step 7:** One unique feature (e.g. focus-mode desks)
- [ ] **Step 8:** Deploy, load-test with 30 bot players, record metrics

---

## Known limitations

- **No TURN server yet.** Calls use a free public STUN server to find each browser's address. That works on home and most mobile networks, but strict office or university firewalls can block direct connections. A TURN server (which relays video when a direct route is impossible) will be added at deployment.
- **Meeting size verified so far: 10 people.** A 10-person meeting (all 10 simulated on one laptop) connected fully in 4 seconds with no errors, each person uploading ~0.11 Mbps. A 20-person run on the same laptop failed because the single test laptop ran out of CPU decoding 380 video streams at once; in real use each laptop handles only its own 19 incoming streams. A proper 20+ test, with simulated users on a cloud machine, is planned for deployment.
- **Open-space groups are capped at 6 calls per person** (peer-to-peer). Bigger crowds should use a room.
- **Private messages aren't saved.** Refreshing the page or reconnecting clears your private chats (group chat keeps its last 50 messages).
- **Room calls need the LiveKit server running.** If it isn't, the chat shows "Couldn't reach the meeting media server" and retries every 5 seconds.
- **Camera needs HTTPS** on anything other than `localhost`, which deployment will provide.

## Changelog

### Automated tests
- `tests/`: 48 end-to-end tests across movement, chat, peer-to-peer video, LiveKit rooms and screen sharing, using `node:test` and `puppeteer-core`; `npm test` runs them all (about 1.5 minutes)
- `server.js`: prints the actual port it's listening on, so tests can use `PORT=0` (any free port)

### Step 5: screen sharing
- `video.js`: Share/Stop button; screen capture with `getDisplayMedia`; peer-to-peer calls now always have three fixed slots (mic, camera, screen) so sharing never renegotiates a call; `screen` signal to show/hide; anyone you start a call with while sharing gets your screen; shared-screen panel with click-for-fullscreen; "no camera" icon now depends on whether video frames actually arrive
- `meeting.js`: publishes/unpublishes the screen in room calls (also when walking in while sharing); shows other people's shared screens
- `index.html` / `style.css`: Share button, shared-screen panel
- Tested with 4 browsers: open space, late joiner, Chrome's stop bar, sharing into and inside a room, cancelling the picker, plus a person with no camera
- Sharing rules: the button only works when you're in a call (nearby person or meeting room); sharing auto-stops 5 seconds after you're in no call, with a chat notice

### Meeting rooms through LiveKit (20-person meetings)
- `meeting.js` (new): joins the room's LiveKit call when you walk in and leaves when you walk out (one join/leave at a time, always ending in the right room); publishes camera + mic with simulcast; adaptive stream and dynacast to save bandwidth; green outline on whoever is speaking; clear notice and retry if LiveKit is unreachable
- `server.js`: `roomToken` request that checks the player is really in that room (using the server's copy of their position) before issuing a 10-minute LiveKit token for that room only; LiveKit settings from environment variables; serves the LiveKit browser library
- `map.js`: also loaded by the server, so browser and server use the same room boundaries
- `video.js`: peer-to-peer only when both people are in open space; rooms hand over to `meeting.js`; leaving a room keeps the camera running
- `style.css`: video grid wraps into rows and shrinks tiles as more people join
- Tested: 4-person scenario (rooms, walls, security, busy, switching between P2P and SFU) and a 10-person meeting; see Known limitations for the 20-person result

### Fix: getting stuck at doors
- `game.js`: corner sliding (`slideTowardGap`), which nudges you into a doorway when you're up to ~20 px off-centre, in all four directions; hitbox size is now one shared constant

### Step 4: private meeting rooms
- `map.js`: new Huddle Room in the lounge (`h`); `PRIVATE_ROOMS` list; helpers `tileCharAt` and `privateRoomAt`; room sign positions
- `video.js`: call rules now depend on rooms: same private room → call at any distance and full volume; inside vs outside → no call; open space → distance as before
- `game.js`: huddle-room floor tile, room name signs on the floor, top-bar label shows the room and headcount (with a warning above 7 people)

### Private messages
- `server.js`: new `dm` event delivered only to the recipient and sender; shared `cleanMessage` function for group and private chat; clear error if the person has left
- `ui.js`: rewritten around conversations. "Everyone" tab plus one tab per private chat, unread badges, close (×) buttons; menu when clicking an avatar; click a name in chat to message that person
- `game.js`: other players' avatars are clickable (hand cursor); handles incoming `dm`; tells open private chats when someone leaves
- `index.html` / `style.css`: chat tabs, avatar menu

### Step 3: proximity video and audio
- `video.js` (new): camera/mic access with fallbacks (camera+mic → mic only → receive only), WebRTC calls started and ended by distance, volume by distance, mic/camera toggles, video tiles, max 6 calls, busy players excluded
- `server.js`: `signal` relay that forwards WebRTC setup messages to one player, with input checks; random spawn points
- `game.js`: tracks each player's status for video, asks for camera before joining, runs the proximity check on a timer that keeps working in background tabs, ends calls when players leave or reconnect
- `index.html` / `style.css`: video strip, mic/camera buttons, "no camera" placeholder
- Fix: player colours could repeat after someone left; each new player now gets the first unused colour
- `npm run dev`: restarts the server automatically when a file changes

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
