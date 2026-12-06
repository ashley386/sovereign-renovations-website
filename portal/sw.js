/* Portal service worker.
   - Every portal page still comes fresh from the server; with no signal it shows a friendly "offline" page.
   - The one exception is the consult visit form (consult.html): its page, scripts and styles are kept on the phone
     so Greg can fill it in with no signal. The answers themselves are saved by the page on the phone, not here,
     and no project data is stored by this worker. */
const CACHE = 'sr-portal-v4';
const OFFLINE = '/portal/app/offline.html';
const SHELL = [
  OFFLINE, '/portal/app/icon-192.png',
  '/portal/consult.html', '/portal/survey.html', '/portal/consult.js', '/portal/consult.css',
  '/portal/auth.js', '/portal/renew.js', '/portal/vendor/identity.js',
  '/portal/portal.css', '/assets/css/sr-2026.css', '/assets/images/brand/seal-light.png'
];
// The site serves pages at short addresses too (/portal/survey for /portal/survey.html), so treat both the same.
const keyOf = (url) => (/^\/portal\/(consult|survey)$/.test(url.pathname) ? url.pathname + '.html' : url.pathname);
const inShell = (url) => url.origin === location.origin && SHELL.includes(keyOf(url));

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Fresh from the network when there's signal (and keep the copy up to date); the kept copy when there isn't.
// On one bar of signal the network can hang, so after 4 seconds use the kept copy if there is one.
function networkFirst(req) {
  const key = keyOf(new URL(req.url));
  const net = fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
    return res;
  });
  const slow = new Promise((ok) => setTimeout(() => caches.match(key).then((r) => r && ok(r)), 4000));
  return Promise.race([net, slow]).catch(() => caches.match(key));
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (inShell(url) && url.pathname !== OFFLINE) {
    e.respondWith(networkFirst(e.request).then((r) => r || (e.request.mode === 'navigate' ? caches.match(OFFLINE) : Response.error())));
    return;
  }
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
