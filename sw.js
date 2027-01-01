/* 余温 Afterglow · PWA service worker：离线壳 + 手机分享目标收件箱 */
const CACHE = 'afterglow-shell-v8';
/* 安装时预缓存关键壳资源，保证第一次离线也能打开门厅与时间镜头 */
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/css/fonts.css',
  './assets/css/app.css',
  './assets/css/v2.css',
  './assets/css/v3.css',
  './assets/css/music.css',
  './assets/js/data.js',
  './assets/js/vault.js',
  './assets/js/gallery.js',
  './assets/js/mood.js',
  './assets/js/focus-trap.js',
  './assets/js/autolock.js',
  './assets/js/draft.js',
  './assets/js/lightbox-touch.js',
  './assets/js/card.js',
  './assets/js/studio.js',
  './assets/js/music.js',
  './assets/js/app.js',
  './assets/favicon.svg',
  './assets/img/grain.png'
];
self.addEventListener('install', function (e) {
  e.waitUntil((async function () {
    try {
      var cache = await caches.open(CACHE);
      await Promise.all(PRECACHE.map(function (url) { return cache.add(url).catch(function () {}); }));
    } catch (err) {}
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) { return Promise.all(keys.filter(function (k) { return k.indexOf('afterglow-shell-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
function openInbox() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open('afterglow_share_inbox', 1);
    req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains('inbox')) req.result.createObjectStore('inbox'); };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}
async function stashShared(files) {
  var db = await openInbox();
  await new Promise(function (resolve, reject) {
    var tx = db.transaction('inbox', 'readwrite');
    tx.objectStore('inbox').put({ files: files, at: Date.now() }, 'pending');
    tx.oncomplete = resolve; tx.onerror = function () { reject(tx.error); };
  });
  db.close();
}
self.addEventListener('fetch', function (e) {
  var req = e.request;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async function () {
      try {
        var form = await req.formData();
        var all = form.getAll ? form.getAll('photos') : [];
        var files = all.filter(function (f) { return f && f.size; });
        if (files.length) await stashShared(files.slice(0, 24));
        return Response.redirect(new URL('./?share=1', self.location.href).href, 303);
      } catch (err) {
        return Response.redirect(new URL('./?share=1', self.location.href).href, 303);
      }
    })());
    return;
  }
  if (req.method !== 'GET') return;
  e.respondWith((async function () {
    var cache = await caches.open(CACHE);
    var cached = await cache.match(req, { ignoreSearch: true });
    try {
      var res = await fetch(req);
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(function () {});
      return res;
    } catch (err) {
      if (cached) return cached;
      if (req.mode === 'navigate') {
        var fallback = await cache.match('index.html', { ignoreSearch: true }) || await cache.match('./', { ignoreSearch: true });
        if (fallback) return fallback;
      }
      return new Response('离线，且这份资源还没被缓存。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
