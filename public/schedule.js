// schedule.js — the Meetings panel: schedule a meeting, see what's coming up, and the
// pop-up that appears when a meeting starts ("Join" walks you to the room and sits you down).
//
// The server (scheduler.js) owns the list and decides when a meeting starts; this file just
// shows it. Times travel as plain numbers (milliseconds since 1970, UTC), so everyone sees
// them correctly in their own time zone.

function initSchedule(socket, scene) {
  const listEl = document.getElementById("meeting-list");
  const form = document.getElementById("meeting-form");
  const newBtn = document.getElementById("new-meeting-btn");
  const titleInput = document.getElementById("meeting-title");
  const startInput = document.getElementById("meeting-start");
  const durationSelect = document.getElementById("meeting-duration");
  const roomSelect = document.getElementById("meeting-room");
  const everyone = document.getElementById("meeting-everyone");
  const peopleBox = document.getElementById("meeting-people");
  const errorEl = document.getElementById("meeting-error");
  const liveDot = document.getElementById("meetings-live");

  let meetings = [];
  const shown = new Set(); // meetings we've already popped up, so a reconnect doesn't repeat them

  // ---------- Time helpers ----------
  const pad = (n) => String(n).padStart(2, "0");
  // A Date → the "2026-12-08T15:30" text a datetime-local input wants (in local time)
  const toInputValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  function dayName(ms) {
    const day = new Date(ms).setHours(0, 0, 0, 0);
    const today = new Date().setHours(0, 0, 0, 0);
    if (day === today) return "Today";
    if (day === today + 86400000) return "Tomorrow";
    return new Date(ms).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  }
  const when = (m) => `${dayName(m.start)}, ${clock(m.start)} – ${clock(m.end)}`;
  const isLive = (m) => m.start <= Date.now() && Date.now() < m.end;
  const amInvited = (m) => {
    const me = scene.me?.name?.toLowerCase();
    return m.invite.length === 0 || m.invite.some((n) => n.toLowerCase() === me);
  };

  // ---------- The form ----------
  // Rooms you can book = the private rooms on the map
  for (const id of PRIVATE_ROOMS) roomSelect.add(new Option(ZONE_NAMES[id], id));

  function openForm() {
    // Default: the next half hour, e.g. at 14:10 → 14:30
    const d = new Date();
    d.setSeconds(0, 0);
    d.setMinutes(d.getMinutes() < 30 ? 30 : 60);
    startInput.value = toInputValue(d);
    startInput.min = toInputValue(new Date());
    titleInput.value = "";
    everyone.checked = true;
    peopleBox.classList.add("hidden");
    errorEl.textContent = "";
    form.classList.remove("hidden");
    newBtn.classList.add("hidden");
    titleInput.focus();
  }
  function closeForm() {
    form.classList.add("hidden");
    newBtn.classList.remove("hidden");
  }
  newBtn.addEventListener("click", openForm);
  document.getElementById("meeting-cancel-btn").addEventListener("click", closeForm);

  // Untick "Everyone" to pick people (from who's online now)
  everyone.addEventListener("change", () => {
    peopleBox.classList.toggle("hidden", everyone.checked);
    if (everyone.checked) return;
    peopleBox.replaceChildren();
    const others = Object.values(scene.players).filter((p) => p.id !== scene.selfId);
    if (others.length === 0) peopleBox.textContent = "Nobody else is online right now.";
    for (const p of others) {
      const label = document.createElement("label");
      label.className = "check";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = p.name;
      label.append(box, " " + p.name);
      peopleBox.append(label);
    }
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault(); // don't reload the page
    const invite = everyone.checked ? [] : [...peopleBox.querySelectorAll("input:checked")].map((b) => b.value);
    if (!everyone.checked && invite.length === 0) {
      errorEl.textContent = "Pick at least one person, or tick Everyone";
      return;
    }
    const data = {
      title: titleInput.value,
      start: new Date(startInput.value).getTime(), // the input is in local time; this makes it UTC ms
      duration: Number(durationSelect.value),
      room: roomSelect.value,
      invite,
    };
    socket.emit("scheduleMeeting", data, (res) => {
      if (res.error) {
        errorEl.textContent = res.clash ? `${res.error} (${res.clash.title}, ${when(res.clash)})` : res.error;
        return;
      }
      closeForm();
      scene.ui.toast(`📅 "${res.meeting.title}" scheduled for ${dayName(res.meeting.start).toLowerCase()} at ${clock(res.meeting.start)}`);
    });
  });

  // ---------- The list ----------
  function render() {
    listEl.replaceChildren();
    if (meetings.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty";
      empty.textContent = "Nothing scheduled yet.";
      listEl.append(empty);
    }
    for (const m of meetings) {
      const li = document.createElement("li");
      li.className = "meeting" + (isLive(m) ? " live" : "");
      li.dataset.id = m.id;

      const top = document.createElement("div");
      top.className = "meeting-top";
      const title = document.createElement("strong");
      title.textContent = m.title;
      top.append(title);
      if (isLive(m)) {
        const now = document.createElement("span");
        now.className = "live-badge";
        now.textContent = "Now";
        top.append(now);
      }

      const info = document.createElement("div");
      info.className = "meeting-info";
      info.textContent = `${when(m)} · ${m.roomName}`;
      const who = document.createElement("div");
      who.className = "meeting-info";
      who.textContent = `By ${m.by} · ${m.invite.length ? m.invite.join(", ") : "Everyone"}`;

      const actions = document.createElement("div");
      actions.className = "meeting-actions";
      if (isLive(m)) actions.append(button("Join", () => join(m), "primary"));
      if (m.by.toLowerCase() === scene.me?.name?.toLowerCase()) {
        actions.append(button("Cancel meeting", () => socket.emit("cancelMeeting", m.id), "secondary"));
      }

      li.append(top, info, who);
      if (actions.children.length) li.append(actions);
      listEl.append(li);
    }
    // A green dot on the calendar icon while a meeting you're invited to is on
    liveDot.classList.toggle("hidden", !meetings.some((m) => isLive(m) && amInvited(m)));
  }

  function button(text, onClick, kind) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = kind;
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  }

  // "Join": walk to the room and sit on a free chair
  function join(m) {
    document.querySelector(`.meeting-popup[data-id="${m.id}"]`)?.remove();
    scene.goToRoom(m.room);
  }

  socket.on("meetings", (list) => {
    meetings = list;
    render();
  });
  // "Now" badges appear and disappear as time passes
  setInterval(render, 15000);

  // ---------- The pop-up when a meeting starts ----------
  socket.on("meetingStarting", (m) => {
    if (shown.has(m.id)) return;
    shown.add(m.id);
    render();
    chime();

    const card = document.createElement("div");
    card.className = "meeting-popup";
    card.dataset.id = m.id;
    const icon = document.createElement("div");
    icon.className = "popup-icon";
    icon.textContent = "📅";
    const text = document.createElement("div");
    text.className = "popup-text";
    const title = document.createElement("strong");
    title.textContent = m.title;
    const sub = document.createElement("span");
    sub.textContent = `${isLive(m) && Date.now() - m.start > 60000 ? "Started" : "Starting now"} · ${m.roomName} · until ${clock(m.end)}`;
    text.append(title, sub);
    const later = button("Later", () => card.remove(), "secondary");
    const joinBtn = button("Join", () => join(m), "primary");
    card.append(icon, text, later, joinBtn);
    document.getElementById("toasts").prepend(card);
    // It goes away by itself when the meeting ends
    setTimeout(() => card.remove(), Math.max(0, m.end - Date.now()));
  });

  // A soft two-note "ding-dong", made with the Web Audio API (no sound file needed)
  function chime() {
    try {
      const audio = new AudioContext();
      [[880, 0], [660, 0.18]].forEach(([freq, at]) => {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, audio.currentTime + at);
        gain.gain.exponentialRampToValueAtTime(0.15, audio.currentTime + at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + at + 0.5);
        osc.connect(gain).connect(audio.destination);
        osc.start(audio.currentTime + at);
        osc.stop(audio.currentTime + at + 0.55);
      });
      setTimeout(() => audio.close(), 1200);
    } catch {
      // no sound allowed yet: the pop-up is enough
    }
  }

  render();
  return { list: () => meetings };
}
