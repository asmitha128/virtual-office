// tests/helpers.js — shared tools for the end-to-end tests.
//
// Each test file:
//   1. starts its OWN office server on a random free port (never touches yours)
//   2. opens one real Chrome per test player, with a fake camera and microphone
//   3. moves players around and checks what each of them sees
//
// Run all tests with:  npm test

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const puppeteer = require("puppeteer-core");

const ROOT = path.join(__dirname, "..");
const TILE = 32;

// Centre of a map tile, in pixels. at(22, 2) = column 22, row 2.
const at = (col, row) => [col * TILE + TILE / 2, row * TILE + TILE / 2];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Keep checking `fn` until it returns something truthy (or time runs out).
// Much better than sleeping a fixed time: fast when things are fast, patient when slow.
// details: optional async function whose result is added to the error, to help debugging
async function eventually(fn, { timeout = 10000, interval = 200, message = "condition", details } = {}) {
  const start = Date.now();
  let last, lastError;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (err) {
      lastError = err;
    }
    await sleep(interval);
  }
  throw new Error(
    `Timed out after ${timeout}ms waiting for: ${message}` +
      (lastError ? ` (last error: ${lastError.message})` : ` (last value: ${JSON.stringify(last)})`) +
      (details ? `\n  details: ${JSON.stringify(await details().catch((e) => e.message))}` : "")
  );
}

// ---------- Chrome ----------
function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ];
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) throw new Error("Google Chrome not found. Install it, or set CHROME_PATH to its location.");
  return found;
}

// ---------- Servers ----------
// Start our office server on a free port. Each test run gets its own LiveKit room
// names (prefix), so tests never land in your real meeting rooms.
async function startOffice() {
  const proc = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: "0", LIVEKIT_ROOM_PREFIX: `test${Date.now()}` },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Office server didn't start:\n" + output)), 10000);
    proc.stdout.on("data", (chunk) => {
      output += chunk;
      const match = String(chunk).match(/http:\/\/localhost:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(`http://localhost:${match[1]}`);
      }
    });
    proc.stderr.on("data", (chunk) => (output += chunk));
    proc.on("exit", (code) => reject(new Error(`Office server exited (${code}):\n${output}`)));
  });
  // Make sure this server never outlives the tests, even if they crash or get cut short
  const stop = () => proc.kill();
  process.on("exit", stop);
  return { url, stop };
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

// Meeting rooms need a LiveKit server on port 7880. Use yours if it's running;
// otherwise start a temporary one (and stop it afterwards). If LiveKit isn't
// installed, report it as unavailable so room tests can be skipped.
async function ensureLiveKit() {
  if (await isPortOpen(7880)) return { available: true, stop() {} };

  const proc = spawn("livekit-server", ["--dev"], { stdio: "ignore" });
  let failed = false;
  proc.on("error", () => (failed = true)); // e.g. not installed
  for (let i = 0; i < 50 && !failed; i++) {
    if (await isPortOpen(7880)) return { available: true, stop: () => proc.kill() };
    await sleep(200);
  }
  proc.kill();
  return { available: false, stop() {} };
}

// ---------- Players ----------
// Opens a real Chrome, joins the office as `name`, and returns helpers to control it.
//   noCamera: pretend this person has no camera/mic
async function joinOffice(url, name, { noCamera = false, look = null } = {}) {
  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",    // auto-allow camera/mic
      "--use-fake-device-for-media-stream", // a fake camera (test pattern) and mic (beep)
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });

  const errors = []; // uncaught JavaScript errors on this player's page
  page.on("pageerror", (err) => errors.push(err.message));
  const warnings = []; // console.warn / console.error lines, shown when a test fails
  page.on("console", (m) => ["warn", "warning", "error"].includes(m.type()) && warnings.push(m.text()));

  await page.evaluateOnNewDocument((noCamera) => {
    // Headless Chrome has no real screen to share: give it an animated fake "screen"
    navigator.mediaDevices.getDisplayMedia = async () => {
      if (window.__cancelShare) throw new DOMException("cancelled", "NotAllowedError");
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d");
      let n = 0;
      setInterval(() => {
        ctx.fillStyle = "#24476b";
        ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = "#fff";
        ctx.font = "bold 40px sans-serif";
        ctx.fillText("Test slide " + n++, 40, 190);
      }, 100);
      return canvas.captureStream(10);
    };
    if (noCamera) {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no device", "NotFoundError"));
    }
  }, noCamera);

  await page.goto(url);
  await page.type("#name-input", name);
  // Optional look, e.g. { skin: 2, hair: 0, style: 1, shirt: 4 }: click those choices like a person would
  if (look) {
    for (const [part, index] of Object.entries(look)) await page.click(`#${part}-swatches > :nth-child(${index + 1})`);
  }
  await page.click("#join-btn");
  await page.waitForFunction(() => window.game?.scene?.getScene("office")?.me, { timeout: 15000 });

  return {
    name,
    page,
    errors,
    warnings,
    browser,
    close: () => browser.close(),

    // Teleport (instant move) to a pixel position, e.g. moveTo(at(22, 2))
    moveTo: ([x, y]) =>
      page.evaluate(
        (x, y) => {
          const sprite = game.scene.getScene("office").me.sprite;
          sprite.setPosition(x, y);
          sprite.body.reset(x, y);
        },
        x,
        y
      ),

    // Hold a key for some time (real keyboard input)
    walk: async (key, ms) => {
      await page.keyboard.down(key);
      await sleep(ms);
      await page.keyboard.up(key);
      await sleep(150);
    },

    position: () =>
      page.evaluate(() => {
        const s = game.scene.getScene("office").me.sprite;
        return { x: Math.round(s.x), y: Math.round(s.y), zone: zoneAt(s.x, s.y)?.id ?? "doorway" };
      }),

    // Where this player sees someone else
    seesAt: (otherName) =>
      page.evaluate((otherName) => {
        const p = Object.values(game.scene.getScene("office").players).find((p) => p.name === otherName);
        return p ? { x: Math.round(p.sprite.x), y: Math.round(p.sprite.y) } : null;
      }, otherName),

    // Peer-to-peer calls: [{ name, state, videoWidth, audio, volume, hasVideo }]
    p2pCalls: () =>
      page.evaluate(() => {
        const s = game.scene.getScene("office");
        return Object.entries(s.video.peers).map(([id, peer]) => ({
          name: s.players[id]?.name,
          state: peer.pc.connectionState,
          videoWidth: peer.video.videoWidth,
          audio: peer.stream.getAudioTracks().length,
          volume: Math.round(peer.video.volume * 100) / 100,
          hasVideo: peer.tile.classList.contains("has-video"),
        }));
      }),

    // Names of people we have a *connected* peer-to-peer call with
    connectedTo: () =>
      page.evaluate(() => {
        const s = game.scene.getScene("office");
        return Object.entries(s.video.peers)
          .filter(([, peer]) => peer.pc.connectionState === "connected")
          .map(([id]) => s.players[id]?.name)
          .sort();
      }),

    // LiveKit meeting call: { room, state, others } or null
    meeting: () =>
      page.evaluate(() => {
        const m = game.scene.getScene("office").video.meeting.room;
        return m ? { room: m.name, state: m.state, others: [...m.remoteParticipants.values()].map((p) => p.name).sort() } : null;
      }),

    // Open a sidebar panel: "people", "chat" or "meetings" (clicking the open one would hide it)
    openPanel: async (name) => {
      const open = await page.evaluate(
        (name) => document.querySelector(`.rail-btn[data-panel="${name}"]`).classList.contains("active") && !document.body.classList.contains("panel-collapsed"),
        name
      );
      if (!open) await page.click(`.rail-btn[data-panel="${name}"]`);
    },

    zoneLabel: () => page.$eval("#zone-label", (el) => el.textContent),
    // Every message in every chat tab, including tabs that aren't open
    // (innerText would skip hidden tabs, so read each row's textContent instead)
    allChatText: () => page.$$eval(".chat-log > div", (rows) => rows.map((r) => r.textContent).join("\n")),
    openChatText: () => page.$eval(".chat-log:not(.hidden)", (el) => el.innerText),
    chatTabs: () =>
      page.$$eval(".chat-tab", (tabs) =>
        tabs.map((t) => {
          // "*" = the open tab, then the name, then the unread count if there is one
          const badge = t.querySelector(".badge:not(.hidden)");
          return (t.classList.contains("active") ? "*" : "") + t.firstChild.textContent + (badge ? " " + badge.textContent : "");
        })
      ),
    // Shared screens this player is watching: [{ label, via: "p2p"|"lk", width }]
    screens: () =>
      page.$$eval("#screen-stage .screen-tile", (tiles) =>
        tiles.map((t) => ({
          label: t.querySelector(".video-name").textContent,
          via: t.dataset.key.split("-")[0],
          width: t.querySelector("video").videoWidth,
        }))
      ),
    shareButton: () => page.$eval("#share-btn", (b) => ({ text: b.textContent, disabled: b.disabled })),
  };
}

// Send a chat message as `player` (press Enter, type, press Enter)
async function sendChat(player, text) {
  await player.page.keyboard.press("Enter");
  await player.page.keyboard.type(text);
  await player.page.keyboard.press("Enter");
}

module.exports = { at, sleep, eventually, startOffice, ensureLiveKit, joinOffice, sendChat };
