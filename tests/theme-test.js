// Checks for the themes, colors and motion rules in the page files.
// Run with:  node tests/theme-test.js   (or `node --test` to run every test file)
// To see every contrast ratio as a table:  node tests/contrast.js

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const L = require(path.join(__dirname, "..", "logic.js"));
const C = require(path.join(__dirname, "contrast.js"));

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const css = read("styles.css");
const cssNoComments = C.stripComments(css);

// The text inside one @media block, found by its opening line.
function mediaBlock(opening) {
  const start = cssNoComments.indexOf(opening);
  assert.notEqual(start, -1, "styles.css has " + opening);
  let depth = 0;
  for (let i = cssNoComments.indexOf("{", start); i < cssNoComments.length; i++) {
    if (cssNoComments[i] === "{") depth += 1;
    if (cssNoComments[i] === "}") depth -= 1;
    if (depth === 0) return cssNoComments.slice(start, i + 1);
  }
  throw new Error("unclosed block: " + opening);
}

// ---------- the dark palette ----------

test("dark palette: the night colors from the design", () => {
  const dark = C.readPalettes(css).dark;
  const expected = {
    "--frost": "#111c28", // page background
    "--snow": "#1b2a3a", // the open row, inputs, tab bar
    "--sleet": "#30455a", // lines
    "--ink": "#e8eef3", // text
    "--ink-soft": "#a9bac9", // secondary text
    "--header": "#1a314b", // the sky
    "--wall": "#09131f", // houses
    "--cap": "#c3d3e1", // snow
    "--action": "#a9cdf0", // main buttons
    "--on-action": "#0e1a26",
    "--help": "#ff8a7e",
    "--help-bg": "#40201f",
    "--noanswer": "#cfaef5",
    "--noanswer-bg": "#2f2542",
    "--supplies": "#6fd3d3",
    "--supplies-bg": "#143638",
    "--unchecked": "#40566c",
    "--unchecked-bg": "#223446",
    "--safe-bg": "#3b3315",
    "--alarm": "#c62828", // the 911 reminder stays a strong red
    "--safe": "#ffcb3d", // a lit window is the same yellow in both themes
  };
  for (const [name, value] of Object.entries(expected)) assert.equal(dark[name], value, name);
});

test("dark palette: the Auto copy and the chosen-Dark copy are identical", () => {
  const blocks = C.paletteBlocks(css);
  assert.deepEqual(C.readVariables(blocks.darkAuto), C.readVariables(blocks.darkChosen));
  assert.match(blocks.darkAuto, /color-scheme:\s*dark/);
  assert.match(blocks.darkChosen, /color-scheme:\s*dark/);
  assert.match(C.paletteBlocks(css).light, /color-scheme:\s*light/);
});

test("every var(--name) used in styles.css is defined in the palette", () => {
  const defined = new Set(Object.keys(C.readVariables(C.paletteBlocks(css).light)));
  const used = new Set([...cssNoComments.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]));
  for (const name of used) assert.ok(defined.has(name), name + " is used but not defined on :root");
});

test("the browser bar colors in logic.js match the header colors in styles.css", () => {
  const palettes = C.readPalettes(css);
  assert.equal(L.THEME_COLORS.light, palettes.light["--header"]);
  assert.equal(L.THEME_COLORS.dark, palettes.dark["--header"]);
  assert.match(read("index.html"), new RegExp('<meta name="theme-color" content="' + L.THEME_COLORS.light + '"'));
});

// ---------- contrast ----------

test("contrast: every text pair reaches 4.5:1 and every control edge 3:1, in both themes", () => {
  const rows = C.checkAll(css);
  assert.equal(rows.length, C.PAIRS.length * 2);
  const failing = rows.filter((r) => !r.pass).map((r) => r.theme + ": " + r.use + " " + r.ratio.toFixed(2) + ":1");
  assert.deepEqual(failing, []);
});

test("contrast: the checker itself gives the textbook answers", () => {
  assert.equal(C.contrastRatio("#000000", "#ffffff").toFixed(1), "21.0");
  assert.equal(C.contrastRatio("#ffffff", "#ffffff").toFixed(1), "1.0");
  assert.equal(C.contrastRatio("#767676", "#ffffff").toFixed(2), "4.54"); // the well-known lightest AA gray
});

// ---------- the look stays flat ----------

test("no file uses a gradient or a box-shadow", () => {
  // Looks for real use (linear-gradient(, <linearGradient, box-shadow:, boxShadow),
  // so a comment that says "no gradients" doesn't count.
  for (const file of ["styles.css", "index.html", "app.js", "logic.js", "sw.js", "icon.svg", "manifest.webmanifest"]) {
    const text = read(file);
    assert.doesNotMatch(text, /(linear|radial|conic)-gradient\s*\(/i, file + " has a CSS gradient");
    assert.doesNotMatch(text, /<(linear|radial)Gradient/i, file + " has an SVG gradient");
    assert.doesNotMatch(text, /box-shadow\s*:|boxShadow/, file + " has a box-shadow");
  }
});

test("yellow means safe and nothing else", () => {
  // Every rule that uses a yellow must be about a safe person. The focus ring on the
  // dark sky is the one exception: it has to be seen against navy.
  const rules = [...cssNoComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const yellow = rules.filter((m) => /var\(--(lit-)?safe\)/.test(m[2].replace(/--focus:[^;]+;/g, "")));
  assert.ok(yellow.length >= 3);
  for (const m of yellow) assert.match(m[1], /safe/, m[1].trim());
});

// ---------- motion ----------

test("reduced motion: CSS turns every transition and animation off", () => {
  const block = mediaBlock("@media (prefers-reduced-motion: reduce)");
  assert.match(block, /\*,\s*\*::before,\s*\*::after/);
  assert.match(block, /transition:\s*none !important/);
  assert.match(block, /animation:\s*none !important/);
});

test("theme change fades only background and text color, over 150 ms, on the main surfaces", () => {
  const rules = [...cssNoComments.matchAll(/([^{}]+)\{([^{}]*transition:[^{}]*)\}/g)];
  const theme = rules.find((m) => /background-color 150ms/.test(m[2]));
  assert.ok(theme, "a 150ms background-color transition exists");
  assert.match(theme[2], /transition:\s*background-color 150ms ease-out, color 150ms ease-out;/);
  const selectors = theme[1].split(",").map((s) => s.trim());
  assert.deepEqual(selectors, ["body", ".app-header", ".street", ".tabs", ".card"]);
});

test("tab bar: one 4px bar slid with transform over 250 ms; tabs have no own underline", () => {
  const bar = cssNoComments.match(/\.tab-indicator\s*\{([^}]*)\}/)[1];
  assert.match(bar, /height:\s*4px/);
  assert.match(bar, /background:\s*var\(--action\)/);
  assert.match(bar, /transition:\s*transform 250ms ease-out/);
  const tab = cssNoComments.match(/\n\.tab\s*\{([^}]*)\}/)[1];
  assert.doesNotMatch(tab, /border-bottom/);
  assert.match(read("index.html"), /<span id="tab-indicator" class="tab-indicator" aria-hidden="true"><\/span>/);
});

// ---------- print ----------

test("print is always black on white, whatever the theme", () => {
  const block = mediaBlock("@media print");
  assert.match(block, /:root\[data-theme\],\s*:root:not\(\[data-theme\]\)\s*\{[^}]*color-scheme:\s*light/);
  assert.match(block, /body\s*\{[^}]*background:\s*#fff;[^}]*color:\s*#000;/);
});

// ---------- the inline script in <head> ----------

function headScript() {
  const html = read("index.html");
  const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
  const m = head.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, "index.html has an inline <script> in <head>");
  return { head, code: m[1] };
}

function runHeadScript(storage) {
  const attrs = new Map();
  const context = vm.createContext({
    document: { documentElement: { setAttribute: (k, v) => attrs.set(k, v) } },
    localStorage: storage,
  });
  vm.runInContext(headScript().code, context);
  return attrs.get("data-theme") || null;
}

test("head script: puts the saved Light or Dark theme on <html> before anything is drawn", () => {
  const saved = (value) => ({ getItem: (k) => (k === "storm-check-theme" ? value : null) });
  assert.equal(runHeadScript(saved("dark")), "dark");
  assert.equal(runHeadScript(saved("light")), "light");
  assert.equal(runHeadScript(saved("auto")), null, "Auto leaves the attribute off");
  assert.equal(runHeadScript(saved(null)), null);
  assert.equal(runHeadScript(saved("<b>")), null, "junk is ignored");
  const blocked = { getItem: () => { throw new Error("storage blocked"); } };
  assert.equal(runHeadScript(blocked), null, "blocked storage does not throw");
});

test("head script: runs before the stylesheet, loads nothing, and uses app.js's storage key", () => {
  const { head, code } = headScript();
  assert.ok(head.indexOf("<script>") < head.indexOf('rel="stylesheet"'));
  assert.doesNotMatch(code, /</, "no < inside, so simple HTML readers can't misread it");
  assert.match(read("app.js"), /const THEME_KEY = "storm-check-theme";/);
  assert.match(code, /"storm-check-theme"/);
});
