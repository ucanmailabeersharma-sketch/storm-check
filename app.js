// Storm Check: the page.
// This file reads and writes the screen and localStorage. Every decision
// (sort order, counts, summary text, checking imported files) is made by the
// pure functions in logic.js, which tests/test.js checks.
//
// Safety note: people's details are always put on the page with textContent
// (inside el() below), never innerHTML. So text in an imported file can't
// run as code.

"use strict";

const STORAGE_KEY = "storm-check-data";
const LARGE_TEXT_KEY = "storm-check-large-text";
const THEME_KEY = "storm-check-theme"; // the inline script in index.html reads this key too
const MAX_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MB is far more than any real list

// Animation lengths in milliseconds. The tab bar's 250 ms slide is in styles.css.
const PANEL_MS = 220; // a new tab's panel fading and sliding in
const PANEL_SLIDE_PX = 16; // how far it slides
const FLIP_MS = 300; // cards gliding to their new places after a status tap
const FLASH_MS = 600; // the tapped card's status-color flash fading out
const TICK_MS = 200; // a tally number's small "tick" when it changes
const WINDOW_MS = 500; // a window on the street changing, for example lighting up

const HOUSE_SHAPES = 4; // house-1 to house-4 are drawn in index.html
const EMPTY_STREET = 12; // dark houses shown before anyone is on the list; only the first row shows

let state = { roundStartedAt: null, people: [] };
let editingId = null; // id of the person being edited, or null when adding
let themeChoice = "auto"; // "auto", "light" or "dark"
let shownCounts = null; // the tally numbers on screen, to spot which ones change
let shownWindows = null; // id -> status drawn on the street, to spot which windows change
let openId = null; // id of the person whose row is open, or null when all are closed
let undoStep = null; // what to put back if the volunteer taps Undo: { person, openId }

// ---------- small helpers ----------

function $(id) {
  return document.getElementById(id);
}

// Builds an element. Text always goes in through textContent.
function el(tag, attrs, children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "text") node.textContent = value;
    else if (key === "className") node.className = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children || []) {
    if (child) node.append(child);
  }
  return node;
}

// Puts drawings from index.html together into one picture. Each part is
// [symbol id, x, y, width, height]; leave the numbers out to fill the picture.
// The pictures are hidden from screen readers: the words beside them say the same thing.
const SVG_NS = "http://www.w3.org/2000/svg";

function drawing(className, viewBox, parts) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  for (const [symbol, x, y, width, height] of parts) {
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", "#" + symbol);
    if (width) {
      use.setAttribute("x", x);
      use.setAttribute("y", y);
      use.setAttribute("width", width);
      use.setAttribute("height", height);
    }
    svg.append(use);
  }
  return svg;
}

function windowMark(status) {
  return drawing("mark mark-" + status, "0 0 22 18", [["window-" + status]]);
}

// The first person gets house 1, the second house 2 and so on, round and round.
// So everyone keeps the same house while the windows change.
function houseDrawing(index, status) {
  return drawing("house mark-" + status, "0 0 48 58", [
    ["house-" + ((index % HOUSE_SHAPES) + 1)],
    ["window-" + status, 13, 34, 22, 18],
  ]);
}

function showNotice(text) {
  $("notice-text").textContent = text;
  $("notice").hidden = false;
}

function findPerson(id) {
  return state.people.find((p) => p.id === id);
}

// Replaces one person with changePerson(oldPerson).
function updatePerson(id, changePerson) {
  state.people = state.people.map((p) => (p.id === id ? changePerson(p) : p));
}

function plural(n, one, many) {
  return n + " " + (n === 1 ? one : many);
}

// ---------- motion: only when the browser can do it and the person wants it ----------
// Each check below is a "feature check": older browsers (and the pretend browser
// in tests/ui-test.js) lack some of these, and the app must still work there.

function mediaMatches(query) {
  return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

// False when the phone asks for less motion (an accessibility setting), or when
// the browser can't answer the question at all. Then everything is instant.
function motionAllowed() {
  return typeof window.matchMedia === "function" && !mediaMatches("(prefers-reduced-motion: reduce)");
}

function canAnimate(node) {
  return Boolean(node) && typeof node.animate === "function" && motionAllowed();
}

// A short "tick" on a tally number that just changed: 112% size back to 100%.
function tickNumber(node) {
  if (!canAnimate(node)) return;
  node.animate([{ transform: "scale(1.12)" }, { transform: "scale(1)" }], { duration: TICK_MS, easing: "ease-out" });
}

// ---------- saving on this device ----------

function loadState() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    showNotice("This browser is blocking storage, so the list can't be saved. Try a normal (not private) window.");
    return;
  }
  if (!raw) return;
  const result = parseImportText(raw);
  if (result.ok) {
    state = result.state;
    return;
  }
  // Keep the unreadable copy instead of losing it.
  try {
    localStorage.setItem(STORAGE_KEY + "-unreadable", raw);
  } catch (err) {
    /* nothing more we can do */
  }
  showNotice("The saved list could not be read (" + result.error + ") Starting with an empty list.");
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeState(state, new Date())));
    return true;
  } catch (err) {
    showNotice("Could not save on this device: " + err.message);
    return false;
  }
}

// ---------- drawing the page ----------

function render() {
  renderHeadline();
  renderRoundInfo();
  renderStreet();
  renderCounters();
  renderBoard();
  renderPeopleList();
  renderSummary();
  renderPrintSheet();
}

function renderHeadline() {
  $("headline").textContent = boardHeadline(state.people, state.roundStartedAt);
}

function renderRoundInfo() {
  const counts = countStatuses(state.people, state.roundStartedAt);
  const checked = counts.total - counts.unchecked;
  $("round-bar").hidden = counts.total === 0; // nothing to start yet
  $("counters").hidden = counts.total === 0;
  $("status-bar").hidden = counts.total === 0;
  if (!state.roundStartedAt) {
    $("round-info").textContent = "No round started yet.";
    $("start-round").textContent = "Start check-in round";
    $("start-round").className = "on-dusk is-main";
  } else {
    $("round-info").textContent =
      "Round started " + formatWhen(state.roundStartedAt, new Date()) + ". " + checked + " of " + counts.total + " checked.";
    $("start-round").textContent = "Start new round";
    $("start-round").className = "on-dusk";
  }
}

// One house per person, in the order they were added. The windows change; the houses stay put.
function renderStreet() {
  const street = $("street");
  street.replaceChildren();
  street.className = state.people.length === 0 ? "houses is-empty" : "houses";
  const before = shownWindows;
  shownWindows = new Map();
  if (state.people.length === 0) {
    for (let i = 0; i < EMPTY_STREET; i++) {
      street.append(el("span", { className: "house-spot" }, [houseDrawing(i, "unchecked")]));
    }
    return;
  }
  state.people.forEach((person, index) => {
    const status = currentStatus(person, state.roundStartedAt);
    shownWindows.set(person.id, status);
    const house = houseDrawing(index, status);
    street.append(
      el(
        "button",
        {
          type: "button",
          className: "house-spot" + (person.id === openId ? " is-open" : ""),
          "data-house": person.id,
          "aria-label": person.name + ": " + STATUSES[status].label,
        },
        [
          house,
          el("span", { className: "house-initials", text: initials(person.name) }),
          el("span", { className: "house-name", text: person.name.split(/\s+/)[0] }),
        ]
      )
    );
    // Only a window that just changed fades in, never the whole street.
    if (before && before.has(person.id) && before.get(person.id) !== status) lightWindow(house);
  });
}

function lightWindow(house) {
  const light = house.children[1]; // the window is drawn after the house
  if (!canAnimate(light)) return;
  light.animate([{ opacity: 0 }, { opacity: 1 }], { duration: WINDOW_MS, easing: "ease-out" });
}

function renderCounters() {
  const counts = countStatuses(state.people, state.roundStartedAt);
  const labels = { help: "Help now", noanswer: "No answer", supplies: "Supplies", unchecked: "Not checked", safe: "Safe" };
  const changed = changedCounts(shownCounts, counts); // empty on the first draw
  shownCounts = counts;
  const box = $("counters");
  box.replaceChildren();
  for (const key of COUNT_KEYS) {
    const number = el("span", { className: "counter-number", text: String(counts[key]) });
    box.append(el("div", { className: "counter status-" + key }, [windowMark(key), number, el("span", { className: "counter-label", text: labels[key] })]));
    if (changed.includes(key)) tickNumber(number);
  }
}

function renderBoard() {
  const board = $("board");
  board.replaceChildren();
  if (state.people.length === 0) {
    board.append(
      el("div", { className: "empty" }, [
        el("p", { text: "No people yet. Add the people you look after. In a storm, call down the list and mark how each one is doing. A window lights up for everyone who is safe." }),
        el("div", { className: "row" }, [
          el("button", { type: "button", className: "primary", "data-empty": "add", text: "Add a person" }),
          el("button", { type: "button", "data-empty": "demo", text: "Try it with a demo list" }),
        ]),
      ])
    );
    return;
  }
  const now = new Date();
  let group = null;
  for (const person of sortByPriority(state.people, state.roundStartedAt)) {
    const status = currentStatus(person, state.roundStartedAt);
    if (status !== group) {
      group = status;
      board.append(el("h2", { className: "group-title", text: STATUSES[status].label }));
    }
    board.append(buildCard(person, now));
  }
}

function addDetail(list, label, value) {
  if (!value) return;
  list.append(el("dt", { text: label }), el("dd", { text: value }));
}

// One person. Closed, it is a short row: who, what they need, and Call.
// Open, it adds the address, the notes box and the four results to tap.
function buildCard(person, now) {
  const status = currentStatus(person, state.roundStartedAt);
  const overdue = isNoAnswerOverdue(person, state.roundStartedAt, now);
  const open = person.id === openId;
  const bodyId = "body-" + person.id;
  const card = el("article", {
    className: "card status-" + status + (overdue ? " overdue" : "") + (open ? " is-open" : "") + (person.checkedAt ? "" : " never-checked"),
    "data-id": person.id,
  });

  const toggle = el("button", {
    type: "button",
    className: "row-toggle",
    "data-toggle": person.id,
    "aria-expanded": String(open),
    "aria-controls": bodyId,
    text: person.name,
  });
  const href = telHref(person.phone);
  card.append(
    windowMark(status),
    el("div", { className: "card-words" }, [
      el("h3", {}, [toggle]),
      person.needs ? el("p", { className: "needs", text: person.needs }) : null,
      overdue
        ? el("p", { className: "overdue-note", text: "No answer for " + formatDuration(minutesWithoutAnswer(person, state.roundStartedAt, now)) })
        : null,
      el("p", { className: "checked-at", text: checkedText(person, state.roundStartedAt, now) }),
    ])
  );
  if (href) {
    card.append(
      el("a", { className: "call-link", href: href, "aria-label": "Call " + person.name + ", " + person.phone }, [
        el("span", { text: "Call" }),
        el("span", { className: "call-number", text: " " + person.phone }),
      ])
    );
  }
  if (status === "help") {
    card.append(el("p", { className: "banner-911", text: "In a life-threatening emergency, call 911." }));
  }

  const body = el("div", { className: "card-body", id: bodyId });
  body.hidden = !open;
  const details = el("dl", { className: "details" });
  if (!href) addDetail(details, "Phone", person.phone);
  addDetail(details, "Address", person.address);
  addDetail(details, "Emergency contact", person.emergencyContact);
  if (details.children.length > 0) body.append(details);

  const notesId = "notes-" + person.id;
  body.append(el("label", { className: "notes-label", for: notesId, text: "Notes" }));
  const notes = el("textarea", {
    id: notesId,
    className: "notes",
    rows: "2",
    "data-notes-for": person.id,
    placeholder: "What they said, what they need",
  });
  notes.value = person.notes;
  body.append(notes);

  body.append(el("p", { className: "ask", text: "How are they?" }));
  const buttons = el("div", { className: "status-buttons", role: "group", "aria-label": "Status for " + person.name });
  for (const key of STATUS_BUTTONS) {
    buttons.append(
      el(
        "button",
        { type: "button", className: "status-btn btn-" + key, "data-status": key, "aria-pressed": String(status === key) },
        [windowMark(key), el("span", { text: STATUSES[key].label })]
      )
    );
  }
  body.append(buttons);
  card.append(body);
  return card;
}

function renderPeopleList() {
  $("people-count").textContent = plural(state.people.length, "person", "people");
  const list = $("people-list");
  list.replaceChildren();
  const byName = state.people.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  for (const person of byName) {
    list.append(
      el("li", { "data-id": person.id }, [
        el("div", { className: "person-info" }, [el("strong", { text: person.name }), el("span", { text: person.phone })]),
        el("div", { className: "row" }, [
          el("button", { type: "button", "data-action": "edit", "aria-label": "Edit " + person.name, text: "Edit" }),
          el("button", {
            type: "button",
            className: "danger",
            "data-action": "delete",
            "aria-label": "Delete " + person.name,
            text: "Delete",
          }),
        ]),
      ])
    );
  }
}

function renderSummary() {
  $("summary-text").value = buildSummary(state.people, state.roundStartedAt, new Date());
}

function renderPrintSheet() {
  const now = new Date();
  const sheet = $("print-sheet");
  sheet.replaceChildren(
    el("h1", { text: "Storm Check call sheet" }),
    el("p", { className: "print-meta", text: "Printed " + formatDateTime(now) + ". " + buildSummary(state.people, state.roundStartedAt, now) }),
    el("p", { className: "print-911", text: "In a life-threatening emergency, call 911." })
  );
  for (const person of sortByPriority(state.people, state.roundStartedAt)) {
    const status = currentStatus(person, state.roundStartedAt);
    const block = el("section", { className: "print-person" }, [
      el("h2", { text: person.name + "  |  " + person.phone }),
      person.needs ? el("p", { text: "Special needs: " + person.needs }) : null,
      person.address ? el("p", { text: "Address: " + person.address }) : null,
      person.emergencyContact ? el("p", { text: "Emergency contact: " + person.emergencyContact }) : null,
      el("p", { text: "Status when printed: " + STATUSES[status].label + " (" + checkedText(person, state.roundStartedAt, now) + ")" }),
      person.notes ? el("p", { text: "Notes: " + person.notes }) : null,
    ]);
    const boxes = el("p", { className: "print-boxes" });
    for (const key of STATUS_BUTTONS) {
      boxes.append(el("span", { className: "print-box" }), STATUSES[key].label);
    }
    boxes.append("   Time: ________");
    block.append(boxes, el("p", { className: "print-lines", text: "Notes: ____________________________________________" }));
    sheet.append(block);
  }
}

// ---------- tabs ----------

function showTab(name) {
  const tabs = Array.from(document.querySelectorAll("[data-tab]"));
  const from = tabs.findIndex((tab) => tab.getAttribute("aria-current") === "true");
  const to = tabs.findIndex((tab) => tab.dataset.tab === name);
  for (const tab of tabs) {
    const selected = tab.dataset.tab === name;
    tab.setAttribute("aria-current", String(selected));
    $("tab-" + tab.dataset.tab).hidden = !selected;
  }
  placeTabIndicator(true);
  // The tab bar is always in reach, so a new tab has to start at its own top.
  if (from !== to && typeof window.scrollTo === "function") window.scrollTo(0, 0);
  slidePanelIn($("tab-" + name), slideOffset(from, to, PANEL_SLIDE_PX));
}

// Moves the bar to the chosen tab. With animate = true, CSS slides it
// there (250 ms). Otherwise it jumps: on page load, on resize, when Larger text
// changes the tab widths, and when the phone asks for less motion.
function placeTabIndicator(animate) {
  const bar = $("tab-indicator");
  const tab = document.querySelectorAll('[data-tab][aria-current="true"]')[0];
  // The pretend browser in the tests has no layout, so there is nothing to measure.
  if (!bar || !tab || !bar.style || typeof tab.offsetWidth !== "number") return;
  bar.classList.toggle("is-instant", !animate || !motionAllowed());
  bar.style.transform = tabIndicatorTransform(tab.offsetLeft, tab.offsetWidth);
}

// The new panel fades in and slides the last 16px from the side you moved toward.
// Only the panel being shown moves; the old one is simply hidden.
function slidePanelIn(panel, offset) {
  if (!offset || !canAnimate(panel)) return;
  panel.animate(
    [
      { opacity: 0, transform: "translateX(" + offset + "px)" },
      { opacity: 1, transform: "translateX(0)" },
    ],
    { duration: PANEL_MS, easing: "ease-out" }
  );
}

// ---------- FLIP: cards glide to their new places ----------
// The board is rebuilt after every status tap, so cards would just jump.
// FLIP makes the jump visible:
//   First:  measure where every card is (before the redraw).
//   Last:   redraw, then measure where every card is now.
//   Invert: push each card back to its old spot with a transform.
//   Play:   animate that transform away, so the card glides into place.

function measureCards() {
  if (!motionAllowed()) return null;
  const places = new Map();
  for (const card of $("board").querySelectorAll(".card")) {
    if (typeof card.getBoundingClientRect !== "function") return null;
    places.set(card.dataset.id, card.getBoundingClientRect()); // First
  }
  return places;
}

function playFlip(firstPlaces, tappedId, status) {
  for (const card of $("board").querySelectorAll(".card")) {
    if (!canAnimate(card)) return;
    const first = firstPlaces.get(card.dataset.id);
    const move = first ? flipOffset(first, card.getBoundingClientRect()) : null; // Last, and the difference
    if (move) {
      card.animate(
        [
          { transform: "translate(" + move.x + "px, " + move.y + "px)" }, // Invert
          { transform: "none" },
        ],
        { duration: FLIP_MS, easing: "ease-out" } // Play
      );
    }
    if (card.dataset.id === tappedId) flashCard(card, status);
  }
}

// The tapped card briefly fills with its new status color, then fades back.
function flashCard(card, status) {
  if (typeof window.getComputedStyle !== "function") return;
  const style = window.getComputedStyle(card);
  const from = style.getPropertyValue("--" + status + "-bg").trim(); // for example --safe-bg
  const to = style.backgroundColor;
  if (!from || !to) return;
  card.animate([{ backgroundColor: from }, { backgroundColor: to }], { duration: FLASH_MS, easing: "ease-out" });
}

// ---------- check-in actions ----------

function startRound() {
  if (state.roundStartedAt && !confirm("Start a new round? Everyone goes back to \"Not yet checked\". Their last status stays on their card.")) {
    return;
  }
  state.roundStartedAt = new Date().toISOString();
  openId = nextToCheck(state.people, state.roundStartedAt); // open the first person to call
  forgetUndo();
  saveState();
  $("board-status").textContent = "New round started at " + formatTime(new Date()) + ".";
  render();
  if (openId) goToRow(openId); // bring their buttons on screen
}

function onBoardClick(event) {
  const empty = event.target.closest("button[data-empty]");
  if (empty) {
    if (empty.dataset.empty === "demo") loadDemo();
    else {
      showTab("people");
      formField("name").focus();
    }
    return;
  }
  const toggle = event.target.closest("button[data-toggle]");
  if (toggle) {
    openPerson(openId === toggle.dataset.toggle ? null : toggle.dataset.toggle, toggle.dataset.toggle);
    return;
  }
  const button = event.target.closest("button[data-status]");
  if (button) markPerson(button.closest(".card").dataset.id, button.dataset.status);
}

function onStreetClick(event) {
  const house = event.target.closest("button[data-house]");
  if (house) openPerson(house.dataset.house, house.dataset.house);
}

// Opens one row (id, or null to close them all), then puts the keyboard on focusId's row.
function openPerson(id, focusId) {
  openId = id;
  render();
  goToRow(focusId);
}

// The board is rebuilt on every change, so the button that was tapped is gone.
// Put the keyboard focus on a person's row, and bring the row on screen.
function goToRow(id) {
  const toggle = $("board").querySelector('[data-toggle="' + id + '"]');
  if (!toggle) return;
  toggle.focus({ preventScroll: true });
  toggle.closest(".card").scrollIntoView({ block: "nearest" });
}

// Saves a status, then moves on to the next person to call. Someone who needs
// help stays open, so their address and emergency contact are still on screen.
function markPerson(id, status) {
  const person = findPerson(id);
  if (!person) return;
  const firstPlaces = measureCards(); // null when there will be no animation
  undoStep = { person: person, openId: openId };
  updatePerson(id, (p) => applyStatus(p, status, new Date()));
  openId = status === "help" ? id : nextToCheck(state.people, state.roundStartedAt);
  saveState();
  // The row moves to a new place, so say what changed.
  $("board-status").textContent = person.name + ": " + STATUSES[status].label + " (" + formatTime(new Date()) + ")";
  $("undo").hidden = false;
  render();
  goToRow(openId || id);
  if (firstPlaces) playFlip(firstPlaces, id, status);
}

// Puts back the status from before the last tap. Notes typed since then are kept.
function undoLast() {
  if (!undoStep || !findPerson(undoStep.person.id)) return forgetUndo();
  const old = undoStep.person;
  updatePerson(old.id, (p) =>
    Object.assign({}, p, { status: old.status, checkedAt: old.checkedAt, noAnswerSince: old.noAnswerSince })
  );
  openId = old.id;
  forgetUndo();
  saveState();
  $("board-status").textContent = old.name + ": put back.";
  render();
  goToRow(old.id);
}

function forgetUndo() {
  undoStep = null;
  $("undo").hidden = true;
}

function onBoardInput(event) {
  const box = event.target.closest("textarea[data-notes-for]");
  if (!box) return;
  updatePerson(box.dataset.notesFor, (p) => Object.assign({}, p, { notes: box.value }));
  saveState();
  // No full redraw here: that would throw the cursor out of the box mid-sentence.
  renderPrintSheet();
}

// ---------- people actions ----------

function formField(name) {
  return $("person-form").elements.namedItem(name);
}

function startEditing(person) {
  editingId = person.id;
  for (const field of ["name", "phone", "address", "needs", "emergencyContact"]) {
    formField(field).value = person[field];
  }
  $("form-title").textContent = "Edit " + person.name;
  $("form-submit").textContent = "Save changes";
  $("form-cancel").hidden = false;
  $("form-errors").textContent = "";
  $("person-form").scrollIntoView({ behavior: motionAllowed() ? "smooth" : "auto", block: "start" });
  formField("name").focus({ preventScroll: true });
}

function stopEditing() {
  editingId = null;
  $("person-form").reset();
  $("form-title").textContent = "Add a person";
  $("form-submit").textContent = "Add person";
  $("form-cancel").hidden = true;
  $("form-errors").textContent = "";
}

function onFormSubmit(event) {
  event.preventDefault();
  const input = Object.fromEntries(new FormData(event.target));
  const result = validatePerson(input);
  if (!result.ok) {
    $("form-errors").textContent = result.errors.join(" ");
    return;
  }
  if (editingId && findPerson(editingId)) {
    updatePerson(editingId, (p) => Object.assign({}, p, result.fields));
    $("people-status").textContent = "Saved changes to " + result.fields.name + ".";
  } else {
    state.people = state.people.concat([createPerson(result.fields)]);
    $("people-status").textContent = "Added " + result.fields.name + ".";
  }
  saveState();
  stopEditing();
  render();
}

function onPeopleListClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const person = findPerson(button.closest("li").dataset.id);
  if (!person) return;
  if (button.dataset.action === "edit") {
    startEditing(person);
  } else if (button.dataset.action === "delete") {
    if (!confirm("Delete " + person.name + " from the list? This can't be undone.")) return;
    state.people = state.people.filter((p) => p.id !== person.id);
    if (undoStep && undoStep.person.id === person.id) forgetUndo();
    if (editingId === person.id) stopEditing();
    saveState();
    $("people-status").textContent = "Deleted " + person.name + ".";
    render();
  }
}

function loadDemo() {
  if (state.people.length > 0 && !confirm("Replace the current list of " + plural(state.people.length, "person", "people") + " with the demo list?")) {
    return;
  }
  state = { roundStartedAt: null, people: demoPeople() };
  openId = null;
  forgetUndo();
  $("board-status").textContent = "";
  stopEditing();
  saveState();
  $("people-status").textContent = "Loaded " + state.people.length + " made-up people. Open the Check-in tab to start.";
  render();
}

// ---------- handoff actions ----------

function copySummary() {
  renderSummary(); // refresh the time
  const box = $("summary-text");
  const status = $("copy-status");
  const fallback = () => {
    box.focus();
    box.select();
    status.textContent = "Couldn't copy automatically. The text is selected: copy it by hand.";
  };
  if (!navigator.clipboard || !window.isSecureContext) {
    fallback();
    return;
  }
  navigator.clipboard.writeText(box.value).then(() => {
    status.textContent = "Copied. Paste it into your group chat.";
  }, fallback);
}

function exportFile() {
  const now = new Date();
  const text = JSON.stringify(serializeState(state, now), null, 2);
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = el("a", { href: url, download: exportFileName(now) });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  $("import-status").textContent = "Exported " + plural(state.people.length, "person", "people") + " as " + exportFileName(now) + ".";
}

function importFile(event) {
  const input = event.target;
  const file = input.files && input.files[0];
  input.value = ""; // so choosing the same file again still works
  if (!file) return;
  const status = $("import-status");
  if (file.size > MAX_IMPORT_BYTES) {
    status.textContent = "That file is too big to be a Storm Check list.";
    return;
  }
  file.text().then((text) => {
    const result = parseImportText(text);
    if (!result.ok) {
      status.textContent = "Import failed: " + result.error + " Your current list was not changed.";
      return;
    }
    const incoming = result.state.people.length;
    if (
      state.people.length > 0 &&
      !confirm(
        "Replace your list of " + plural(state.people.length, "person", "people") +
          " with the " + plural(incoming, "person", "people") + " in this file?"
      )
    ) {
      status.textContent = "Import cancelled. Your current list was not changed.";
      return;
    }
    state = result.state;
    openId = state.roundStartedAt ? nextToCheck(state.people, state.roundStartedAt) : null;
    forgetUndo();
    $("board-status").textContent = "";
    stopEditing();
    saveState();
    status.textContent = "Imported " + plural(incoming, "person", "people") + ".";
    render();
  });
}

// ---------- large text ----------

function setLargeText(on) {
  document.documentElement.classList.toggle("large-text", on);
  $("large-text").setAttribute("aria-pressed", String(on));
  placeTabIndicator(false); // bigger text makes the tabs wider
  try {
    localStorage.setItem(LARGE_TEXT_KEY, on ? "1" : "0");
  } catch (err) {
    /* the setting just won't be remembered */
  }
}

function loadLargeText() {
  try {
    return localStorage.getItem(LARGE_TEXT_KEY) === "1";
  } catch (err) {
    return false;
  }
}

// ---------- theme: Auto, Light or Dark ----------
// Light or Dark puts data-theme="light" or "dark" on <html>, and styles.css
// swaps its color variables. Auto removes it, and styles.css follows the
// phone's own setting with @media (prefers-color-scheme: dark).

function applyTheme(choice) {
  themeChoice = normalizeTheme(choice);
  const root = document.documentElement;
  if (themeChoice === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", themeChoice);
  // Radio buttons: only the chosen one is "checked", and only it is reached with Tab.
  for (const option of document.querySelectorAll("[data-theme-choice]")) {
    const chosen = option.dataset.themeChoice === themeChoice;
    option.setAttribute("aria-checked", String(chosen));
    option.setAttribute("tabindex", chosen ? "0" : "-1");
  }
  updateThemeColor();
}

// The phone's browser bar matches the header color of the theme on screen.
function updateThemeColor() {
  const color = THEME_COLORS[effectiveTheme(themeChoice, mediaMatches("(prefers-color-scheme: dark)"))];
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute("content", color);
  }
}

function setTheme(choice) {
  applyTheme(choice);
  try {
    localStorage.setItem(THEME_KEY, themeChoice);
  } catch (err) {
    /* the setting just won't be remembered */
  }
}

function loadTheme() {
  try {
    return normalizeTheme(localStorage.getItem(THEME_KEY));
  } catch (err) {
    return "auto";
  }
}

// Arrow keys, Home and End move between Auto, Light and Dark.
function onThemeKey(event) {
  const option = event.target.closest("[data-theme-choice]");
  if (!option) return;
  const next = nextThemeChoice(option.dataset.themeChoice, event.key);
  if (!next) return;
  event.preventDefault(); // stop the arrow key from also scrolling the page
  setTheme(next);
  document.querySelectorAll('[data-theme-choice="' + next + '"]')[0].focus();
}

function setupTheme() {
  applyTheme(loadTheme());
  const group = $("theme-switch");
  group.addEventListener("click", (event) => {
    const option = event.target.closest("[data-theme-choice]");
    if (option) setTheme(option.dataset.themeChoice);
  });
  group.addEventListener("keydown", onThemeKey);
  // On Auto, if the phone switches between light and dark (say at sunset), update the bar color.
  if (typeof window.matchMedia === "function") {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    if (typeof query.addEventListener === "function") query.addEventListener("change", updateThemeColor);
    else if (typeof query.addListener === "function") query.addListener(updateThemeColor); // older Safari
  }
}

// Redraw once a minute so the "no answer for 30 minutes" warning appears on its own.
// Skip it while someone is typing a note, so the cursor isn't thrown out of the box.
function refreshClock() {
  const active = document.activeElement;
  if (active && active.matches && active.matches("textarea[data-notes-for]")) return;
  const card = active && active.closest ? active.closest(".card") : null;
  render();
  // The redraw replaced the button the keyboard was on, so go back to that person's row.
  const toggle = card && $("board").querySelector('[data-toggle="' + card.dataset.id + '"]');
  if (toggle) toggle.focus({ preventScroll: true });
}

// ---------- offline status ----------

function setupOffline() {
  const line = $("offline-status");
  let cacheText = "";
  const update = () => {
    line.textContent = (navigator.onLine ? "" : "No internet right now. Everything still works. ") + cacheText;
  };

  if (location.protocol === "file:") {
    cacheText = "Opened from a file on this device, so it already works without internet.";
  } else if (!window.isSecureContext || !("serviceWorker" in navigator)) {
    cacheText = "Offline saving needs an https link (GitHub Pages gives one).";
  } else {
    cacheText = "Saving the app for offline use...";
    navigator.serviceWorker
      .register("sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then(() => {
        cacheText = "Saved for offline use.";
        update();
      })
      .catch(() => {
        cacheText = "Could not save the app for offline use.";
        update();
      });
  }
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  update();
}

// ---------- start ----------

// The Display menu closes when you tap somewhere else or press Escape.
function setupDisplayMenu() {
  const menu = $("display-menu");
  window.addEventListener("click", (event) => {
    if (event && menu.open && !event.target.closest("#display-menu")) menu.open = false;
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
}

function start() {
  loadState();
  if (state.roundStartedAt) openId = nextToCheck(state.people, state.roundStartedAt);
  setupDisplayMenu();
  setupTheme();
  setLargeText(loadLargeText());
  $("large-text").addEventListener("click", () =>
    setLargeText(!document.documentElement.classList.contains("large-text"))
  );

  for (const tab of document.querySelectorAll("[data-tab]")) {
    tab.addEventListener("click", () => showTab(tab.dataset.tab));
  }
  // Keep the bar on the chosen tab when the layout changes.
  window.addEventListener("resize", () => placeTabIndicator(false));
  $("tab-strip").addEventListener("scroll", () => placeTabIndicator(false), { passive: true });
  placeTabIndicator(false);
  $("notice-close").addEventListener("click", () => {
    $("notice").hidden = true;
  });

  $("start-round").addEventListener("click", startRound);
  $("board").addEventListener("click", onBoardClick);
  $("board").addEventListener("input", onBoardInput);
  $("street").addEventListener("click", onStreetClick);
  $("undo").addEventListener("click", undoLast);

  $("person-form").addEventListener("submit", onFormSubmit);
  $("form-cancel").addEventListener("click", stopEditing);
  $("people-list").addEventListener("click", onPeopleListClick);
  $("load-demo").addEventListener("click", loadDemo);

  $("copy-summary").addEventListener("click", copySummary);
  $("export-btn").addEventListener("click", exportFile);
  $("import-file").addEventListener("change", importFile);
  $("print-btn").addEventListener("click", () => window.print());
  window.addEventListener("beforeprint", renderPrintSheet);

  setupOffline();
  render();
  setInterval(refreshClock, 60 * 1000);
}

start();
