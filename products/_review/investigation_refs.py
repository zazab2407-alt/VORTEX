import json, os
fx = json.load(open(r"F:\vortex\products\_review\e2e\fixtures.json", encoding="utf-8"))
targets = ["aura-seamless-sports-bra", "flux-high-waist-leggings", "elevate-longline-bra", "grip-training-gloves", "hydra-shaker-bottle",
           "momentum-tech-hoodie", "stretch-band-set", "riptide-training-swim-trunks", "pulse-cropped-hoodie", "lagoon-two-piece-set",
           "tide-racerback-swimsuit", "balance-pilates-bodysuit", "current-swim-shorts", "pace-running-tights", "cadence-crop-tee"]
PUB = r"F:\vortex\client\public"
for p in fx["products"]:
    if p["slug"] in targets:
        rows = []
        for img in p["images"]:
            exists = os.path.exists(os.path.join(PUB, img.lstrip("/").replace("/", os.sep)))
            rows.append(f"{img} exists={exists}")
        print(p["slug"], "|", "; ".join(rows))
