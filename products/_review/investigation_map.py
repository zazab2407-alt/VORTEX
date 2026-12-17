import os, hashlib, json
from PIL import Image, ImageChops
NEW = r"F:\vortex\client\public\images\products\new photos"
REVIEW = r"F:\vortex\products\_review\investigation"
inv = json.load(open(os.path.join(REVIEW, "inventory.json"), encoding="utf-8"))
new = inv["new_photos"]
def sha(p): return hashlib.sha256(open(p, "rb").read()).hexdigest()
out = []
for rel, g in inv["git_head_missing"].items():
    base = os.path.basename(rel)
    saved = g.get("saved_to")
    exact = [k for k, v in new.items() if v["sha256"] == g.get("sha256")]
    same_size = [k for k, v in new.items() if v["bytes"] == g.get("bytes") and k not in exact]
    pixel = []
    for k in same_size:
        try:
            a = Image.open(saved).convert("RGB"); b = Image.open(os.path.join(NEW, k)).convert("RGB")
            if a.size == b.size and ImageChops.difference(a, b).getbbox() is None:
                pixel.append(k)
        except Exception as e:
            pass
    out.append(f"{rel}\n   git HEAD: {g.get('dims')} {g.get('bytes')}B sha={g.get('sha256','')[:12]}\n   exact byte match in new photos: {exact}\n   same size only: {same_size}\n   same pixels: {pixel}")
# also check the four newly named files and all numbered files for similarity to any HEAD photo
open(os.path.join(REVIEW, "mapping.txt"), "w", encoding="utf-8").write("\n".join(out) + "\n")
print("\n".join(out))
