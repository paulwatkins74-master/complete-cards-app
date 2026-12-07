/* Offline cache for when the app is served from a website. Card images load from completecards.com.au as normal. */
var CACHE = 'cc-app-v13';
var FILES = ['./', 'index.html', 'css/app.css', 'js/store.js', 'js/vision.js', 'js/standards.js', 'js/camera.js', 'js/grader.js', 'js/app.js', 'data/catalog.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/favicon.png', 'img/logo.png', 'img/watermark.png', 'img/feature-1.jpg', 'img/feature-2.jpg', 'img/feature-3.jpg'];
self.addEventListener('install', function (e) { e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); })); self.skipWaiting(); });
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) { return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); }));
  self.clients.claim();
});
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first so catalogue updates show up; fall back to the cache offline.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(function (r) {
    var copy = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); return r;
  }).catch(function () { return caches.match(e.request); }));
});
