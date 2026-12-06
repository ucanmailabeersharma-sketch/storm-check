// Storm Check service worker: makes the app open with no internet.
//
// A service worker is a script the browser keeps running beside the page.
// It sits between the page and the network, so it can answer requests itself.
//   1. install:  save a copy of every app file in the browser's cache.
//   2. activate: delete caches left over from older versions.
//   3. fetch:    answer from the cache right away ("stale"), and quietly fetch a
//                fresh copy for next time ("revalidate"). With no internet,
//                the cached copy is all it needs.
//
// The people list is NOT here: it lives in localStorage (see app.js).
// When you change any app file, bump CACHE_VERSION so old caches are cleaned up.

const CACHE_VERSION = "v4";
const CACHE_NAME = "storm-check-" + CACHE_VERSION;

// Relative paths, so it works both on localhost and at a GitHub Pages sub-folder.
const APP_FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./logic.js",
  "./app.js",
  "./manifest.webmanifest",
  "./icon.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_FILES))
      .then(() => self.skipWaiting()) // use the new version straight away
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith("storm-check-") && name !== CACHE_NAME)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim()) // take charge of pages that are already open
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  // Only handle this app's own files. Anything else goes to the network as normal.
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(request, { ignoreSearch: true }).then((cached) => {
        const fromNetwork = fetch(request).then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        });

        if (cached) {
          // Answer now from the cache; let the network update finish in the background.
          event.waitUntil(fromNetwork.catch(() => {}));
          return cached;
        }
        // Not cached yet: use the network. If that fails too and this is a page
        // load, fall back to the cached app page.
        return fromNetwork.catch((err) => {
          if (request.mode === "navigate") {
            return cache.match("./index.html").then((page) => page || Promise.reject(err));
          }
          throw err;
        });
      })
    )
  );
});
