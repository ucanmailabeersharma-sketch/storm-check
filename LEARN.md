# How Storm Check works

This explains each part in plain words, so you can explain it in your video and answer judges' questions. Read it with the code open beside it.

## The big picture

Storm Check has four parts, and each has one job:

| Part | File | Job |
| --- | --- | --- |
| The page | `index.html`, `styles.css` | What you see and tap |
| The brain | `logic.js` | Every decision: what order, how many, what text, is this file OK |
| The glue | `app.js` | Hears taps, asks the brain, redraws the page, saves the list |
| The offline helper | `sw.js` | Keeps a copy of the app files so it opens with no internet |

There is no server. Everything runs inside the browser on the volunteer's phone. That is why it keeps working when the power and the cell towers are down, and why seniors' details never leave the phone.

## 1. The brain is made of pure functions

A **pure function** only uses what you pass in and only hands back an answer. It doesn't read the screen, the clock or storage, and it doesn't change anything.

```js
countStatuses(people, roundStartedAt)  // -> { help: 1, noanswer: 1, supplies: 0, unchecked: 4, safe: 2, total: 8 }
```

Same input, same answer, every time. That makes it easy to test: `tests/test.js` gives each function a made-up list and checks the answer. If someone breaks the sort later, a test fails right away.

Notice what this does *not* do: `logic.js` never says "now". Functions that need the time take `now` as an input. So a test can say "pretend it is 7:42 PM" and expect exactly `"Storm Check 7:42 PM: ..."`.

## 2. The priority sort

Each status gets a **rank**. Lower rank means more urgent:

| Status | Rank |
| --- | --- |
| Needs help now | 0 |
| No answer | 1 |
| Needs supplies | 2 |
| Not yet checked | 3 |
| Safe | 4 |

JavaScript's `sort` takes a **compare function**. It gets two people, `a` and `b`, and returns a negative number if `a` goes first, a positive number if `b` goes first, or 0 if it doesn't matter. Subtracting ranks does exactly that:

```js
rank(a) - rank(b)   // Help (0) vs Safe (4): 0 - 4 = -4, negative, so Help goes first
```

If two people have the same rank, the function sorts them A to Z by name, so the order never jumps around randomly.

Why "No answer" is above "Needs supplies": someone who doesn't pick up might be the one in trouble. Someone who asked for supplies at least answered.

One more detail: `people.slice().sort(...)`. `slice()` makes a copy first, because `sort` rearranges the array it is given. Sorting a copy means the saved list is never shuffled by accident.

## 3. Rounds that don't erase anything

"Start check-in round" saves only one thing: the time. Nobody's status is wiped.

To decide what to show, `currentStatus` compares two times:

- If a person was last checked **before** the round started, they count as "Not yet checked" this round.
- If they were checked **after**, their status counts.

Example: the round started at 7:30 PM. Walter was marked Safe at 6:00 PM, so he shows "Not yet checked", and his row says "Last: Safe, 6:00 PM". When you tap Safe again at 7:45 PM, he counts as Safe for this round.

Why do it this way? Nothing is lost if someone starts a round by mistake, and the volunteer can still see what happened last time.

## 4. Saving on the phone: localStorage

`localStorage` is a small storage box that every browser gives each website. It stores text under a name (a **key**):

```js
localStorage.setItem("storm-check-data", text);   // save
localStorage.getItem("storm-check-data");         // read it back, even after closing the browser
```

It can only store text, so the list is turned into text with `JSON.stringify` before saving and back into objects with `JSON.parse` when the app opens. Every tap saves right away, so closing the app never loses work.

What to know about it:

- **It stays on that phone, in that browser.** That's the privacy feature: nothing is sent anywhere. It's also the limit: two volunteers don't share a list automatically. That's what export and import are for.
- **Clearing the browser's site data deletes it.** Export a copy after big changes.
- When the app opens, the saved text goes through the same checker as an imported file (part 6). If it is damaged, the app keeps the broken copy under another key and starts with an empty list instead of crashing.

## 5. Working offline: the service worker

A **service worker** is a script the browser keeps running beside your page. It sits between the page and the internet, like a receptionist who can answer questions from a filing cabinet instead of phoning head office.

`sw.js` handles three events:

1. **install** (first visit): download every app file (`index.html`, `styles.css`, `logic.js`, `app.js`, the manifest, the icon) and put them in the browser's **cache**, the filing cabinet.
2. **activate**: throw away caches from older versions of the app.
3. **fetch** (every time the page asks for a file): answer from the cache straight away, and also quietly fetch a fresh copy for next time. This is called **stale-while-revalidate**. With no internet, the cached copy is all it needs. If even that is missing and you are loading the page, it falls back to the cached `index.html`.

Things that catch people out:

- Service workers only run on **https** or **localhost**, never from a file you double-click. GitHub Pages is https, so the live site works.
- The app files and the people list are stored in different places. The service worker caches the **app**; localStorage holds the **list**.
- When you change a file, bump `CACHE_VERSION` in `sw.js` so phones clean up the old copy.

The test file runs `sw.js` in a fake browser, with a fake cache and a fake internet that can be switched off. Then it checks that the app files still come back with the internet off.

## 6. Handoff: export and import

**Export** turns the list into JSON text, wraps it in a `Blob` (a file that only exists in memory), and clicks an invisible download link for it. The result is a file like `storm-check-2026-12-06-1942.json`.

**Import** reads a file the volunteer picks and runs it through `normalizeState`, which checks everything before the current list is touched:

- Is it JSON at all? `JSON.parse` throws an error on bad text, so it is wrapped in `try`/`catch`.
- Does it say `"app": "storm-check"` and the right version?
- Does every person have a name, a known status and real dates?

It is **all or nothing**. One bad entry rejects the whole file with a message like "Person 3 has no name", and the current list stays as it was. Half-importing a list of seniors would be worse than not importing it.

The checker also **rebuilds** each person with only the fields the app knows, and drops anything extra. And the page always shows people's details with `textContent`, never `innerHTML`, so text inside a file (even something like `<script>`) is shown as plain text and can never run as code.

## 7. The paper call sheet

`styles.css` has a section that starts with `@media print`. Those rules apply only when printing. They hide the app (header, tabs, buttons) and show a separate print sheet that `app.js` keeps up to date. The sheet lists everyone, most urgent first, with tick boxes and a line for the time. `break-inside: avoid` stops one person's box from being split across two pages.

## 8. Copy summary

`buildSummary` makes text like `Storm Check 7:42 PM: 4 safe, 1 needs supplies, 1 no answer`. It skips any status with 0 people and uses "needs" for 1 and "need" for 2 or more.

It contains **counts only, no names**, on purpose: group chats get forwarded, and seniors' names and health needs shouldn't travel with it.

Copying uses the browser's clipboard (`navigator.clipboard.writeText`). Browsers only allow that on secure pages, so if it fails, the app selects the text and asks you to copy it by hand.

## 9. The extras

- **No answer for more than 30 minutes.** Each person stores `noAnswerSince`, the time of the *first* unanswered call. Tapping "No answer" again keeps that first time, so the clock doesn't restart with every failed call. Once more than 30 minutes have passed, the row turns purple and gets a "No answer for 45 minutes" line. The page redraws once a minute so this appears on its own, but it skips the redraw while you are typing a note, so the cursor isn't thrown out.
- **Larger text.** Text, spacing and button sizes in `styles.css` use `rem`, which means "times the page's base font size". The button adds one class to the page that raises the base size to 125%, so everything grows together. The choice is saved in localStorage.
- **Winter prep.** Links to official pages only (Ready.gov and the National Weather Service), checked on 2026-12-06. The app gives no safety advice of its own, because a student app shouldn't pretend to be an emergency agency.

## 10. The tests

Run `node --test` in the project folder.

- `tests/test.js` checks the brain (sorting, counting, summary text, import checks), runs the service worker in a fake browser, and checks the files: everything the page loads is local, and every id that `app.js` looks up exists in `index.html`.
- `tests/ui-test.js` loads the real `index.html` and `app.js` into a small **pretend browser page** written in the test file. Then it does what a volunteer would: load demo data, start a round, tap statuses, type a note, reopen the app, export a file and import it on a "second phone", print. It checks what ends up on the page.
- What the tests can't check: how it **looks**, and how a real phone behaves (installing, airplane mode, printing). Check those yourself on a real phone before recording.

A good test should fail when the code is wrong. While building, each test was checked by breaking the code on purpose (for example, removing the sort) and confirming a test failed.

## Questions a judge might ask

- **Why not a normal website with a database?** In a storm the power and the internet go out. A database you can't reach is useless, and seniors' health details are safer if they never leave the phone.
- **What happens if the phone dies?** Print the call sheet before the storm, or export the file to a second volunteer.
- **How do two volunteers share a list?** By exporting a file and importing it. There's no live syncing, on purpose: syncing would need a server, and a server would need the internet.
- **Why is "No answer" ranked above "Needs supplies"?** Silence is the bigger worry. The person asking for supplies at least answered.
- **Did you use AI?** Yes, see AI-USE.md. Be exact about what you did yourself.


## The look (second redesign, 2026-12-17)

**The idea: a street.** Every person on the list is a house. All the windows are dark during a power cut, and a window lights up when that person is safe. So the top of the screen answers "how are we doing?" before you read a word, and the goal is easy to say: light up the whole street.

**One sign, used everywhere.** Each status is a window: dark (not checked), yellow (safe), red with "!" (help), purple with "?" (no answer), teal with a box (supplies). The same window marks the house, the count, the row and the button. You learn it once. Because each one has its own sign and a word next to it, nobody has to tell the colors apart.

**Yellow only ever means safe.** Buttons are blue, never yellow. If yellow were also a button color, a lit window would stop meaning anything. A test called "yellow means safe and nothing else" fails if a rule breaks this.

**The big sentence.** `boardHeadline()` in `logic.js` picks the one thing you should know right now: who needs help, or how many are left, or who hasn't answered, or "Everyone is safe". It is a pure function, so every case is tested.

**Closed rows and one open row.** The old design showed everything about everyone, so one person filled a whole phone screen. Now a person is one short row, and only one row is open at a time (`openId` in `app.js`). Tap a status and the app opens the next unchecked person for you, so a round is: call, tap, call, tap. Someone who needs help stays open, because you still need their address and emergency contact. Moving on by itself makes a wrong tap easy to miss, so there is an **Undo** button.

**How the houses are drawn.** `index.html` holds each drawing once, as an SVG `<symbol>`. `app.js` puts copies on the page with `<use href="#house-1">`. The colors come from CSS variables, so the same drawing works in light mode, dark mode and on a button.

**Fonts without downloading anything.** Names, numbers and the headline use road-sign lettering: DIN on Apple devices, Bahnschrift on Windows, Roboto Condensed on Android. Everything else uses the phone's own text font. CSS lets you list several fonts in order, and the browser uses the first one it has. That matters here: a web font would need the internet, and Storm Check has to work during a power outage.

**Tabs at the bottom.** On a phone all four tabs sit along the bottom edge, where your thumb is. Before, "Winter prep" was cut off at the side.

**A bug the redesign fixed.** The "Cancel edit" button showed even when you weren't editing. The HTML had `hidden` on it, but the button style said `display: inline-flex`, and that rule won. The fix is one rule: `[hidden] { display: none !important; }`.

**The cache version.** Changing styles.css means bumping `CACHE_VERSION` in sw.js, or phones that already saved the old app would keep showing the old look.

## Themes and motion (added 2026-12-06)

### Auto, Light and Dark

Every color in `styles.css` is a **CSS variable**: `--ink` is the text color, `--snow` the open row, `--frost` the page, and so on. Components never name a color directly; they say `color: var(--ink)`. So a theme is just a second set of values for the same names. Dark mode sets `--ink: #e8eef3` (light text) and `--snow: #1b2a3a` (night blue), and every row and button switches at once.

Two things decide which set is used:

1. **The phone's own setting.** CSS can ask for it: `@media (prefers-color-scheme: dark) { ... }` only applies when the phone is in dark mode.
2. **The volunteer's choice**, from the Theme buttons, saved in localStorage under `storm-check-theme`.

| Choice | What app.js puts on `<html>` | Which colors |
| --- | --- | --- |
| Auto | nothing | the `@media (prefers-color-scheme: dark)` rule decides: dark if the phone is dark |
| Light | `data-theme="light"` | light, even if the phone is dark |
| Dark | `data-theme="dark"` | dark, even if the phone is light |

The dark colors are written twice in `styles.css`: once inside the media rule (for Auto, written `:root:not([data-theme="light"])` so a Light choice still wins) and once for `:root[data-theme="dark"]`. CSS has no "this OR that" for a media rule and an attribute, so the copy is needed, and a test checks that the two copies are identical.

**No flash of the wrong colors.** `app.js` loads at the bottom of the page, so if it set the theme, a phone could draw the page in light colors for a moment first. Instead a small script (about ten lines) in `<head>` reads the saved choice and sets `data-theme` before anything is drawn. `app.js` then wires up the buttons.

Two more details. `color-scheme: dark` tells the browser to draw its own parts (scrollbars, the file picker) dark too. And `<meta name="theme-color">` colors the phone's browser bar to match the sky: `#27476a` in light, `#1a314b` in dark.

**Contrast.** Every text color must stand out from its background by at least 4.5 to 1 (the WCAG "AA" rule), and control edges and focus rings by 3 to 1. `node tests/contrast.js` prints all 37 pairs for both themes, and a test fails if any drops below. One pair is listed but not required: the bars of a dark window on the street are dim on purpose (2.9 to 1), and the same fact is written in the list below.

### Animations: few, short, and each one answers a tap

| What you tap | What moves | How long |
| --- | --- | --- |
| A tab | The bar slides to it; the new panel fades in and slides 16px from the side you moved toward | 250 ms and 220 ms |
| A status button | That person's window on the street changes; rows glide to their new places; the tapped row flashes its new status color | 500 ms, 300 ms and 600 ms |
| (any change to a count) | The tally number grows to 112% and settles back to 100% | 200 ms |
| A Theme button | The page, the sky and the rows fade to the new colors | 150 ms |

Nothing moves on page load, nothing moves on hover, and nothing loops.

**The tab bar** is one 1px-wide span. `app.js` moves it with `translateX(the tab's left edge)` and stretches it with `scaleX(the tab's width)`, for example `translateX(93.75px) scaleX(93.75)` for People on a 375px phone, where each tab is a quarter of the width. Animating only `transform` is the cheapest thing a browser can animate, so it stays smooth on an old phone. It is put back in place, without sliding, on resize, and when Larger text changes the layout.

### How FLIP works

After every status tap, `render()` throws the old cards away and builds new ones in the new order. On its own, a card would just *teleport* to its new place, and the volunteer wouldn't see where it went. FLIP (First, Last, Invert, Play) makes the move visible:

1. **First.** Before redrawing, `measureCards()` records where every card is, by its `data-id`, with `getBoundingClientRect()`. Say Margaret is 6th on the list, under the "Not yet checked" title, with her top 600px down the board.
2. **Last.** `render()` redraws. Margaret is now "Needs help now", so she is 1st, just under the new "Needs help now" title, with her top at 100px.
3. **Invert.** `flipOffset()` subtracts: first minus last = 600 − 100 = **500px**. A transform of `translate(0px, 500px)` would put her card back exactly where it was. The five people who were above her each moved down two places (Margaret and the new title), so they get `translate(0px, -200px)`. The two below her moved down one place, for the new title, so they get `translate(0px, -100px)`. (100px is the spacing in the test; real rows are different heights.)
4. **Play.** `element.animate()` runs from that transform to `none` over **300 ms**, easing out. Each card starts where it was and glides to where it now is.

At the same time, Margaret's row fills with the "Needs help now" color and fades back over 600 ms, and the counters that changed (Help now 0 → 1, Not checked 8 → 7) each get a 200 ms tick. Counters use `changedCounts()`, which compares the numbers on screen with the new ones, so only the changed ones tick and nothing ticks on the first draw.

The animation is only a picture of the change. The order itself still comes from `sortByPriority()`, so if animations are off, the list is exactly the same.

### Why reduced motion matters

Some people get dizzy, sick or distracted when things slide around a screen (for example people with vestibular, or inner-ear balance, disorders). Phones have a setting for it, often called "Reduce motion", and websites can read it as `prefers-reduced-motion: reduce`.

Storm Check checks it in two places:

- **CSS:** inside `@media (prefers-reduced-motion: reduce)`, every transition and animation is set to `none`.
- **JavaScript:** CSS can't stop `element.animate()`, so `motionAllowed()` asks `matchMedia("(prefers-reduced-motion: reduce)")` before every animation. If the answer is yes, or if the browser can't answer at all, nothing animates and every change is instant.

In an emergency app this matters twice over. The volunteer may be stressed and in a dark room, and nothing on screen should ever slow them down. That is also why the animations are short: the longest move takes 300 ms and the longest fade 600 ms, and nothing ever waits for an animation before it saves or redraws.

**Feature checks.** `matchMedia`, `element.animate` and `localStorage` don't exist in every browser, or in the pretend browser in `tests/ui-test.js`. The code checks each one before using it (`typeof window.matchMedia === "function"`), so a browser without them just gets the app with no animation instead of an error.
