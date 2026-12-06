// Color contrast checker for Storm Check's light and dark palettes.
// Run it to print a table:   node tests/contrast.js
// tests/theme-test.js uses the same code to fail the tests if any pair is too faint.
//
// Contrast ratio (from the WCAG accessibility guidelines) compares how bright two
// colors are, from 1:1 (the same color) to 21:1 (black on white). WCAG level AA asks for:
//   4.5:1 for normal text, and
//   3:1 for the edges of controls and focus rings ("ui" below).

"use strict";

const fs = require("node:fs");
const path = require("node:path");

const CSS_FILE = path.join(__dirname, "..", "styles.css");

// Every text/background pair the page really uses, by CSS variable name.
const PAIRS = [
  { use: "Body text on the page", fg: "--ink", bg: "--frost", min: 4.5 },
  { use: "Text on cards and panels", fg: "--ink", bg: "--snow", min: 4.5 },
  { use: "Secondary text on the page (round info)", fg: "--ink-soft", bg: "--frost", min: 4.5 },
  { use: "Secondary text on cards, tabs, counter labels", fg: "--ink-soft", bg: "--snow", min: 4.5 },
  { use: "Header title", fg: "--header-text", bg: "--header", min: 4.5 },
  { use: "Header tagline and privacy line", fg: "--header-soft", bg: "--header", min: 4.5 },
  { use: "Header offline line", fg: "--header-faint", bg: "--header", min: 4.5 },
  { use: "Chosen theme / Larger text on", fg: "--header", bg: "--header-text", min: 4.5 },
  { use: "Lantern buttons (Start round, Add, Copy)", fg: "--on-lantern", bg: "--lantern", min: 4.5 },
  { use: "Call button", fg: "--snow", bg: "--ink", min: 4.5 },
  { use: "911 banner", fg: "--on-alarm", bg: "--alarm", min: 4.5 },
  { use: "Placeholder text in inputs", fg: "--placeholder", bg: "--snow", min: 4.5 },
  { use: "Help now: counter, button, Delete, errors", fg: "--help", bg: "--snow", min: 4.5 },
  { use: "No answer: counter and button", fg: "--noanswer", bg: "--snow", min: 4.5 },
  { use: "Supplies: counter and button", fg: "--supplies", bg: "--snow", min: 4.5 },
  { use: "Not checked: counter", fg: "--unchecked", bg: "--snow", min: 4.5 },
  { use: "Safe: counter and button", fg: "--safe", bg: "--snow", min: 4.5 },
  { use: "Badge: Needs help now", fg: "--help", bg: "--help-bg", min: 4.5 },
  { use: "Badge: No answer (and overdue note)", fg: "--noanswer", bg: "--noanswer-bg", min: 4.5 },
  { use: "Badge: Needs supplies", fg: "--supplies", bg: "--supplies-bg", min: 4.5 },
  { use: "Badge: Not yet checked", fg: "--unchecked", bg: "--unchecked-bg", min: 4.5 },
  { use: "Badge: Safe", fg: "--safe", bg: "--safe-bg", min: 4.5 },
  { use: "Chosen status button: Needs help now", fg: "--on-status", bg: "--help", min: 4.5 },
  { use: "Chosen status button: No answer", fg: "--on-status", bg: "--noanswer", min: 4.5 },
  { use: "Chosen status button: Needs supplies", fg: "--on-status", bg: "--supplies", min: 4.5 },
  { use: "Chosen status button: Safe", fg: "--on-status", bg: "--safe", min: 4.5 },
  { use: "Notice bar text", fg: "--ink", bg: "--help-bg", min: 4.5 },
  { use: "Overdue card text", fg: "--ink", bg: "--noanswer-bg", min: 4.5 },
  { use: "Overdue card secondary text", fg: "--ink-soft", bg: "--noanswer-bg", min: 4.5 },
  { use: "Focus ring on the page (ui)", fg: "--focus", bg: "--frost", min: 3 },
  { use: "Focus ring on cards (ui)", fg: "--focus", bg: "--snow", min: 3 },
  { use: "Focus ring on an overdue card (ui)", fg: "--focus", bg: "--noanswer-bg", min: 3 },
  { use: "Focus ring on the notice bar (ui)", fg: "--focus", bg: "--help-bg", min: 3 },
  { use: "Focus ring in the header (ui)", fg: "--lantern", bg: "--header", min: 3 },
  { use: "Input borders (ui)", fg: "--field-line", bg: "--snow", min: 3 },
];

// Shown in the table for information only, not required to pass.
// The selected tab is also marked by darker text, so the bar is not the only sign.
const INFO_PAIRS = [{ use: "Amber tab bar on the tab strip (info)", fg: "--lantern", bg: "--snow", min: 0 }];

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

// All "--name: value;" lines inside one { ... } block.
function readVariables(block) {
  const vars = {};
  for (const [, name, value] of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars[name] = value.trim();
  return vars;
}

// The three palette blocks in styles.css, as text.
function paletteBlocks(cssText) {
  const css = stripComments(cssText);
  const light = css.match(/(?:^|\n):root\s*\{([^}]*)\}/);
  const darkChosen = css.match(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/);
  const darkAuto = css.match(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/);
  if (!light || !darkChosen || !darkAuto) throw new Error("styles.css: could not find the three palette blocks");
  return { light: light[1], darkChosen: darkChosen[1], darkAuto: darkAuto[1] };
}

// The light palette, and the dark palette (light values with the dark ones on top).
// var(--other) inside a value is looked up, so --focus: var(--lantern) becomes #f2b33d.
function readPalettes(cssText) {
  const blocks = paletteBlocks(cssText);
  const light = readVariables(blocks.light);
  const dark = Object.assign({}, light, readVariables(blocks.darkChosen));
  return { light: resolveAll(light), dark: resolveAll(dark) };
}

function resolveAll(vars) {
  const out = {};
  const resolve = (value, depth) => {
    const ref = value.match(/^var\((--[\w-]+)\)$/);
    if (!ref) return value;
    if (depth > 10 || !(ref[1] in vars)) throw new Error("cannot resolve " + value);
    return resolve(vars[ref[1]], depth + 1);
  };
  for (const name of Object.keys(vars)) out[name] = resolve(vars[name], 0);
  return out;
}

// "#f2b33d" -> [242, 179, 61]
function hexToRgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error("not a 6-digit hex color: " + hex);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}

// How bright a color looks to the eye, from 0 (black) to 1 (white). Formula from WCAG 2.
function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// One row per theme and pair: the colors, the ratio, and whether it passes.
function checkAll(cssText, pairs) {
  const palettes = readPalettes(cssText);
  const rows = [];
  for (const theme of ["light", "dark"]) {
    for (const pair of pairs || PAIRS) {
      const fg = palettes[theme][pair.fg];
      const bg = palettes[theme][pair.bg];
      if (!fg || !bg) throw new Error(theme + ": missing " + (!fg ? pair.fg : pair.bg));
      const ratio = contrastRatio(fg, bg);
      rows.push({ theme, use: pair.use, fg, bg, ratio, min: pair.min, pass: ratio >= pair.min });
    }
  }
  return rows;
}

if (require.main === module) {
  const css = fs.readFileSync(CSS_FILE, "utf8");
  const rows = checkAll(css, PAIRS.concat(INFO_PAIRS));
  for (const theme of ["light", "dark"]) {
    console.log("\n" + theme.toUpperCase());
    for (const r of rows.filter((row) => row.theme === theme)) {
      const verdict = r.min === 0 ? "info" : r.pass ? "ok  " : "FAIL";
      console.log(
        verdict + "  " + r.ratio.toFixed(2).padStart(5) + ":1  " + r.fg + " on " + r.bg + "  " + r.use
      );
    }
  }
}

module.exports = { PAIRS, INFO_PAIRS, paletteBlocks, readVariables, readPalettes, contrastRatio, checkAll, stripComments };
