import urllib.request, urllib.error, json, os
BASE = "http://127.0.0.1:5173"
paths = [
    "/images/products/placeholders/lagoon-two-piece-set.webp",
    "/images/products/placeholders/cadence-crop-tee.webp",
    "/images/products/placeholders/core-duffel-bag.webp",
    "/images/products/placeholders/pacific-swim-cap.webp",
    "/images/products/fallback/lagoon-two-piece-set.webp",
    "/images/products/fallback/cadence-crop-tee.webp",
    "/images/products/fallback/pace-running-tights.webp",
    "/images/products/fallback/tide-racerback-swimsuit.webp",
    "/images/products/fallback/balance-pilates-bodysuit2.webp",
    "/images/products/demo/titan-compression-tank.webp",
    "/images/products/demo/velocity-joggers.webp",
    "/images/products/demo/pulse-cropped-hoodie.webp",
    "/images/products/demo/stealth-windrunner-jacket.webp",
    "/images/products/demo/lagoon-two-piece-set.webp",
]
out = []
for p in paths:
    try:
        with urllib.request.urlopen(BASE + p, timeout=20) as r:
            body = r.read()
            out.append(f"{r.status} {len(body):>7} {r.headers.get('content-type')} {p}")
    except urllib.error.HTTPError as e:
        out.append(f"{e.code} {'':>7} {'':<24} {p}")
    except Exception as e:
        out.append(f"ERR {type(e).__name__}: {e} {p}")
open(r"F:\vortex\products\_review\logs\http_check.txt", "w", encoding="utf-8").write("\n".join(out) + "\n")
print("\n".join(out))
