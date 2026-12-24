# SesliOku

Tiyatro metinlerini ve okuma metinlerini telefonda sesli dinleme uygulaması. Ücretsizdir ve sunucu gerektirmez.

**Sesler:**
- **Senin yayınladığın metinler** yayın sırasında Microsoft'un doğal sesleriyle önceden seslendirilir: kadın karakterleri **Emel**, erkek karakterleri **Ahmet** okur. Böylece herkesin telefonunda aynı ses çıkar.
- **Kişilerin kendi yüklediği metinler** telefonun kendi Türkçe sesiyle okunur.

- **Tiyatro:** herkes kendi karakterini seçer. O karakterin replikleri gelince uygulama susar, kişi kendisi söyler. Diğer karakterleri uygulama okur:
  - kadın karakterler kadın sesiyle, erkekler erkek sesiyle okunur
  - sahne yönergeleri anlatıcı sesiyle okunur ya da atlanır.
- **Okuma metinleri:**
  - Metnin tamamı tek ses dosyasıdır; cümle aralarında beklemeden akar.
  - Baştaki "Okunuşlar" tablosu okurken otomatik uygulanır.
  - Sayfa altları, zaman damgaları ve etiketler (STAND-UP, DIŞ SES…) okunmaz.
- **Kendi metnin:** herkes kendi PDF, Word veya TXT dosyasını yükleyebilir ya da metin yapıştırabilir. Bu dosyalar kişinin telefonunda kalır, siteye yüklenmez.

## Yeni metin yayınlamak (sadece sen)

Siteyi yalnızca bu GitHub deposunun sahibi değiştirebilir. Diğer insanlar sadece okur.

1. github.com'da depoyu aç. Bu telefondan da olur.
2. Klasörü seç:
   - `icerik/tiyatro`: tiyatro metinleri
   - `icerik/okuma`: haftalık okuma metinleri
3. **Add file → Upload files** ile PDF'i (veya .docx / .txt) yükle, ardından **Commit changes**.
4. Birkaç dakika içinde site kendini günceller. Yeni cümleler o sırada seslendirilir; uzun bir oyunun ilk yüklemesi 15-30 dakika sürebilir. GitHub'da **Actions** sekmesinden ilerlemeyi görebilirsin.

- **Dosya adı = sitede görünen başlık.** Örnek: `Bursa 4 — Osmanlı'da Ticaret.pdf`
- **Eski metni kaldırmak:** dosyayı aç, **⋯ → Delete file**.
- **Metni güncellemek:** aynı adla yeniden yükle. İnsanların kaldığı yer sıfırlanır.
- **Okuma metinleri** yeniden eskiye sıralanır ve en yenisinde "Yeni" etiketi görünür.

## Metin hazırlarken ipuçları

- **Tiyatro:**
  - Replikler `KARAKTER: söz` biçiminde olmalı (büyük harfle ad, ardından iki nokta).
  - Sahne yönergeleri *italik* yazılmalı.
  - Bir "KARAKTERLER" bölümü varsa ve tanımlarda "…bir kadın" ya da "…bir adam" geçiyorsa, cinsiyet oradan otomatik anlaşılır.
- **Okuma metni:** "Okunuşlar" başlığı altında her satıra `Yazılış: okunuş` yaz.
- **PDF:** taranmış (fotoğraf) PDF okunamaz. Word'den "PDF olarak kaydet" ile çıkan dosyalar sorunsuzdur.

## Yerelde deneme (bilgisayarda)

```
npm install
pip install edge-tts
node tools/build.mjs && python tools/seslendir.py && node tools/serve.mjs   # http://localhost:5173
```

Bir PDF'in sadece bazı sayfalarını almak için:

```
node tools/kes.mjs girdi.pdf cikti.pdf 1 15
```
