import hashlib, os, shutil, json

PUB = r"F:\vortex\client\public\images\products"
NEW = os.path.join(PUB, "new photos")
LOG = r"F:\vortex\products\_review\logs\restore_seven.json"

PAIRS = [
    ("demo/photo-01.webp", "Flux High-Waist Leggings.webp"),
    ("demo/photo-07.webp", "Aura Seamless Sports Bra.webp"),
    ("demo/photo-17.webp", "Momentum Tech Hoodie.webp"),
    ("demo/photo-45.webp", "Elevate Longline Bra.webp"),
    ("demo/stretch-band-set.webp", "stretch-band-set.webp"),
    ("fallback/lagoon-two-piece-set.webp", "lagoon-two-piece-set.webp"),
    ("fallback/lagoon-two-piece-set3.webp", "lagoon-two-piece-set3.webp"),
]

def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()

results = []
for dst_rel, src_name in PAIRS:
    src = os.path.join(NEW, src_name)
    dst = os.path.join(PUB, dst_rel.replace("/", os.sep))
    r = {"destination": dst_rel, "source": src_name}
    if not os.path.isfile(src):
        r["status"] = "SKIP: source missing"; results.append(r); continue
    if os.path.exists(dst):
        r["status"] = "SKIP: destination already exists (never overwrite)"; results.append(r); continue
    src_sha = sha(src)
    r["source_sha256"] = src_sha
    shutil.copyfile(src, dst)  # COPY only
    r["destination_sha256"] = sha(dst)
    r["match"] = r["destination_sha256"] == src_sha
    r["status"] = "OK" if r["match"] else "MISMATCH"
    results.append(r)

json.dump(results, open(LOG, "w", encoding="utf-8"), indent=1)
for r in results:
    print(r["status"], "|", r["destination"], "<-", r["source"], "|", (r.get("destination_sha256") or "")[:16])
