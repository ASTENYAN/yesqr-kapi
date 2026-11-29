// Çevrimdışı açılış: sayfa dosyaları önbellekte tutulur. Önce ağ (tarayıcının HTTP önbelleği atlanarak
// sunucuya sorulur, böylece eski/yeni dosyalar karışmaz), ağ yoksa önbellek. Apps Script istekleri hiç önbelleğe alınmaz.
// index.html'deki ?v= sürümü ile buradaki SURUM birlikte artırılır.
var SURUM = 'yesqr-v5';
var DOSYALAR = ['./', 'index.html', 'stil.css?v=5', 'ayar.js?v=5', 'cekirdek.js?v=5', 'uygulama.js?v=5', 'vendor/jsQR.js?v=5',
                'logo.png?v=5'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SURUM).then(function (c) {
    return c.addAll(DOSYALAR.map(function (d) { return new Request(d, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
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
    zamanAsimli(fetch(istek.url, { cache: 'no-cache', credentials: 'same-origin' }), 6000).then(function (cevap) {
      if (cevap.ok) {
        var kopya = cevap.clone();
        caches.open(SURUM).then(function (c) { c.put(istek, kopya); });
      }
      return cevap;
    }).catch(function () {
      return caches.match(istek).then(function (c) {
        return c || caches.match(istek, { ignoreSearch: true }) || caches.match('index.html');
      }).then(function (c) { return c || caches.match('index.html'); });
    })
  );
});

function zamanAsimli(soz, ms) {
  return new Promise(function (coz, reddet) {
    var t = setTimeout(function () { reddet(new Error('zaman aşımı')); }, ms);
    soz.then(function (v) { clearTimeout(t); coz(v); }, function (h) { clearTimeout(t); reddet(h); });
  });
}
