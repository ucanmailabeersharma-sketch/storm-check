// Tests for Storm Check's logic. Run with:  node tests/test.js
// Uses only Node's built-in test runner (node:test) and assert, so nothing to install.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const L = require(path.join(__dirname, "..", "logic.js"));

// Times are built from local date parts, so the tests pass in any time zone.
const ROUND = new Date(2026, 11, 6, 19, 30).toISOString(); // 7:30 PM
const BEFORE_ROUND = new Date(2026, 11, 6, 18, 0).toISOString(); // 6:00 PM
const IN_ROUND = new Date(2026, 11, 6, 19, 35).toISOString(); // 7:35 PM
const NOW = new Date(2026, 11, 6, 19, 42); // 7:42 PM

function person(name, status, checkedAt) {
  return {
    id: "id-" + name,
    name: name,
    phone: "770-555-0100",
    address: "",
    needs: "",
    emergencyContact: "",
    notes: "",
    status: status || "unchecked",
    checkedAt: checkedAt === undefined ? (status && status !== "unchecked" ? IN_ROUND : null) : checkedAt,
    noAnswerSince: null,
  };
}

// ---------- status and priority ----------

test("currentStatus: never checked means not yet checked", () => {
  assert.equal(L.currentStatus(person("A"), ROUND), "unchecked");
});

test("currentStatus: a check from before the round counts as not yet checked", () => {
  assert.equal(L.currentStatus(person("A", "safe", BEFORE_ROUND), ROUND), "unchecked");
});

test("currentStatus: a check during the round counts", () => {
  assert.equal(L.currentStatus(person("A", "help", IN_ROUND), ROUND), "help");
});

test("currentStatus: with no round started, the last check counts", () => {
  assert.equal(L.currentStatus(person("A", "supplies", BEFORE_ROUND), null), "supplies");
});

test("sortByPriority: help, no answer, supplies, not yet checked, safe", () => {
  const people = [
    person("Safe Sam", "safe"),
    person("Unchecked Una"),
    person("Supplies Sue", "supplies"),
    person("Noanswer Ned", "noanswer"),
    person("Help Hal", "help"),
  ];
  const order = L.sortByPriority(people, ROUND).map((p) => p.name);
  assert.deepEqual(order, ["Help Hal", "Noanswer Ned", "Supplies Sue", "Unchecked Una", "Safe Sam"]);
});

test("sortByPriority: same status is sorted by name, ignoring capital letters", () => {
  const people = [person("carl", "safe"), person("Bea", "safe"), person("Al", "safe")];
  assert.deepEqual(L.sortByPriority(people, ROUND).map((p) => p.name), ["Al", "Bea", "carl"]);
});

test("sortByPriority: does not change the original array", () => {
  const people = [person("Safe Sam", "safe"), person("Help Hal", "help")];
  const copy = people.slice();
  L.sortByPriority(people, ROUND);
  assert.deepEqual(people, copy);
});

test("sortByPriority: last round's 'needs help' drops to not yet checked when a new round starts", () => {
  const people = [person("Old Help", "help", BEFORE_ROUND), person("New Supplies", "supplies", IN_ROUND)];
  assert.deepEqual(L.sortByPriority(people, ROUND).map((p) => p.name), ["New Supplies", "Old Help"]);
});

test("countStatuses: counts each status and the total", () => {
  const people = [
    person("A", "safe"),
    person("B", "safe"),
    person("C", "help"),
    person("D", "noanswer"),
    person("E"),
    person("F", "safe", BEFORE_ROUND),
  ];
  assert.deepEqual(L.countStatuses(people, ROUND), {
    help: 1,
    noanswer: 1,
    supplies: 0,
    unchecked: 2,
    safe: 2,
    total: 6,
  });
});

test("applyStatus: sets status and check time, returns a new object", () => {
  const before = person("A");
  const after = L.applyStatus(before, "safe", NOW);
  assert.equal(after.status, "safe");
  assert.equal(after.checkedAt, NOW.toISOString());
  assert.equal(before.status, "unchecked", "original is unchanged");
  assert.notEqual(after, before);
});

test("applyStatus: rejects unknown statuses and 'unchecked'", () => {
  assert.throws(() => L.applyStatus(person("A"), "fine", NOW));
  assert.throws(() => L.applyStatus(person("A"), "unchecked", NOW));
});

// ---------- "no answer for more than 30 minutes" ----------

test("applyStatus: a second 'No answer' keeps the time of the first one", () => {
  const first = L.applyStatus(person("A"), "noanswer", new Date(2026, 11, 6, 19, 0));
  const second = L.applyStatus(first, "noanswer", new Date(2026, 11, 6, 19, 20));
  assert.equal(second.noAnswerSince, new Date(2026, 11, 6, 19, 0).toISOString());
  assert.equal(second.checkedAt, new Date(2026, 11, 6, 19, 20).toISOString());
});

test("applyStatus: any other status clears the no-answer time", () => {
  const first = L.applyStatus(person("A"), "noanswer", new Date(2026, 11, 6, 19, 0));
  assert.equal(L.applyStatus(first, "safe", NOW).noAnswerSince, null);
});

test("isNoAnswerOverdue: only after MORE than 30 minutes of no answer", () => {
  const p = L.applyStatus(person("A"), "noanswer", new Date(2026, 11, 6, 19, 40));
  assert.equal(L.minutesWithoutAnswer(p, ROUND, new Date(2026, 11, 6, 20, 10)), 30);
  assert.equal(L.isNoAnswerOverdue(p, ROUND, new Date(2026, 11, 6, 20, 10)), false, "exactly 30 is not more than 30");
  assert.equal(L.isNoAnswerOverdue(p, ROUND, new Date(2026, 11, 6, 20, 11)), true);
});

test("isNoAnswerOverdue: never for other statuses or last round's no answer", () => {
  assert.equal(L.minutesWithoutAnswer(person("A", "safe"), ROUND, NOW), null);
  const old = L.applyStatus(person("A"), "noanswer", new Date(2026, 11, 6, 17, 0));
  assert.equal(L.isNoAnswerOverdue(old, ROUND, NOW), false);
});

test("formatDuration: minutes, then hours and minutes", () => {
  assert.equal(L.formatDuration(1), "1 minute");
  assert.equal(L.formatDuration(47), "47 minutes");
  assert.equal(L.formatDuration(65), "1 hr 5 min");
});

test("import: rejects a bad no-answer time", () => {
  const text = JSON.stringify({ app: "storm-check", version: 1, people: [{ name: "Ann", noAnswerSince: "later" }] });
  assert.match(L.parseImportText(text).error, /no-answer time/);
});

// ---------- text ----------

test("formatTime: 12-hour clock with AM/PM", () => {
  assert.equal(L.formatTime(new Date(2026, 11, 6, 19, 42)), "7:42 PM");
  assert.equal(L.formatTime(new Date(2026, 11, 6, 0, 5)), "12:05 AM");
  assert.equal(L.formatTime(new Date(2026, 11, 6, 12, 0)), "12:00 PM");
  assert.equal(L.formatTime(new Date(2026, 11, 6, 9, 7)), "9:07 AM");
});

test("formatDateTime and formatWhen: add the date only when it is not today", () => {
  const yesterday = new Date(2026, 11, 5, 18, 0);
  assert.equal(L.formatDateTime(yesterday), "Dec 5, 6:00 PM");
  assert.equal(L.formatWhen(yesterday, NOW), "Dec 5, 6:00 PM");
  assert.equal(L.formatWhen(new Date(2026, 11, 6, 19, 35), NOW), "7:35 PM");
});

test("checkedText: this round, an earlier round, and never", () => {
  assert.equal(L.checkedText(person("A", "safe", IN_ROUND), ROUND, NOW), "Checked 7:35 PM");
  assert.equal(
    L.checkedText(person("A", "help", BEFORE_ROUND), ROUND, NOW),
    "Not checked this round. Last: Needs help now, 6:00 PM"
  );
  assert.equal(L.checkedText(person("A"), ROUND, NOW), "Not checked yet");
});

test("buildSummary: matches the example in the spec", () => {
  const people = [
    person("A", "safe"),
    person("B", "safe"),
    person("C", "safe"),
    person("D", "safe"),
    person("E", "supplies"),
    person("F", "noanswer"),
  ];
  assert.equal(L.buildSummary(people, ROUND, NOW), "Storm Check 7:42 PM: 4 safe, 1 needs supplies, 1 no answer");
});

test("buildSummary: plural wording and not-yet-checked count", () => {
  const people = [person("A", "help"), person("B", "help"), person("C", "supplies"), person("D", "supplies"), person("E")];
  assert.equal(
    L.buildSummary(people, ROUND, NOW),
    "Storm Check 7:42 PM: 2 need supplies, 2 need help now, 1 not yet checked"
  );
});

test("buildSummary: empty list", () => {
  assert.equal(L.buildSummary([], null, NOW), "Storm Check 7:42 PM: no people on the list yet");
});

test("buildSummary: contains no names", () => {
  const text = L.buildSummary([person("Margaret Hollis", "help")], ROUND, NOW);
  assert.ok(!text.includes("Margaret"));
});

test("telHref: strips formatting and keeps a leading +", () => {
  assert.equal(L.telHref("770-555-0101"), "tel:7705550101");
  assert.equal(L.telHref("+1 (770) 555-0101"), "tel:+17705550101");
});

test("telHref: returns null when there is nothing to call", () => {
  assert.equal(L.telHref(""), null);
  assert.equal(L.telHref("call her daughter"), null);
  assert.equal(L.telHref("555-01"), null);
});

// ---------- adding and editing people ----------

test("validatePerson: trims fields and accepts a good entry", () => {
  const result = L.validatePerson({ name: "  Ann  ", phone: " 770-555-0109 ", needs: "Oxygen" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.fields, {
    name: "Ann",
    phone: "770-555-0109",
    address: "",
    needs: "Oxygen",
    emergencyContact: "",
  });
});

test("validatePerson: name and phone are required", () => {
  const result = L.validatePerson({ name: "  ", phone: "" });
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, ["Name is required.", "Phone is required."]);
});

test("validatePerson: phone needs at least 7 digits", () => {
  const result = L.validatePerson({ name: "Ann", phone: "555" });
  assert.deepEqual(result.errors, ["Phone needs at least 7 digits."]);
});

test("createPerson: starts as not yet checked with empty notes and a unique id", () => {
  const a = L.createPerson({ name: "Ann", phone: "770-555-0109" });
  const b = L.createPerson({ name: "Bo", phone: "770-555-0110" });
  assert.equal(a.status, "unchecked");
  assert.equal(a.checkedAt, null);
  assert.equal(a.notes, "");
  assert.notEqual(a.id, b.id);
});

// ---------- export and import ----------

test("export then import gives back the same list", () => {
  const state = { roundStartedAt: ROUND, people: [person("A", "safe"), person("B", "help")] };
  state.people[0].notes = "Has enough water";
  const text = JSON.stringify(L.serializeState(state, NOW));
  const result = L.parseImportText(text);
  assert.equal(result.ok, true);
  assert.deepEqual(result.state, state);
});

test("import: rejects text that is not JSON", () => {
  const result = L.parseImportText("hello");
  assert.equal(result.ok, false);
  assert.match(result.error, /not valid JSON/);
});

test("import: rejects JSON from another app", () => {
  assert.match(L.parseImportText('{"people": []}').error, /not made by Storm Check/);
  assert.match(L.parseImportText("[1, 2]").error, /not a Storm Check list/);
});

test("import: rejects another data version", () => {
  const text = JSON.stringify({ app: "storm-check", version: 99, people: [] });
  assert.match(L.parseImportText(text).error, /different version/);
});

test("import: rejects a missing people list", () => {
  const text = JSON.stringify({ app: "storm-check", version: 1 });
  assert.match(L.parseImportText(text).error, /no list of people/);
});

test("import: says which person has no name", () => {
  const text = JSON.stringify({ app: "storm-check", version: 1, people: [{ name: "Ann" }, { name: "  " }] });
  assert.equal(L.parseImportText(text).error, "Person 2 has no name.");
});

test("import: rejects an unknown status and a bad date", () => {
  const badStatus = JSON.stringify({ app: "storm-check", version: 1, people: [{ name: "Ann", status: "fine" }] });
  assert.equal(L.parseImportText(badStatus).error, "Person 1 (Ann) has an unknown status.");
  const badDate = JSON.stringify({ app: "storm-check", version: 1, people: [{ name: "Ann", checkedAt: "soon" }] });
  assert.match(L.parseImportText(badDate).error, /Person 1 \(Ann\) has a check time/);
  const badRound = JSON.stringify({ app: "storm-check", version: 1, roundStartedAt: "never", people: [] });
  assert.match(L.parseImportText(badRound).error, /round start time/);
});

test("import: fills in missing fields, drops unknown ones, fixes duplicate ids", () => {
  const text = JSON.stringify({
    app: "storm-check",
    version: 1,
    people: [
      { id: "same", name: "Ann", phone: 7705550109, password: "should be dropped" },
      { id: "same", name: "Bo" },
    ],
  });
  const result = L.parseImportText(text);
  assert.equal(result.ok, true);
  const [ann, bo] = result.state.people;
  assert.deepEqual(Object.keys(ann).sort(), [
    "address",
    "checkedAt",
    "emergencyContact",
    "id",
    "name",
    "needs",
    "noAnswerSince",
    "notes",
    "phone",
    "status",
  ]);
  assert.equal(ann.phone, "7705550109");
  assert.equal(ann.status, "unchecked");
  assert.equal(ann.checkedAt, null);
  assert.equal(result.state.roundStartedAt, null);
  assert.notEqual(ann.id, bo.id);
});

test("exportFileName: date and time in the name", () => {
  assert.equal(L.exportFileName(new Date(2026, 11, 6, 19, 42)), "storm-check-2026-12-06-1942.json");
});

// ---------- demo data ----------

test("demoPeople: 6 to 8 made-up people, all with 555-01xx numbers", () => {
  const people = L.demoPeople();
  assert.ok(people.length >= 6 && people.length <= 8, "count is " + people.length);
  for (const p of people) {
    assert.match(p.phone, /555-01\d\d$/, p.name + " phone");
    const contactNumbers = p.emergencyContact.match(/\d{3}-\d{3}-\d{4}/g) || [];
    for (const n of contactNumbers) assert.match(n, /555-01\d\d$/, p.name + " emergency contact");
    assert.equal(L.validatePerson(p).ok, true, p.name + " passes the form check");
  }
  assert.equal(new Set(people.map((p) => p.id)).size, people.length, "ids are unique");
});

// ---------- display: theme and motion ----------

test("normalizeTheme: auto, light and dark pass; anything else means auto", () => {
  for (const theme of ["auto", "light", "dark"]) assert.equal(L.normalizeTheme(theme), theme);
  for (const junk of [null, undefined, "", "Dark", "blue", 1]) assert.equal(L.normalizeTheme(junk), "auto");
});

test("effectiveTheme: Auto follows the phone, Light and Dark ignore it", () => {
  assert.equal(L.effectiveTheme("auto", true), "dark");
  assert.equal(L.effectiveTheme("auto", false), "light");
  assert.equal(L.effectiveTheme("light", true), "light");
  assert.equal(L.effectiveTheme("dark", false), "dark");
  assert.equal(L.effectiveTheme("nonsense", true), "dark", "unknown means Auto");
});

test("nextThemeChoice: arrow keys step through Auto, Light, Dark and wrap around", () => {
  assert.equal(L.nextThemeChoice("auto", "ArrowRight"), "light");
  assert.equal(L.nextThemeChoice("light", "ArrowDown"), "dark");
  assert.equal(L.nextThemeChoice("dark", "ArrowRight"), "auto", "wraps to the start");
  assert.equal(L.nextThemeChoice("auto", "ArrowLeft"), "dark", "wraps to the end");
  assert.equal(L.nextThemeChoice("dark", "ArrowUp"), "light");
  assert.equal(L.nextThemeChoice("dark", "Home"), "auto");
  assert.equal(L.nextThemeChoice("auto", "End"), "dark");
  assert.equal(L.nextThemeChoice("auto", "a"), null);
  assert.equal(L.nextThemeChoice("auto", "Tab"), null, "Tab still leaves the group");
});

test("nextToCheck: the first unchecked person A to Z, or null when everyone is checked", () => {
  const round = "2026-12-06T18:00:00.000Z";
  const person = (id, name, status, checkedAt) => ({ id, name, status, checkedAt });
  const after = "2026-12-06T18:10:00.000Z";
  const before = "2026-12-06T12:00:00.000Z";
  const people = [person("z", "Zoe", "unchecked", null), person("b", "Ben", "safe", before), person("a", "Ann", "help", after)];
  assert.equal(L.nextToCheck(people, round), "b", "Ben was safe in an EARLIER round, so he is next");
  assert.equal(L.nextToCheck([people[2]], round), null);
  assert.equal(L.nextToCheck([], round), null);
});

test("boardHeadline: help first, then who is left, then no answer, then supplies, then all safe", () => {
  const at = "2026-12-06T18:10:00.000Z";
  const list = (...statuses) =>
    statuses.map((status, i) => ({ id: String(i), name: "Person " + i, status, checkedAt: status === "unchecked" ? null : at }));
  const line = (...statuses) => L.boardHeadline(list(...statuses), "2026-12-06T18:00:00.000Z");
  assert.equal(line(), "Check on every senior when the power goes out.");
  assert.equal(line("unchecked"), "1 person to check on");
  assert.equal(line("unchecked", "unchecked"), "2 people to check on");
  assert.equal(line("unchecked", "safe", "noanswer"), "1 person left to check");
  assert.equal(line("unchecked", "help"), "Person 1 needs help now");
  assert.equal(line("help", "help", "unchecked"), "2 people need help now");
  assert.equal(line("safe", "noanswer", "supplies"), "Person 1 hasn't answered");
  assert.equal(line("noanswer", "noanswer"), "2 people haven't answered");
  assert.equal(line("safe", "supplies"), "Person 1 needs supplies");
  assert.equal(line("safe", "safe"), "Everyone is safe");
});

test("initials: first and last name, one name, extra spaces, accents, nothing", () => {
  assert.equal(L.initials("Margaret Hollis"), "MH");
  assert.equal(L.initials("Mary Ann van Dyke"), "MD");
  assert.equal(L.initials("  cher  "), "C");
  assert.equal(L.initials("\u00e9lan vital"), "\u00c9V");
  assert.equal(L.initials(""), "?");
});

test("slideOffset: a tab to the right slides in from the right, to the left from the left", () => {
  assert.equal(L.slideOffset(0, 2, 16), 16);
  assert.equal(L.slideOffset(3, 1, 16), -16);
  assert.equal(L.slideOffset(1, 1, 16), 0, "same tab: no slide");
  assert.equal(L.slideOffset(-1, 2, 16), 0, "no tab was selected: no slide");
});

test("flipOffset: how far back to push a card, or null if it barely moved", () => {
  assert.deepEqual(L.flipOffset({ left: 10, top: 500 }, { left: 10, top: 100 }), { x: 0, y: 400 });
  assert.deepEqual(L.flipOffset({ left: 0, top: 0 }, { left: 0, top: 230 }), { x: 0, y: -230 });
  assert.deepEqual(L.flipOffset({ left: 400, top: 50 }, { left: 0, top: 50 }), { x: 400, y: 0 }, "two-column board");
  assert.equal(L.flipOffset({ left: 0, top: 100.2 }, { left: 0.3, top: 100 }), null);
});

test("changedCounts: nothing on the first draw, then only the numbers that changed", () => {
  const before = { help: 0, noanswer: 1, supplies: 0, unchecked: 5, safe: 2, total: 8 };
  assert.deepEqual(L.changedCounts(null, before), []);
  assert.deepEqual(L.changedCounts(before, Object.assign({}, before)), []);
  const after = Object.assign({}, before, { help: 1, unchecked: 4 });
  assert.deepEqual(L.changedCounts(before, after), ["help", "unchecked"]);
});

test("tabIndicatorTransform: move to the tab's left edge, stretch to its width", () => {
  assert.equal(L.tabIndicatorTransform(118, 96), "translateX(118px) scaleX(96)");
});

// ---------- page files: static checks ----------

const fs = require("node:fs");
const vm = require("node:vm");
const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

test("index.html loads only local files (no CDN, no web fonts)", () => {
  const html = read("index.html");
  // Everything the page LOADS: scripts, stylesheets, the manifest, icons, images.
  const loaded = [...html.matchAll(/<(?:script|link|img)\b[^>]*?\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(loaded.sort(), ["app.js", "icon.svg", "logic.js", "manifest.webmanifest", "styles.css"]);
  for (const ref of loaded) assert.ok(fs.existsSync(path.join(ROOT, ref)), "missing file: " + ref);
  assert.doesNotMatch(read("styles.css"), /@import|url\(/, "styles.css loads nothing");
});

test("the only web addresses are the official links on the Winter prep tab", () => {
  const html = read("index.html");
  const external = [...html.matchAll(/"(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(external, [
    "https://www.ready.gov/winter-weather",
    "https://www.ready.gov/power-outages",
    "https://www.weather.gov/safety/winter",
  ]);
  for (const [, tag] of html.matchAll(/(<a\b[^>]*href="https[^>]*>)/g)) {
    assert.match(tag, /rel="noopener noreferrer"/, "external links open safely: " + tag);
  }
});

test("every element id that app.js looks up exists in index.html", () => {
  const html = read("index.html");
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const used = [...read("app.js").matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(used.length > 10);
  for (const id of used) assert.ok(ids.has(id), "index.html has no element with id " + id);
  for (const tab of [...html.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1])) {
    assert.ok(ids.has("tab-" + tab), "tab button " + tab + " has no panel");
  }
});

test("manifest is valid JSON and its icon exists", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.start_url, "./");
  for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(ROOT, icon.src)), icon.src);
});

// ---------- service worker, run in a fake browser ----------

const SCOPE = "https://example.test/storm-check/";

// A pretend Cache Storage: cache name -> Map(url -> response).
function makeFakeBrowser() {
  const stores = new Map();
  const handlers = {};
  const network = { online: true, requests: [] };
  const abs = (req) => new URL(typeof req === "string" ? req : req.url, SCOPE).href.split("?")[0];
  const makeCache = (store) => ({
    addAll: async (urls) => {
      for (const u of urls) store.set(abs(u), await fakeFetch({ url: abs(u), method: "GET" }));
    },
    put: async (req, res) => store.set(abs(req), res),
    match: async (req) => store.get(abs(req)),
  });
  async function fakeFetch(req) {
    network.requests.push(req.url);
    if (!network.online) throw new TypeError("Failed to fetch");
    return { ok: true, body: "network copy of " + req.url, clone() { return this; } };
  }
  const caches = {
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      return makeCache(stores.get(name));
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
  const self = {
    location: new URL(SCOPE + "sw.js"),
    addEventListener: (type, fn) => (handlers[type] = fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const context = vm.createContext({ self, caches, fetch: fakeFetch, URL, Promise });
  const exported = vm.runInContext(read("sw.js") + "\n;({ CACHE_NAME, APP_FILES })", context);

  // Fire an event the way the browser does, and wait for everything it started.
  async function fire(type, request) {
    const waits = [];
    let response;
    let responded = false;
    handlers[type]({
      request,
      waitUntil: (p) => waits.push(p),
      respondWith: (p) => {
        responded = true;
        response = p;
      },
    });
    const result = await response;
    await Promise.all(waits);
    return { responded, result };
  }
  return { stores, network, fire, exported };
}

test("service worker: install caches every app file, and every cached file exists", async () => {
  const b = makeFakeBrowser();
  await b.fire("install");
  const cached = b.stores.get(b.exported.CACHE_NAME);
  for (const file of ["index.html", "styles.css", "logic.js", "app.js", "manifest.webmanifest", "icon.svg"]) {
    assert.ok(cached.has(SCOPE + file), file + " is cached");
    assert.ok(b.exported.APP_FILES.includes("./" + file), file + " is in APP_FILES");
  }
  for (const file of b.exported.APP_FILES) {
    if (file !== "./") assert.ok(fs.existsSync(path.join(ROOT, file)), file + " exists on disk");
  }
});

test("service worker: activate deletes old Storm Check caches only", async () => {
  const b = makeFakeBrowser();
  b.stores.set("storm-check-v0", new Map());
  b.stores.set("some-other-site", new Map());
  await b.fire("install");
  await b.fire("activate");
  assert.deepEqual([...b.stores.keys()].sort(), [b.exported.CACHE_NAME, "some-other-site"].sort());
});

test("service worker: with no internet, app files still load from the cache", async () => {
  const b = makeFakeBrowser();
  await b.fire("install");
  b.network.online = false;
  const { responded, result } = await b.fire("fetch", { url: SCOPE + "app.js", method: "GET", mode: "no-cors" });
  assert.equal(responded, true);
  assert.equal(result.body, "network copy of " + SCOPE + "app.js");
});

test("service worker: offline page load of an uncached address falls back to the app page", async () => {
  const b = makeFakeBrowser();
  await b.fire("install");
  b.network.online = false;
  const { result } = await b.fire("fetch", { url: SCOPE + "some/other/page", method: "GET", mode: "navigate" });
  assert.equal(result.body, "network copy of " + SCOPE + "index.html");
});

test("service worker: online, a file not cached yet comes from the network and is saved", async () => {
  const b = makeFakeBrowser();
  const { result } = await b.fire("fetch", { url: SCOPE + "new-file.js", method: "GET", mode: "no-cors" });
  assert.equal(result.body, "network copy of " + SCOPE + "new-file.js");
  assert.ok(b.stores.get(b.exported.CACHE_NAME).has(SCOPE + "new-file.js"));
});

test("service worker: leaves other websites and non-GET requests alone", async () => {
  const b = makeFakeBrowser();
  assert.equal((await b.fire("fetch", { url: "https://other.example/x.js", method: "GET" })).responded, false);
  assert.equal((await b.fire("fetch", { url: SCOPE + "app.js", method: "POST" })).responded, false);
});
