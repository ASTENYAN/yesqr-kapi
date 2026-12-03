// Kapı sayfası: giriş, oturum seçimi, kamera, okutma, menü, senkron. Saf mantık cekirdek.js'de (testli).
(function () {
  'use strict';
  var C = window.Cekirdek;
  var AYAR = window.YESQR_AYAR;
  var API = AYAR.API_URL;
  var SONUC_MS = AYAR.SONUC_MS || 3500;                 // sonuç ekranı dokunulmazsa bu kadar kalır
  var KILIT_MS = AYAR.DOKUNMA_KILIDI_MS === undefined ? 300 : AYAR.DOKUNMA_KILIDI_MS;  // önceki ekranı kapatan dokunuş yenisini kapatmasın
  var CIKIS_MS = 4000;                                  // çıkış için ikinci dokunuş süresi
  var OZET_MS = AYAR.OZET_MS || 2500;                   // boştayken diğer kapıların girişlerini tazeleme aralığı
  var LISTE_MS = AYAR.LISTE_MS || 45000;                // katılımcı listesi tazeleme: kapıda satılan biletler ~1 dk'da tanınır
  var depo = window.localStorage;
  var $ = function (id) { return document.getElementById(id); };

  var A = { OTURUM: 'yesqr_giris', LISTE: 'yesqr_liste', YEREL: 'yesqr_yerel', SECILI: 'yesqr_secili',
            GERI: 'yesqr_geri_bekleyen', ICERIDE: 'yesqr_iceride', SURUM: 'yesqr_iceride_surum', ESKI_SON: 'yesqr_son' };

  function oku(k, varsayilan) { try { var v = JSON.parse(depo.getItem(k)); return v === null ? varsayilan : v; } catch (e) { return varsayilan; } }
  function yaz(k, v) { depo.setItem(k, JSON.stringify(v)); }

  var kuyruk = new C.Kuyruk(depo);
  var filtre = new C.TekrarFiltresi(2000);
  var durum = { giris: oku(A.OTURUM, null), liste: oku(A.LISTE, null), yerel: oku(A.YEREL, []),
                byKod: {}, gonderiliyor: false, secili: oku(A.SECILI, ''), ses: null, iceride: oku(A.ICERIDE, {}), surum: oku(A.SURUM, ''),
                sonucAcilis: 0, gosterilen: null };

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
    sunucuOzeti(cevap);
    oturumlariDoldur();
  }

  // Sunucudaki "içeride olanlar" (tüm kapılar): okutma kararı bununla anında ve doğru verilir.
  // Liste yalnızca değiştiğinde gelir; "değişmedi" cevabında (yalnızca sürüm) eldeki liste korunur.
  function sunucuOzeti(c) {
    if (c.iceridekiler) ozetiYaz(c.iceridekiler);
    if (c.surum) { durum.surum = c.surum; yaz(A.SURUM, c.surum); }
  }
  function ozetiYaz(ozet) {
    durum.iceride = C.ozetiTemizle(ozet, durum.yerel);
    yaz(A.ICERIDE, durum.iceride);
  }

  // Bir önceki yenileme biter bitmez, başlangıcından en erken OZET_MS sonra (sunucu cevabı ~3 sn sürüyor).
  var sonOzetBaslangici = 0;
  function ozetiYenile() {
    if (!durum.giris || durum.gonderiliyor || kuyruk.boyut() || oku(A.GERI, []).length) return;
    if (Date.now() - sonOzetBaslangici < OZET_MS) return;
    sonOzetBaslangici = Date.now();
    durum.gonderiliyor = true;
    api({ islem: 'durum', pin: durum.giris.pin, surum: durum.surum }).then(function (c) {
      if (c.ok) sunucuOzeti(c);
      else if (c.hata === 'PIN') pinGecersiz();
    }).catch(function () { /* çevrimdışı: eldeki özetle devam */ })
      .finally(function () {
        durum.gonderiliyor = false;
        if (kuyruk.boyut()) senkron();  // yenileme sürerken okutulanlar beklemeden gitsin
      });
  }

  function listeyiYenile() {
    if (!durum.giris) return Promise.resolve();
    return api({ islem: 'login', pin: durum.giris.pin }).then(function (c) {
      if (c.ok) listeyiKaydet(c);
      else if (c.hata === 'PIN') pinGecersiz();
    }, function () { /* çevrimdışı: eldeki listeyle devam */ });
  }

  function pinGecersiz() {
    $('girisHata').textContent = 'PIN değişmiş. Yeni PIN ile giriş yapın.';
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
        sunucuOzeti(c);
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
      yerel.renk = 'sari';
      yaz(A.YEREL, durum.yerel);
    } else if (s.durum === 'Geçerli' && yerel && yerel.renk === 'kirmizi') {
      yerel.renk = 'yesil';
      yerel.ad = s.ad;
      yaz(A.YEREL, durum.yerel);
      listeyiYenile();
    } else if (s.durum === 'Geçersiz oturum') {
      listeyiYenile();
    }
    gecmisiCiz();
  }

  // ---------- Okutma ----------
  function oturumlar() { return durum.liste ? durum.liste.oturumlar : []; }
  function oturumAdiBul(id) {
    var o = oturumlar().filter(function (x) { return x.id === id; })[0];
    return o ? o.ad : '';
  }

  function okut(kod, kaynak) {
    var oturumId = durum.secili;
    if (!oturumId) return oturumEkraniniAc();
    if (!kod) return sonucGoster('kirmizi', 'Geçersiz bilet', '');

    var r = C.yerelDegerlendir(kod, oturumId, durum.byKod, durum.yerel, durum.iceride);
    if (r.renk === 'sari') return sonucGoster('sari', 'Okutulmuş bilet', '');

    var okutma = { okutmaId: C.rastgeleId(), kod: kod, oturumId: oturumId,
                   gorevli: durum.giris.gorevli, zaman: new Date().toISOString() };
    kuyruk.ekle(okutma);  // listede olmayan ama biçimi doğru kodlar da sunucuya gider (geç kayıt olabilir)
    durum.yerel.push({ okutmaId: okutma.okutmaId, kod: kod, oturumId: oturumId, zaman: okutma.zaman,
                       geriAlindi: false, renk: r.renk, ad: r.ad, kaynak: kaynak });
    yaz(A.YEREL, durum.yerel);

    if (r.renk === 'yesil') sonucGoster('yesil', 'Hoş geldiniz', r.ad);
    else sonucGoster('kirmizi', 'Geçersiz bilet', '');
    gecmisiCiz();
    bekleyenGoster();
    senkron();
  }

  function geriAl(id) {
    var g = durum.yerel.filter(function (x) { return x.okutmaId === id; })[0];
    if (!g || g.geriAlindi) return;
    g.geriAlindi = true;
    yaz(A.YEREL, durum.yerel);
    ozetiYaz(durum.iceride);  // bu okutma sunucu özetindeyse çıkar (yeniden girebilsin)
    if (kuyruk.geriAl(id) === 'sunucuya_gonderilmis') yaz(A.GERI, oku(A.GERI, []).concat([id]));
    gecmisiCiz();
    bekleyenGoster();
    senkron();
  }

  // ---------- Kamera ----------
  var video = $('video'), tuval = $('tuval');
  var ctx = tuval.getContext ? tuval.getContext('2d', { willReadFrequently: true }) : null;
  var kamera = { acik: false, aciliyor: false, dongu: false, dedektor: null, mesgul: false, sonDeneme: 0, merkez: false, ters: false };
  // Yerleşik okuyucu ters renkli QR'ı (biletlerde mor kutuda beyaz) okumayabilir: ona renkleri çevrilmiş kare de verilir.
  var tersTuval = document.createElement('canvas');
  var tersCtx = tersTuval.getContext ? tersTuval.getContext('2d') : null;
  if (tersCtx && !('filter' in tersCtx)) tersCtx = null;

  function kamerayiBaslat() {
    if (kamera.acik || kamera.aciliyor) return;
    $('kameraHata').textContent = '';
    $('kameraBtn').hidden = true;
    sesHazirla();
    ekraniAcikTut();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return kameraHatasi({ name: 'NotSupportedError' });
    kamera.aciliyor = true;
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
    }).then(function (akis) {
      video.srcObject = akis;
      surekliOdak(akis);
      return Promise.all([video.play(), dedektorHazirla()]);
    }).then(function (s) {
      kamera.dedektor = s[1];
      kamera.acik = true;
      if (!kamera.dongu) { kamera.dongu = true; requestAnimationFrame(tara); }
    }).catch(kameraHatasi)
      .finally(function () { kamera.aciliyor = false; });
  }

  function kameraHatasi(h) {
    $('kameraBtn').hidden = false;
    $('kameraHata').textContent = h && h.name === 'NotAllowedError'
      ? 'Kamera izni yok. iPhone: Ayarlar → Safari → Kamera → İzin Ver.'
      : h && h.name === 'NotSupportedError' ? 'Bu tarayıcı kamerayı açamıyor.'
      : 'Kamera açılamadı.';
  }

  // Android Chrome'daki yerleşik okuyucu (çok daha hızlı); yoksa (iPhone) jsQR.
  function dedektorHazirla() {
    if (!('BarcodeDetector' in window)) return Promise.resolve(null);
    return window.BarcodeDetector.getSupportedFormats().then(function (f) {
      return f.indexOf('qr_code') >= 0 ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
    }).catch(function () { return null; });
  }

  function surekliOdak(akis) {
    try {
      var iz = akis.getVideoTracks()[0];
      var yet = iz.getCapabilities ? iz.getCapabilities() : {};
      if (yet.focusMode && yet.focusMode.indexOf('continuous') >= 0) {
        iz.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {});
      }
    } catch (e) { /* desteklenmiyor */ }
  }

  function taramaAktif() {
    return kamera.acik && !$('anaEkran').hidden && !$('taramaEkrani').hidden && $('menu').hidden;
  }

  function tara() {
    requestAnimationFrame(tara);
    if (kamera.mesgul || video.readyState < 2 || !taramaAktif()) return;
    var simdi = Date.now();
    if (simdi - kamera.sonDeneme < 80) return;  // saniyede ~12 deneme: hızlı ama telefonu ısıtmaz
    kamera.sonDeneme = simdi;
    if (kamera.dedektor) {
      kamera.ters = !kamera.ters;  // sırayla: renkleri çevrilmiş kare ve olduğu gibi kare
      var kaynak = (kamera.ters && tersKare()) || video;
      kamera.mesgul = true;
      kamera.dedektor.detect(kaynak).then(function (b) {
        kodBulundu(b.length ? b[0].rawValue : null);
      }).catch(function () { /* bir sonraki kare */ })
        .finally(function () { kamera.mesgul = false; });
      return;
    }
    if (!ctx) return;
    kamera.merkez = !kamera.merkez;  // sırayla: ortadaki kare (bilet ortada tutulur) ve tüm kare
    kodBulundu(kamera.merkez ? jsqrMerkez() : jsqrTum());
  }

  function tersKare() {
    if (!tersCtx || !video.videoWidth) return null;
    var w = video.videoWidth, h = video.videoHeight, o = Math.min(1, 960 / Math.max(w, h));
    var dw = Math.round(w * o), dh = Math.round(h * o);
    if (tersTuval.width !== dw || tersTuval.height !== dh) { tersTuval.width = dw; tersTuval.height = dh; }
    tersCtx.filter = 'invert(1)';  // boyut değişince bağlam sıfırlanır: her karede yeniden
    tersCtx.drawImage(video, 0, 0, dw, dh);
    return tersTuval;
  }

  function jsqrCoz(sx, sy, sw, sh, dw, dh) {
    tuval.width = dw; tuval.height = dh;
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
    var k = jsQR(ctx.getImageData(0, 0, dw, dh).data, dw, dh, C.JSQR_SECENEK);
    return k ? k.data : null;
  }
  function jsqrMerkez() {
    var k = C.merkezKirpma(video.videoWidth, video.videoHeight, 520);
    return jsqrCoz(k.sx, k.sy, k.kenar, k.kenar, k.cikti, k.cikti);
  }
  function jsqrTum() {
    var w = video.videoWidth, h = video.videoHeight, o = Math.min(1, 800 / Math.max(w, h));
    return jsqrCoz(0, 0, w, h, Math.round(w * o), Math.round(h * o));
  }

  function kodBulundu(metin) {
    if (!C.taramaKarari(metin, !$('sonuc').hidden, durum.gosterilen, filtre, Date.now())) return;
    durum.gosterilen = metin;
    okut(C.kodAyikla(metin), 'kamera');
  }

  function ekraniAcikTut() {
    if ('wakeLock' in navigator) navigator.wakeLock.request('screen').catch(function () {});
  }
  // Uygulamadan çıkıp dönünce (özellikle iPhone) kamera akışı kapanmış olabilir: yeniden aç.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !video.srcObject) return;
    ekraniAcikTut();
    var iz = video.srcObject.getVideoTracks()[0];
    if (iz && iz.readyState === 'ended') {
      kamera.acik = false;
      video.srcObject = null;
      if (!$('taramaEkrani').hidden && !$('anaEkran').hidden) kamerayiBaslat();
    } else {
      video.play().catch(function () {});
    }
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

  // ---------- Sonuç ----------
  var sonucZamanlayici = null;
  function sonucGoster(renk, baslik, ad) {
    var k = $('sonuc');
    k.className = 'sonuc ' + renk + (ad ? ' isimli' : '');
    $('sonucBaslik').textContent = baslik;
    $('sonucAd').textContent = ad || '';
    k.hidden = false;
    durum.sonucAcilis = Date.now();
    bip(renk);
    clearTimeout(sonucZamanlayici);
    sonucZamanlayici = setTimeout(sonucuKapat, SONUC_MS);
  }
  function sonucuKapat() {
    clearTimeout(sonucZamanlayici);
    $('sonuc').hidden = true;
  }

  function baglantiGoster(var_) {
    var b = $('baglanti'), metin = var_ ? 'Çevrimiçi' : 'Çevrimdışı';
    b.className = 'baglanti ' + (var_ ? 'cevrimici' : 'cevrimdisi');
    b.setAttribute('aria-label', metin);
    b.title = metin;
  }

  function bekleyenSayisi() { return kuyruk.boyut() + oku(A.GERI, []).length; }
  function bekleyenGoster() {
    var n = bekleyenSayisi();
    $('bekleyen').textContent = n ? n + ' okutma gönderilmeyi bekliyor' : '';
  }

  // ---------- Ekranlar ----------
  function ekranGoster(ad) {
    $('girisEkrani').hidden = ad !== 'giris';
    $('anaEkran').hidden = ad !== 'ana';
    if (ad !== 'ana') menuyuKapat();
  }

  function anaEkraniAc() {
    ekranGoster('ana');
    if (durum.secili) taramaEkraniniAc();
    else oturumEkraniniAc();
  }

  function oturumEkraniniAc() {
    menuyuKapat();
    $('oturumVazgec').hidden = !durum.secili;
    $('oturumEkrani').hidden = false;
    $('taramaEkrani').hidden = true;
  }

  function taramaEkraniniAc() {
    $('oturumEkrani').hidden = true;
    $('taramaEkrani').hidden = false;
    kamerayiBaslat();
  }

  function oturumlariDoldur() {
    if (durum.secili && !oturumlar().some(function (o) { return o.id === durum.secili; })) {
      durum.secili = '';
      depo.removeItem(A.SECILI);
      if (!$('anaEkran').hidden) oturumEkraniniAc();
    }
    var ul = $('oturumListesi');
    ul.innerHTML = '';
    oturumlar().forEach(function (o) {
      var li = document.createElement('li');
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'kart'; b.dataset.oturum = o.id;
      b.textContent = o.ad;
      b.addEventListener('click', function () { oturumSecildi(o.id); });
      li.appendChild(b);
      ul.appendChild(li);
    });
    oturumuGoster();
  }

  function oturumuGoster() {
    $('oturumAdi').textContent = oturumAdiBul(durum.secili);
    Array.prototype.forEach.call($('oturumListesi').querySelectorAll('.kart'), function (k) {
      k.setAttribute('aria-pressed', String(k.dataset.oturum === durum.secili));
    });
  }

  function oturumSecildi(id) {
    durum.secili = id;
    yaz(A.SECILI, id);
    oturumuGoster();
    taramaEkraniniAc();
  }

  // ---------- Menü ----------
  function menuyuAc() {
    $('menu').hidden = false;
    $('menuBtn').setAttribute('aria-expanded', 'true');
    gecmisiCiz();
    bekleyenGoster();
  }
  function menuyuKapat() {
    if ($('menu').hidden) return;
    $('menu').hidden = true;
    $('menuBtn').setAttribute('aria-expanded', 'false');
  }
  function sekmeSec(ad) {
    var ara = ad === 'ara';
    $('sekmeAra').setAttribute('aria-selected', String(ara));
    $('sekmeGecmis').setAttribute('aria-selected', String(!ara));
    $('panelAra').hidden = !ara;
    $('panelGecmis').hidden = ara;
  }

  function gecmisiCiz() {
    var ul = $('gecmis');
    ul.innerHTML = '';
    durum.yerel.slice(-20).reverse().forEach(function (g) {
      var li = document.createElement('li');
      li.className = g.geriAlindi ? 'geri' : g.renk;
      var nokta = document.createElement('span'); nokta.className = 'nokta';
      var metin = document.createElement('span'); metin.className = 'satir-metin';
      var ad = document.createElement('span'); ad.className = 'ad'; ad.textContent = g.ad || 'Geçersiz bilet';
      var alt = document.createElement('span'); alt.className = 'alt';
      alt.textContent = oturumAdiBul(g.oturumId) + ', ' + C.saatMetni(g.zaman) + (g.geriAlindi ? ' (geri alındı)' : '');
      metin.append(ad, alt);
      li.append(nokta, metin);
      if (!g.geriAlindi) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'kucuk-btn'; b.textContent = 'Geri al';
        b.addEventListener('click', function () { geriAl(g.okutmaId); });
        li.appendChild(b);
      }
      ul.appendChild(li);
    });
  }

  function aramaCiz() {
    var ul = $('araSonuc');
    ul.innerHTML = '';
    C.adAra(durum.liste ? durum.liste.liste : [], $('araKutusu').value, 6).forEach(function (k) {
      var li = document.createElement('li');
      var ad = document.createElement('span'); ad.className = 'ad'; ad.textContent = k.ad;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'kucuk-btn'; b.textContent = 'Giriş yap';
      b.addEventListener('click', function () {
        $('araKutusu').value = '';
        aramaCiz();
        menuyuKapat();
        durum.gosterilen = null;
        okut(k.kod, 'isim');
      });
      li.append(ad, b);
      ul.appendChild(li);
    });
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
          : c.hata === 'COK_DENEME' ? 'Çok fazla yanlış deneme. Bir dakika bekleyin.'
          : 'Sunucu hatası: ' + (c.mesaj || c.hata);
        return;
      }
      durum.giris = { pin: pin, gorevli: gorevli };
      yaz(A.OTURUM, durum.giris);
      listeyiKaydet(c);
      $('pin').value = '';
      anaEkraniAc();
      senkron();
    }, function () {
      $('girisHata').textContent = 'Sunucuya ulaşılamadı. İnterneti kontrol edin.';
    }).finally(function () { $('girisBtn').disabled = false; });
  });

  $('oturumBtn').addEventListener('click', oturumEkraniniAc);
  $('oturumVazgec').addEventListener('click', taramaEkraniniAc);
  $('kameraBtn').addEventListener('click', kamerayiBaslat);
  $('menuBtn').addEventListener('click', function () { if ($('menu').hidden) menuyuAc(); else menuyuKapat(); });
  $('menuArka').addEventListener('click', menuyuKapat);
  $('sekmeAra').addEventListener('click', function () { sekmeSec('ara'); });
  $('sekmeGecmis').addEventListener('click', function () { sekmeSec('gecmis'); });
  $('araKutusu').addEventListener('input', aramaCiz);
  $('sonuc').addEventListener('click', function () {
    if (Date.now() - durum.sonucAcilis < KILIT_MS) return;
    sonucuKapat();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('menu').hidden) menuyuKapat();
    else if (!$('oturumEkrani').hidden && durum.secili) taramaEkraniniAc();
  });
  document.addEventListener('pointerdown', sesHazirla);  // ses ilk dokunuşla açılır (tarayıcı kuralı)

  // Çıkış: ilk dokunuşta düğme kırmızı onay sorar (açılır uyarı yok), 4 sn içinde ikinci dokunuş çıkar.
  var cikisZamanlayici = null;
  function cikisOnayiniKapat() {
    clearTimeout(cikisZamanlayici);
    $('cikisBtn').classList.remove('onay');
    $('cikisBtn').setAttribute('aria-label', 'Çıkış');
    $('cikisMetin').textContent = '';
  }
  $('cikisBtn').addEventListener('click', function () {
    if (!$('cikisBtn').classList.contains('onay')) {
      var n = bekleyenSayisi();
      var metin = n ? n + ' gönderilmedi, çık?' : 'Çıkılsın mı?';
      $('cikisBtn').classList.add('onay');
      $('cikisBtn').setAttribute('aria-label', metin);
      $('cikisMetin').textContent = metin;
      cikisZamanlayici = setTimeout(cikisOnayiniKapat, CIKIS_MS);
      return;
    }
    cikisOnayiniKapat();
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
    baglantiGoster(navigator.onLine);
    anaEkraniAc();
    listeyiYenile();
  } else {
    ekranGoster('giris');
  }
  bekleyenGoster();
  setInterval(senkron, 3000);
  setInterval(listeyiYenile, LISTE_MS);
  setInterval(ozetiYenile, Math.min(500, OZET_MS));
})();
