// App files (index.html, app.jsx, manifest, icons) are fetched network-first, so
// edits show up on the next load whenever the phone is online — no version bump
// needed. CDN libraries are pinned to exact versions, so they're served cache-first.
// Only change CACHE if you need to force-clear everything (e.g. after changing CDN URLs).
const CACHE = "budget-telemetry-v13";

const APP_ASSETS = [
  "./",
  "./index.html",
  "./app.jsx",
  "./ledger.js",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
];

const CDN_ASSETS = [
  "https://unpkg.com/react@18.3.1/umd/react.production.min.js",
  "https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js",
  "https://unpkg.com/d3@7.9.0/dist/d3.min.js",
  "https://unpkg.com/@babel/standalone@7.24.7/babel.min.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) =>
      // Individual failures shouldn't abort the whole install.
      Promise.allSettled([...APP_ASSETS, ...CDN_ASSETS].map((url) => c.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function putInCache(request, res) {
  if (res && (res.status === 200 || res.type === "opaque")) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(request, copy));
  }
  return res;
}

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  const sameOrigin = url.origin === self.location.origin;

  // Never cache local test pages or private fixtures (financial data) — pass straight through.
  if (sameOrigin && /\/(private|tests)\//.test(url.pathname)) return;

  if (sameOrigin) {
    // Network-first: fresh code when online, cached copy when offline.
    e.respondWith(
      fetch(e.request)
        .then((res) => putInCache(e.request, res))
        .catch(() => caches.match(e.request).then((hit) => hit || caches.match("./index.html")))
    );
  } else {
    // Cache-first for pinned, immutable CDN files and fonts.
    e.respondWith(
      caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => putInCache(e.request, res)))
    );
  }
});
