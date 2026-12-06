// UI smoke test: runs the real index.html, logic.js and app.js inside a tiny
// pretend browser page, then clicks through the main flow like a volunteer would.
// Run with:  node tests/ui-test.js   (or `node --test` to run every test file)
//
// The pretend page below only knows the few things app.js uses. It checks that
// the buttons are wired up and the page shows the right things in the right
// order. It does NOT check how the page looks: do that in a real browser.

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { resolveObjectURL } = require("node:buffer");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const VOID_TAGS = new Set(["meta", "link", "input", "br", "img"]);

// ---------- a very small pretend page ----------

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.attrs = new Map();
    this.childNodes = [];
    this.parent = null;
    this.listeners = {};
    this.value = "";
  }
  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }
  removeAttribute(name) {
    this.attrs.delete(name);
  }
  hasAttribute(name) {
    return this.attrs.has(name);
  }
  get className() {
    return this.getAttribute("class") || "";
  }
  set className(value) {
    this.setAttribute("class", value);
  }
  get classList() {
    const el = this;
    const list = () => el.className.split(/\s+/).filter(Boolean);
    return {
      contains: (c) => list().includes(c),
      toggle: (c, on) => {
        const has = list().includes(c);
        const want = on === undefined ? !has : on;
        if (want && !has) el.className = list().concat(c).join(" ");
        if (!want && has) el.className = list().filter((x) => x !== c).join(" ");
        return want;
      },
    };
  }
  get hidden() {
    return this.hasAttribute("hidden");
  }
  set hidden(value) {
    if (value) this.setAttribute("hidden", "");
    else this.removeAttribute("hidden");
  }
  get dataset() {
    const el = this;
    return new Proxy({}, { get: (_, key) => el.getAttribute("data-" + String(key).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())) ?? undefined });
  }
  get children() {
    return this.childNodes.filter((n) => n instanceof FakeElement);
  }
  get textContent() {
    return this.childNodes.map((n) => (n instanceof FakeElement ? n.textContent : n.data)).join("");
  }
  set textContent(value) {
    this.replaceChildren(String(value));
  }
  append(...items) {
    for (const item of items) {
      const node = typeof item === "string" ? { data: item, parent: null } : item;
      if (node.parent) node.parent.childNodes = node.parent.childNodes.filter((n) => n !== node);
      node.parent = this;
      this.childNodes.push(node);
    }
  }
  replaceChildren(...items) {
    for (const n of this.childNodes) n.parent = null;
    this.childNodes = [];
    this.append(...items);
  }
  remove() {
    if (this.parent) this.parent.childNodes = this.parent.childNodes.filter((n) => n !== this);
    this.parent = null;
  }
  // Simple selectors only: tag, .class, [attr], [attr="value"]. No spaces.
  matches(selector) {
    const tag = selector.match(/^[a-z0-9]+/i);
    if (tag && tag[0].toLowerCase() !== this.tagName) return false;
    for (const [, cls] of selector.matchAll(/\.([\w-]+)/g)) {
      if (!this.className.split(/\s+/).includes(cls)) return false;
    }
    for (const [, name, value] of selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
      if (!this.hasAttribute(name) || (value !== undefined && this.getAttribute(name) !== value)) return false;
    }
    return true;
  }
  closest(selector) {
    for (let node = this; node instanceof FakeElement; node = node.parent) {
      if (node.matches(selector)) return node;
    }
    return null;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }
  // Events bubble up from the element to the top, like in a browser.
  dispatch(type, extra) {
    const event = Object.assign(
      { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } },
      extra
    );
    for (let node = this; node; node = node.parent) {
      for (const fn of node.listeners[type] || []) fn.call(node, event);
    }
    return event;
  }
  click() {
    FakeElement.lastClicked = this;
    this.dispatch("click");
  }
  focus() {}
  select() {}
  scrollIntoView() {}
  get elements() {
    const form = this;
    return { namedItem: (name) => form.querySelector('[name="' + name + '"]') };
  }
  reset() {
    for (const field of this.querySelectorAll("[name]")) field.value = "";
  }
}

function parseHTML(html) {
  const root = new FakeElement("#document");
  let current = root;
  const tokens = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-z0-9]+)\s*>|<([a-z0-9]+)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/gi;
  let m;
  while ((m = tokens.exec(html))) {
    if (m[1]) {
      current = current.parent;
    } else if (m[2]) {
      const el = new FakeElement(m[2].toLowerCase());
      for (const [, name, value] of m[3].matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) el.setAttribute(name, value ?? "");
      current.append(el);
      if (!VOID_TAGS.has(el.tagName) && !m[4]) current = el;
    } else if (m[5] !== undefined && m[5].trim()) {
      current.append(m[5]);
    }
  }
  return root;
}

// Pretend layout, for the motion tests only: each element sits 100px after the
// sibling before it, and animate() just writes down what it was asked to do.
function giveLayout(node, animations) {
  const place = () => (node.parent ? node.parent.children.indexOf(node) : 0) * 100;
  node.style = {};
  node.animate = (keyframes, options) => {
    animations.push({ node, keyframes, options });
    return {};
  };
  node.getBoundingClientRect = () => ({ left: 0, top: place(), width: 300, height: 90 });
  Object.defineProperty(node, "offsetLeft", { get: place, configurable: true });
  Object.defineProperty(node, "offsetWidth", { get: () => 90, configurable: true });
}

// Loads the app into a fresh pretend page. Pass the same `storage` to simulate reopening the app.
// options: { protocol, onLine, serviceWorker } to pretend the app was opened from a web address.
// Extra options, off unless a test asks for them:
//   media:     answers for matchMedia, e.g. { "(prefers-color-scheme: dark)": true }.
//              Without it the pretend browser has no matchMedia at all.
//   layout:    true gives every element a position, a style and animate();
//              the animations asked for are listed in page.animations.
//   noStorage: true removes localStorage completely.
function openApp(storage, options) {
  const opts = Object.assign({ protocol: "file:", onLine: true, serviceWorker: undefined }, options);
  const root = parseHTML(read("index.html"));
  const store = storage || new Map();
  const confirmAnswers = [];
  const clipboard = [];
  const windowListeners = {};
  const animations = [];
  const page = {
    root,
    store,
    confirmAnswers, // push false to answer "Cancel" to the next confirm()
    clipboard,
    animations,
    printed: 0,
    byId: (id) => root.querySelector('[id="' + id + '"]'),
    fireWindow: (type) => (windowListeners[type] || []).forEach((fn) => fn()),
  };
  if (opts.layout) {
    for (const node of root.querySelectorAll("*")) giveLayout(node, animations);
  }
  const document = {
    body: root.querySelector("body"),
    documentElement: root.querySelector("html"),
    getElementById: page.byId,
    createElement: (tag) => {
      const node = new FakeElement(tag);
      if (opts.layout) giveLayout(node, animations);
      return node;
    },
    querySelectorAll: (sel) => root.querySelectorAll(sel),
  };
  const window = {
    isSecureContext: true,
    addEventListener: (type, fn) => (windowListeners[type] = windowListeners[type] || []).push(fn),
    print: () => {
      for (const fn of windowListeners.beforeprint || []) fn();
      page.printed += 1;
    },
  };
  if (opts.media) {
    window.matchMedia = (query) => ({ matches: Boolean(opts.media[query]), addEventListener() {} });
  }
  if (opts.layout) {
    // Each status fill color comes back as "color of --help-bg" and so on.
    window.getComputedStyle = () => ({ getPropertyValue: (name) => "color of " + name, backgroundColor: "card color" });
  }
  const globals = {
    document,
    window,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    navigator: Object.assign(
      { onLine: opts.onLine, clipboard: { writeText: async (text) => clipboard.push(text) } },
      opts.serviceWorker ? { serviceWorker: opts.serviceWorker } : {}
    ),
    location: { protocol: opts.protocol },
    confirm: () => (confirmAnswers.length ? confirmAnswers.shift() : true),
    FormData: function (form) {
      return form.querySelectorAll("[name]").map((f) => [f.getAttribute("name"), f.value]);
    },
    URL,
    Blob,
    setTimeout,
    setInterval: () => 0, // the once-a-minute redraw is not run in tests
    console,
  };
  if (opts.noStorage) delete globals.localStorage;
  const context = vm.createContext(globals);
  // Same as two <script> tags: both files share one global scope.
  vm.runInContext(read("logic.js"), context, { filename: "logic.js" });
  vm.runInContext(read("app.js"), context, { filename: "app.js" });
  return page;
}

// ---------- helpers for reading the page ----------

const cardNames = (page) => page.byId("board").querySelectorAll("article").map((c) => c.querySelector("h3").textContent);
const card = (page, name) => page.byId("board").querySelectorAll("article").find((c) => c.querySelector("h3").textContent === name);
const counters = (page) =>
  page.byId("counters").children.map((c) => c.querySelector(".counter-label").textContent + " " + c.querySelector(".counter-number").textContent);
const tap = (page, name, label) =>
  card(page, name).querySelectorAll("button").find((b) => b.textContent === label).click();
const saved = (page) => JSON.parse(page.store.get("storm-check-data"));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// ---------- the flow ----------

test("first open: empty board, zero counters, privacy and offline notes shown", () => {
  const page = openApp();
  assert.match(page.byId("board").textContent, /No people yet/);
  assert.deepEqual(counters(page), ["Help now 0", "No answer 0", "Supplies 0", "Not checked 0", "Safe 0"]);
  assert.equal(page.byId("round-info").textContent, "No round started yet.");
  assert.match(page.root.querySelector(".privacy").textContent, /saved only on this device\. Nothing is sent anywhere/);
  assert.match(page.byId("offline-status").textContent, /works without internet/);
});

test("tabs switch panels", () => {
  const page = openApp();
  page.root.querySelector('[data-tab="people"]').click();
  assert.equal(page.byId("tab-people").hidden, false);
  assert.equal(page.byId("tab-checkin").hidden, true);
  assert.equal(page.root.querySelector('[data-tab="people"]').getAttribute("aria-selected"), "true");
});

test("demo data, a round, status taps, sorting, counters, 911 banner, call links, notes, summary", async () => {
  const page = openApp();
  page.byId("load-demo").click();
  assert.equal(page.byId("people-count").textContent, "8 people");
  assert.equal(saved(page).people.length, 8, "saved to localStorage");

  page.byId("start-round").click();
  assert.match(page.byId("round-info").textContent, /^Round started \d{1,2}:\d\d [AP]M\. 0 of 8 checked\.$/);

  tap(page, "Harold Jenkins", "Safe");
  tap(page, "Dorothy Kim", "Needs supplies");
  tap(page, "Walter Price", "No answer");
  tap(page, "Margaret Hollis", "Needs help now");
  assert.match(page.byId("board-status").textContent, /^Margaret Hollis: Needs help now/);
  assert.equal(saved(page).people.find((p) => p.name === "Margaret Hollis").status, "help", "status tap is saved");

  assert.deepEqual(cardNames(page), [
    "Margaret Hollis", // needs help now
    "Walter Price", // no answer
    "Dorothy Kim", // needs supplies
    "Evelyn Brooks", // not yet checked, A to Z
    "Frank Delgado",
    "Gloria Chen",
    "Ray Whitfield",
    "Harold Jenkins", // safe
  ]);
  assert.deepEqual(counters(page), ["Help now 1", "No answer 1", "Supplies 1", "Not checked 4", "Safe 1"]);
  assert.match(page.byId("round-info").textContent, /4 of 8 checked/);

  const banners = page.byId("board").querySelectorAll(".banner-911");
  assert.equal(banners.length, 1);
  assert.equal(banners[0].textContent, "In a life-threatening emergency, call 911.");
  assert.ok(card(page, "Margaret Hollis").querySelector(".banner-911"));

  assert.equal(card(page, "Walter Price").querySelector("a").getAttribute("href"), "tel:7705550102");
  assert.match(card(page, "Harold Jenkins").querySelector(".checked-at").textContent, /^Checked \d{1,2}:\d\d [AP]M$/);
  assert.equal(card(page, "Gloria Chen").querySelector(".checked-at").textContent, "Not checked yet");
  assert.equal(card(page, "Harold Jenkins").querySelector('[data-status="safe"]').getAttribute("aria-pressed"), "true");

  const notes = card(page, "Margaret Hollis").querySelector("textarea");
  notes.value = "Oxygen running low, power out since 6";
  notes.dispatch("input");
  assert.equal(saved(page).people.find((p) => p.name === "Margaret Hollis").notes, "Oxygen running low, power out since 6");

  assert.match(
    page.byId("summary-text").value,
    /^Storm Check \d{1,2}:\d\d [AP]M: 1 safe, 1 needs supplies, 1 needs help now, 1 no answer, 4 not yet checked$/
  );
  page.byId("copy-summary").click();
  await tick();
  assert.equal(page.clipboard[0], page.byId("summary-text").value);
  assert.equal(page.byId("copy-status").textContent, "Copied. Paste it into your group chat.");

  // Reopen the app with the same storage: everything is still there.
  const again = openApp(page.store);
  assert.deepEqual(cardNames(again), cardNames(page));
  assert.equal(card(again, "Margaret Hollis").querySelector("textarea").value, "Oxygen running low, power out since 6");
  assert.match(again.byId("round-info").textContent, /4 of 8 checked/);

  // A new round: everyone is "not yet checked", last status still shown.
  again.byId("start-round").click();
  assert.deepEqual(counters(again), ["Help now 0", "No answer 0", "Supplies 0", "Not checked 8", "Safe 0"]);
  assert.match(
    card(again, "Margaret Hollis").querySelector(".checked-at").textContent,
    /^Not checked this round\. Last: Needs help now, \d{1,2}:\d\d [AP]M$/
  );
  assert.equal(again.byId("board").querySelectorAll(".banner-911").length, 0);
});

test("new round can be cancelled", () => {
  const page = openApp();
  page.byId("load-demo").click();
  page.byId("start-round").click();
  tap(page, "Ray Whitfield", "Safe");
  page.confirmAnswers.push(false);
  page.byId("start-round").click();
  assert.deepEqual(counters(page)[4], "Safe 1");
});

test("people: form errors, add, edit, delete", () => {
  const page = openApp();
  const form = page.byId("person-form");
  const field = (name) => form.querySelector('[name="' + name + '"]');

  form.dispatch("submit");
  assert.equal(page.byId("form-errors").textContent, "Name is required. Phone is required.");

  field("name").value = "Test Person";
  field("phone").value = "770-555-0199";
  field("needs").value = "Uses a walker";
  form.dispatch("submit");
  assert.equal(page.byId("form-errors").textContent, "");
  assert.equal(page.byId("people-count").textContent, "1 person");
  assert.equal(field("name").value, "", "form is cleared after adding");
  assert.deepEqual(cardNames(page), ["Test Person"]);

  page.byId("people-list").querySelector('[data-action="edit"]').click();
  assert.equal(field("phone").value, "770-555-0199");
  assert.equal(page.byId("form-submit").textContent, "Save changes");
  field("phone").value = "770-555-0198";
  form.dispatch("submit");
  assert.equal(page.byId("people-count").textContent, "1 person", "edit does not add a second person");
  assert.equal(card(page, "Test Person").querySelector("a").getAttribute("href"), "tel:7705550198");

  page.confirmAnswers.push(false);
  page.byId("people-list").querySelector('[data-action="delete"]').click();
  assert.equal(page.byId("people-count").textContent, "1 person", "cancel keeps the person");
  page.byId("people-list").querySelector('[data-action="delete"]').click();
  assert.equal(page.byId("people-count").textContent, "0 people");
  assert.equal(saved(page).people.length, 0);
});

test("handoff: export a file, import it on another phone, reject a bad file", async () => {
  const phoneA = openApp();
  phoneA.byId("load-demo").click();
  phoneA.byId("start-round").click();
  tap(phoneA, "Frank Delgado", "Needs supplies");
  phoneA.byId("export-btn").click();
  const link = FakeElement.lastClicked;
  assert.match(link.getAttribute("download"), /^storm-check-\d{4}-\d\d-\d\d-\d{4}\.json$/);
  const fileText = await resolveObjectURL(link.getAttribute("href")).text();
  assert.equal(JSON.parse(fileText).people.length, 8);

  const phoneB = openApp();
  const input = phoneB.byId("import-file");
  input.files = [{ size: 100, text: async () => "not json" }];
  input.dispatch("change");
  await tick();
  assert.match(phoneB.byId("import-status").textContent, /^Import failed: .*not valid JSON.* Your current list was not changed\.$/);

  input.files = [{ size: fileText.length, text: async () => fileText }];
  input.dispatch("change");
  await tick();
  assert.equal(phoneB.byId("import-status").textContent, "Imported 8 people.");
  assert.deepEqual(cardNames(phoneB), cardNames(phoneA));
  assert.deepEqual(counters(phoneB), counters(phoneA));
});

test("print: call sheet lists everyone, most urgent first, with tick boxes", () => {
  const page = openApp();
  page.byId("load-demo").click();
  page.byId("start-round").click();
  tap(page, "Ray Whitfield", "Needs help now");
  page.byId("print-btn").click();
  assert.equal(page.printed, 1);
  const sheet = page.byId("print-sheet");
  const people = sheet.querySelectorAll(".print-person");
  assert.equal(people.length, 8);
  assert.match(people[0].querySelector("h2").textContent, /^Ray Whitfield {2}\| {2}770-555-0108$/);
  assert.equal(people[0].querySelectorAll(".print-box").length, 4);
  assert.match(sheet.textContent, /In a life-threatening emergency, call 911\./);
});

test("a damaged save is kept aside and the app still opens", () => {
  const store = new Map([["storm-check-data", "{broken"]]);
  const page = openApp(store);
  assert.equal(page.byId("notice").hidden, false);
  assert.match(page.byId("notice-text").textContent, /could not be read/);
  assert.equal(store.get("storm-check-data-unreadable"), "{broken");
  assert.match(page.byId("board").textContent, /No people yet/);
});

// ---------- nice-to-haves ----------

test("no answer for more than 30 minutes is highlighted; under 30 is not", () => {
  const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();
  const base = { phone: "770-555-0101", address: "", needs: "", emergencyContact: "", notes: "", status: "noanswer" };
  const store = new Map([
    [
      "storm-check-data",
      JSON.stringify({
        app: "storm-check",
        version: 1,
        roundStartedAt: minutesAgo(60),
        people: [
          Object.assign({ id: "a", name: "Long Wait", checkedAt: minutesAgo(5), noAnswerSince: minutesAgo(45) }, base),
          Object.assign({ id: "b", name: "Short Wait", checkedAt: minutesAgo(10), noAnswerSince: minutesAgo(10) }, base),
        ],
      }),
    ],
  ]);
  const page = openApp(store);
  const long = card(page, "Long Wait");
  assert.ok(long.classList.contains("overdue"));
  assert.match(long.querySelector(".overdue-note").textContent, /^No answer for 4[56] minutes$/);
  assert.equal(card(page, "Short Wait").classList.contains("overdue"), false);
  assert.equal(card(page, "Short Wait").querySelector(".overdue-note"), null);
});

test("larger text: toggles, is remembered after reopening, toggles back", () => {
  const page = openApp();
  const html = page.root.querySelector("html");
  assert.equal(html.classList.contains("large-text"), false);
  page.byId("large-text").click();
  assert.equal(html.classList.contains("large-text"), true);
  assert.equal(page.byId("large-text").getAttribute("aria-pressed"), "true");
  const again = openApp(page.store);
  assert.equal(again.root.querySelector("html").classList.contains("large-text"), true);
  again.byId("large-text").click();
  assert.equal(again.root.querySelector("html").classList.contains("large-text"), false);
  assert.equal(again.store.get("storm-check-large-text"), "0");
});

test("winter prep tab shows the three official links", () => {
  const page = openApp();
  page.root.querySelector('[data-tab="prep"]').click();
  assert.equal(page.byId("tab-prep").hidden, false);
  const links = page.byId("tab-prep").querySelectorAll("a").map((a) => a.getAttribute("href"));
  assert.deepEqual(links, [
    "https://www.ready.gov/winter-weather",
    "https://www.ready.gov/power-outages",
    "https://www.weather.gov/safety/winter",
  ]);
});

test("opened from https: registers the service worker and says when it is ready", async () => {
  const registered = [];
  const serviceWorker = {
    register: (url) => {
      registered.push(url);
      return Promise.resolve({});
    },
    ready: Promise.resolve({}),
  };
  const page = openApp(null, { protocol: "https:", serviceWorker });
  assert.equal(page.byId("offline-status").textContent, "Saving the app for offline use...");
  await tick();
  assert.deepEqual(registered, ["sw.js"]);
  assert.equal(page.byId("offline-status").textContent, "Saved for offline use.");
});

test("with no internet, the header says the app still works", () => {
  const page = openApp(null, { onLine: false });
  assert.match(page.byId("offline-status").textContent, /^No internet right now\. Everything still works\./);
});

// ---------- theme: Auto, Light, Dark ----------

const option = (page, name) => page.root.querySelector('[data-theme-choice="' + name + '"]');
const themeAttr = (page) => page.root.querySelector("html").getAttribute("data-theme");
const themeColor = (page) => page.root.querySelector('meta[name="theme-color"]').getAttribute("content");
const checkedThemes = (page) => ["auto", "light", "dark"].map((n) => option(page, n).getAttribute("aria-checked"));
const tabStops = (page) => ["auto", "light", "dark"].map((n) => option(page, n).getAttribute("tabindex"));

test("theme: Auto at first; Dark is applied, saved and remembered; Auto removes it", () => {
  const page = openApp();
  assert.equal(themeAttr(page), null, "Auto: no data-theme, CSS follows the phone");
  assert.deepEqual(checkedThemes(page), ["true", "false", "false"]);
  assert.equal(themeColor(page), "#172433");

  option(page, "dark").click();
  assert.equal(themeAttr(page), "dark");
  assert.equal(page.store.get("storm-check-theme"), "dark");
  assert.deepEqual(checkedThemes(page), ["false", "false", "true"]);
  assert.deepEqual(tabStops(page), ["-1", "-1", "0"], "Tab reaches only the chosen option");
  assert.equal(themeColor(page), "#0a1118", "browser bar matches the dark header");

  const again = openApp(page.store);
  assert.equal(themeAttr(again), "dark", "remembered after reopening");
  assert.deepEqual(checkedThemes(again), ["false", "false", "true"]);

  option(again, "light").click();
  assert.equal(themeAttr(again), "light");
  assert.equal(themeColor(again), "#172433");

  option(again, "auto").click();
  assert.equal(themeAttr(again), null);
  assert.equal(again.store.get("storm-check-theme"), "auto");
});

test("theme: the group is labelled Theme and the arrow keys move the choice", () => {
  const page = openApp();
  const group = page.byId("theme-switch");
  assert.equal(group.getAttribute("role"), "radiogroup");
  assert.equal(page.byId(group.getAttribute("aria-labelledby")).textContent, "Theme");
  assert.deepEqual(group.querySelectorAll("button").map((b) => b.getAttribute("role") + " " + b.textContent), [
    "radio Auto",
    "radio Light",
    "radio Dark",
  ]);

  const key = (name, k) => option(page, name).dispatch("keydown", { key: k });
  assert.equal(key("auto", "ArrowRight").defaultPrevented, true, "the arrow key doesn't scroll the page");
  assert.equal(themeAttr(page), "light");
  key("light", "ArrowRight");
  assert.equal(themeAttr(page), "dark");
  key("dark", "ArrowRight");
  assert.equal(themeAttr(page), null, "wrapped around to Auto");
  key("auto", "ArrowLeft");
  assert.equal(themeAttr(page), "dark", "wrapped around to Dark");
  assert.equal(key("dark", "Enter").defaultPrevented, false, "other keys are left alone");
  assert.equal(themeAttr(page), "dark");
});

test("theme: on Auto the browser bar follows the phone's dark setting; a junk saved value means Auto", () => {
  const page = openApp(new Map([["storm-check-theme", "purple"]]), { media: { "(prefers-color-scheme: dark)": true } });
  assert.equal(themeAttr(page), null);
  assert.deepEqual(checkedThemes(page), ["true", "false", "false"]);
  assert.equal(themeColor(page), "#0a1118");
  option(page, "light").click();
  assert.equal(themeColor(page), "#172433", "Light wins over the phone's setting");
});

test("with no localStorage at all, the app still opens and the controls still work", () => {
  const page = openApp(null, { noStorage: true });
  assert.equal(page.byId("notice").hidden, false, "it says the list can't be saved");
  option(page, "dark").click();
  assert.equal(themeAttr(page), "dark");
  page.byId("large-text").click();
  assert.equal(page.byId("large-text").getAttribute("aria-pressed"), "true");
});

// ---------- motion ----------

const tabButton = (page, name) => page.root.querySelector('[data-tab="' + name + '"]');
// Objects made inside the pretend page have their own Object type, so compare plain copies.
const plain = (value) => JSON.parse(JSON.stringify(value));

test("motion: nothing moves on page load; the tab bar is placed without sliding", () => {
  const page = openApp(null, { media: {}, layout: true });
  assert.deepEqual(page.animations, []);
  const bar = page.byId("tab-indicator");
  assert.equal(bar.style.transform, "translateX(0px) scaleX(90)", "under Check-in, the first tab");
  assert.equal(bar.classList.contains("is-instant"), true);
});

test("motion: a new tab's panel slides in from the side you moved toward, and the bar slides", () => {
  const page = openApp(null, { media: {}, layout: true });
  const bar = page.byId("tab-indicator");

  tabButton(page, "handoff").click(); // Check-in (0) -> Handoff (2): to the right
  assert.equal(page.animations.length, 1, "only the panel being shown moves");
  assert.equal(page.animations[0].node, page.byId("tab-handoff"));
  assert.deepEqual(plain(page.animations[0].keyframes), [
    { opacity: 0, transform: "translateX(16px)" },
    { opacity: 1, transform: "translateX(0)" },
  ]);
  assert.equal(page.animations[0].options.duration, 220);
  assert.equal(bar.style.transform, "translateX(200px) scaleX(90)");
  assert.equal(bar.classList.contains("is-instant"), false, "the CSS transition slides it");

  tabButton(page, "people").click(); // Handoff (2) -> People (1): to the left
  assert.equal(page.animations[1].node, page.byId("tab-people"));
  assert.equal(page.animations[1].keyframes[0].transform, "translateX(-16px)");

  tabButton(page, "people").click(); // the same tab again
  assert.equal(page.animations.length, 2, "no slide when nothing changed");

  page.fireWindow("resize");
  assert.equal(bar.classList.contains("is-instant"), true, "on resize the bar jumps into place");
  tabButton(page, "checkin").click();
  page.byId("large-text").click();
  assert.equal(bar.classList.contains("is-instant"), true, "Larger text re-places the bar without sliding");
  assert.equal(bar.style.transform, "translateX(0px) scaleX(90)");
});

test("motion: a status tap glides the cards that moved, flashes the tapped card and ticks the changed counts", () => {
  const page = openApp(null, { media: {}, layout: true });
  page.byId("load-demo").click();
  page.animations.length = 0;
  page.byId("start-round").click();
  assert.equal(page.animations.filter((a) => a.node.tagName === "article").length, 0, "no card animation on round start");

  // Before the tap, A to Z: Dorothy, Evelyn, Frank, Gloria, Harold, Margaret (6th), Ray, Walter.
  page.animations.length = 0;
  tap(page, "Margaret Hollis", "Needs help now");

  const margaret = page.animations.filter((a) => a.node === card(page, "Margaret Hollis"));
  assert.deepEqual(plain(margaret[0].keyframes), [{ transform: "translate(0px, 500px)" }, { transform: "none" }], "starts at her old place");
  assert.equal(margaret[0].options.duration, 300);
  assert.deepEqual(plain(margaret[1].keyframes), [{ backgroundColor: "color of --help-bg" }, { backgroundColor: "card color" }]);
  assert.equal(margaret[1].options.duration, 600);

  for (const name of ["Dorothy Kim", "Evelyn Brooks", "Frank Delgado", "Gloria Chen", "Harold Jenkins"]) {
    const moves = page.animations.filter((a) => a.node === card(page, name));
    assert.deepEqual(moves.map((a) => a.keyframes[0].transform), ["translate(0px, -100px)"], name + " moved down one place");
  }
  for (const name of ["Ray Whitfield", "Walter Price"]) {
    assert.equal(page.animations.filter((a) => a.node === card(page, name)).length, 0, name + " stayed put");
  }

  const ticks = page.animations.filter((a) => a.node.className === "counter-number");
  assert.deepEqual(ticks.map((a) => a.node.parent.className + " " + a.node.textContent), [
    "counter status-help 1",
    "counter status-unchecked 7",
  ]);
  assert.deepEqual(plain(ticks[0].keyframes), [{ transform: "scale(1.12)" }, { transform: "scale(1)" }]);
  assert.equal(ticks[0].options.duration, 200);

  const reopened = openApp(page.store, { media: {}, layout: true });
  assert.deepEqual(reopened.animations, [], "reopening the app draws without animating");
});

test("reduced motion: with the phone's reduce-motion setting on, nothing animates", () => {
  const page = openApp(null, { media: { "(prefers-reduced-motion: reduce)": true }, layout: true });
  page.byId("load-demo").click();
  page.byId("start-round").click();
  tap(page, "Ray Whitfield", "Needs help now");
  tabButton(page, "people").click();
  tabButton(page, "checkin").click();
  assert.deepEqual(page.animations, []);
  assert.equal(page.byId("tab-indicator").classList.contains("is-instant"), true, "the bar jumps instead of sliding");
});
