// scheduler.js — scheduled meetings ("Standup, today 10:00, Meeting Room, 30 min").
//
// The server keeps the list and sets a timer for each meeting. When the timer fires it sends
// a "meetingStarting" message to everyone invited who is online, and their browser shows a
// pop-up with a Join button. Because the timer lives on the server, everyone gets the pop-up
// at the same moment, whatever their own computer's clock says.
//
// Meetings are kept in memory only: restarting the server forgets them (fine for now; a
// database would fix that later).

const DURATIONS = [15, 30, 45, 60, 90, 120]; // minutes
const MAX_MEETINGS = 50;
const MAX_AHEAD_MS = 7 * 24 * 60 * 60 * 1000; // up to a week ahead
const MAX_INVITES = 30;

function createScheduler({ io, players, rooms, roomNames }) {
  let meetings = []; // { id, title, room, roomName, start, end, by, invite: [names] } (invite [] = everyone)
  const timers = {}; // meeting id → its start and end timers
  let nextId = 1;

  const minute = 60 * 1000;
  const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
  const isInvited = (m, p) => m.invite.length === 0 || m.invite.some((n) => sameName(n, p.name));
  const isLive = (m, now = Date.now()) => m.start <= now && now < m.end;

  // Everyone sees the whole office calendar (sorted by start time)
  function broadcast() {
    io.emit("meetings", meetings);
  }

  // The pop-up: sent to each invited person who is online right now
  function announce(m) {
    for (const p of Object.values(players)) {
      if (isInvited(m, p)) io.to(p.id).emit("meetingStarting", m);
    }
  }

  function remove(id) {
    clearTimeout(timers[id]?.start);
    clearTimeout(timers[id]?.end);
    delete timers[id];
    meetings = meetings.filter((m) => m.id !== id);
  }

  // Check what the browser sent. Returns { meeting } or { error: "message to show" }.
  function schedule(p, data) {
    if (!data || typeof data !== "object") return { error: "Something went wrong" };
    const title = String(data.title || "").trim().slice(0, 60);
    const start = Number(data.start);
    const duration = Number(data.duration);
    const now = Date.now();

    if (!title) return { error: "Give the meeting a title" };
    if (!Number.isFinite(start) || start < now - minute) return { error: "That time has already passed" };
    if (start > now + MAX_AHEAD_MS) return { error: "You can schedule up to a week ahead" };
    if (!DURATIONS.includes(duration)) return { error: "Pick a length" };
    if (!rooms.includes(data.room)) return { error: "Pick a room" };
    if (meetings.length >= MAX_MEETINGS) return { error: "Too many meetings scheduled" };

    // Invite list: names (people are known by name; there are no accounts yet). Empty = everyone.
    let invite = [];
    if (Array.isArray(data.invite) && data.invite.length) {
      for (const n of data.invite.slice(0, MAX_INVITES)) {
        const name = String(n || "").trim().slice(0, 20);
        if (name && !invite.some((x) => sameName(x, name))) invite.push(name);
      }
      if (!invite.some((x) => sameName(x, p.name))) invite.unshift(p.name); // the organiser is always in it
    }

    // A room can only hold one meeting at a time
    const end = start + duration * minute;
    const clash = meetings.find((m) => m.room === data.room && start < m.end && m.start < end);
    if (clash) return { error: "The room is already booked then", clash };

    const m = { id: nextId++, title, room: data.room, roomName: roomNames[data.room], start, end, by: p.name, invite };
    meetings.push(m);
    meetings.sort((a, b) => a.start - b.start);
    timers[m.id] = {
      start: setTimeout(() => announce(m), Math.max(0, start - now)),
      end: setTimeout(() => {
        remove(m.id);
        broadcast();
      }, end - now),
    };
    broadcast();
    return { meeting: m };
  }

  // Only the organiser can cancel
  function cancel(p, id) {
    const m = meetings.find((x) => x.id === id);
    if (!m || !sameName(m.by, p.name)) return false;
    remove(id);
    broadcast();
    return true;
  }

  // Someone just arrived: show them the calendar, and a pop-up for anything happening right now
  function welcome(socket, p) {
    socket.emit("meetings", meetings);
    for (const m of meetings) if (isLive(m) && isInvited(m, p)) socket.emit("meetingStarting", m);
  }

  return { schedule, cancel, welcome, list: () => meetings };
}

module.exports = { createScheduler, DURATIONS };
