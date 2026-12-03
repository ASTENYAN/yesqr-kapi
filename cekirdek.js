// Kapı sayfasının saf mantığı. Tarayıcıda window.Cekirdek, Node'da module.exports.
(function (kok) {
  'use strict';

  var KOD_DESENI = /^YESQR-([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10})$/;

  /** QR metninden bilet kodunu çıkarır; bizim biletimiz değilse null. */
  function kodAyikla(metin) {
    if (typeof metin !== 'string') return null;
    var m = KOD_DESENI.exec(metin.trim());
    return m ? m[1] : null;
  }

  /** Karşılaştırma anahtarı: Türkçe küçük harf, aksansız, tek boşluk (qr_olustur.py:ad_anahtari ile aynı). */
  function adAnahtari(ad) {
    return String(ad || '')
      .replace(/I/g, 'ı').replace(/İ/g, 'i').toLowerCase()
      .replace(/̇/g, '')
      .replace(/[çğıöşü]/g, function (c) { return { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' }[c]; })
      .replace(/\s+/g, ' ').trim();
  }

  /** İsimde sorgudaki her kelimeyi içeren kişiler (liste sırasıyla, en fazla limit). */
  function adAra(liste, sorgu, limit) {
    var kelimeler = adAnahtari(sorgu).split(' ').filter(Boolean);
    if (!kelimeler.length) return [];
    var sonuc = [];
    for (var i = 0; i < liste.length && sonuc.length < (limit || 8); i++) {
      var anahtar = adAnahtari(liste[i].ad);
      if (kelimeler.every(function (k) { return anahtar.indexOf(k) >= 0; })) sonuc.push(liste[i]);
    }
    return sonuc;
  }

  /**
   * İnternet beklemeden anlık sonuç: telefondaki liste, bu telefonun okutmaları ve sunucudan gelen
   * içeridekiler özeti ({oturumId: {kod: zaman}}; diğer kapılar ve eski okutmalar).
   */
  function yerelDegerlendir(kod, oturumId, katilimciByKod, yerelGirisler, iceridekiler) {
    var kisi = kod ? katilimciByKod[kod] : null;
    if (!kisi) return { renk: 'kirmizi', ad: '', oncekiZaman: null };
    for (var i = 0; i < yerelGirisler.length; i++) {
      var g = yerelGirisler[i];
      if (g.kod === kod && g.oturumId === oturumId && !g.geriAlindi) {
        return { renk: 'sari', ad: kisi.ad, oncekiZaman: g.zaman };
      }
    }
    var sunucuda = iceridekiler && iceridekiler[oturumId] && iceridekiler[oturumId][kod];
    if (sunucuda) return { renk: 'sari', ad: kisi.ad, oncekiZaman: sunucuda };
    return { renk: 'yesil', ad: kisi.ad, oncekiZaman: null };
  }

  /** Sunucu özetinin kopyası; bu telefonda geri alınmış okutmalar (aynı oturum, kod, zaman) çıkarılır. */
  function ozetiTemizle(ozet, yerelGirisler) {
    var sonuc = {};
    if (!ozet || typeof ozet !== 'object') return sonuc;
    Object.keys(ozet).forEach(function (o) {
      var kodlar = ozet[o];
      if (!kodlar || typeof kodlar !== 'object') return;
      sonuc[o] = {};
      Object.keys(kodlar).forEach(function (k) { sonuc[o][k] = kodlar[k]; });
    });
    yerelGirisler.forEach(function (g) {
      if (g.geriAlindi && sonuc[g.oturumId] && sonuc[g.oturumId][g.kod] === g.zaman) delete sonuc[g.oturumId][g.kod];
    });
    return sonuc;
  }

  /** Kamera aynı QR'ı her karede görür; kod görüş alanından çıkıp pencere kadar görünmedikçe tekrar geçmez. */
  function TekrarFiltresi(pencereMs) {
    this.pencereMs = pencereMs || 4000;
    this.sonGorulme = {};
  }
  TekrarFiltresi.prototype.gecsinMi = function (kod, simdiMs) {
    var son = this.sonGorulme[kod];
    this.sonGorulme[kod] = simdiMs;
    return son === undefined || simdiMs - son > this.pencereMs;
  };
  /** Karar vermeden son görülmeyi tazeler (sonuç ekranı açıkken gösterilen bilet için). */
  TekrarFiltresi.prototype.gordu = function (kod, simdiMs) { this.sonGorulme[kod] = simdiMs; };

  /**
   * Kamerada çözülen metin okutulsun mu? Sonuç ekranı açıkken hiçbir şey okutulmaz; o an gösterilen bilet hâlâ
   * görülüyorsa süresi tazelenir (ekran kapanınca yanlışlıkla sarı çıkmasın), başka bilet ise "tüketilmez"
   * (ekran kapanır kapanmaz okunur).
   */
  function taramaKarari(metin, sonucAcik, gosterilen, filtre, simdiMs) {
    if (!metin) return false;
    if (sonucAcik) {
      if (metin === gosterilen) filtre.gordu(metin, simdiMs);
      return false;
    }
    return filtre.gecsinMi(metin, simdiMs);
  }

  /** Kameranın ortasındaki kare (görevli bileti ortaya tutar) ve jsQR'a verilecek çıktı kenarı (≤ hedef). */
  function merkezKirpma(w, h, hedef) {
    var kenar = Math.min(w, h);
    return { sx: Math.floor((w - kenar) / 2), sy: Math.floor((h - kenar) / 2), kenar: kenar, cikti: Math.min(kenar, hedef) };
  }

  /** Sunucuya gönderilmeyi bekleyen okutmalar; her değişiklikte depoya (localStorage) yazılır. */
  function Kuyruk(depo, anahtar) {
    this.depo = depo;
    this.anahtar = anahtar || 'yesqr_kuyruk';
    var ham = depo.getItem(this.anahtar);
    try { this.liste = ham ? JSON.parse(ham) : []; } catch (e) { this.liste = []; }
    if (!Array.isArray(this.liste)) this.liste = [];
  }
  Kuyruk.prototype._yaz = function () { this.depo.setItem(this.anahtar, JSON.stringify(this.liste)); };
  Kuyruk.prototype.ekle = function (okutma) { this.liste.push(okutma); this._yaz(); };
  Kuyruk.prototype.bekleyenler = function (max) { return this.liste.slice(0, max || 50); };
  Kuyruk.prototype.boyut = function () { return this.liste.length; };
  Kuyruk.prototype.onayla = function (okutmaIdler) {
    this.liste = this.liste.filter(function (o) { return okutmaIdler.indexOf(o.okutmaId) < 0; });
    this._yaz();
  };
  Kuyruk.prototype.geriAl = function (okutmaId) {
    var onceki = this.liste.length;
    this.liste = this.liste.filter(function (o) { return o.okutmaId !== okutmaId; });
    if (this.liste.length === onceki) return 'sunucuya_gonderilmis';
    this._yaz();
    return 'kuyruktan_silindi';
  };

  /** ISO zaman -> "SS:DD" (İstanbul saati); geçersizse ''. */
  function saatMetni(iso) {
    var t = iso ? new Date(iso) : null;
    if (!t || isNaN(t.getTime())) return '';
    return new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }).format(t);
  }

  /** Okutma kimliği: crypto.randomUUID yoksa (eski Safari) getRandomValues ile UUID v4. */
  function rastgeleId() {
    var c = typeof crypto !== 'undefined' ? crypto : null;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    var b = new Uint8Array(16);
    if (c && c.getRandomValues) c.getRandomValues(b);
    else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  // Biletlerde QR mor kutuda beyaz (ters renk): önce ters, olmazsa düz (deneme QR'ları) okunur.
  var JSQR_SECENEK = { inversionAttempts: 'invertFirst' };

  var Cekirdek = {
    JSQR_SECENEK: JSQR_SECENEK, kodAyikla: kodAyikla, adAnahtari: adAnahtari, adAra: adAra, yerelDegerlendir: yerelDegerlendir, ozetiTemizle: ozetiTemizle,
    TekrarFiltresi: TekrarFiltresi, taramaKarari: taramaKarari, merkezKirpma: merkezKirpma, Kuyruk: Kuyruk, saatMetni: saatMetni, rastgeleId: rastgeleId,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Cekirdek;
  else kok.Cekirdek = Cekirdek;
})(this);
