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

let state = { roundStartedAt: null, people: [] };
let editingId = null; // id of the person being edited, or null when adding
let themeChoice = "auto"; // "auto", "light" or "dark"
let shownCounts = null; // the tally numbers on screen, to spot which ones change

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
  renderRoundInfo();
  renderCounters();
  renderBoard();
  renderPeopleList();
  renderSummary();
  renderPrintSheet();
}

function renderRoundInfo() {
  const counts = countStatuses(state.people, state.roundStartedAt);
  const checked = counts.total - counts.unchecked;
  if (!state.roundStartedAt) {
    $("round-info").textContent = "No round started yet.";
    $("start-round").textContent = "Start check-in round";
  } else {
    $("round-info").textContent =
      "Round started " + formatWhen(state.roundStartedAt, new Date()) + ". " + checked + " of " + counts.total + " checked.";
    $("start-round").textContent = "Start new round";
  }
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
    box.append(el("div", { className: "counter status-" + key }, [number, el("span", { className: "counter-label", text: labels[key] })]));
    if (changed.includes(key)) tickNumber(number);
  }
}

function renderBoard() {
  const board = $("board");
  board.replaceChildren();
  if (state.people.length === 0) {
    board.append(
      el("p", { className: "empty", text: "No people yet. Add people on the People tab, or load demo data there." })
    );
    return;
  }
  const now = new Date();
  for (const person of sortByPriority(state.people, state.roundStartedAt)) {
    board.append(buildCard(person, now));
  }
}

function addDetail(list, label, value) {
  if (!value) return;
  list.append(el("dt", { text: label }), el("dd", { text: value }));
}

function buildCard(person, now) {
  const status = currentStatus(person, state.roundStartedAt);
  const overdue = isNoAnswerOverdue(person, state.roundStartedAt, now);
  const card = el("article", { className: "card status-" + status + (overdue ? " overdue" : ""), "data-id": person.id });

  if (status === "help") {
    card.append(el("p", { className: "banner-911", text: "In a life-threatening emergency, call 911." }));
  }

  card.append(
    el("div", { className: "card-head" }, [
      el("h3", { text: person.name }),
      el("span", { className: "badge", text: STATUSES[status].label }),
    ])
  );

  const href = telHref(person.phone);
  if (href) card.append(el("a", { className: "call-link", href: href, text: "Call " + person.phone }));

  const details = el("dl", { className: "details" });
  addDetail(details, "Special needs", person.needs);
  addDetail(details, "Address", person.address);
  addDetail(details, "Emergency contact", person.emergencyContact);
  if (details.children.length > 0) card.append(details);

  if (overdue) {
    const minutes = minutesWithoutAnswer(person, state.roundStartedAt, now);
    card.append(el("p", { className: "overdue-note", text: "No answer for " + formatDuration(minutes) }));
  }
  card.append(el("p", { className: "checked-at", text: checkedText(person, state.roundStartedAt, now) }));

  const buttons = el("div", { className: "status-buttons", role: "group", "aria-label": "Status for " + person.name });
  for (const key of STATUS_BUTTONS) {
    buttons.append(
      el("button", {
        type: "button",
        className: "status-btn btn-" + key,
        "data-status": key,
        "aria-pressed": String(status === key),
        text: STATUSES[key].label,
      })
    );
  }
  card.append(buttons);

  const notesId = "notes-" + person.id;
  card.append(el("label", { className: "notes-label", for: notesId, text: "Notes" }));
  const notes = el("textarea", {
    id: notesId,
    className: "notes",
    rows: "2",
    "data-notes-for": person.id,
    placeholder: "What they said, what they need",
  });
  notes.value = person.notes;
  card.append(notes);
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
  const from = tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
  const to = tabs.findIndex((tab) => tab.dataset.tab === name);
  for (const tab of tabs) {
    const selected = tab.dataset.tab === name;
    tab.setAttribute("aria-selected", String(selected));
    $("tab-" + tab.dataset.tab).hidden = !selected;
  }
  placeTabIndicator(true);
  slidePanelIn($("tab-" + name), slideOffset(from, to, PANEL_SLIDE_PX));
}

// Moves the amber bar under the chosen tab. With animate = true, CSS slides it
// there (250 ms). Otherwise it jumps: on page load, on resize, when Larger text
// changes the tab widths, and when the phone asks for less motion.
function placeTabIndicator(animate) {
  const bar = $("tab-indicator");
  const tab = document.querySelectorAll('[data-tab][aria-selected="true"]')[0];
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
  saveState();
  $("board-status").textContent = "New round started at " + formatTime(new Date()) + ".";
  render();
}

function onBoardClick(event) {
  const button = event.target.closest("button[data-status]");
  if (!button) return;
  const card = button.closest(".card");
  const person = findPerson(card.dataset.id);
  if (!person) return;
  const firstPlaces = measureCards(); // null when there will be no animation
  updatePerson(person.id, (p) => applyStatus(p, button.dataset.status, new Date()));
  saveState();
  // The card may jump to a new place, so say what changed.
  $("board-status").textContent = person.name + ": " + STATUSES[button.dataset.status].label + " (" + formatTime(new Date()) + ")";
  render();
  if (firstPlaces) playFlip(firstPlaces, person.id, button.dataset.status);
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
    if (editingId === person.id) stopEditing();
    saveState();
    $("people-status").textContent = "Deleted " + person.name + ".";
    render();
  }
}

function loadDemo() {
  if (state.people.length > 0 && !confirm("Replace the current list of " + plural(state.people.length, "person", "people") + " with demo data?")) {
    return;
  }
  state = { roundStartedAt: null, people: demoPeople() };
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
  render();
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

function start() {
  loadState();
  setupTheme();
  setLargeText(loadLargeText());
  $("large-text").addEventListener("click", () =>
    setLargeText(!document.documentElement.classList.contains("large-text"))
  );

  for (const tab of document.querySelectorAll("[data-tab]")) {
    tab.addEventListener("click", () => showTab(tab.dataset.tab));
  }
  // Keep the amber tab bar under the chosen tab when the layout changes.
  window.addEventListener("resize", () => placeTabIndicator(false));
  $("tab-strip").addEventListener("scroll", () => placeTabIndicator(false), { passive: true });
  placeTabIndicator(false);
  $("notice-close").addEventListener("click", () => {
    $("notice").hidden = true;
  });

  $("start-round").addEventListener("click", startRound);
  $("board").addEventListener("click", onBoardClick);
  $("board").addEventListener("input", onBoardInput);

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
