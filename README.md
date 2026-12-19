# Storm Check

An offline check-in board for volunteers who look after seniors during a winter storm or power outage.

For volunteers who look after seniors, Storm Check helps them check on every person during a winter storm or power outage by keeping a priority-sorted check-in board on their phone that works offline, so they reach the people who need help first and can hand the list to the next volunteer.

Built for **Hackstead: Winterfest** (theme: Winter Emergency Services), 2026-12-06 to 2026-12-20, with Forsyth Connect's senior volunteers in mind (Forsyth County, Georgia).

**Live demo:** https://ucanmailabeersharma-sketch.github.io/storm-check/  
**Code:** https://github.com/ucanmailabeersharma-sketch/storm-check

## What it does

- **People list.** Add, edit and delete people: name, phone, address note, special needs, emergency contact. "Load demo list" fills in 8 made-up people with fake 555-01xx numbers.
- **Check-in rounds.** Start a round, call each person with the Call button, and tap Safe / Needs supplies / Needs help now / No answer. Add notes.
- **The street.** Every person is a house. Windows start dark and light up yellow when someone is safe, so one look shows how the round is going. Tap a house to open that person.
- **Most urgent on top.** The list sorts by Needs help now, No answer, Needs supplies, Not yet checked, then Safe.
- **Call, tap, next.** Mark someone and the next person to call opens by itself. Undo fixes a wrong tap.
- **911 reminder.** Anyone marked "Needs help now" gets a banner: "In a life-threatening emergency, call 911."
- **Works offline.** After the first visit the app opens with no internet. The list is saved only on the phone (localStorage). Nothing is sent anywhere.
- **Handoff.** Export the list as a file for the next volunteer, import theirs, print a paper call sheet for when the power is out, or copy a one-line summary for the group chat (counts only, no names).
- **Light and dark modes.** A Theme switch under Display: Auto (follows the phone's light or dark setting), Light, or Dark, remembered on the phone. The dark mode is a night palette meant for a dark house during an outage.
- **Motion that shows what changed.** Windows light up, rows glide to their new places when a status changes, and the tab bar slides between tabs. Everything is instant when the phone's "Reduce motion" setting is on.
- **Extras.** A highlight when someone hasn't answered for more than 30 minutes, a "Larger text" button under Display, and a Winter prep tab with links to official guidance (Ready.gov and the National Weather Service).

## Run it on your computer

No install and no build step. It is plain HTML, CSS and JavaScript.

- **Quickest:** double-click `index.html` to try it. The one thing this can't do is save the app for offline use, because browsers only run service workers from a web address.
- **With offline mode:** in this folder run

  ```
  python3 -m http.server 8000
  ```

  then open http://localhost:8000. The header says "Saved for offline use." once the service worker has cached the app.

## Run the tests

Needs Node.js (tested with Node 26). Nothing to install.

```
node --test
```

This runs `tests/test.js` (the logic, the service worker in a fake browser, and file checks), `tests/ui-test.js` (the real page in a small pretend browser, clicked through like a volunteer would) and `tests/theme-test.js` (the color palettes, contrast, and motion rules).

To see the color contrast of every text and background pair in both themes, run `node tests/contrast.js`.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page: header, tabs, forms, buttons |
| `styles.css` | How it looks, phone first, plus the print layout |
| `logic.js` | The decisions, as pure functions: sort order, counts, summary text, checking imported files |
| `app.js` | Connects the page to `logic.js` and to localStorage |
| `sw.js` | The service worker that makes it work offline |
| `manifest.webmanifest`, `icon.svg` | Let a phone add it to the home screen like an app |
| `tests/` | Tests, run with `node --test` |
| `SPEC.md` | The plan: must have, nice to have, not doing |
| `LEARN.md` | How each part works, in plain words |
| `AI-USE.md` | Which parts AI wrote and what Abeer decided |

## Privacy

- The list lives only in the browser on the phone that entered it. There are no accounts, no server and no database.
- An exported file holds people's details. Share it only with volunteers, and delete old copies. `.gitignore` keeps exported files out of this repo.
- Clearing the browser's site data deletes the list, so export a copy after big changes.

## AI use

All of the code and docs in this repo were written by Claude (Anthropic's AI) through Claude Code, following a spec and instructions from Abeer's project setup. The demo video was made with Claude too. Abeer approved the idea and directed the design. Details, kept up to date during the event, are in [AI-USE.md](AI-USE.md).

## Credits

The icon was drawn for this project in `icon.svg`. No third-party code, fonts or images are used.
