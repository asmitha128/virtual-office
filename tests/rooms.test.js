// Meeting rooms (LiveKit): same room = one call at any distance; walls give privacy;
// rooms are separate; room passes are checked; switching between LiveKit and P2P.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { at, sleep, eventually, startOffice, ensureLiveKit, joinOffice } = require("./helpers");

describe("Meeting rooms (LiveKit)", { timeout: 180000 }, () => {
  let livekit, office, asha, ravi, cara, dev;

  before(async () => {
    livekit = await ensureLiveKit();
    if (!livekit.available) return;
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha");
    ravi = await joinOffice(office.url, "Ravi");
    cara = await joinOffice(office.url, "Cara");
    dev = await joinOffice(office.url, "Dev");
    await asha.moveTo(at(8, 28));
    await ravi.moveTo(at(18, 28));
    await cara.moveTo(at(26, 18));
    await dev.moveTo(at(46, 28));
  });

  after(async () => {
    for (const p of [asha, ravi, cara, dev]) await p?.close();
    office?.stop();
    livekit?.stop();
  });

  // Every test needs LiveKit; skip with a clear reason if it isn't installed
  const needsLiveKit = (t) => {
    if (!livekit.available) t.skip("LiveKit server not installed (brew install livekit)");
    return livekit.available;
  };

  it("refuses a room pass to someone not standing in the room", async (t) => {
    if (!needsLiveKit(t)) return;
    const ask = (room) => cara.page.evaluate((room) => game.scene.getScene("office").socket.emitWithAck("roomToken", room), room);
    assert.deepEqual(await ask("m"), { error: "You're not in that room" });
    assert.deepEqual(await ask("../admin"), { error: "Unknown room" });
  });

  it("two people in opposite corners of the Meeting Room share one LiveKit call (no P2P)", async (t) => {
    if (!needsLiveKit(t)) return;
    await asha.moveTo(at(6, 9));
    await ravi.moveTo(at(19, 15)); // ~460px apart: far too far for proximity
    for (const [me, them] of [[asha, "Ravi"], [ravi, "Asha"]]) {
      await eventually(
        async () => {
          const m = await me.meeting();
          return m?.state === "connected" && m.room.endsWith("-m") && m.others.join() === them;
        },
        { timeout: 15000, message: `${me.name} in the meeting call with ${them}` }
      );
      assert.deepEqual(await me.p2pCalls(), []);
    }
    assert.equal(await asha.zoneLabel(), "🔒 Meeting Room · 2 here");
  });

  it("someone right outside the wall can't hear in", async (t) => {
    if (!needsLiveKit(t)) return;
    await cara.moveTo(at(4, 9)); // in the garden, 64px from Asha, but the wall is between them
    await sleep(2500);
    assert.equal(await cara.meeting(), null);
    assert.deepEqual(await cara.p2pCalls(), []);
    assert.deepEqual(await asha.p2pCalls(), []);
  });

  it("the Huddle Room is a separate call", async (t) => {
    if (!needsLiveKit(t)) return;
    await cara.moveTo(at(38, 15));
    await dev.moveTo(at(48, 10));
    await eventually(
      async () => {
        const m = await dev.meeting();
        return m?.state === "connected" && m.room.endsWith("-h") && m.others.join() === "Cara";
      },
      { timeout: 15000, message: "Dev in the huddle call with Cara" }
    );
    assert.deepEqual((await asha.meeting()).others, ["Ravi"], "the Meeting Room call is unchanged");
  });

  it("stepping out of the room leaves the call but keeps your camera on", async (t) => {
    if (!needsLiveKit(t)) return;
    await ravi.moveTo(at(25, 18));
    await eventually(async () => (await ravi.meeting()) === null, { message: "Ravi left the call" });
    await eventually(async () => (await asha.meeting())?.others.length === 0, { message: "Asha alone in the call" });
    const cameraTracks = await ravi.page.$eval('.video-tile[data-id="me"] video', (v) =>
      v.srcObject.getTracks().map((t) => `${t.kind}:${t.readyState}`)
    );
    assert.deepEqual(cameraTracks.sort(), ["audio:live", "video:live"]);
  });

  it("outside again, a normal peer-to-peer call starts", async (t) => {
    if (!needsLiveKit(t)) return;
    await asha.moveTo(at(27, 18)); // 64px from Ravi, both in the open office
    await eventually(async () => (await asha.connectedTo()).includes("Ravi"), { message: "P2P call" });
    assert.equal(await asha.meeting(), null);
  });

  it("a busy person stays out of the room call", async (t) => {
    if (!needsLiveKit(t)) return;
    await ravi.page.select("#status-select", "busy");
    await asha.moveTo(at(10, 9));
    await ravi.moveTo(at(16, 15));
    await eventually(async () => (await asha.meeting())?.state === "connected", { timeout: 15000, message: "Asha in call" });
    await sleep(2000);
    assert.equal(await ravi.meeting(), null);
    assert.deepEqual((await asha.meeting()).others, []);
  });

  it("had no JavaScript errors", (t) => {
    if (!needsLiveKit(t)) return;
    assert.deepEqual([...asha.errors, ...ravi.errors, ...cara.errors, ...dev.errors], []);
  });
});
