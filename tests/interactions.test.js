// Interactions with other people: wave at someone, and "Walk over" (your avatar walks itself
// to them, around walls and desks). Plus a few checks of the route finder (findPath in map.js).
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { at, sleep, eventually, startOffice, joinOffice } = require("./helpers");
const { loadOfficeMap, findPath, isWalkableTile, seatAt, seatsIn, PRIVATE_ROOMS, ZONE_NAMES } = require("../public/map.js");

describe("Map: routes and seats", () => {
  before(() => {
    loadOfficeMap(JSON.parse(fs.readFileSync(path.join(__dirname, "../public/assets/office.tmj"), "utf8")));
  });

  it("finds a route from the corridor into the Meeting Room, only over walkable tiles", () => {
    const route = findPath(22, 15, 10, 6);
    assert.ok(route, "expected a route");
    assert.deepEqual(route.at(-1), [10, 6], "ends where we asked");
    let [c, r] = [22, 15];
    for (const [nc, nr] of route) {
      assert.ok(isWalkableTile(nc, nr), `tile ${nc},${nr} is not walkable`);
      assert.ok(Math.abs(nc - c) <= 1 && Math.abs(nr - r) <= 1, "one step at a time");
      // A diagonal step must not cut a corner: both straight neighbours must be free
      if (nc !== c && nr !== r) assert.ok(isWalkableTile(nc, r) && isWalkableTile(c, nr), `cut a corner at ${nc},${nr}`);
      [c, r] = [nc, nr];
    }
  });

  it("returns null when the goal is inside a wall", () => {
    assert.equal(findPath(22, 15, 15, 7), null);
  });

  it("knows the seats: which way you face on each, and the 20 chairs in the Meeting Room", () => {
    assert.equal(seatAt(7, 7), "down"); // chair above the meeting table
    assert.equal(seatAt(7, 9), "up");   // chair below it
    assert.equal(seatAt(16, 19), "right"); // kitchen stools face the table between them
    assert.equal(seatAt(18, 19), "left");
    assert.equal(seatAt(22, 15), null);  // plain floor
    assert.equal(seatsIn("m").length, 20);
  });

  it("has three more meeting rooms next to it, 12 seats each, every seat reachable", () => {
    assert.deepEqual(PRIVATE_ROOMS, ["m", "sky", "orchid", "pebble"]);
    for (const id of ["sky", "orchid", "pebble"]) {
      const seats = seatsIn(id);
      assert.equal(seats.length, 12, `${ZONE_NAMES[id]} has 12 chairs`);
      for (const [c, r] of seats) assert.ok(findPath(22, 15, c, r), `${ZONE_NAMES[id]}: chair ${c},${r} reachable`);
    }
  });
});

describe("Wave and Walk over", { timeout: 120000 }, () => {
  let office, asha, ravi;

  // Visible toasts (notifications) as text
  const toasts = (p) => p.page.$$eval("#toasts .toast", (ts) => ts.map((t) => t.textContent));
  // Is there a 👋 floating in this player's game?
  const seesWave = (p) =>
    p.page.evaluate(() => game.scene.getScene("office").children.list.some((c) => c.text === "👋"));
  // Open the card for the other person (from the people list) and press one of its buttons
  const menuButton = async (p, label) => {
    await p.openPanel("people");
    // The list redraws when someone changes room, so a click can land on a row that just got
    // replaced: keep trying until the card is open
    await eventually(
      async () => {
        await p.page.click(".person:not(.me)").catch(() => {});
        return p.page.$eval("#player-menu", (m) => !m.classList.contains("hidden"));
      },
      { message: "person card open" }
    );
    const buttons = await p.page.$$("#player-menu button");
    for (const b of buttons) if ((await b.evaluate((e) => e.textContent)).includes(label)) return b.click();
    throw new Error(`no "${label}" button in the menu`);
  };
  const distance = async (p, otherName) => {
    const me = await p.position();
    const them = await p.seesAt(otherName);
    return Math.hypot(me.x - them.x, me.y - them.y);
  };
  const autoWalking = (p) => p.page.evaluate(() => !!game.scene.getScene("office").autoWalk);

  before(async () => {
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha");
    ravi = await joinOffice(office.url, "Ravi");
  });

  after(async () => {
    await asha?.close();
    await ravi?.close();
    office?.stop();
  });

  it("waving shows a notification to them and a 👋 above your head for everyone (no spamming)", async () => {
    await asha.moveTo(at(22, 15));
    await ravi.moveTo(at(36, 15));
    await menuButton(asha, "Wave");
    await eventually(async () => (await toasts(ravi)).some((t) => t.includes("Asha waved at you") && t.includes("Walk over")), {
      message: "Ravi gets a wave notification",
      details: () => toasts(ravi),
    });
    assert.ok((await toasts(asha)).some((t) => t.includes("You waved at Ravi")));
    await eventually(() => seesWave(ravi), { message: "Ravi sees the 👋" });

    // Waving again straight away is ignored by the server
    await menuButton(asha, "Wave");
    await sleep(800);
    assert.equal((await toasts(ravi)).filter((t) => t.includes("waved at you")).length, 1);
  });

  it("Walk over takes you to them on your own, even through a door into another room", async () => {
    await asha.moveTo(at(25, 15)); // corridor
    await ravi.moveTo(at(10, 6)); // inside the Meeting Room
    await sleep(500);
    await menuButton(asha, "Walk over");
    await eventually(async () => !(await autoWalking(asha)) && (await distance(asha, "Ravi")) <= 64, {
      timeout: 20000,
      message: "Asha arrives next to Ravi",
      details: async () => ({ asha: await asha.position(), ravi: await asha.seesAt("Ravi") }),
    });
    assert.equal((await asha.position()).zone, "m", "Asha is in the Meeting Room now");
  });

  it("pressing a movement key stops the autopilot", async () => {
    await asha.moveTo(at(36, 15));
    await ravi.moveTo(at(7, 24));
    await sleep(500);
    await menuButton(asha, "Walk over");
    await eventually(() => autoWalking(asha), { message: "autopilot started" });
    await asha.page.click("#game canvas"); // keys go to the game, not the menu
    await asha.walk("ArrowUp", 200);
    assert.equal(await autoWalking(asha), false);
  });

  it("the Walk over button on a wave notification walks you to whoever waved", async () => {
    await asha.moveTo(at(22, 15));
    await ravi.moveTo(at(36, 15));
    await sleep(2100); // past the wave cooldown
    await menuButton(asha, "Wave");
    await eventually(async () => (await ravi.page.$("#toasts .toast button")) !== null, { message: "toast with a button" });
    await ravi.page.click("#toasts .toast button");
    await eventually(async () => !(await autoWalking(ravi)) && (await distance(ravi, "Asha")) <= 64, {
      timeout: 20000,
      message: "Ravi arrives next to Asha",
      details: async () => ({ ravi: await ravi.position(), asha: await ravi.seesAt("Asha") }),
    });
    assert.deepEqual(asha.errors.concat(ravi.errors), []);
  });
});
