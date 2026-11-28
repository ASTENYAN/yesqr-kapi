// Çevrimdışı açılış: sayfa dosyaları önbellekte tutulur. Önce ağ (güncel sürüm), ağ yoksa önbellek.
// Apps Script istekleri hiç önbelleğe alınmaz.
var SURUM = 'yesqr-v1';
var DOSYALAR = ['./', 'index.html', 'stil.css', 'ayar.js', 'cekirdek.js', 'uygulama.js', 'vendor/jsQR.js'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SURUM).then(function (c) { return c.addAll(DOSYALAR); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (adlar) {
    return Promise.all(adlar.filter(function (a) { return a !== SURUM; }).map(function (a) { return caches.delete(a); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var istek = e.request;
  if (istek.method !== 'GET' || new URL(istek.url).origin !== self.location.origin) return;
  e.respondWith(
    zamanAsimli(fetch(istek), 4000).then(function (cevap) {
      var kopya = cevap.clone();
      caches.open(SURUM).then(function (c) { c.put(istek, kopya); });
      return cevap;
    }).catch(function () {
      return caches.match(istek, { ignoreSearch: true }).then(function (c) { return c || caches.match('index.html'); });
    })
  );
});

function zamanAsimli(soz, ms) {
  return new Promise(function (coz, reddet) {
    var t = setTimeout(function () { reddet(new Error('zaman aşımı')); }, ms);
    soz.then(function (v) { clearTimeout(t); coz(v); }, function (h) { clearTimeout(t); reddet(h); });
  });
}
