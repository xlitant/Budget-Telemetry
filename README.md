# Budget Telemetry — PWA setup

A self-contained personal web app. No build step, no npm, no account. Host these
files anywhere static and install to your Android home screen.

## Files

| File | Purpose |
|---|---|
| `app.jsx` | **All the app code.** Babel transpiles it in the browser at load time |
| `index.html` | Thin shell: loads React, d3 and Babel (pinned versions) from CDN, then `app.jsx` |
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

## Your data

Everything (salary, category adjustments, expenses, holdings, goals) is saved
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
