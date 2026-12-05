/* Service worker for مراجعة في دقيقة. Study aids only.
   - The app shell and all study content are precached and served cache-first,
     so the app opens with no internet after one visit with internet.
   - Reels (.mp4) are NOT cached by default. They are saved only when the member
     taps "حمّل للأوفلاين" on a reel (the page writes them into REELS_CACHE).
   - To ship new content: bump SHELL_VERSION so installed phones fetch the new files. */
var SHELL_VERSION = 'v15';
var SHELL_CACHE = 'muraja-shell-' + SHELL_VERSION;
var REELS_CACHE = 'muraja-reels-v1';
var KEEP = [SHELL_CACHE, REELS_CACHE];

var PRECACHE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/app.css",
  "./assets/app.js",
  "./assets/icons.js",
  "./assets/diagrams.css",
  "./assets/fonts.css",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/apple-touch-icon.png",
  "./content/manifest.json",
  "./content/quizzes.json",
  "./content/real-statements.json",
  "./glossary.md",
  "./LICENSE",
  "./content/changelog.json",
  "./assets/vendor/cairo/cairo-arabic-400-normal.woff2",
  "./assets/vendor/cairo/cairo-arabic-700-normal.woff2",
  "./assets/vendor/cairo/cairo-arabic-800-normal.woff2",
  "./assets/vendor/cairo/cairo-latin-400-normal.woff2",
  "./assets/vendor/cairo/cairo-latin-700-normal.woff2",
  "./assets/vendor/cairo/cairo-latin-800-normal.woff2",
  "./content/diagrams/cashflow.html",
  "./content/diagrams/group-audit.html",
  "./content/diagrams/opinion-tree.html",
  "./cards/esa-200.json",
  "./cards/esa-210.json",
  "./cards/esa-220.json",
  "./cards/esa-230.json",
  "./cards/esa-240.json",
  "./cards/esa-250.json",
  "./cards/esa-260.json",
  "./cards/esa-265.json",
  "./cards/esa-300.json",
  "./cards/esa-315.json",
  "./cards/esa-320.json",
  "./cards/esa-330.json",
  "./cards/esa-402.json",
  "./cards/esa-450.json",
  "./cards/esa-500.json",
  "./cards/esa-501.json",
  "./cards/esa-505.json",
  "./cards/esa-510.json",
  "./cards/esa-520.json",
  "./cards/esa-530.json",
  "./cards/esa-540.json",
  "./cards/esa-550.json",
  "./cards/esa-560.json",
  "./cards/esa-570.json",
  "./cards/esa-580.json",
  "./cards/esa-600.json",
  "./cards/esa-610.json",
  "./cards/esa-620.json",
  "./cards/esa-700.json",
  "./cards/esa-705.json",
  "./cards/esa-706.json",
  "./cards/esa-710.json",
  "./cards/esa-720.json",
  "./cards/esa-800.json",
  "./cards/esa-805.json",
  "./cards/esa-810.json",
  "./cards/index.json",
  "./lessons/audit-stages.json",
  "./lessons/esa-200.json",
  "./lessons/esa-210.json",
  "./lessons/esa-220.json",
  "./lessons/esa-230.json",
  "./lessons/esa-240.json",
  "./lessons/esa-250.json",
  "./lessons/esa-300.json",
  "./lessons/esa-315.json",
  "./lessons/esa-320.json",
  "./lessons/esa-330.json",
  "./lessons/esa-450.json",
  "./lessons/esa-500.json",
  "./lessons/esa-505.json",
  "./lessons/esa-520.json",
  "./lessons/esa-530.json",
  "./lessons/esa-540.json",
  "./lessons/esa-560.json",
  "./lessons/esa-570.json",
  "./lessons/esa-580.json",
  "./lessons/esa-700.json",
  "./lessons/esa-705.json",
  "./lessons/esa-706.json",
  "./lessons/esa-720.json",
  "./lessons/fin-bridge.json",
  "./lessons/fin-bs.json",
  "./lessons/fin-cash.json",
  "./lessons/fin-income.json"
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(SHELL_CACHE)
      .then(function (c) { return c.addAll(PRECACHE); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) {
          return KEEP.indexOf(k) < 0 && k.indexOf('muraja-') === 0;
        }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/\.mp4$/i.test(url.pathname)) {
    e.respondWith(reelResponse(req));
    return;
  }
  e.respondWith(shellResponse(req));
});

function shellResponse(req) {
  return caches.open(SHELL_CACHE).then(function (cache) {
    return cache.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
        return res;
      }).catch(function () {
        if (req.mode === 'navigate') return cache.match('./index.html');
        return Response.error();
      });
    });
  });
}

// Saved reels play from the cache. Video players ask for byte ranges,
// so answer those with a 206 slice of the saved file.
function reelResponse(req) {
  return caches.open(REELS_CACHE).then(function (cache) {
    return cache.match(req.url);
  }).then(function (hit) {
    if (!hit) return fetch(req);
    var range = req.headers.get('range');
    if (!range) return hit;
    return hit.blob().then(function (blob) {
      var size = blob.size;
      var m = /bytes=(\d*)-(\d*)/.exec(range);
      var start = 0, end = size - 1;
      if (m && m[1]) start = parseInt(m[1], 10);
      if (m && m[2]) end = parseInt(m[2], 10);
      if (m && !m[1] && m[2]) start = Math.max(0, size - parseInt(m[2], 10));
      if (m && m[1] && !m[2]) end = size - 1;
      end = Math.min(end, size - 1);
      var part = blob.slice(start, end + 1, 'video/mp4');
      return new Response(part, {
        status: 206,
        statusText: 'Partial Content',
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
          'Content-Length': String(end - start + 1),
          'Accept-Ranges': 'bytes'
        }
      });
    });
  });
}
