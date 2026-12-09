// ui.js — the sidebar (People list, invite link, Chat with group + private chats),
// the status picker, and the menu that pops up when you click someone.
// These are normal HTML elements next to / on top of the game canvas, not part of Phaser.

// Status dot colours (used by game.js for the dot next to each name)
const STATUS_COLORS = { available: 0x2ecc71, busy: 0xe74c3c, away: 0xf1c40f };
const STATUS_LABELS = { available: "🟢 Available", busy: "🔴 Busy", away: "🟡 Away" };
const STATUS_WORDS = { available: "Available", busy: "Busy", away: "Away" };

// Phaser stores colours as numbers (0xe63946); CSS wants text ("#e63946")
function toCssColor(num) {
  return "#" + num.toString(16).padStart(6, "0");
}

// A small round picture of someone's character (head and shoulders), for the sidebar and menus
const faceCache = {};
function faceIcon(look, color) {
  const el = document.createElement("div");
  el.className = "avatar";
  el.style.backgroundColor = toCssColor(color ?? 0x888888);
  if (look) el.style.backgroundImage = faceUrl(look);
  return el;
}

// The standing, facing-down frame of a look as a CSS image: url(data:image/png...)
// (drawn once per look and kept)
function faceUrl(look) {
  const key = lookKey(look);
  if (!faceCache[key]) {
    const frame = document.createElement("canvas");
    frame.width = AVATAR.W;
    frame.height = AVATAR.H;
    frame.getContext("2d").drawImage(makeAvatarSheet(look), 0, 0, AVATAR.W, AVATAR.H, 0, 0, AVATAR.W, AVATAR.H);
    faceCache[key] = `url(${frame.toDataURL()})`;
  }
  return faceCache[key];
}

function initUI(socket, scene) {
  const tabsEl = document.getElementById("chat-tabs");
  const logsEl = document.getElementById("chat-logs");
  const form = document.getElementById("chat-form");
  const input = document.getElementById("chat-input");
  const statusSelect = document.getElementById("status-select");
  const menu = document.getElementById("player-menu");
  const search = document.getElementById("people-search");
  const peopleList = document.getElementById("people-list");
  const chatUnread = document.getElementById("chat-unread");

  // ================= Sidebar: which panel is showing =================
  let panel = "people";
  const PAGES = { people: "people-panel", chat: "chat", meetings: "meetings-panel" }; // rail button → page

  function showPanel(name) {
    panel = name;
    document.body.classList.remove("panel-collapsed");
    for (const page of document.querySelectorAll(".panel-page")) {
      page.classList.toggle("hidden", page.id !== PAGES[name]);
    }
    for (const btn of document.querySelectorAll(".rail-btn[data-panel]")) {
      btn.classList.toggle("active", btn.dataset.panel === name);
    }
    if (name === "chat") switchTo(active); // marks the open conversation as read
    scene.scale.refresh(); // the game area changed size
  }
  const collapsed = () => document.body.classList.contains("panel-collapsed");
  const chatVisible = () => panel === "chat" && !collapsed();

  function togglePanel() {
    document.body.classList.toggle("panel-collapsed");
    scene.scale.refresh();
  }
  // Click an icon to open its panel; click the icon of the panel that's already open to hide it
  for (const btn of document.querySelectorAll(".rail-btn[data-panel]")) {
    btn.addEventListener("click", () => (btn.dataset.panel === panel && !collapsed() ? togglePanel() : showPanel(btn.dataset.panel)));
  }
  document.getElementById("collapse-btn").addEventListener("click", togglePanel);

  // Invite: copy this office's address, so you can paste it to your team
  const inviteBtn = document.getElementById("invite-btn");
  inviteBtn.addEventListener("click", async () => {
    const link = location.origin + "/";
    try {
      await navigator.clipboard.writeText(link);
      inviteBtn.textContent = "Copied ✓";
    } catch {
      inviteBtn.textContent = link; // clipboard not allowed: show the link to copy by hand
    }
    setTimeout(() => (inviteBtn.textContent = "Copy link"), 2500);
  });

  // ================= Conversations (tabs) =================
  // Key "all" = group chat with everyone. Any other key = the other person's id.
  // Each conversation: { id, name, log (its message list), tab, badge, unread }
  const conversations = {};
  let active = "all";

  function ensureConversation(id, name) {
    if (conversations[id]) return conversations[id];

    const log = document.createElement("div");
    log.className = "chat-log hidden";
    logsEl.append(log);

    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "chat-tab";
    const label = document.createElement("span");
    label.textContent = id === "all" ? "Everyone" : name;
    const badge = document.createElement("span");
    badge.className = "badge hidden";
    tab.append(label, badge);

    if (id !== "all") {
      const close = document.createElement("span");
      close.className = "tab-close";
      close.textContent = "×";
      close.title = "Close chat";
      close.addEventListener("click", (e) => {
        e.stopPropagation(); // don't also trigger the tab's own click
        closeConversation(id);
      });
      tab.append(close);
    }

    tab.addEventListener("click", () => switchTo(id));
    tabsEl.append(tab);

    return (conversations[id] = { id, name, log, tab, badge, unread: 0 });
  }

  function switchTo(id) {
    active = id;
    for (const c of Object.values(conversations)) {
      c.log.classList.toggle("hidden", c.id !== id);
      c.tab.classList.toggle("active", c.id === id);
    }
    const c = conversations[id];
    c.unread = 0;
    updateBadge(c);
    input.placeholder = id === "all" ? "Message everyone (press Enter)" : `Private message to ${c.name}`;
    c.log.scrollTop = c.log.scrollHeight;
  }

  function closeConversation(id) {
    const c = conversations[id];
    if (!c) return;
    c.log.remove();
    c.tab.remove();
    delete conversations[id];
    if (active === id) switchTo("all");
  }

  function updateBadge(c) {
    c.badge.textContent = c.unread;
    c.badge.classList.toggle("hidden", c.unread === 0);
    // The red number on the chat icon = unread messages in all conversations
    const total = Object.values(conversations).reduce((sum, x) => sum + x.unread, 0);
    chatUnread.textContent = total;
    chatUnread.classList.toggle("hidden", total === 0);
  }

  // Start a private chat with someone (from the avatar menu or by clicking a name)
  function openDirectChat(id) {
    const player = scene.players[id];
    if (!player || id === scene.selfId) return;
    ensureConversation(id, player.name);
    switchTo(id);
    showPanel("chat");
    input.focus();
  }

  ensureConversation("all");
  switchTo("all");

  // ================= People list =================
  let lastPeopleKey = "";

  // Rebuild the list (only if something changed: names, statuses, rooms or the search)
  function refreshPeople() {
    const query = search.value.trim().toLowerCase();
    const people = Object.values(scene.players)
      .filter((p) => p.name.toLowerCase().includes(query))
      .sort((a, b) => (a.id === scene.selfId ? -1 : b.id === scene.selfId ? 1 : a.name.localeCompare(b.name)));
    const where = (p) => zoneAt(p.id === scene.selfId ? p.sprite.x : p.targetX, p.id === scene.selfId ? p.sprite.y : p.targetY)?.name ?? "";
    const key = query + "|" + people.map((p) => `${p.id}:${p.status}:${where(p)}`).join(",");
    if (key === lastPeopleKey) return;
    lastPeopleKey = key;

    peopleList.replaceChildren(...people.map((p) => {
      const isMe = p.id === scene.selfId;
      const item = document.createElement("li");
      item.className = "person" + (isMe ? " me" : "");

      const avatar = faceIcon(p.look, p.color);
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.style.background = toCssColor(STATUS_COLORS[p.status] ?? STATUS_COLORS.available);
      avatar.append(dot);

      const text = document.createElement("div");
      const name = document.createElement("div");
      name.className = "person-name";
      name.textContent = isMe ? `${p.name} (you)` : p.name;
      const sub = document.createElement("div");
      sub.className = "person-where";
      sub.textContent = [STATUS_WORDS[p.status], where(p)].filter(Boolean).join(" · ");
      text.append(name, sub);

      item.append(avatar, text);
      if (!isMe) item.addEventListener("click", (e) => openPlayerMenu(scene.players[p.id], e));
      return item;
    }));
  }
  search.addEventListener("input", refreshPeople);
  setInterval(refreshPeople, 1000); // people walk between rooms

  // ================= Showing messages =================
  function append(convoId, row, countUnread = true) {
    const c = conversations[convoId];
    if (!c) return;
    c.log.appendChild(row);
    while (c.log.children.length > 100) c.log.firstChild.remove(); // keep it light
    c.log.scrollTop = c.log.scrollHeight;                           // scroll to newest
    if ((convoId !== active || !chatVisible()) && countUnread) {
      c.unread++;
      updateBadge(c);
    }
  }

  function messageRow(name, color, text, senderId) {
    const row = document.createElement("div");
    const nameEl = document.createElement("span");
    nameEl.className = "msg-name";
    nameEl.style.color = toCssColor(color);
    nameEl.textContent = name + ": ";
    // Click someone's name to message them privately
    if (senderId && senderId !== scene.selfId) {
      nameEl.classList.add("clickable");
      nameEl.title = `Message ${name} privately`;
      nameEl.addEventListener("click", () => openDirectChat(senderId));
    }
    const textEl = document.createElement("span");
    // textContent (not innerHTML!) so a message like "<script>..." shows as text
    // instead of running as code in everyone's browser.
    textEl.textContent = text;
    row.append(nameEl, textEl);
    return row;
  }

  function systemRow(text) {
    const row = document.createElement("div");
    row.className = "msg-system";
    row.textContent = text;
    return row;
  }

  // ================= Sending =================
  form.addEventListener("submit", (e) => {
    e.preventDefault(); // stop the browser from reloading the page (default form behaviour)
    const text = input.value.trim();
    if (text) {
      if (active === "all") socket.emit("chat", text);
      else socket.emit("dm", { to: active, text });
    }
    input.value = "";
    input.blur(); // leave the chat box so the arrow keys move you again
  });

  // Enter = start typing, Escape = stop typing / close menu
  // Typing in any text box or dropdown (chat, search, the meeting form...)
  function isTyping() {
    const el = document.activeElement;
    if (!el) return false;
    if (el.tagName === "INPUT") return el.type !== "checkbox"; // a ticked box doesn't need the arrow keys
    return el.tagName === "SELECT" || el.tagName === "TEXTAREA";
  }

  document.addEventListener("keydown", (e) => {
    // Enter = start chatting, unless you're already typing somewhere
    if (e.key === "Enter" && !isTyping()) {
      e.preventDefault();
      showPanel("chat");
      input.focus();
    } else if (e.key === "Escape") {
      if (isTyping()) document.activeElement.blur();
      closeMenu();
    }
  });

  // While typing, forget which movement keys were held, so you don't keep walking
  document.addEventListener("focusin", () => isTyping() && scene.input.keyboard.resetKeys());
  document.addEventListener("focusout", () => scene.input.keyboard.resetKeys());

  // ================= Status =================
  statusSelect.addEventListener("change", () => {
    socket.emit("setStatus", statusSelect.value);
    statusSelect.blur(); // give the keyboard back to the game
  });

  // ================= Menu when you click someone =================
  let menuOpenEvent = null;

  function openPlayerMenu(player, event) {
    menuOpenEvent = event;
    menu.replaceChildren();

    // Header: their character's face, name, status and where they are
    const header = document.createElement("div");
    header.className = "menu-header";
    const face = faceIcon(player.look, player.color);
    const text = document.createElement("div");
    const title = document.createElement("div");
    title.className = "menu-title";
    title.textContent = player.name;
    const status = document.createElement("div");
    status.className = "menu-status";
    const where = zoneAt(player.targetX, player.targetY)?.name;
    status.textContent = [STATUS_LABELS[player.status], where].filter(Boolean).join(" · ");
    text.append(title, status);
    header.append(face, text);

    const button = (label, onClick) => {
      const btn = document.createElement("button");
      btn.textContent = label;
      btn.addEventListener("click", () => {
        closeMenu();
        onClick();
      });
      return btn;
    };
    menu.append(
      header,
      button("💬 Message", () => openDirectChat(player.id)),
      button("👋 Wave", () => {
        socket.emit("wave", player.id);
        toast(`You waved at ${player.name}`);
      }),
      button("🚶 Walk over", () => scene.walkTo(player.id))
    );

    // Show it next to the mouse, but never off the edge of the screen
    menu.classList.remove("hidden");
    menu.style.left = Math.min(event.clientX + 10, window.innerWidth - menu.offsetWidth - 10) + "px";
    menu.style.top = Math.min(event.clientY + 10, window.innerHeight - menu.offsetHeight - 10) + "px";
  }

  // ================= Notifications (top of the screen, disappear by themselves) =================
  const toasts = document.getElementById("toasts");
  function toast(text, { action, onAction } = {}) {
    const el = document.createElement("div");
    el.className = "toast";
    const span = document.createElement("span");
    span.textContent = text;
    el.append(span);
    if (action) {
      const btn = document.createElement("button");
      btn.textContent = action;
      btn.addEventListener("click", () => {
        el.remove();
        onAction();
      });
      el.append(btn);
    }
    toasts.append(el);
    setTimeout(() => el.remove(), action ? 8000 : 3000);
  }

  function closeMenu() {
    menu.classList.add("hidden");
  }

  // Clicking anywhere outside the menu closes it
  document.addEventListener("pointerdown", (e) => {
    if (e === menuOpenEvent || menu.contains(e.target)) return;
    closeMenu();
  });

  // ================= What game.js can call =================
  return {
    openPlayerMenu,
    refreshPeople,
    toast,
    showPanel,

    addMessage(msg) {
      append("all", messageRow(msg.name, msg.color, msg.text, msg.id));
    },

    // A private message, either one we received or one we sent
    addDirectMessage(dm) {
      const iSentIt = dm.from === scene.selfId;
      const otherId = iSentIt ? dm.to : dm.from;
      const otherName = iSentIt ? dm.toName : dm.fromName;
      ensureConversation(otherId, otherName);
      append(otherId, messageRow(dm.fromName, dm.color, dm.text, dm.from));
    },

    addSystemMessage(text) {
      append("all", systemRow(text), false);
    },

    // Shown in the current tab (e.g. "sending too fast")
    addNotice(text) {
      append(active, systemRow(text), false);
    },

    playerLeft(id, name) {
      if (conversations[id]) append(id, systemRow(`${name} left the office`), false);
    },

    loadHistory(history) {
      conversations.all.log.replaceChildren(); // clear first, so a reconnect doesn't duplicate
      history.forEach((msg) => append("all", messageRow(msg.name, msg.color, msg.text, msg.id), false));
    },

    // After a reconnect the server thinks we're "available" again — remind it
    resendStatus() {
      if (statusSelect.value !== "available") socket.emit("setStatus", statusSelect.value);
    },

    // True while the keyboard belongs to the chat box or status picker, not the game
    // Is the keyboard busy with a text box or a dropdown (chat, search, meeting form...)?
    isTyping,
  };
}
