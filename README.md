# Schedule changes tracker – Sprint 3 (PB-21 import + PB-02 week view + semester selection)

Live (private until shared): https://claude.ai/artifact/RUeAgR8ejqXdh26FQU9LYE

## Files
- `index.html` – the app (screens, settings, import screen)
- `js/ics-parser.js` – reads .ics files (wrapped lines, escapes, UTC → Berlin time, all-day events, error codes)
- `js/calendar-model.js` – recognises VPIS vs Moodle and the semester; course, format, groups; Moodle sessions / deadlines / Career Service
- `js/import-store.js` – keeps the files per semester in the browser (localStorage), wrong-card and wrong-semester checks, parallel-group detection
- `js/schedule.js` – merges VPIS + Moodle, finds changes, builds deadlines/holidays
- `js/catalogue.js` – course list per semester; Summer 2026 from the VPIS registration page (screenshot, partial)
- `js/courses.js` – course list per semester and enrol / de-enrol state
- `js/sample-data.js` – the team's two real exports (17 Nov 2026) for "Use sample files"
- `data/` – the real exports as .ics (used by the tests): WS2026 VPIS + Moodle, SS2026 VPIS (Zoom credentials removed)
- `tests/` – 80 tests on the real files (+ `tests/fixtures.js`, synthetic summer files): `node --test tests/*.test.js` (Node 18+)

No dependencies, no backend. Files are read on the device and never uploaded.
