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
    sonuc = await asyncio.gather(*(uret(j, sem, sayac) for j in eksik))
    basarisiz = sonuc.count(False)
    print(f"Üretim bitti ({time.time() - t:.0f} sn). Başarısız: {basarisiz}")

    out = os.path.join(SITE, "ses")
    os.makedirs(out, exist_ok=True)
    for j in jobs:
        src = os.path.join(CACHE, j["h"] + ".mp3")
        if os.path.exists(src):
            shutil.copyfile(src, os.path.join(out, j["h"] + ".mp3"))
    os.remove(JOBS)
    # Uygulama, dosyası olmayan cümleleri telefonun sesiyle okur; birkaç hata yayını durdurmaz
    return 0 if basarisiz < max(5, len(jobs) // 20) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
