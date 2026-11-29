// Kapı sayfası: giriş, kamera, okutma, senkron. Saf mantık cekirdek.js'de (testli).
(function () {
  'use strict';
  var C = window.Cekirdek;
  var API = window.YESQR_AYAR.API_URL;
  var depo = window.localStorage;
  var $ = function (id) { return document.getElementById(id); };

  var A = { OTURUM: 'yesqr_giris', LISTE: 'yesqr_liste', YEREL: 'yesqr_yerel', SECILI: 'yesqr_secili',
            SON: 'yesqr_son', GERI: 'yesqr_geri_bekleyen' };
  // Oturum renkleri sonuç renklerine (yeşil/sarı/kırmızı) benzemeyecek şekilde seçildi
  var OTURUM_RENKLERI = ['#5B8DEF', '#9B7CF0', '#3FC1C9', '#E86AA6', '#F08A4B', '#C86BD8', '#56B4F5', '#A3A1F7'];
  var ISARETLER = {
    yesil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    sari: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v7"/><path d="M12 17.5v.5"/></svg>',
    kirmizi: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>',
  };

  function oku(k, varsayilan) { try { var v = JSON.parse(depo.getItem(k)); return v === null ? varsayilan : v; } catch (e) { return varsayilan; } }
  function yaz(k, v) { depo.setItem(k, JSON.stringify(v)); }

  var kuyruk = new C.Kuyruk(depo);
  var filtre = new C.TekrarFiltresi(4000);
  var durum = { giris: oku(A.OTURUM, null), liste: oku(A.LISTE, null), yerel: oku(A.YEREL, []),
                byKod: {}, gonderiliyor: false, cevrimici: navigator.onLine, sonucZamani: null, ses: null,
                secili: oku(A.SECILI, '') };

  // ---------- Sunucu ----------
  function api(istek) {
    var iptal = new AbortController();
    var t = setTimeout(function () { iptal.abort(); }, 15000);
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                        body: JSON.stringify(istek), redirect: 'follow', signal: iptal.signal })
      .then(function (c) { if (!c.ok) throw new Error('HTTP ' + c.status); return c.json(); })
      .then(function (j) { baglantiGoster(true); return j; },
            function (h) { baglantiGoster(false); throw h; })
      .finally(function () { clearTimeout(t); });
  }

  function listeyiKaydet(cevap) {
    durum.liste = { oturumlar: cevap.oturumlar, liste: cevap.liste, zaman: new Date().toISOString() };
    yaz(A.LISTE, durum.liste);
    durum.byKod = {};
    cevap.liste.forEach(function (k) { durum.byKod[k.kod] = k; });
    oturumlariDoldur();
  }

  function listeyiYenile() {
    if (!durum.giris) return Promise.resolve();
    return api({ islem: 'login', pin: durum.giris.pin }).then(function (c) {
      if (c.ok) listeyiKaydet(c);
      else if (c.hata === 'PIN') pinGecersiz();
    }, function () { /* çevrimdışı: eldeki listeyle devam */ });
  }

  function pinGecersiz() {
    bildir("PIN değişmiş. Tekrar giriş yapın; bekleyen okutmalar silinmedi.");
    durum.giris = null;
    depo.removeItem(A.OTURUM);
    ekranGoster('giris');
  }

  // ---------- Senkron ----------
  function senkron() {
    if (durum.gonderiliyor || !durum.giris) return;
    var geriBekleyen = oku(A.GERI, []);
    var paket = kuyruk.bekleyenler(50);
    if (!paket.length && !geriBekleyen.length) return bekleyenGoster();
    durum.gonderiliyor = true;
    var is = paket.length
      ? api({ islem: 'checkin', pin: durum.giris.pin, okutmalar: paket }).then(function (c) {
        if (!c.ok) { if (c.hata === 'PIN') pinGecersiz(); return; }
        kuyruk.onayla(paket.map(function (o) { return o.okutmaId; }));
        c.sonuclar.forEach(sunucuSonucu);
      })
      : Promise.resolve();
    is.then(function () {
      if (!geriBekleyen.length || !durum.giris) return;
      var id = geriBekleyen[0];
      return api({ islem: 'undo', pin: durum.giris.pin, okutmaId: id }).then(function (c) {
        if (c.ok) yaz(A.GERI, oku(A.GERI, []).filter(function (x) { return x !== id; }));
      });
    }).catch(function () { /* sonra tekrar denenir */ })
      .finally(function () { durum.gonderiliyor = false; bekleyenGoster(); });
  }

  function sunucuSonucu(s) {
    var yerel = durum.yerel.filter(function (g) { return g.okutmaId === s.okutmaId; })[0];
    if (s.durum === 'Tekrar' && yerel && yerel.renk === 'yesil') {
      bildir(s.ad + ' bu oturuma başka bir kapıdan zaten girmiş; tek giriş sayıldı.');
    } else if (s.durum === 'Geçerli' && yerel && yerel.renk === 'kirmizi') {
      yerel.renk = 'yesil';
      yaz(A.YEREL, durum.yerel);
      bildir(s.ad + ' sonradan kaydolmuş; giriş sayıldı.');
      listeyiYenile();
    } else if (s.durum === 'Geçersiz oturum') {
      bildir('Bu oturum listeden kaldırılmış. Oturumu yeniden seçin.');
      listeyiYenile();
    }
    gecmisiCiz();
  }

  // ---------- Okutma ----------
  function seciliOturum() { return durum.secili; }
  function oturumlar() { return durum.liste ? durum.liste.oturumlar : []; }
  function oturumAdiBul(id) {
    var o = oturumlar().filter(function (x) { return x.id === id; })[0];
    return o ? o.ad : '';
  }

  function okut(kod, kaynak) {
    var oturumId = seciliOturum();
    if (!oturumId) return sonucGoster('kirmizi', 'Oturum seçilmedi', 'Önce üstten oturumu seçin.');
    if (!kod) return sonucGoster('kirmizi', 'YES+ bileti değil', 'Bu QR bir YES+ bileti değil.');

    var r = C.yerelDegerlendir(kod, oturumId, durum.byKod, durum.yerel);
    var oturumAdi = oturumAdiBul(oturumId);
    if (r.renk === 'sari') {
      return sonucGoster('sari', r.ad, oturumAdi + ' için zaten girmiş (' + C.saatMetni(r.oncekiZaman) + '). Tekrar sayılmadı.');
    }

    var okutma = { okutmaId: C.rastgeleId(), kod: kod, oturumId: oturumId,
                   gorevli: durum.giris.gorevli, zaman: new Date().toISOString() };
    kuyruk.ekle(okutma);  // listede olmayan ama biçimi doğru kodlar da sunucuya gider (geç kayıt olabilir)
    durum.yerel.push({ okutmaId: okutma.okutmaId, kod: kod, oturumId: oturumId, zaman: okutma.zaman,
                       geriAlindi: false, renk: r.renk, ad: r.ad, kaynak: kaynak });
    yaz(A.YEREL, durum.yerel);
    yaz(A.SON, okutma.okutmaId);
    $('geriAlBtn').disabled = false;

    if (r.renk === 'yesil') sonucGoster('yesil', r.ad, oturumAdi + ' girişi kaydedildi.');
    else sonucGoster('kirmizi', 'Listede yok', 'Bu bilet telefondaki listede yok. Sunucuya soruluyor; isimle aramayı deneyin.');
    gecmisiCiz();
    bekleyenGoster();
    senkron();
  }

  function geriAl() {
    var id = oku(A.SON, null);
    var g = durum.yerel.filter(function (x) { return x.okutmaId === id; })[0];
    if (!g || g.geriAlindi) return;
    g.geriAlindi = true;
    yaz(A.YEREL, durum.yerel);
    if (kuyruk.geriAl(id) === 'sunucuya_gonderilmis') yaz(A.GERI, oku(A.GERI, []).concat([id]));
    depo.removeItem(A.SON);
    $('geriAlBtn').disabled = true;
    bildir((g.ad || 'Okutma') + ' için giriş geri alındı.');
    gecmisiCiz();
    senkron();
  }

  // ---------- Kamera ----------
  var video = $('video'), tuval = $('tuval'), ctx = tuval.getContext('2d', { willReadFrequently: true });
  var sonTarama = 0;

  function kamerayiBaslat() {
    $('kameraHata').textContent = '';
    sesHazirla();
    ekraniAcikTut();
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(function (akis) {
        video.srcObject = akis;
        return video.play();
      })
      .then(function () { $('kameraBtn').hidden = true; requestAnimationFrame(tara); })
      .catch(function (h) {
        $('kameraHata').textContent = h && h.name === 'NotAllowedError'
          ? 'Kamera izni verilmedi. Safari: Ayarlar → Safari → Kamera → İzin Ver. Sonra sayfayı yenileyin.'
          : 'Kamera açılamadı (' + (h && h.name || 'hata') + '). Sayfayı yenileyip tekrar deneyin.';
      });
  }

  function tara(simdi) {
    requestAnimationFrame(tara);
    if (simdi - sonTarama < 150 || video.readyState < 2 || !$('sonuc').hidden) return;
    sonTarama = simdi;
    var olcek = Math.min(1, 640 / video.videoWidth);
    tuval.width = Math.round(video.videoWidth * olcek);
    tuval.height = Math.round(video.videoHeight * olcek);
    ctx.drawImage(video, 0, 0, tuval.width, tuval.height);
    var kod = jsQR(ctx.getImageData(0, 0, tuval.width, tuval.height).data, tuval.width, tuval.height,
      { inversionAttempts: 'dontInvert' });
    if (kod && filtre.gecsinMi(kod.data, Date.now())) okut(C.kodAyikla(kod.data), 'kamera');
  }

  function ekraniAcikTut() {
    if ('wakeLock' in navigator) navigator.wakeLock.request('screen').catch(function () {});
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && video.srcObject) ekraniAcikTut();
  });

  // ---------- Ses / titreşim ----------
  function sesHazirla() {
    try { durum.ses = durum.ses || new (window.AudioContext || window.webkitAudioContext)(); durum.ses.resume(); } catch (e) { /* sessiz */ }
  }
  function bip(renk) {
    if (navigator.vibrate) navigator.vibrate(renk === 'yesil' ? 80 : [120, 80, 120]);
    var s = durum.ses;
    if (!s) return;
    var o = s.createOscillator(), g = s.createGain();
    o.frequency.value = renk === 'yesil' ? 1320 : renk === 'sari' ? 660 : 220;
    g.gain.value = 0.15;
    o.connect(g); g.connect(s.destination);
    o.start(); o.stop(s.currentTime + (renk === 'yesil' ? 0.12 : 0.35));
  }

  // ---------- Arayüz ----------
  var sonucZamanlayici = null;
  function sonucGoster(renk, ad, metin) {
    var k = $('sonuc');
    k.className = 'sonuc ' + renk;
    $('sonucIsaret').innerHTML = ISARETLER[renk];
    $('sonucAd').textContent = ad;
    $('sonucMetin').textContent = metin;
    k.hidden = false;
    bip(renk);
    clearTimeout(sonucZamanlayici);
    sonucZamanlayici = setTimeout(function () { k.hidden = true; }, renk === 'yesil' ? 1500 : 2500);
  }

  var bildirimZamanlayici = null;
  function bildir(metin) {
    var b = $('bildirim');
    b.textContent = metin;
    b.hidden = false;
    clearTimeout(bildirimZamanlayici);
    bildirimZamanlayici = setTimeout(function () { b.hidden = true; }, 5000);
  }

  function baglantiGoster(var_) {
    durum.cevrimici = var_;
    var b = $('baglanti');
    b.className = 'baglanti ' + (var_ ? 'cevrimici' : 'cevrimdisi');
    b.textContent = var_ ? 'Çevrimiçi' : 'Çevrimdışı — okutmalar telefonda birikiyor';
  }

  function bekleyenGoster() {
    var n = kuyruk.boyut() + oku(A.GERI, []).length;
    $('bekleyen').textContent = n ? n + ' okutma gönderilmeyi bekliyor' : '';
  }

  function oturumlariDoldur() {
    if (!oturumlar().some(function (o) { return o.id === durum.secili; })) durum.secili = '';
    var ul = $('oturumListesi');
    ul.innerHTML = '';
    oturumlar().forEach(function (o, i) {
      var li = document.createElement('li');
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'kart'; b.dataset.oturum = o.id;
      b.setAttribute('role', 'radio');
      b.style.setProperty('--renk', OTURUM_RENKLERI[i % OTURUM_RENKLERI.length]);
      var no = document.createElement('span'); no.className = 'kart-no'; no.textContent = String(i + 1);
      var ad = document.createElement('span'); ad.className = 'kart-ad'; ad.textContent = o.ad;
      b.append(no, ad);
      b.insertAdjacentHTML('beforeend', '<svg class="kart-isaret" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>');
      b.addEventListener('click', function () { oturumSecildi(o.id); });
      li.appendChild(b);
      ul.appendChild(li);
    });
    oturumuGoster();
  }

  function oturumuGoster() {
    var i = -1;
    oturumlar().forEach(function (o, j) { if (o.id === durum.secili) i = j; });
    var ad = i < 0 ? '' : oturumlar()[i].ad;
    $('oturumBtn').classList.toggle('secilmedi', i < 0);
    $('oturumAdi').textContent = ad || 'Oturum seçin';
    $('kameraOturum').textContent = ad;
    document.documentElement.style.setProperty('--oturum-renk', i < 0 ? '#E0364B' : OTURUM_RENKLERI[i % OTURUM_RENKLERI.length]);
    document.documentElement.style.setProperty('--oturum-yazi', i < 0 ? '#FFFFFF' : '#0F1B33');
    Array.prototype.forEach.call($('oturumListesi').querySelectorAll('.kart'), function (k) {
      k.setAttribute('aria-checked', String(k.dataset.oturum === durum.secili));
    });
  }

  function oturumSecildi(id) {
    var degisti = id !== durum.secili;
    durum.secili = id;
    yaz(A.SECILI, id);
    oturumuGoster();
    paneliKapat();
    if (degisti) bildir('Oturum: ' + oturumAdiBul(id) + '. Bundan sonraki okutmalar bu oturuma yazılır.');
  }

  // Klavyeyle açılınca odak panele taşınır; dokunmatikte odak çerçevesi çıkmasın diye taşınmaz.
  var panelKlavyeyle = false;
  function paneliAc(e) {
    $('oturumPaneli').hidden = false;
    panelKlavyeyle = !e || e.detail === 0;
    var hedef = $('oturumListesi').querySelector('[aria-checked="true"]') || $('oturumListesi').querySelector('.kart');
    if (hedef && panelKlavyeyle) hedef.focus();
  }

  function paneliKapat() {
    if ($('oturumPaneli').hidden) return;
    $('oturumPaneli').hidden = true;
    if (panelKlavyeyle) $('oturumBtn').focus();
  }

  function gecmisiCiz() {
    var ul = $('gecmis');
    ul.innerHTML = '';
    var renk = { yesil: '#1E9E5A', kirmizi: '#D62839' };
    durum.yerel.slice(-5).reverse().forEach(function (g) {
      var li = document.createElement('li');
      var nokta = document.createElement('span'); nokta.className = 'nokta';
      nokta.style.background = g.geriAlindi ? '#A9B4CC' : renk[g.renk] || '#A9B4CC';
      var ad = document.createElement('span'); ad.className = 'ad';
      ad.textContent = (g.ad || 'Listede yok') + (g.geriAlindi ? ' (geri alındı)' : '');
      var saat = document.createElement('span'); saat.className = 'saat'; saat.textContent = C.saatMetni(g.zaman);
      li.append(nokta, ad, saat);
      ul.appendChild(li);
    });
  }

  function aramaCiz() {
    var ul = $('araSonuc');
    ul.innerHTML = '';
    C.adAra(durum.liste ? durum.liste.liste : [], $('araKutusu').value, 6).forEach(function (k) {
      var li = document.createElement('li');
      var ad = document.createElement('span'); ad.className = 'ad'; ad.textContent = k.ad;
      var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Giriş yap';
      b.onclick = function () { okut(k.kod, 'isim'); $('araKutusu').value = ''; aramaCiz(); };
      li.append(ad, b);
      ul.appendChild(li);
    });
  }

  function ekranGoster(ad) {
    $('girisEkrani').hidden = ad !== 'giris';
    $('anaEkran').hidden = ad !== 'ana';
  }

  // ---------- Olaylar ----------
  $('girisFormu').addEventListener('submit', function (e) {
    e.preventDefault();
    var pin = $('pin').value.trim(), gorevli = $('gorevli').value.trim();
    $('girisHata').textContent = '';
    $('girisBtn').disabled = true;
    api({ islem: 'login', pin: pin }).then(function (c) {
      if (!c.ok) {
        $('girisHata').textContent = c.hata === 'PIN' ? 'PIN yanlış.'
          : c.hata === 'COK_DENEME' ? 'Çok fazla yanlış deneme. Bir dakika bekleyip tekrar deneyin.'
          : 'Sunucu hatası: ' + (c.mesaj || c.hata);
        return;
      }
      durum.giris = { pin: pin, gorevli: gorevli };
      yaz(A.OTURUM, durum.giris);
      listeyiKaydet(c);
      $('pin').value = '';
      ekranGoster('ana');
      senkron();
    }, function () {
      $('girisHata').textContent = 'Sunucuya ulaşılamadı. İnternet bağlantısını kontrol edip tekrar deneyin.';
    }).finally(function () { $('girisBtn').disabled = false; });
  });

  $('oturumBtn').addEventListener('click', paneliAc);
  $('oturumArka').addEventListener('click', paneliKapat);
  $('panelKapat').addEventListener('click', paneliKapat);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') paneliKapat(); });
  $('kameraBtn').addEventListener('click', kamerayiBaslat);
  $('geriAlBtn').addEventListener('click', geriAl);
  $('araKutusu').addEventListener('input', aramaCiz);
  $('sonuc').addEventListener('click', function () { $('sonuc').hidden = true; });

  var cikisOnay = 0;
  $('cikisBtn').addEventListener('click', function () {
    var n = kuyruk.boyut() + oku(A.GERI, []).length;
    if (n && Date.now() - cikisOnay > 5000) {
      cikisOnay = Date.now();
      bildir(n + ' okutma henüz gönderilmedi. Çıkarsanız bu kayıtlar kaybolur. Yine de çıkmak için 5 sn içinde tekrar dokunun.');
      return;
    }
    Object.keys(A).forEach(function (k) { depo.removeItem(A[k]); });
    depo.removeItem('yesqr_kuyruk');
    location.reload();
  });

  window.addEventListener('online', senkron);
  window.addEventListener('offline', function () { baglantiGoster(false); });

  // ---------- Başlangıç ----------
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  if (durum.liste) listeyiKaydet(durum.liste);
  if (durum.giris && durum.liste) {
    ekranGoster('ana');
    baglantiGoster(navigator.onLine);
    $('geriAlBtn').disabled = !oku(A.SON, null);
    gecmisiCiz();
    listeyiYenile();
  } else {
    ekranGoster('giris');
  }
  bekleyenGoster();
  setInterval(senkron, 3000);
  setInterval(listeyiYenile, 120000);
})();
