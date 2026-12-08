// Proximity video (peer-to-peer, open space): connect when near, volume by distance,
// hang up when far, busy, people without a camera, leaving.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { at, sleep, eventually, startOffice, joinOffice } = require("./helpers");

describe("Proximity video (peer-to-peer)", { timeout: 150000 }, () => {
  let office, asha, ravi, cara;

  before(async () => {
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha");
    ravi = await joinOffice(office.url, "Ravi");
    cara = await joinOffice(office.url, "Cara", { noCamera: true });
    // Far apart: more than 170px between every pair (players start at random spots,
    // and anyone who started close needs to end up beyond the hang-up distance)
    await asha.moveTo(at(8, 28));
    await ravi.moveTo(at(18, 28));
    await cara.moveTo(at(13, 20));
  });

  after(async () => {
    for (const p of [asha, ravi, cara]) await p?.close();
    office?.stop();
  });

  it("people far apart are not in a call", async () => {
    await eventually(
      async () => (await asha.p2pCalls()).length + (await ravi.p2pCalls()).length + (await cara.p2pCalls()).length === 0,
      { message: "no calls anywhere" }
    );
  });

  it("walking up to someone starts a call with real video and audio", async () => {
    await ravi.moveTo(at(10, 28)); // 64px from Asha
    for (const [me, them] of [[asha, "Ravi"], [ravi, "Asha"]]) {
      await eventually(
        async () => {
          const call = (await me.p2pCalls()).find((c) => c.name === them);
          // 64px apart: nearly full volume (full volume is within 60px)
          return call?.state === "connected" && call.videoWidth > 0 && call.audio === 1 && call.volume >= 0.9;
        },
        { message: `${me.name} sees and hears ${them}` }
      );
    }
  });

  it("the further away, the quieter (but still connected)", async () => {
    await ravi.moveTo([at(8, 28)[0] + 140, at(8, 28)[1]]); // 140px away
    await eventually(
      async () => {
        const call = (await asha.p2pCalls()).find((c) => c.name === "Ravi");
        return call?.state === "connected" && call.volume > 0.2 && call.volume < 0.6;
      },
      { message: "lower volume at 140px" }
    );
  });

  it("walking away ends the call on both sides", async () => {
    await ravi.moveTo(at(18, 28));
    await eventually(async () => (await asha.p2pCalls()).length === 0 && (await ravi.p2pCalls()).length === 0, {
      message: "both hung up",
    });
  });

  it("nobody can call a busy person", async () => {
    await ravi.page.select("#status-select", "busy");
    await sleep(500);
    await ravi.moveTo(at(10, 28));
    await sleep(2500);
    assert.deepEqual(await asha.p2pCalls(), []);
  });

  it("becoming available again connects", async () => {
    await ravi.page.select("#status-select", "available");
    await eventually(async () => (await asha.connectedTo()).includes("Ravi"), { message: "Asha connected to Ravi" });
  });

  it("someone without a camera can still see and hear others, and shows an icon instead of black video", async () => {
    await cara.moveTo(at(9, 26));
    await eventually(async () => (await cara.connectedTo()).join() === "Asha,Ravi", { message: "Cara in calls with both" });
    await eventually(
      async () => (await cara.p2pCalls()).every((c) => c.videoWidth > 0 && c.audio === 1),
      { message: "Cara receives video + audio" }
    );
    const carasCallOnAshasSide = (await asha.p2pCalls()).find((c) => c.name === "Cara");
    assert.equal(carasCallOnAshasSide.hasVideo, false, "Cara's tile should show the 🎧 icon, not video");
    assert.equal(await cara.page.$eval("#cam-btn", (b) => b.textContent), "📷 No camera");
  });

  it("when someone leaves, their video tile disappears", async () => {
    await ravi.close();
    ravi = null;
    await eventually(async () => !(await asha.p2pCalls()).some((c) => c.name === "Ravi"), { message: "Ravi's call gone" });
    const tiles = await asha.page.$$eval(".video-tile .video-name", (els) => els.map((e) => e.textContent));
    assert.deepEqual(tiles.sort(), ["Cara", "You"]);
  });

  it("had no JavaScript errors", () => {
    assert.deepEqual([...asha.errors, ...cara.errors], []);
  });
});
