"""Yayınlanan metinlerin cümlelerini Microsoft doğal sesleriyle (edge-tts) MP3'e çevirir.

build.mjs, _site/ses-isler.json dosyasına yapılacak işleri yazar:
  [{"h": "dosya-adı", "text": "...", "voice": "tr-TR-EmelNeural", "pitch": "+0Hz", "rate": "+0%"}]
Bu betik eksik olanları .ses-cache/ klasöründe üretir (önbellek: aynı cümle bir daha üretilmez)
ve hepsini _site/ses/ klasörüne kopyalar.

Kullanım: python tools/seslendir.py
"""
import asyncio
import json
import os
import shutil
import sys
import time

import edge_tts

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, "_site")
CACHE = os.path.join(ROOT, ".ses-cache")
JOBS = os.path.join(SITE, "ses-isler.json")
PARALEL = int(os.environ.get("SES_PARALEL", "8"))


async def uret(job, sem, sayac):
    hedef = os.path.join(CACHE, job["h"] + ".mp3")
    if os.path.exists(hedef) and os.path.getsize(hedef) > 0:
        return True
    async with sem:
        for deneme in range(5):
            try:
                gecici = hedef + ".tmp"
                com = edge_tts.Communicate(job["text"], job["voice"], rate=job["rate"], pitch=job["pitch"])
                await com.save(gecici)
                if os.path.getsize(gecici) == 0:
                    raise RuntimeError("boş ses")
                os.replace(gecici, hedef)
                sayac[0] += 1
                if sayac[0] % 50 == 0:
                    print(f"  {sayac[0]} cümle seslendirildi…", flush=True)
                return True
            except Exception as e:  # ağ hatası vb.: biraz bekleyip tekrar dene
                if deneme == 4:
                    print(f"HATA ({job['text'][:40]}…): {e}", file=sys.stderr)
                    return False
                await asyncio.sleep(2 * (deneme + 1))


# ---- Okuma metinleri: tek parça ses + her cümlenin başlangıç saniyesi ----
BAYT_SN = 6000  # edge-tts çıktısı sabit 48 kbit/sn
KARE = 144      # bir MP3 karesi (24 ms)
# Kelimeler arasında bırakılan en uzun sessizlik (sn); fazlası kesilir ki metin aksın
ES_VIRGUL, ES_CUMLE, ES_PARAGRAF = 0.22, 0.38, 0.6
PARCA = 3500    # servisin tek istekte aldığı metin sınırının (4096 bayt) altında kal


def parcala(cumleler):
    """Paragrafları bölmeden, istek sınırına sığan parçalara ayırır."""
    paragraflar = []
    for blok, metin in cumleler:
        if paragraflar and paragraflar[-1][0] == blok:
            paragraflar[-1][1].append(metin)
        else:
            paragraflar.append((blok, [metin]))
    parcalar, boy = [[]], 0
    for _, c in paragraflar:
        b = len(" ".join(c).encode("utf-8")) + 1
        if parcalar[-1] and boy + b > PARCA:
            parcalar.append([])
            boy = 0
        parcalar[-1].append(c)
        boy += b
    return parcalar


def sikistir(ses, kelimeler, cumle_bas, par_bas):
    """Kelimeler arasındaki uzun sessizlikleri MP3 karesi kare çıkararak kısaltır.
    kelimeler: [(yer, başlangıç, bitiş)]. Dönüş: (ses, eski saniye → yeni saniye işlevi)"""
    kesik = []  # (ilk kare, son kare) – çıkarılacak aralıklar
    for (_, _, bit), (yer, bas, _) in zip(kelimeler, kelimeler[1:]):
        hedef = ES_PARAGRAF if yer in par_bas else ES_CUMLE if yer in cumle_bas else ES_VIRGUL
        if bas - bit > hedef + 0.05:
            # Payın çoğu sonraki kelimenin önünde değil, biten kelimenin arkasında kalsın (sesin sönmesi için)
            a = int((bit + hedef * 0.6) * BAYT_SN / KARE) + 1
            b = int((bas - hedef * 0.4) * BAYT_SN / KARE)
            if b > a:
                kesik.append((a, b))
    yeni, i = bytearray(), 0
    for a, b in kesik:
        yeni += ses[i * KARE:a * KARE]
        i = b
    yeni += ses[i * KARE:]
    sn = KARE / BAYT_SN
    return bytes(yeni), lambda t: t - sum(b - a for a, b in kesik if b * sn <= t + 1e-6) * sn


async def parca_uret(paragraflar, job):
    metin, baslar = "", []
    for c in paragraflar:
        for i, s in enumerate(c):
            metin += (" " if i else "\n") if metin else ""
            baslar.append(len(metin))
            metin += s
    ses, kelimeler, imlec, son = bytearray(), [], 0, 0.0
    par_bas, n = set(), 0
    for c in paragraflar:
        par_bas.add(baslar[n])
        n += len(c)
    com = edge_tts.Communicate(metin, job["voice"], rate=job["rate"], pitch=job["pitch"], boundary="WordBoundary")
    async for o in com.stream():
        if o["type"] == "audio":
            ses += o["data"]
        elif o["type"] == "WordBoundary":
            t = o["offset"] / 1e7
            son = max(son, t + o["duration"] / 1e7)
            yer = metin.find(o["text"], imlec)
            if yer >= 0:
                kelimeler.append((yer, t, t + o["duration"] / 1e7))
                imlec = yer + len(o["text"])
    if not ses or not kelimeler:
        raise RuntimeError("boş ses")
    zaman = []
    for i, b in enumerate(baslar):
        bitis = baslar[i + 1] if i + 1 < len(baslar) else len(metin)
        t = next((t for yer, t, _ in kelimeler if b <= yer < bitis), None)
        if t is None:
            raise RuntimeError(f"cümle zamanı bulunamadı: {metin[b:b + 40]}")
        zaman.append(t)
    # Parça sonundaki uzun sessizliği kırp
    kes = int((son + 0.45) * BAYT_SN) // KARE * KARE
    # Cümlenin ilk kelimesi noktalama işaretinden sonra başlayabilir (ör. tırnak)
    ilk = lambda bs: {next(y for y, _, _ in kelimeler if y >= b) for b in bs}
    if os.environ.get("SES_HAM"):  # deneme: kesilmemiş hâlini de sakla
        with open(os.environ["SES_HAM"] + f"-{len(metin)}.mp3", "wb") as f:
            f.write(ses[:kes])
        with open(os.environ["SES_HAM"] + f"-{len(metin)}.json", "w") as f:
            json.dump(kelimeler, f)
    ses, yeni_t = sikistir(bytes(ses[:kes]), kelimeler, ilk(baslar), ilk(par_bas))
    return ses, [yeni_t(t) for t in zaman]


async def uret_tam(job, sayac):
    hedef = os.path.join(CACHE, job["h"])
    if os.path.exists(hedef + ".mp3") and os.path.exists(hedef + ".json"):
        return True
    for deneme in range(5):
        try:
            sonuc = await asyncio.gather(*(parca_uret(p, job) for p in parcala(job["cumleler"])))
            ses, zaman = b"", []
            for s, z in sonuc:
                zaman += [round(len(ses) / BAYT_SN + t, 3) for t in z]
                ses += s
            with open(hedef + ".json", "w", encoding="utf-8") as f:
                json.dump(zaman, f)
            with open(hedef + ".mp3.tmp", "wb") as f:
                f.write(ses)
            os.replace(hedef + ".mp3.tmp", hedef + ".mp3")
            sayac[0] += 1
            print(f"  tek parça ses: {len(zaman)} cümle, {len(ses) / BAYT_SN:.0f} sn", flush=True)
            return True
        except Exception as e:
            if deneme == 4:
                print(f"HATA (tek parça {job['h']}): {e}", file=sys.stderr)
                return False
            await asyncio.sleep(2 * (deneme + 1))


async def main():
    if not os.path.exists(JOBS):
        print("ses-isler.json yok, önce: node tools/build.mjs")
        return 1
    with open(JOBS, encoding="utf-8") as f:
        jobs = json.load(f)
    os.makedirs(CACHE, exist_ok=True)
    eksik = [j for j in jobs if not os.path.exists(os.path.join(CACHE, j["h"] + ".mp3"))]
    print(f"{len(jobs)} ses dosyası; {len(eksik)} tanesi yeni üretilecek.")
    t = time.time()
    sem = asyncio.Semaphore(PARALEL)
    sayac = [0]
    sonuc = await asyncio.gather(*(uret_tam(j, sayac) if "cumleler" in j else uret(j, sem, sayac) for j in eksik))
    basarisiz = sonuc.count(False)
    print(f"Üretim bitti ({time.time() - t:.0f} sn). Başarısız: {basarisiz}")

    out = os.path.join(SITE, "ses")
    os.makedirs(out, exist_ok=True)
    for j in jobs:
        src = os.path.join(CACHE, j["h"] + ".mp3")
        if os.path.exists(src):
            shutil.copyfile(src, os.path.join(out, j["h"] + ".mp3"))
        if "cumleler" in j and os.path.exists(src):
            shutil.copyfile(src[:-4] + ".json", os.path.join(out, j["h"] + ".json"))
    os.remove(JOBS)
    # Uygulama, dosyası olmayan cümleleri telefonun sesiyle okur; birkaç hata yayını durdurmaz
    return 0 if basarisiz < max(5, len(jobs) // 20) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
