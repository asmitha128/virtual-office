// Scheduled meetings: the form, the server's checks, the pop-up at the start time,
// "Join" walking you to a chair in the room, invite lists, late joiners and cancelling.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { at, sleep, eventually, startOffice, joinOffice } = require("./helpers");
const { AVATAR } = require("../public/avatar.js");

describe("Scheduled meetings", { timeout: 180000 }, () => {
  let office, asha, ravi, cara;

  // Schedule straight through the socket (like the form does), starting `inMs` from now
  const schedule = (p, { inMs = 0, ...data }) =>
    p.page.evaluate(
      (data, inMs) =>
        new Promise((resolve) =>
          game.scene.getScene("office").socket.emit("scheduleMeeting", { duration: 15, room: "m", invite: [], ...data, start: Date.now() + inMs }, resolve)
        ),
      data,
      inMs
    );
  const cancel = (p, id) =>
    p.page.evaluate((id) => new Promise((resolve) => game.scene.getScene("office").socket.emit("cancelMeeting", id, resolve)), id);
  const popups = (p) => p.page.$$eval(".meeting-popup", (els) => els.map((e) => e.textContent));
  const listed = (p) => p.page.$$eval("#meeting-list .meeting strong", (els) => els.map((e) => e.textContent));
  const myFrame = (p) => p.page.evaluate(() => game.scene.getScene("office").me.char.frame.name);

  before(async () => {
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha");
    ravi = await joinOffice(office.url, "Ravi");
    await asha.moveTo(at(22, 15));
    await ravi.moveTo(at(30, 15));
  });

  after(async () => {
    for (const p of [asha, ravi, cara]) await p?.close();
    office?.stop();
  });

  it("the form schedules a meeting that everyone sees in their list; the organiser can cancel it", async () => {
    await asha.openPanel("meetings");
    await asha.page.click("#new-meeting-btn");
    await asha.page.type("#meeting-title", "Planning");
    await asha.page.click("#meeting-save-btn"); // default time: the next half hour, 30 min, everyone
    for (const p of [asha, ravi]) {
      await eventually(async () => (await listed(p)).includes("Planning"), { message: `${p.name} sees it listed` });
    }
    const info = await ravi.page.$eval("#meeting-list .meeting", (m) => m.textContent);
    assert.match(info, /By Asha · Everyone/);
    assert.match(info, /Meeting Room/);
    assert.deepEqual(await popups(ravi), [], "no pop-up before it starts");
    // Only the organiser gets a Cancel button
    await ravi.openPanel("meetings");
    assert.equal(await ravi.page.$("#meeting-list .secondary"), null);
    await asha.page.click("#meeting-list .secondary");
    await eventually(async () => (await listed(ravi)).length === 0, { message: "cancelled for everyone" });
  });

  it("the server refuses bad meetings, and double bookings of a room", async () => {
    assert.equal((await schedule(asha, { title: "" })).error, "Give the meeting a title");
    assert.equal((await schedule(asha, { title: "Old", inMs: -5 * 60000 })).error, "That time has already passed");
    assert.equal((await schedule(asha, { title: "Far", inMs: 8 * 24 * 3600000 })).error, "You can schedule up to a week ahead");
    assert.equal((await schedule(asha, { title: "Odd", duration: 7 })).error, "Pick a length");
    assert.equal((await schedule(asha, { title: "Where", room: "kitchen" })).error, "Pick a room");

    const first = await schedule(asha, { title: "Design review", inMs: 3600000, duration: 60 });
    assert.ok(first.meeting, JSON.stringify(first));
    const clash = await schedule(ravi, { title: "Overlap", inMs: 3600000 + 30 * 60000 });
    assert.equal(clash.error, "The room is already booked then");
    assert.equal(clash.clash.title, "Design review");
    // Same time, different room: fine (two teams can meet at once)
    const other = await schedule(ravi, { title: "Overlap", inMs: 3600000 + 30 * 60000, room: "sky" });
    assert.ok(other.meeting, JSON.stringify(other));
    assert.equal(other.meeting.roomName, "Sky Room");
    assert.equal((await cancel(ravi, other.meeting.id)).ok, true);
    assert.equal((await cancel(ravi, first.meeting.id)).ok, false, "only the organiser can cancel");
    assert.equal((await cancel(asha, first.meeting.id)).ok, true);
  });

  it("at the start time everyone invited gets a pop-up, and Join walks you to a chair in the room", async () => {
    await ravi.moveTo(at(25, 15));
    const { meeting } = await schedule(asha, { title: "Standup", inMs: 2000 });
    await sleep(800);
    assert.deepEqual(await popups(ravi), [], "not yet");
    for (const p of [asha, ravi]) {
      await eventually(async () => (await popups(p)).some((t) => t.includes("Standup") && t.includes("Join")), {
        message: `${p.name} gets the pop-up`,
      });
    }
    // The list marks it as happening now, with a Join button
    assert.match(await ravi.page.$eval("#meeting-list .meeting.live", (m) => m.textContent), /Now/);

    await ravi.page.click(".meeting-popup .primary"); // Join
    await eventually(async () => (await ravi.position()).zone === "m" && (await myFrame(ravi)).endsWith(`-${AVATAR.SIT}`), {
      timeout: 25000,
      message: "Ravi walks into the Meeting Room and sits down",
      details: async () => ({ pos: await ravi.position(), frame: await myFrame(ravi) }),
    });
    assert.deepEqual(await popups(ravi), [], "the pop-up goes away after joining");

    // Someone arriving while it's on gets the pop-up too
    cara = await joinOffice(office.url, "Cara");
    await eventually(async () => (await popups(cara)).some((t) => t.includes("Standup")), { message: "late joiner gets the pop-up" });
    await cancel(asha, meeting.id);
  });

  it("a meeting for some people only pops up for them", async () => {
    const { meeting } = await schedule(asha, { title: "1:1", inMs: 1000, invite: ["Ravi"] });
    assert.deepEqual(meeting.invite, ["Asha", "Ravi"], "the organiser is added automatically");
    await eventually(async () => (await popups(ravi)).some((t) => t.includes("1:1")), { message: "Ravi gets it" });
    await sleep(1000);
    assert.ok(!(await popups(cara)).some((t) => t.includes("1:1")), "Cara wasn't invited");
    assert.ok((await listed(cara)).includes("1:1"), "but she can see it in the calendar");
    await cancel(asha, meeting.id);
  });

  it("had no JavaScript errors", () => {
    assert.deepEqual([...asha.errors, ...ravi.errors, ...(cara?.errors ?? [])], []);
  });
});
