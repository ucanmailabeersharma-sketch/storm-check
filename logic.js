// Storm Check logic: pure functions only.
// "Pure" means each function only looks at its inputs and returns a result.
// None of them touch the page, localStorage or the clock, so tests/test.js can
// check them with Node and get the same answer every time.
//
// The browser loads this file with a <script> tag, so these names become globals
// that app.js can use. Node loads it with require(), through module.exports at the bottom.

"use strict";

const APP_ID = "storm-check";
const DATA_VERSION = 1;

// Lower rank = more urgent = higher on the board.
const STATUSES = {
  help: { label: "Needs help now", rank: 0 },
  noanswer: { label: "No answer", rank: 1 },
  supplies: { label: "Needs supplies", rank: 2 },
  unchecked: { label: "Not yet checked", rank: 3 },
  safe: { label: "Safe", rank: 4 },
};

// The four buttons on each card, in the order they appear.
const STATUS_BUTTONS = ["safe", "supplies", "help", "noanswer"];

const PERSON_TEXT_FIELDS = ["name", "phone", "address", "needs", "emergencyContact"];

// ---------- small helpers ----------

function cleanText(value) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

function isDateString(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function makeId() {
  return "p-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

function fail(error) {
  return { ok: false, error: error };
}

// ---------- status and priority ----------

// What a person's status is in the current round.
// Starting a round does not erase anything: it only records a time.
// Anyone last checked before that time counts as "unchecked" for this round.
function currentStatus(person, roundStartedAt) {
  if (!person.checkedAt || !STATUSES[person.status]) return "unchecked";
  if (roundStartedAt && Date.parse(person.checkedAt) < Date.parse(roundStartedAt)) return "unchecked";
  return person.status;
}

// Returns a NEW array, most urgent first. Same status: alphabetical by name.
function sortByPriority(people, roundStartedAt) {
  return people.slice().sort(function (a, b) {
    const diff =
      STATUSES[currentStatus(a, roundStartedAt)].rank - STATUSES[currentStatus(b, roundStartedAt)].rank;
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

function countStatuses(people, roundStartedAt) {
  const counts = { help: 0, noanswer: 0, supplies: 0, unchecked: 0, safe: 0, total: people.length };
  for (const person of people) {
    counts[currentStatus(person, roundStartedAt)] += 1;
  }
  return counts;
}

// Returns a NEW person object with the status set and the check time recorded.
// noAnswerSince remembers the FIRST unanswered call. Tapping "No answer" again
// keeps that time, so a second failed call doesn't restart the 30-minute clock.
function applyStatus(person, status, now) {
  if (!STATUSES[status] || status === "unchecked") {
    throw new Error("Unknown status: " + status);
  }
  const time = new Date(now).toISOString();
  let noAnswerSince = null;
  if (status === "noanswer") {
    noAnswerSince = person.status === "noanswer" ? person.noAnswerSince || person.checkedAt || time : time;
  }
  return Object.assign({}, person, { status: status, checkedAt: time, noAnswerSince: noAnswerSince });
}

const NO_ANSWER_ALERT_MINUTES = 30;

// Whole minutes since the first unanswered call, or null if the person isn't "No answer" this round.
function minutesWithoutAnswer(person, roundStartedAt, now) {
  if (currentStatus(person, roundStartedAt) !== "noanswer") return null;
  const since = Date.parse(person.noAnswerSince || person.checkedAt);
  return Math.max(0, Math.floor((new Date(now).getTime() - since) / 60000));
}

// True when someone has not answered for MORE than 30 minutes.
function isNoAnswerOverdue(person, roundStartedAt, now) {
  const minutes = minutesWithoutAnswer(person, roundStartedAt, now);
  return minutes !== null && minutes > NO_ANSWER_ALERT_MINUTES;
}

// 47 -> "47 minutes", 65 -> "1 hr 5 min"
function formatDuration(minutes) {
  if (minutes < 60) return minutes + (minutes === 1 ? " minute" : " minutes");
  return Math.floor(minutes / 60) + " hr " + (minutes % 60) + " min";
}

// ---------- text for people ----------

// "7:42 PM" in the device's local time. Written by hand so it never depends on
// the browser's language settings.
function formatTime(date) {
  const d = new Date(date);
  let hours = d.getHours();
  const minutes = d.getMinutes();
  const suffix = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return hours + ":" + String(minutes).padStart(2, "0") + " " + suffix;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "Dec 6, 7:42 PM"
function formatDateTime(date) {
  const d = new Date(date);
  return MONTHS[d.getMonth()] + " " + d.getDate() + ", " + formatTime(d);
}

// Just the time if it was today, otherwise the date too. A storm can last days.
function formatWhen(date, now) {
  const d = new Date(date);
  const n = new Date(now);
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay ? formatTime(d) : formatDateTime(d);
}

// The "last checked" line on each card.
function checkedText(person, roundStartedAt, now) {
  const status = currentStatus(person, roundStartedAt);
  if (status !== "unchecked") return "Checked " + formatWhen(person.checkedAt, now);
  if (person.checkedAt && STATUSES[person.status] && person.status !== "unchecked") {
    return "Not checked this round. Last: " + STATUSES[person.status].label + ", " + formatWhen(person.checkedAt, now);
  }
  return "Not checked yet";
}

// [status key, word for 1 person, word for 2+ people], in the order they appear in the summary.
const SUMMARY_PARTS = [
  ["safe", "safe", "safe"],
  ["supplies", "needs supplies", "need supplies"],
  ["help", "needs help now", "need help now"],
  ["noanswer", "no answer", "no answer"],
  ["unchecked", "not yet checked", "not yet checked"],
];

// Plain text for a group chat. Counts only, no names, so seniors' details
// are not pasted into a chat.
function buildSummary(people, roundStartedAt, now) {
  const head = "Storm Check " + formatTime(now) + ": ";
  if (people.length === 0) return head + "no people on the list yet";
  const counts = countStatuses(people, roundStartedAt);
  const parts = [];
  for (const [key, one, many] of SUMMARY_PARTS) {
    const n = counts[key];
    if (n > 0) parts.push(n + " " + (n === 1 ? one : many));
  }
  return head + parts.join(", ");
}

// "770-555-0101" -> "tel:7705550101". Returns null if there are too few digits to call.
function telHref(phone) {
  const text = cleanText(phone);
  const digits = text.replace(/\D/g, "");
  if (digits.length < 7) return null;
  return "tel:" + (text.startsWith("+") ? "+" : "") + digits;
}

// ---------- adding and editing people ----------

// Checks the add/edit form. Returns { ok: true, fields } or { ok: false, errors: [...] }.
function validatePerson(input) {
  const fields = {};
  for (const name of PERSON_TEXT_FIELDS) fields[name] = cleanText(input[name]);
  const errors = [];
  if (!fields.name) errors.push("Name is required.");
  if (!fields.phone) errors.push("Phone is required.");
  else if (!telHref(fields.phone)) errors.push("Phone needs at least 7 digits.");
  if (errors.length > 0) return { ok: false, errors: errors };
  return { ok: true, fields: fields };
}

function createPerson(fields) {
  return Object.assign({ id: makeId() }, fields, { status: "unchecked", notes: "", checkedAt: null, noAnswerSince: null });
}

// ---------- saving, export and import ----------

// The shape written to localStorage and to exported files.
function serializeState(state, now) {
  return {
    app: APP_ID,
    version: DATA_VERSION,
    savedAt: new Date(now).toISOString(),
    roundStartedAt: state.roundStartedAt,
    people: state.people,
  };
}

// Checks data read from localStorage or an imported file, and rebuilds it with
// only the fields the app knows. All or nothing: one bad entry rejects the whole
// file, and the message says which entry.
// Returns { ok: true, state } or { ok: false, error }.
function normalizeState(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("This is not a Storm Check list.");
  if (raw.app !== APP_ID) return fail("This file was not made by Storm Check.");
  if (raw.version !== DATA_VERSION) return fail("This file is from a different version of Storm Check.");
  if (!Array.isArray(raw.people)) return fail("The file has no list of people.");
  if (raw.roundStartedAt != null && !isDateString(raw.roundStartedAt)) {
    return fail("The round start time is not a valid date.");
  }

  const seenIds = new Set();
  const people = [];
  for (let i = 0; i < raw.people.length; i++) {
    const p = raw.people[i];
    const where = "Person " + (i + 1);
    if (!p || typeof p !== "object" || Array.isArray(p)) return fail(where + " is not a valid entry.");
    const name = cleanText(p.name);
    if (!name) return fail(where + " has no name.");
    const status = p.status == null ? "unchecked" : p.status;
    if (!STATUSES[status]) return fail(where + " (" + name + ") has an unknown status.");
    if (p.checkedAt != null && !isDateString(p.checkedAt)) {
      return fail(where + " (" + name + ") has a check time that is not a valid date.");
    }
    if (p.noAnswerSince != null && !isDateString(p.noAnswerSince)) {
      return fail(where + " (" + name + ") has a no-answer time that is not a valid date.");
    }
    let id = typeof p.id === "string" && p.id ? p.id : makeId();
    if (seenIds.has(id)) id = makeId();
    seenIds.add(id);

    const person = { id: id };
    for (const field of PERSON_TEXT_FIELDS) person[field] = cleanText(p[field]);
    person.notes = cleanText(p.notes);
    person.status = status;
    person.checkedAt = p.checkedAt == null ? null : p.checkedAt;
    person.noAnswerSince = p.noAnswerSince == null ? null : p.noAnswerSince;
    people.push(person);
  }
  return { ok: true, state: { roundStartedAt: raw.roundStartedAt == null ? null : raw.roundStartedAt, people: people } };
}

function parseImportText(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return fail("This file is not valid JSON, so it can't be a Storm Check list.");
  }
  return normalizeState(raw);
}

// "storm-check-2026-12-06-1942.json", in local time.
function exportFileName(now) {
  const d = new Date(now);
  const pad = function (n) {
    return String(n).padStart(2, "0");
  };
  return (
    "storm-check-" + d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
    "-" + pad(d.getHours()) + pad(d.getMinutes()) + ".json"
  );
}

// ---------- demo data ----------

// Made-up people for trying the app. 555-0100 to 555-0199 numbers are reserved
// for fiction in North America, so none of these can ring a real phone.
function demoPeople() {
  const rows = [
    ["Margaret Hollis", "770-555-0101", "Brick ranch house, ramp at the side door", "Oxygen concentrator (needs power); uses a walker", "Son, David: 770-555-0151"],
    ["Walter Price", "770-555-0102", "Apartment 2B, ground floor", "Insulin kept in the fridge", "Daughter, Lena: 770-555-0152"],
    ["Dorothy Kim", "770-555-0103", "Yellow house, gravel driveway", "Hard of hearing", "Neighbor, Mr. Ortiz: 770-555-0153"],
    ["Harold Jenkins", "770-555-0104", "Mobile home, lot 14", "Uses a wheelchair", "Niece, Carla: 770-555-0154"],
    ["Evelyn Brooks", "770-555-0105", "Townhouse, end unit", "Daily blood pressure medication", "Son, Marcus: 770-555-0155"],
    ["Frank Delgado", "770-555-0106", "Farmhouse with a long driveway", "Heart condition", "Sister-in-law, Rosa: 770-555-0156"],
    ["Gloria Chen", "770-555-0107", "Senior apartments, room 118", "Lives alone, no car", "Friend, Pat: 770-555-0157"],
    ["Ray Whitfield", "770-555-0108", "Cabin on a hill road", "Uses a cane", "Grandson, Tyler: 770-555-0158"],
  ];
  return rows.map(function (row) {
    return createPerson({ name: row[0], phone: row[1], address: row[2], needs: row[3], emergencyContact: row[4] });
  });
}

// ---------- the street and the list ----------

// The next person to call: the first one not yet checked this round, A to Z.
// Returns their id, or null when everyone has been checked.
function nextToCheck(people, roundStartedAt) {
  const next = sortByPriority(people, roundStartedAt).find(function (p) {
    return currentStatus(p, roundStartedAt) === "unchecked";
  });
  return next ? next.id : null;
}

// The big line above the street: the one thing a volunteer should know right now.
// It goes in the same order as the list: help first, then who is left, then who is quiet.
function boardHeadline(people, roundStartedAt) {
  if (people.length === 0) return "Check on every senior when the power goes out.";
  const counts = countStatuses(people, roundStartedAt);
  const say = function (status, one, many) {
    if (counts[status] > 1) return counts[status] + " people " + many;
    const person = people.find(function (p) {
      return currentStatus(p, roundStartedAt) === status;
    });
    return person.name + " " + one;
  };
  if (counts.help > 0) return say("help", "needs help now", "need help now");
  if (counts.unchecked > 0) {
    const started = counts.unchecked < counts.total;
    return counts.unchecked + (counts.unchecked === 1 ? " person " : " people ") + (started ? "left to check" : "to check on");
  }
  if (counts.noanswer > 0) return say("noanswer", "hasn't answered", "haven't answered");
  if (counts.supplies > 0) return say("supplies", "needs supplies", "need supplies");
  return "Everyone is safe";
}

// "Margaret Hollis" -> "MH", "Cher" -> "C". Shown under each house on a phone.
function initials(name) {
  const words = cleanText(name).split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = [words[0]].concat(words.length > 1 ? [words[words.length - 1]] : []);
  return letters
    .map(function (word) {
      return Array.from(word)[0].toUpperCase();
    })
    .join("");
}

// ---------- display: theme and motion ----------
// These decide how the page looks and moves. app.js does the actual drawing.

// The Theme buttons: Auto follows the phone's light/dark setting.
const THEMES = ["auto", "light", "dark"];

// The browser bar color for each theme. It matches the header (--header in styles.css).
const THEME_COLORS = { light: "#27476a", dark: "#1a314b" };

// Anything saved that isn't a known theme (missing, old, or edited by hand) means Auto.
function normalizeTheme(value) {
  return THEMES.includes(value) ? value : "auto";
}

// The theme actually on screen: the volunteer's choice, or the phone's setting for Auto.
function effectiveTheme(choice, systemPrefersDark) {
  const theme = normalizeTheme(choice);
  if (theme !== "auto") return theme;
  return systemPrefersDark ? "dark" : "light";
}

// Arrow keys move through the Theme buttons and wrap around at the ends,
// the usual keyboard pattern for a group of radio buttons.
// Returns the theme to move to, or null for any other key.
function nextThemeChoice(current, key) {
  const i = THEMES.indexOf(normalizeTheme(current));
  if (key === "ArrowRight" || key === "ArrowDown") return THEMES[(i + 1) % THEMES.length];
  if (key === "ArrowLeft" || key === "ArrowUp") return THEMES[(i - 1 + THEMES.length) % THEMES.length];
  if (key === "Home") return THEMES[0];
  if (key === "End") return THEMES[THEMES.length - 1];
  return null;
}

// How far (in px) a new tab's panel starts from where it ends up.
// Moving to a tab on the right: +distance, so it slides in from the right.
// Moving left: -distance. Same tab or an unknown one: 0, no slide.
function slideOffset(fromIndex, toIndex, distance) {
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return 0;
  return toIndex > fromIndex ? distance : -distance;
}

// FLIP: how far a card has to be pushed back to sit where it was before the re-sort.
// first and last are boxes with left and top (from getBoundingClientRect).
// Returns null when it moved less than half a pixel: nothing worth animating.
function flipOffset(first, last) {
  const x = first.left - last.left;
  const y = first.top - last.top;
  if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) return null;
  return { x: x, y: y };
}

// Which tally numbers changed since the last time they were drawn.
// On the first draw there is nothing to compare with, so nothing "changed".
const COUNT_KEYS = ["help", "noanswer", "supplies", "unchecked", "safe"];

function changedCounts(before, after) {
  if (!before) return [];
  return COUNT_KEYS.filter(function (key) {
    return before[key] !== after[key];
  });
}

// The CSS transform that puts the 1px-wide tab bar under a tab:
// move it to the tab's left edge, then stretch it to the tab's width.
function tabIndicatorTransform(left, width) {
  return "translateX(" + left + "px) scaleX(" + width + ")";
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    APP_ID,
    DATA_VERSION,
    STATUSES,
    STATUS_BUTTONS,
    currentStatus,
    sortByPriority,
    nextToCheck,
    boardHeadline,
    initials,
    countStatuses,
    applyStatus,
    NO_ANSWER_ALERT_MINUTES,
    minutesWithoutAnswer,
    isNoAnswerOverdue,
    formatDuration,
    formatTime,
    formatDateTime,
    formatWhen,
    checkedText,
    buildSummary,
    telHref,
    validatePerson,
    createPerson,
    serializeState,
    normalizeState,
    parseImportText,
    exportFileName,
    demoPeople,
    THEMES,
    THEME_COLORS,
    normalizeTheme,
    effectiveTheme,
    nextThemeChoice,
    slideOffset,
    flipOffset,
    COUNT_KEYS,
    changedCounts,
    tabIndicatorTransform,
  };
}
