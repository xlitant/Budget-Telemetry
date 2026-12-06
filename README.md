# Budget Telemetry — PWA setup

A self-contained personal web app. No build step, no npm, no account. Host these
files anywhere static and install to your Android home screen.

## Files

| File | Purpose |
|---|---|
| `app.jsx` | **All the app UI.** Babel transpiles it in the browser at load time |
| `ledger.js` | Spending-ledger logic: import validation, fingerprints, de-duplication, totals (plain JS) |
| `index.html` | Thin shell: loads React, d3 and Babel (pinned versions) from CDN, then `ledger.js` and `app.jsx` |
| `import-spec/` | The import contract, JSON schema, category list and reference validator (no data) |
| `tests/` | Ledger tests (`node tests/run-tests.mjs`, or open `tests/ledger-tests.html` via a local server) |
| `.githooks/pre-commit` | Blocks commits containing financial data |
| `manifest.json` | Makes it installable — name, icons, standalone display |
| `sw.js` | Service worker; caches everything so it works offline |
| `icon-192.png`, `icon-512.png`, `icon-512-maskable.png` | Home screen icons |

## Deploy (GitHub Pages — free, ~5 min)

1. Create a new GitHub repo (private is fine — Pages still works on free accounts
   for public repos; use public if Pages is unavailable on yours).
2. Upload `index.html`, `app.jsx`, `manifest.json`, `sw.js`, and the three `icon-*.png`
   files to the repo root.
3. Repo **Settings → Pages → Source: Deploy from a branch → `main` / `(root)` → Save**.
4. Wait ~1 minute. Your URL will be `https://<username>.github.io/<repo>/`.

**Netlify alternative:** drag the folder onto https://app.netlify.com/drop — instant
URL, no repo needed.

HTTPS is required for service workers, which both of the above provide automatically.

## Install on Android

1. Open the URL in **Chrome** on your phone.
2. Tap **⋮ → Add to Home screen** (may appear as "Install app").
3. Launch from the home screen — it opens fullscreen with no browser UI.

After the first load it works offline, including on airplane mode.

## Spending imports

Spending is a record built from monthly JSON exports, not typed in by hand:

1. Give your statements to the LLM import chat set up with the files in `import-spec/`.
2. Download the `.json` export it produces.
3. **Spending → Import JSON.** The file is validated against `import-spec/transaction_schema.json`.
   Every transaction ID is recomputed, and the reconciliation totals must match to the cent.
   You then get a preview, and nothing is saved until you confirm.
   Re-importing a file adds nothing; pending charges that later post are linked to the existing row, not duplicated.
   Categories you've corrected by hand are never overwritten by a later import.

The tab shows monthly trends by group, a per-category breakdown with month-over-month changes,
a month-vs-month comparison, category sparklines, top merchants, a review bucket, and plan-vs-actual
against your Budget categories (mapping editable on the Spending tab).

## Keeping financial data out of git

**Statements, exports, the test fixture and backups must never be committed.**

- Put them in `private/`. That folder is git-ignored, as are `*export*.json`, `*backup*.json`, `*.pdf`, `*.csv` and similar files.
- The pre-commit hook in `.githooks/` refuses any staged file that contains transaction data.
  Enable it once per clone: `git config core.hooksPath .githooks`.
- Ledger tests read the real fixture from `private/example_export.json` and `private/expected_results.json` at run time.
  The test files themselves contain no data.
- The service worker never caches anything under `private/` or `tests/`.

## Your data

Everything (salary, category adjustments, imported spending, holdings, goals) is saved
automatically via `localStorage` under the key `budget-telemetry:v2`, on-device
only. Nothing is transmitted anywhere. Data from older versions (`holdings:v1`) is
migrated automatically on first load and the old entry is left untouched.

Clearing Chrome's site data will erase it, so use **Holdings → ↓ EXP → Full backup
(JSON)** now and then, and **↑ IMP** to restore.

## Editing later

Edit `app.jsx`. Updates reach phones automatically: the service worker fetches app
files network-first, so the next load while online gets the new code (offline it
falls back to the cached copy). Only bump `CACHE` in `sw.js` if you change the CDN
URLs in `index.html`.

To test locally, serve the folder over HTTP (opening `index.html` as a file won't
load `app.jsx`):

```
python -m http.server 8000
```

then open http://localhost:8000.

## Notes

- Babel transpiles JSX at load time, which adds roughly a second to the first paint.
  Acceptable for personal use; precompiling would remove it if it ever bothers you.
- The CDN scripts are pinned to exact versions and cached by the service worker on first run, so the app
  isn't dependent on them being reachable afterwards.
