# Storm Check — spec

Hackathon: Hackstead: Winterfest (online, ages 13–18). Build period 2026-12-06 to 2026-12-20.
Spec written 2026-12-06, the day the build period opened.

## Pitch

For volunteers who look after seniors, Storm Check helps them check on every person during a winter storm or power outage by keeping a priority-sorted check-in board on their phone that works offline, so they reach the people who need help first and can hand the list to the next volunteer.

## Theme fit

The theme is Winter Emergency Services: "a website or mobile app that helps individuals, communities, and first responders prepare for, manage, and respond to winter-related emergencies."

- **Prepare:** volunteers build the list of people, their special needs and emergency contacts before the storm.
- **Manage:** during the storm, check-in rounds show who is safe, who needs supplies and who has not answered.
- **Respond:** "Needs help now" goes to the top of the list with a "call 911" reminder, and the summary and printed call sheet pass the situation on to the next volunteer or the group.
- **Why offline matters:** storms knock out power and cell data. The app keeps working with no connection, and a paper call sheet covers a dead phone.

Who it is for: volunteers of Forsyth Connect, a student club and nonprofit that helps senior citizens in Forsyth County, Georgia.

## Core user flow

1. Add people (or load demo data).
2. Start a check-in round.
3. Call each person from their card and tap their status.
4. The board re-sorts so the most urgent people are on top; the counters update.
5. Copy the summary to the group chat, export the file for the next volunteer, or print a paper call sheet.

## Must have

1. **People list.** Add, edit and delete a person with name, phone, an address note, special needs (for example medication, mobility, oxygen) and an emergency contact. A "Load demo list" button fills in 6–8 made-up people with 555-01xx phone numbers.
2. **Check-in round.**
   - "Start check-in round" records the time.
   - Each person card has status buttons: Safe / Needs supplies / Needs help now / No answer, plus a notes field, and shows when it was last checked.
   - Cards sort by priority: Needs help now, then No answer, then Needs supplies, then Not yet checked, then Safe.
   - Counters across the top. A tel: "Call" link on each card.
   - A banner on "Needs help now" saying: "In a life-threatening emergency, call 911."
3. **Works offline.** A service worker caches the app; data is kept in localStorage on the device. The UI says data never leaves the phone (a privacy feature for seniors' information).
4. **Handoff.**
   - Export and import the data as a JSON file, so one volunteer can pass the list to the next.
   - A print stylesheet for a paper call sheet, for when the power is out.
   - A "Copy summary" button that makes plain text for a group chat, for example "Storm Check 7:42 PM: 4 safe, 1 needs supplies, 1 no answer".

## Nice to have (only after the must list is done and tested)

- A "No answer for more than 30 minutes" highlight.
- A large-text toggle.
- A "Winter prep" tab with links to official guidance. Only pages that were opened and confirmed to exist. No safety advice written by us.

## Not doing (cut)

- Accounts or log-in.
- Any backend, server or database.
- SMS or automatic texting.
- Maps.
- Real people's data. Demo data is made up and uses 555-01xx numbers, which are reserved for fiction.

## Design decisions

- **Plain HTML, CSS and JavaScript.** No build step, no CDN, no external fonts, so it works offline and on GitHub Pages.
- **Pure functions for the logic** (priority sort, counters, summary text, export/import checks) in `logic.js`, tested with Node in `tests/test.js`.
- **The street (2026-12-17).** Each person is a house whose window shows their status; yellow only ever means safe. It replaced a strip of five counters. The counts are still there, as the key to the windows.
- **One row open at a time (2026-12-17).** Marking someone opens the next unchecked person. Undo puts back the last tap.
- **A new round does not erase anything.** Starting a round only records the time. Anyone last checked before that time counts as "Not yet checked" this round, and their card still shows the previous result.
- **The summary has counts only, no names,** so seniors' names are not pasted into a group chat.
- **Import is all-or-nothing.** A file with any bad entry is rejected with a message saying which entry, and the current list is left alone.

## Judging criteria (from the event's rules)

- Creativity.
- "Does it work?" ("A small project that works beats a big one that's broken").
- How well it is explained.

## Submission needs (from the event's rules)

- A working project, a 3–5 minute demo video, a public GitHub repo, a link to the working app.
- The description must state what tools were used and what Abeer wrote himself (see AI-USE.md).
