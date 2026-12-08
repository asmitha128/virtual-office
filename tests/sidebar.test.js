// Sidebar: people list (status + room), search, click a name to message, unread badge, invite link.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { at, eventually, startOffice, joinOffice } = require("./helpers");

describe("Sidebar", { timeout: 120000 }, () => {
  let office, asha, ravi;

  // The people list as text: "Asha (you) | Available · Open Office", ...
  const peopleList = (p) =>
    p.page.$$eval(".person", (items) =>
      items.map((i) => `${i.querySelector(".person-name").textContent} | ${i.querySelector(".person-where").textContent}`)
    );

  before(async () => {
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha");
    ravi = await joinOffice(office.url, "Ravi");
    await asha.moveTo(at(22, 19));
    await ravi.moveTo(at(10, 9)); // in the Meeting Room
  });

  after(async () => {
    await asha?.close();
    await ravi?.close();
    office?.stop();
  });

  it("lists everyone online: you first, with status and which room they're in", async () => {
    await ravi.page.select("#status-select", "busy");
    await eventually(
      async () => (await peopleList(asha)).join() === "Asha (you) | Available · Open Office,Ravi | Busy · Meeting Room",
      { message: "people list" }
    );
    assert.equal(await asha.page.$eval("#online-count", (e) => e.textContent), "2 online");
  });

  it("search filters the list (and typing there doesn't move you)", async () => {
    const before = await asha.position();
    await asha.page.click("#people-search");
    await asha.page.keyboard.type("rav");
    assert.deepEqual((await peopleList(asha)).map((p) => p.split(" |")[0]), ["Ravi"]);
    assert.deepEqual(await asha.position(), before, "typing 'a' must not walk left");
    for (let i = 0; i < 3; i++) await asha.page.keyboard.press("Backspace");
    await asha.page.keyboard.press("Escape");
    assert.equal((await peopleList(asha)).length, 2);
  });

  it("clicking someone in the list opens the menu, and Message opens a private chat", async () => {
    await asha.page.click(".person:not(.me)");
    const menu = await asha.page.$eval("#player-menu", (m) => (m.classList.contains("hidden") ? null : m.innerText));
    assert.ok(menu?.includes("Ravi"), `menu text: ${menu}`);
    await asha.page.click("#player-menu button");
    assert.equal(await asha.page.$eval("#chat", (c) => !c.classList.contains("hidden")), true, "chat panel open");
    assert.deepEqual(await asha.chatTabs(), ["Everyone", "*Ravi"]);
  });

  it("messages that arrive while the chat is closed show a badge on the chat icon", async () => {
    await ravi.openPanel("people");
    await asha.page.click("#chat-input"); // Asha's private tab with Ravi is open
    await asha.page.keyboard.type("psst");
    await asha.page.keyboard.press("Enter");
    await eventually(async () => (await ravi.page.$eval("#chat-unread", (b) => (b.classList.contains("hidden") ? "" : b.textContent))) === "1", {
      message: "badge 1",
    });
    await ravi.openPanel("chat");
    await ravi.page.click(".chat-tab:nth-child(2)");
    assert.equal(await ravi.page.$eval("#chat-unread", (b) => b.classList.contains("hidden")), true, "badge cleared once read");
  });

  it("Invite copies the office link", async () => {
    await asha.openPanel("people");
    await asha.page.click("#invite-btn");
    // Copying takes a moment. Headless Chrome may block the clipboard; then the link is shown instead.
    await eventually(
      async () => ["Link copied ✓", office.url + "/"].includes(await asha.page.$eval("#invite-btn", (b) => b.textContent)),
      { message: "invite button shows the result" }
    );
  });

  it("had no JavaScript errors", () => {
    assert.deepEqual([...asha.errors, ...ravi.errors], []);
  });
});
