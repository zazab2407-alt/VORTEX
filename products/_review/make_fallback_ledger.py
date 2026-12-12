import hashlib, json, os, re

FB = r"F:\vortex\client\public\images\products\fallback"
OUT = r"F:\vortex\server\src\seed\fallbackLedger.json"

PLACEHOLDER = """aero-half-zip-pullover apex-performance-tee aura-seamless-sports-bra cadence-crop-tee calm-oversized-crewneck
core-duffel-bag drift-oversized-tee dryline-swim-towel ease-mobility-shorts elevate-longline-bra flow-studio-jumpsuit
flux-high-waist-leggings grip-training-gloves grounding-yoga-mat insight-running-socks-3-pack lotus-wide-leg-pants
lumen-reflective-vest momentum-tech-hoodie nova-training-shorts pacific-swim-cap pose-lightweight-joggers
pulse-cropped-hoodie serene-yoga-top sprint-split-shorts stealth-windrunner-jacket stretch-band-set stride-singlet
surge-training-shorts titan-compression-tank trail-runner-belt velocity-joggers vortex-pro-cap zephyr-running-jacket""".split()

REAL = {
    "balance-pilates-bodysuit": ("blocked", "Real photo of a sage-green bodysuit. The catalogue offers black and navy only, so it does not show this product."),
    "current-swim-shorts": ("pending", "Real photo of navy shorts that match the catalogue. No source or licence recorded yet."),
    "hydra-shaker-bottle": ("pending", "Real photo of a black shaker. The catalogue offers orange, black and white. No source or licence recorded yet."),
    "lagoon-two-piece-set": ("blocked", "Real photo of a teal set. The catalogue offers navy and sand only."),
    "pace-running-tights": ("pending", "Real photo of black running tights that match the catalogue. No source or licence recorded yet."),
    "riptide-training-swim-trunks": ("blocked", "Real photo of navy trunks with blue stripes. The catalogue offers black, orange and grey only."),
    "tide-racerback-swimsuit": ("blocked", "Shows a wave emblem with the word TIDE, which looks like a third-party brand mark. Not cleared for use."),
}

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()

records = []
for slug in sorted(set(PLACEHOLDER) | set(REAL)):
    path = os.path.join(FB, slug + ".webp")
    if not os.path.exists(path):
        raise SystemExit("missing " + slug)
    if slug in REAL:
        status, reason = REAL[slug]
    else:
        status, reason = "placeholder", "Generated branded placeholder (build-fallbacks.mjs)."
    records.append({"slug": slug, "sha256": sha256(path), "status": status, "reason": reason})

doc = {
    "_about": "Visual review of every fallback image, one record per product slug. A file is shown on the storefront only when its hash matches this record AND its status is placeholder or approved. Any other change is 'unreviewed' and is not shown until it is reviewed here. 'approved' also needs a source and licence in the licence field.",
    "records": records,
}
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(doc, f, ensure_ascii=False, indent=2)
    f.write("\n")
print("records:", len(records), "placeholder:", sum(r["status"] == "placeholder" for r in records), "other:", [(r["slug"], r["status"]) for r in records if r["status"] != "placeholder"])
