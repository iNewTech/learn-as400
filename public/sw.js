const CACHE = 'learn-ibmi-shell-v5';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg'];
// Functions, badge pages and sign-in returns always go to the network, untouched.
const PASS_THROUGH = /^\/(?:api|badge|\.netlify)(?:\/|$)/;
const AUTH_PARAMS = ['code', 'error', 'error_code', 'error_description', 'ai-auth'];

const cacheable = (response) =>
  response.ok && response.type === 'basic' && !/no-store|private/i.test(response.headers.get('Cache-Control') || '');

function remember(event, request, response) {
  if (!cacheable(response)) return;
  const copy = response.clone();
  event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('learn-ibmi-shell-') && name !== CACHE)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || PASS_THROUGH.test(url.pathname) || request.headers.has('Authorization')) return;
  if (AUTH_PARAMS.some((name) => url.searchParams.has(name))) return;
  if (request.mode === 'navigate') {
    // Network first; pages with a query string are never stored.
    event.respondWith(fetch(request).then((response) => {
      if (!url.search) remember(event, request, response);
      return response;
    }).catch(() => caches.match(request).then((cached) => cached || caches.match('/'))));
    return;
  }
  // Cache first only for hashed build assets and the app shell.
  if (!url.pathname.startsWith('/assets/') && !(SHELL.includes(url.pathname) && !url.search)) return;
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
    remember(event, request, response);
    return response;
  })));
});
