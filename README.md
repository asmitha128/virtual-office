# Virtual Office

A small browser-based virtual office for teams of 20–30 people. Everyone gets an avatar on a 2D office map and walks around in real time. **Walk up to someone and a video call starts automatically; walk away and it ends**, just like stopping by a colleague's desk.

> **Status:** Step 5 of 8 done. Movement, group and private chat, status, proximity video/audio, private meeting rooms (via a LiveKit media server) and screen sharing work. See the [Roadmap](#roadmap).

## Features

- A bright **pixel-art office** with original art drawn for this project, compact enough to **fit on one laptop screen** (the camera zooms to fit the building whatever your window size). Along the top, four private meeting rooms side by side: the **Meeting Room** (20-seat table) and **Sky**, **Orchid** and **Pebble** (12 seats each). Below them a corridor, a **work area** with 20 desk seats in four groups, a kitchen corner, an open area by the front entrance, and a **lounge** (sofas, ping-pong), with a **garden** around the building (trees, pond, benches) you can walk out into
- Walk around with arrow keys or WASD; walls and furniture block you, but you can sit on chairs, sofas and benches; tree tops and tall plants are drawn in front of you when you walk behind them
- **Proximity video & audio:** within ~4 tiles of someone, you see and hear them; the closer you are, the louder they are; move ~5 tiles away and the call ends
- **Four private meeting rooms, usable at the same time:** different teams can meet at once, each room is its own separate call. Everyone inside a room is in one call, however far apart they stand. Room calls run through a **LiveKit media server**, so large meetings don't overload anyone's laptop. Whoever is talking gets a green outline, and tiles shrink as more people join. Walls give privacy: nobody outside can hear in, even standing right by the wall. The top bar shows e.g. **🔒 Meeting Room · 3 here**
- **Screen sharing:** 🖥️ shares your screen with everyone you're in a call with, nearby people or your whole meeting room. Shared screens appear in a large panel; click for fullscreen. People who walk up (or into the room) while you're sharing see it straight away
- **Meeting view (Google Meet style):** in a meeting room, the map gives way to a dark full-screen view: a header with the meeting's title, room, number of people and the time, and everyone's camera in a grid, as big as fits. When someone shares their screen it takes the main area and people move into a column beside it. **🗺️ Show map** switches back to the office (you stay in the call); **Leave** walks you out of the room
- Mic and camera on/off buttons. Everyone you're in a call with sees a muted-mic badge on your tile, and your character's face instead of a black picture when your camera is off. People without a camera can still see and hear others
- Busy people get no calls
- **Pixel-art characters:** pick your look on the join screen (5 skin tones, 6 hair colours, 3 hairstyles, 8 shirt colours, or 🎲 random) with a live walking preview. Characters face the way they walk and animate while moving, for you and for everyone watching. Your look and name are remembered for next time
- See everyone else move live, with name labels
- Text chat (in the sidebar): press **Enter** to type, **Escape** to cancel. Messages also pop up as a speech bubble over the sender's head
- Status: Available 🟢 / Busy 🔴 / Away 🟡, shown as a dot next to each name
- **Private messages:** click someone's avatar (or their name in chat) → **💬 Message**. Each private chat gets its own tab with an unread count
- **Wave 👋:** click someone → **👋 Wave**. They get a notification ("Asha waved at you") with a **Walk over** button, and everyone nearby sees a 👋 float up above your head
- **Sit down 🪑:** stop on a chair, sofa, stool or bench and your character sits, facing the desk or table (stools work out which way their table is). Everyone sees you sitting; walk away to stand up
- **Scheduled meetings 📅:** in the **Meetings** panel, schedule a meeting (title, time, length, room, and either everyone or chosen people). Everyone sees the office calendar. When it starts, invited people get a pop-up with a chime and a **Join** button, which walks you into the meeting room and sits you on a free chair. People who arrive late still get the pop-up. Nobody can double-book a room, and only the organiser can cancel
- **Walk over 🚶:** click someone (on the map or in the People list) → **🚶 Walk over**, and your character walks to them by itself, finding its way around walls, desks and through doors, and stops next to them, facing them. Press any movement key to take back control
- Late joiners see the last 50 group-chat messages and everyone's current status
- **Sidebar** (slim; click the open panel's icon to hide it and give the office the whole screen): a **People** panel (who's online, their status and which room they're in, search, click someone to message them, and an **Invite** button that copies the office link) and a **Chat** panel. A red number on the chat icon counts unread messages while the chat is closed. The panel can be hidden to give the office the whole screen
- **Control bar** at the bottom: status, mic, camera and screen sharing in one place; short notifications pop up just above it
- The top bar shows which room you're in

---

## Tech stack

| Layer | Technology | Why |
|---|---|---|
| Server | **Node.js** + **Express** | Serves the game files to the browser |
| Real-time communication | **Socket.io** (WebSockets) | Keeps an open connection to every player so position updates arrive instantly |
| Game / rendering | **Phaser 3** | 2D game framework: tilemaps, sprites, physics, collisions, camera |
| Map | **Tiled** map file (`public/assets/office.tmj`) + pixel art generated by code (`tools/draw-tiles.js`) | Industry-standard map format; Phaser loads it directly, and the server reads the same file |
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
2. **Joining:** the player picks a look and types a name. The browser opens a **WebSocket** connection with Socket.io and sends a `join` event with both. The server adds the player to its `players` list, sends the new player everyone's positions (`init`), and tells everyone else that someone arrived (`playerJoined`).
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

| | Open space (walk up to someone) | Private room (Meeting Room) |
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

  In open space, the gap between the two numbers (*hysteresis*) stops calls flickering on and off when someone stands right at the edge. Which room a position belongs to comes from the map's **Zones** layer (rectangles marked `private`), via `privateRoomAt(x, y)` in `map.js`.
- **Who calls whom:** if both browsers started a call at the same moment, the two calls would collide. Rule: the player whose id sorts first makes the call; the other answers. Both browsers apply the same rule, so they always agree.
- **Volume by distance:** full volume within 60 px, fading to 20% at the edge, so a conversation across the room sounds further away.
- **Busy:** nobody starts or accepts a call with a busy person. Switching to busy ends your current calls.
- **Limit:** at most 6 peer-to-peer calls per person in open space. Rooms have no such limit, because they use LiveKit. In peer-to-peer, each browser uploads its video once *per call*, so large groups need a media server (see [Known limitations](#known-limitations)).
- **No camera?** The browser asks to receive only, so you can still see and hear others.
- **Background tabs:** browsers pause games in hidden tabs, so the proximity check runs on a normal timer instead of the game loop. You still get connected when someone walks up to you while the office tab is in the background.

### Socket.io events

| Event | Direction | Data | Meaning |
|---|---|---|---|
| `wave` | client → server | `id` | Wave at that player (at most once every 2 s) |
| `scheduleMeeting` | client → server (with reply) | `{ title, start, duration, room, invite }` → `{ meeting }` or `{ error, clash? }` | Book a room. `start` is milliseconds since 1970 (UTC), `duration` in minutes, `invite` a list of names (empty = everyone) |
| `cancelMeeting` | client → server (with reply) | `id` → `{ ok }` | Cancel a meeting (organiser only) |
| `meetings` | server → all | `[meeting, ...]` | The whole office calendar, sent on join and on every change |
| `meetingStarting` | server → invited players | `meeting` | It's time: show the pop-up with a Join button |
| `waved` | server → that player | `{ from, name }` | Someone waved at you |
| `emote` | server → all | `{ id, emoji }` | Show an emoji (👋) above that player's head |
| `join` | client → server | `{ name, look }` | "I'm here, this is my name and what I look like" (the server checks the look) |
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
| `signal` | client → server | `{ to, data }` | WebRTC message for one player (`data.type`: `offer`, `answer`, `candidate`, `screen`, `media` (mic/camera on or off) or `hangup`) |
| `signal` | server → one client | `{ from, data }` | The same message, delivered to that player only |
| `playerLeft` | server → all | `id` | Someone disconnected |

---

## Project structure

```
ashproj/
├── server.js          # Node server: Express (files) + Socket.io (real-time)
├── scheduler.js       # Scheduled meetings: checks, room bookings, a timer per meeting
├── package.json       # Project info, dependencies, and the start/dev/test scripts
├── tools/
│   ├── draw-tiles.js  # Draws all the art (floors, walls, furniture, garden) → office-tiles.png
│   └── build-map.js   # Generates office.tmj from a room plan (auto-picks wall tiles)
├── tests/             # Automated end-to-end tests (npm test)
│   ├── helpers.js     # Starts servers, opens browsers, controls test players
│   └── *.test.js      # movement, avatar, chat, sidebar, video, rooms, screen
└── public/            # Everything the browser loads
    ├── index.html     # Page: join screen, HUD, loads the scripts
    ├── style.css      # Styling: join screen, sidebar, HUD, video tiles
    ├── assets/
    │   ├── office.tmj        # The office map (Tiled format): tile layers + Zones/Spawn rectangles
    │   ├── office-tiles.png  # All the art, as one sheet of 16×16 tiles
    │   └── office-tiles.json # Where each object (sofa, tree, desk…) is in the sheet
    ├── map.js         # Reads office.tmj: zoneAt, privateRoomAt, isWalkableTile, randomSpawn, findPath (route finding)
    ├── avatar.js      # Draws the characters in code (4 directions × 3 frames); also checks looks on the server
    ├── join.js        # Join screen: pick your look, walking preview, remembered in localStorage
    ├── ui.js          # Sidebar (People list, invite, Chat with group + private tabs), person card (Message / Wave / Walk over), notifications
    ├── schedule.js    # Meetings panel: schedule form, calendar list, the "meeting starting" pop-up
    ├── video.js       # Camera/mic, peer-to-peer calls in open space, video tiles
    ├── meeting.js     # Room calls through LiveKit (join/leave as you walk in/out)
    ├── meetview.js    # The Google-Meet-style view for room calls (gallery / presenting layouts)
    └── game.js        # Phaser game: map, movement, "Walk over" autopilot, networking, avatars, bubbles, emotes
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

The project has **80 automated tests**. They open real Chrome browsers (one per simulated person, each with a fake camera and microphone), move avatars around, and check what every person sees and hears.

```bash
npm test
```

| Test file | What it checks |
|---|---|
| `tests/movement.test.js` | Players see each other move; walls; walking through every door off-centre (corner sliding); leaving |
| `tests/chat.test.js` | Group chat and bubbles; typing doesn't move you; XSS-safe rendering; anti-spam; history and statuses for late joiners; private messages reach only the recipient |
| `tests/video.test.js` | Peer-to-peer calls start when near and end when far; volume by distance; busy; people without a camera; leaving |
| `tests/rooms.test.js` | Room passes refused outside the room; one LiveKit call per room at any distance; wall privacy; separate rooms; two meetings at once in different rooms stay separate; switching between LiveKit and P2P; busy |
| `tests/screen.test.js` | Sharing only when in a call; reaches exactly the people in the call; late joiners; Chrome's stop bar; auto-stop when alone; sharing in rooms via LiveKit |
| `tests/sidebar.test.js` | People list with status and room; search; click a name to message; unread badge; invite link |
| `tests/avatar.test.js` | Your chosen look is what others see; walking frames; facing walls; sitting on chairs and armchairs; look remembered; server rejects bad looks |
| `tests/meetview.test.js` | Mute badges and faces in nearby calls and in rooms; the meeting view opens in a room with equal, big tiles; presenting layout when someone shares; Show map keeps you in the call; Leave walks you out and closes the view |
| `tests/meetings.test.js` | Scheduling through the form; the server's checks (past times, missing title, double bookings of a room, the same time in another room is fine, organiser-only cancel); the pop-up at the start time; Join walks you to a chair; invite lists; late joiners |
| `tests/interactions.test.js` | Route finder (stays on walkable tiles, never cuts corners); seats and which way they face; the four meeting rooms and that every chair can be reached; waving (notification, 👋, no spamming); Walk over through a door; a movement key cancels it; the Walk over button on a wave notification |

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
- [x] **Extra:** automated end-to-end tests (`npm test`)
- [ ] **Pending:** GitHub Actions: run `npm test` automatically on every push
- [x] **Step 6a:** Pixel-art office in Tiled format, with original art drawn in code
- [x] **Step 6b:** Walking characters + choose your look (skin, hair, hairstyle, shirt)
- [x] **Extra:** Wave at people, "Walk over" autopilot, bottom control bar, notifications
- [x] **Extra:** Sitting on chairs, scheduled meetings with a Join pop-up, slimmer sidebar
- [x] **Extra:** Google-Meet-style meeting view, mute badges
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
- **Scheduled meetings live in the server's memory.** Restarting the server forgets them, and people are invited by name (there are no accounts yet). A database and logins would fix both.

## Changelog

### Compact layout that fits on one screen, upright laptops
- **Fits on one screen:** the camera used a fixed zoom (1.5×), so on a laptop you only saw part of the office and it scrolled as you walked. Now `fitCamera()` in `game.js` picks the zoom that fits the whole building in the game area, and works it out again when the window or the sidebar changes size (Phaser's `resize` event). It stays between 0.6× and 1.5×, so people never get too small to see. The map marks the building's outline with a **View** rectangle (a new object layer, read by `map.js`), so a bit of garden may be cut off but the building isn't
- **New, more compact layout** (`tools/build-map.js`, map 46×32, was 62×38): the four meeting rooms sit side by side along the top, each with a doorway onto a corridor. Below the corridor, from left to right: desks, kitchen, an open area by the entrance, and the lounge. The garden around it is a thin strip. Seat counts are the same as before (20 + 12 + 12 + 12 in the rooms, 20 desks)
- **Laptops seen from behind** (`tools/draw-tiles.js`): the lid used to be drawn flat, so it looked like the laptop was lying on the desk. Now we see the back of the lid standing upright, with a logo, a hinge and a shadow, hiding the keyboard behind it
- Tests: positions updated for the new layout (same 80 tests)

### More meeting rooms: several meetings at the same time
- `tools/build-map.js`: the building is wider (map 62×38, was 46×38). Behind the old east wall (now with a doorway) there's a corridor and an **east wing** with three new private rooms, one above the other: **Sky Room** (blue carpet), **Orchid Room** (purple), **Pebble Room** (grey). Each has a 12-seat table, a TV and its own doorway onto the corridor. The garden was extended around it
- Nothing else needed changing: every part of the app reads the list of rooms from the map (zones marked `private: true`). So each room automatically gets its own LiveKit call (`office-sky`, `office-orchid`...), appears in the schedule form's "Where" list, shows its name in the meeting view header, and works with Join. A room can only be booked once at a time, but different rooms can have meetings at the same time
- **Fix (`game.js`, Walk over / Join):** on a slow or busy computer the game draws fewer frames per second, so each frame moves you further (16 px instead of 3). The autopilot needed to get within 4 px of a chair to count as "arrived", so it could overshoot back and forth forever next to the chair. Now arriving means standing on the chair's tile (the existing seat code then slides you to the middle and sits you down), and "close enough" is never smaller than one frame's step
- Tests: the four rooms and their reachable chairs; same time in another room can be booked; two meetings at once stay separate calls; `eventually()` now prints its debugging details as JSON; 80 tests in total

### Meeting view (Google Meet style)
- `meetview.js` (new): when your meeting-room call connects (`meeting.js` tells it), it puts classes on `<body>` (`in-meeting`, `meeting-view`, `presenting`, `meeting-minimised`) and `style.css` turns the usual tile strip into a full-screen grid over a dark backdrop. No second set of video elements: the same tiles and shared screens are just laid out differently
- **Gallery layout:** for N people it tries every number of columns and keeps the one with the biggest tiles that still fit (4:3, like our cameras). The tiles have a fixed size and wrap, so a shorter last row is centred. It's recalculated when people come and go, someone starts or stops sharing, or the window or sidebar changes size (`MutationObserver`, `ResizeObserver`)
- **Presenting layout:** a shared screen fills the main area; people go into a 220 px column on the right
- **Header:** meeting title (from the calendar, if a scheduled meeting is on in that room), room, number of people, clock. **Show map** / **Meeting view** toggles the view, **Leave** (`leaveRoom` in `game.js`) searches outwards from where you stand for the nearest floor at least 4 tiles clear of the room and walks you there
- **Mute badges and faces:** pressing mic/camera now tells the others. In rooms, LiveKit's own mute signal (`publication.mute()`), which everyone receives as `TrackMuted`/`TrackUnmuted`. In nearby calls, a new `media` signal message. Tiles show a muted-mic badge, and the person's pixel-art face in a circle when their camera is off (instead of a black picture or the old 🎧)
- Cameras now capture 640×480 (was 320×240) so big tiles stay sharp. Peer-to-peer calls still send half size at most 300 kbps (`limitCamera`), so open-space calls cost the same as before; in rooms LiveKit's simulcast sends each viewer the size their tile needs
- `ui.js`: `faceUrl(look)`, the face picture, shared by the People list and the video tiles
- Tests: new `meetview.test.js` (7 tests); 78 tests in total

### Sitting, scheduled meetings, slimmer sidebar
- **Sitting** (`avatar.js`, `map.js`, `game.js`, `tools/`): characters got a 4th frame, sitting (body lower, lap and feet drawn). In the tile art, chairs, sofas, armchairs, stools and benches now say which way you face when sitting on them (`seat`), and `build-map.js` copies that into the Tiled map as a tile property. `map.js` reads it: `seatAt(col, row)` and `seatsIn(room)`; stools are `auto` and face the table next to them. In the game, if you stand still on a seat for 0.3 s you slide into the middle of it; anyone standing still in the middle of a seat is drawn sitting. Every browser works this out from positions alone, so sitting needs **no new network messages**
- **Scheduled meetings** (`scheduler.js`, `server.js`, `schedule.js`): the server keeps the calendar and sets a timer for each meeting, so everyone gets the pop-up at the same moment whatever their own clock says. It checks every booking (title, not in the past, at most a week ahead, a known length and room, no overlapping meeting in the same room). Times are sent as plain numbers (milliseconds since 1970, UTC) and shown in each person's own time zone. The pop-up's **Join** uses the Walk over autopilot to reach the nearest free chair in the room (`goToRoom` in `game.js`), and the character sits down on arrival. Meetings are kept in memory, so a server restart forgets them (see Known limitations)
- **Sidebar** (`style.css`, `index.html`, `ui.js`): 60 px narrower (rail 52 px, panel 236 px), a one-line invite row, a Meetings icon (with a green dot while one of your meetings is on), and clicking the icon of the open panel hides the panel
- `ui.js`: "am I typing?" now covers every text box and dropdown (chat, search, the meeting form), so typing a meeting title doesn't walk you around
- Tests: new `meetings.test.js` (5 tests), sitting tests in `avatar.test.js` (2) and a seats test in `interactions.test.js`; `npm test` now stops any single test after 3 minutes instead of hanging; 71 tests in total

### Wave, Walk over and UI polish
- **Walk over** (`game.js`, `map.js`): click someone → 🚶 Walk over and your character walks there by itself. The route comes from `findPath()` in `map.js`, an **A\* search** over the map's tiles: it tries the most promising tiles first (the ones that look closest to the goal), may step diagonally but never cuts across a wall corner, and gives up if there is no way. The route is re-planned every 0.7 s, because the other person may be moving. Each frame the autopilot just "presses" the arrow keys towards the next tile, so it uses the same movement, walls and network code as you do. It stops within ~1.5 tiles and turns to face them; pressing any movement key cancels it
- **Wave** (`server.js`, `game.js`, `ui.js`): new `wave` / `waved` / `emote` events. The server checks the person exists and allows one wave every 2 seconds per player, then notifies them and tells everyone to show a 👋 over the waver's head
- **UI** (`index.html`, `style.css`, `ui.js`): the person card is now a white card with their face, status and room, and three actions (Message, Wave, Walk over). Mic, camera, share and status moved into a **control bar** at the bottom; the top pill only shows the room. New **notifications** (toasts) pop up above the control bar, some with a button. The People list shows each person's pixel-art face instead of a coloured letter. Name tags are rounded labels (blue for you)
- Fix (`meeting.js`): when someone stops sharing their screen in a meeting room, the others now remove it as soon as LiveKit says it was *unpublished*, instead of waiting for the later *unsubscribed* event (which could take several seconds on a busy computer)
- Tests: new `interactions.test.js` (6 tests); test fixes for timing on a busy machine (wait for the Share button to switch on before clicking; retry clicking a People row the moment it's redrawn; wait for your own character to stop animating); test browsers' console warnings are kept and printed when a test fails; 63 tests in total

### Step 6b: avatars
- `public/avatar.js`: draws the characters in code. A look is 4 numbers (skin, hair colour, hairstyle, shirt). From it, a sprite sheet of 4 directions × 3 frames (standing, step, other step) is drawn at 16×24 pixels: shapes first, then an automatic 1px dark outline and a soft shadow under the feet. Facing right is the left-facing frames mirrored. 720 possible looks
- `public/join.js` + join screen: pick your look with colour swatches, see your character walk and turn around in a live preview, or press 🎲 Random. Look and name are saved in `localStorage`
- `game.js`: every player is now two parts. An invisible round **body** (unchanged: its position is what's sent to the server and used for walls, distances and rooms) and the visible **character** standing on it, drawn 2×. A sprite sheet is made once per look and shared by everyone with that look. Characters face the direction they move and cycle the walking frames; walking into a wall turns you to face it without walking on the spot. Characters lower on the screen are drawn in front, so people overlap naturally
- `server.js`: `join` now carries `{ name, look }`; the look is checked with the same `validLook()` the browser uses, and anything invalid becomes a random look
- Map: the spawn area is now the whole open floor between the desks and the lounge (138 free tiles), so 20–30 people don't land on top of each other and start video calls the moment they join
- Tests: new `avatar.test.js` (6 tests: chosen look is what others see, walking frames for you and others, facing a wall, look remembered, server validation); the Share-button test now waits for the button to update; 57 tests in total

### Sidebar
- `index.html` / `style.css`: a light sidebar on the left: a thin icon bar (People, Chat, hide panel) and a white panel. The game area starts right of it (`--sidebar-w` CSS variable) and shrinks or grows when the panel is hidden
- **People** panel (`ui.js`): everyone online (you first) with a coloured initial, a status dot, and "Busy · Meeting Room"-style text showing status and current room (refreshed every second, rebuilt only when something changed); a search box; click someone to open the Message menu; an **Invite** card that copies the office link
- **Chat** moved into the sidebar. Pressing Enter opens it. Messages that arrive while it's closed count as unread, with a red number on the chat icon
- Typing in the search box never moves your avatar (like the chat box)
- Tests: new `sidebar.test.js` (6 tests); the chat tests open the Chat panel first, like a real user; clicking on an avatar accounts for the game starting right of the sidebar; `eventually()` can print extra details on failure (used to investigate an intermittent screen-sharing test); 51 tests in total

### Step 6a: pixel-art office (Tiled map, original art)
- `tools/draw-tiles.js` → `public/assets/office-tiles.png` + `office-tiles.json`: all the art is **drawn by code** with simple shapes (rectangles, ellipses, outlines) in one consistent bright style, and saved as a PNG by a tiny built-in encoder. About 60 objects: floors (wood, carpets, tiles, grass, path), walls with windows, desks with monitors/laptops, office chairs, sofas, armchairs, tables, ping-pong, kitchen counters, fridge, bookshelves, TV, whiteboards, plants, trees, a pond, benches. Objects bigger than a tile (a 3-tile sofa, a 2×2 tree) are cut into tiles automatically, and the JSON says which tiles make up each object
- `tools/build-map.js` → `public/assets/office.tmj`: a 46×38 map in **Tiled** format, generated from a readable room plan. Walls are drawn in 3/4 view (dark top, then a 2-tile wall face, with windows), and the right wall tile is picked automatically for every spot. Layers: Floor, Rugs, Walls, Furniture, Decor (things on walls), **Above** (tree tops and tall plants, drawn over people). Object layers: **Zones** (named rectangles, first match wins; `private: true` for the Meeting Room) and **Spawn**
- Layout: three spaces, kept simple on purpose. (1) The **Meeting Room**, the only walled room, private, 20-seat table. (2) The **work area**: 20 desk seats in four groups (6 + 6 + 4 + 4) and a kitchen corner. Desks are pushed together back to back: each pair of people shares a matching computer setup (single monitor, dual monitors or laptop), with the monitors standing back to back in the middle. (3) The **lounge**: sofa corner and games corner (ping-pong). A garden with trees and a pond surrounds the building, reached through the front entrance
- The Huddle Room from step 4 was removed to keep the office simple; any zone marked `private: true` in the map becomes its own room call again, with no code changes
- `public/map.js`: rewritten. It now reads the Tiled file instead of a text map, and the same code runs in the browser and on the server: `zoneAt`, `privateRoomAt`, `isWalkableTile`, `randomSpawn`. Anything on the Walls or Furniture layers is solid, except tiles marked `walkable` (chairs, sofas, benches, flowers)
- `game.js`: loads the map and tiles in `preload()`, draws each layer at 2× (16px art → 32px tiles, so speeds and call distances are unchanged), room signs come from the zones; world edges so you can't walk off the map
- Fix (`game.js`): the camera's limits used the map size before the 2× scaling, so the camera couldn't follow you into the right and bottom parts of the office
- `server.js`: reads the same `office.tmj`; spawn points come from the map's Spawn area
- Tests: positions updated for the new layout; door tests check the Meeting Room door plus walking out of the front entrance into the garden, and every test walk ends against a wall or furniture, so results don't depend on how fast the (slower, headless) test browser runs; new test: desks block you, chairs don't; test servers are always shut down when the tests exit; the Huddle Room test was removed with the room; 45 tests in total
- Fix (`meeting.js`): starting and stopping a screen share in a room now run one after the other, so pressing Stop while the share is still starting can't leave it on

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

## Credits

All map art (`public/assets/office-tiles.png`) is original, drawn by `tools/draw-tiles.js` for this project.
