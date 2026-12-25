// Bump this release identifier when deploying changed static assets.
// Cache-first assets are intentionally versioned so old bundles are purged on activate.
const CACHE_NAME = "fintech-atlas-v3";
const SCOPE = self.registration.scope;
const OFFLINE_URL = new URL("offline.html", SCOPE).toString();
const HOME_URL = new URL("", SCOPE).toString();
const TOOLS_URL = new URL("tools/", SCOPE).toString();
// How long a page load may wait for the server to start answering before a copy
// saved on this device is shown. A cold 3G connection needs about 1.6 seconds
// just for its round trips, so anything shorter would show old pages to people
// whose connection is working.
const NAVIGATION_PATIENCE_MS = 2000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll([OFFLINE_URL, HOME_URL, TOOLS_URL])),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) return;

  const requestUrl = new URL(event.request.url);
  // Shared calculator links can contain user-entered financial inputs. Keep
  // query-bearing documents out of the offline cache so another visitor never
  // receives a cached personalized URL from this browser.
  const cacheable = requestUrl.search === "";

  if (event.request.mode === "navigate") {
    const network = fetch(event.request);
    // Registered before the response is handed to the page, so the clone is
    // taken while the body is still unread. It also refreshes the saved copy
    // when the answer arrives after that copy was shown.
    event.waitUntil(
      network
        .then((response) => (cacheable && response.ok ? savePage(event.request, response.clone()) : undefined))
        .catch(() => undefined),
    );
    const answer = network.catch(
      async () => (cacheable ? await caches.match(event.request) : null) || caches.match(OFFLINE_URL),
    );
    event.respondWith(cacheable ? answerOrSavedPage(event.request, answer) : answer);
    return;
  }

  event.respondWith(
    cacheable
      ? caches.match(event.request).then((cached) => {
          if (cached) return cached;
          return fetch(event.request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              void caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
            }
            return response;
          });
        })
      : fetch(event.request),
  );
});

async function savePage(request, response) {
  const cache = await caches.open(CACHE_NAME);
  await cache.put(request, response);
}

/** The network answer, or the saved page if the server stays silent too long. */
function answerOrSavedPage(request, answer) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      completeSavedPage(request).then(
        (saved) => saved && resolve(saved),
        () => undefined, // Unreadable cache: keep waiting for the network.
      );
    }, NAVIGATION_PATIENCE_MS);
    answer.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * The saved copy of a page, only when every script and stylesheet it starts
 * with is saved too. A page from another deploy can point at files that no
 * longer exist on the server; showing it would give a page that never works.
 */
async function completeSavedPage(request) {
  const cache = await caches.open(CACHE_NAME);
  const saved = await cache.match(request);
  if (!saved) return undefined;
  const html = await saved.clone().text();
  const tags = html.match(/<(?:script|link)\b[^>]*\/_next\/static\/[^>]*>/g) || [];
  const files = tags
    .filter((tag) => !/\snomodule\b/i.test(tag)) // Modern browsers never fetch these.
    .map((tag) => /\s(?:src|href)="([^"]+)"/.exec(tag))
    .filter((match) => match && /\.(?:js|css)(?:\?|$)/.test(match[1]))
    .map((match) => new URL(match[1], request.url).toString());
  const found = await Promise.all(files.map((file) => cache.match(file)));
  return found.every(Boolean) ? saved : undefined;
}
