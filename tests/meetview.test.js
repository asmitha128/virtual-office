// The Google-Meet-style meeting view: opens in a meeting-room call, gallery layout,
// mute/camera badges, presenting layout, "Show map", "Leave". Also mute badges in
// nearby (peer-to-peer) calls.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { at, sleep, eventually, startOffice, ensureLiveKit, joinOffice } = require("./helpers");

describe("Meeting view", { timeout: 180000 }, () => {
  let livekit, office, asha, ravi, cara;

  const bodyHas = (p, cls) => p.page.evaluate((cls) => document.body.classList.contains(cls), cls);
  // Each tile as seen by p: { name, w, h, micOff, face (camera picture hidden, face shown) }
  const tiles = (p) =>
    p.page.$$eval("#video-strip .video-tile", (ts) =>
      ts.map((t) => {
        const r = t.getBoundingClientRect();
        return {
          name: t.querySelector(".video-name").textContent,
          w: Math.round(r.width),
          h: Math.round(r.height),
          micOff: t.classList.contains("mic-off"),
          face: getComputedStyle(t.querySelector(".tile-face")).display !== "none",
        };
      })
    );
  const tileOf = async (p, name) => (await tiles(p)).find((t) => t.name === name);

  before(async () => {
    livekit = await ensureLiveKit();
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha");
    ravi = await joinOffice(office.url, "Ravi");
    cara = await joinOffice(office.url, "Cara");
    for (const p of [asha, ravi, cara]) await p.page.setViewport({ width: 1280, height: 800 });
    await asha.moveTo(at(22, 19));
    await ravi.moveTo(at(30, 19));
    await cara.moveTo(at(36, 25));
  });

  after(async () => {
    for (const p of [asha, ravi, cara]) await p?.close();
    office?.stop();
    livekit?.stop();
  });

  it("nearby calls show a muted-mic badge and your face when you switch them off", async () => {
    await ravi.moveTo(at(24, 19)); // next to Asha
    await eventually(async () => (await asha.connectedTo()).includes("Ravi"), { timeout: 15000, message: "call connected" });
    assert.equal(await bodyHas(asha, "meeting-view"), false, "no meeting view in open space");
    await ravi.page.click("#mic-btn");
    await ravi.page.click("#cam-btn");
    await eventually(async () => {
      const t = await tileOf(asha, "Ravi");
      return t?.micOff && t.face;
    }, { message: "Asha sees Ravi muted, with his face", details: () => tileOf(asha, "Ravi") });
    // Ravi's own tile too
    const mine = await tileOf(ravi, "You");
    assert.ok(mine.micOff && mine.face, `Ravi's own tile: ${JSON.stringify(mine)}`);
    await ravi.page.click("#mic-btn");
    await ravi.page.click("#cam-btn");
    await eventually(async () => {
      const t = await tileOf(asha, "Ravi");
      return t && !t.micOff && !t.face;
    }, { message: "back on" });
  });

  it("walking into the meeting room opens the meeting view with big tiles for everyone", async (t) => {
    if (!livekit.available) return t.skip("LiveKit server not installed (brew install livekit)");
    await asha.moveTo(at(8, 11));
    await ravi.moveTo(at(10, 13));
    await cara.moveTo(at(14, 11));
    for (const p of [asha, ravi, cara]) {
      await eventually(async () => (await p.meeting())?.others.length === 2, { timeout: 15000, message: `${p.name} in the call` });
      await eventually(() => bodyHas(p, "meeting-view"), { message: `${p.name} sees the meeting view` });
    }
    assert.equal(await asha.page.$eval("#meet-title", (e) => e.textContent), "Meeting Room");
    assert.equal(await asha.page.$eval("#meet-sub", (e) => e.textContent), "3 people");
    await eventually(async () => (await tiles(asha)).length === 3, { message: "3 tiles" });
    const sizes = await tiles(asha);
    assert.ok(sizes.every((s) => s.w > 300), `big tiles: ${JSON.stringify(sizes)}`);
    assert.equal(new Set(sizes.map((s) => s.w)).size, 1, "all the same size");
  });

  it("muting in the room shows the badge and your face to everyone in the room", async (t) => {
    if (!livekit.available) return t.skip("LiveKit server not installed");
    await cara.page.click("#mic-btn");
    await cara.page.click("#cam-btn");
    for (const p of [asha, ravi]) {
      await eventually(async () => {
        const tile = await tileOf(p, "Cara");
        return tile?.micOff && tile.face;
      }, { message: `${p.name} sees Cara muted`, details: () => tileOf(p, "Cara") });
    }
    await cara.page.click("#mic-btn");
    await cara.page.click("#cam-btn");
    await eventually(async () => {
      const tile = await tileOf(asha, "Cara");
      return tile && !tile.micOff && !tile.face;
    }, { message: "Cara back on" });
  });

  it("a shared screen fills the view, with people in a column beside it", async (t) => {
    if (!livekit.available) return t.skip("LiveKit server not installed");
    await eventually(async () => !(await asha.shareButton()).disabled, { message: "share enabled" });
    await asha.page.click("#share-btn");
    await eventually(() => bodyHas(ravi, "presenting"), { timeout: 15000, message: "Ravi's view switches to presenting" });
    const screen = await ravi.page.$eval("#screen-stage .screen-tile", (e) => Math.round(e.getBoundingClientRect().width));
    const people = await tiles(ravi);
    assert.ok(screen > 600, `screen is big: ${screen}px`);
    assert.ok(people.every((p) => p.w === 220), `people in a 220px column: ${JSON.stringify(people)}`);
    await asha.page.click("#share-btn");
    await eventually(async () => !(await bodyHas(ravi, "presenting")), { message: "back to the gallery" });
  });

  it("Show map hides the view without leaving the call; the button brings it back", async (t) => {
    if (!livekit.available) return t.skip("LiveKit server not installed");
    await ravi.page.click("#view-btn");
    assert.equal(await bodyHas(ravi, "meeting-view"), false);
    assert.equal((await ravi.meeting())?.state, "connected", "still in the call");
    assert.equal(await ravi.page.$eval("#view-btn", (b) => b.textContent), "▦ Meeting view");
    await ravi.page.click("#view-btn");
    assert.equal(await bodyHas(ravi, "meeting-view"), true);
  });

  it("Leave walks you out of the room, and the view closes", async (t) => {
    if (!livekit.available) return t.skip("LiveKit server not installed");
    await ravi.page.click("#leave-btn");
    await eventually(async () => (await ravi.position()).zone !== "m" && !(await bodyHas(ravi, "in-meeting")), {
      timeout: 20000,
      message: "Ravi is out and the meeting view is gone",
      details: async () => ({ pos: await ravi.position(), body: await ravi.page.evaluate(() => document.body.className) }),
    });
    await eventually(async () => (await asha.page.$eval("#meet-sub", (e) => e.textContent)) === "2 people", { message: "2 left in the room" });
  });

  it("had no JavaScript errors", () => {
    assert.deepEqual([...asha.errors, ...ravi.errors, ...cara.errors], []);
  });
});
