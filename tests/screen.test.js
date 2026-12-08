// Screen sharing: only when in a call; reaches exactly the people in that call;
// late joiners; Chrome's stop bar; auto-stop when alone; rooms via LiveKit.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { at, sleep, eventually, startOffice, ensureLiveKit, joinOffice } = require("./helpers");

describe("Screen sharing", { timeout: 180000 }, () => {
  let livekit, office, asha, ravi, cara;

  before(async () => {
    livekit = await ensureLiveKit();
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha");
    ravi = await joinOffice(office.url, "Ravi");
    cara = await joinOffice(office.url, "Cara");
    await asha.moveTo(at(8, 19));
    await ravi.moveTo(at(18, 19));
    await cara.moveTo(at(13, 28));
  });

  after(async () => {
    for (const p of [asha, ravi, cara]) await p?.close();
    office?.stop();
    livekit?.stop();
  });

  // Stop sharing the way Chrome's own "Stop sharing" bar does: the track ends
  const pressChromesStopBar = (p) =>
    p.page.evaluate(() => {
      const s = game.scene.getScene("office");
      const pc = Object.values(s.video.peers)[0].pc;
      pc.getTransceivers()[2].sender.track.dispatchEvent(new Event("ended"));
    });

  it("is disabled when you're alone in open space", async () => {
    await eventually(async () => (await asha.p2pCalls()).length === 0, { message: "Asha alone" });
    // The button is updated a moment after the call list changes
    await eventually(async () => (await asha.shareButton()).disabled, { message: "button disabled" });
  });

  it("is enabled once someone is next to you", async () => {
    await ravi.moveTo(at(10, 19));
    await eventually(async () => (await asha.connectedTo()).includes("Ravi"), { message: "call with Ravi" });
    await eventually(async () => !(await asha.shareButton()).disabled, { message: "button enabled" });
  });

  it("reaches the people in your call, and nobody else", async () => {
    await asha.page.click("#share-btn");
    assert.equal((await asha.shareButton()).text, "⏹ Stop sharing");
    await eventually(
      async () => {
        const s = await ravi.screens();
        return s.length === 1 && s[0].via === "p2p" && s[0].width > 0 && s[0].label.includes("Asha");
      },
      { message: "Ravi watches Asha's screen" }
    );
    assert.deepEqual(await cara.screens(), [], "Cara is far away");
    assert.deepEqual(await asha.screens(), [], "you don't watch your own screen");
  });

  it("someone who walks up while you're sharing sees it straight away", async () => {
    await cara.moveTo(at(8, 21));
    await eventually(async () => (await cara.screens()).some((s) => s.width > 0), { message: "Cara sees the screen" });
  });

  it("Chrome's own 'Stop sharing' bar stops it for everyone", async () => {
    await pressChromesStopBar(asha);
    await eventually(async () => (await ravi.screens()).length === 0 && (await cara.screens()).length === 0, {
      message: "screens gone",
    });
    assert.equal((await asha.shareButton()).text, "🖥️ Share screen");
  });

  it("stops by itself about 5 seconds after you're in no call", async () => {
    await asha.page.click("#share-btn");
    await eventually(async () => (await ravi.screens()).length === 1, { message: "sharing again" });
    await asha.moveTo(at(30, 19)); // walk off alone
    await sleep(2500);
    assert.equal((await asha.shareButton()).text, "⏹ Stop sharing", "still sharing during the grace period");
    await eventually(async () => (await asha.shareButton()).text === "🖥️ Share screen", { message: "auto-stopped" });
    assert.ok((await asha.allChatText()).includes("Screen sharing stopped"));
  });

  it("in a meeting room, it reaches everyone in the room via LiveKit", async (t) => {
    if (!livekit.available) return t.skip("LiveKit server not installed (brew install livekit)");
    await ravi.moveTo(at(6, 9));
    await cara.moveTo(at(17, 15));
    await asha.moveTo(at(12, 15));
    await eventually(async () => (await asha.meeting())?.others.length === 2, { timeout: 15000, message: "3 in the room" });
    // The button turns on up to 200ms after the room connects: clicking before that does nothing
    await eventually(async () => !(await asha.shareButton()).disabled, { message: "share button enabled" });
    await asha.page.click("#share-btn");
    for (const p of [ravi, cara]) {
      await eventually(
        async () => {
          const s = await p.screens();
          return s.length === 1 && s[0].via === "lk" && s[0].width > 0;
        },
        {
          timeout: 15000,
          message: `${p.name} watches via LiveKit`,
          details: async () =>
            JSON.stringify({
              screens: await p.screens(),
              share: (await asha.shareButton()).text,
              published: await asha.page.evaluate(() =>
                [...(game.scene.getScene("office").video.meeting.room?.localParticipant.trackPublications.values() ?? [])].map((t) => t.source)
              ),
              ashaMeeting: await asha.meeting(),
              theirMeeting: await p.meeting(),
              warnings: [...asha.warnings, ...p.warnings].slice(-6),
            }),
        }
      );
    }
    await asha.page.click("#share-btn");
    // Telling the others goes through the LiveKit server: when this computer is busy
    // (the whole test suite running at once) that can take several seconds
    const stoppedAt = Date.now();
    await eventually(async () => (await ravi.screens()).length === 0, {
      timeout: 20000,
      message: "stopped in the room",
      details: async () => JSON.stringify({ share: (await asha.shareButton()).text, ravi: await ravi.screens(), meeting: await asha.meeting() }),
    });
    console.log(`# screen share stop reached Ravi after ${Date.now() - stoppedAt}ms`);
  });

  it("in an empty meeting room you can share before others arrive", async (t) => {
    if (!livekit.available) return t.skip("LiveKit server not installed (brew install livekit)");
    await ravi.moveTo(at(18, 19));
    await cara.moveTo(at(25, 19));
    await eventually(async () => (await asha.meeting())?.others.length === 0, { message: "Asha alone in the room" });
    assert.equal((await asha.shareButton()).disabled, false);
  });

  it("had no JavaScript errors", () => {
    assert.deepEqual([...asha.errors, ...ravi.errors, ...cara.errors], []);
  });
});
