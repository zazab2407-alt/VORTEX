import hashlib, json, os
LEDGER = r"F:\vortex\server\src\seed\fallbackLedger.json"
FB = r"F:\vortex\client\public\images\products\fallback"
PH = r"F:\vortex\client\public\images\products\placeholders"
REGEN = r"F:\vortex\products\_review\regen\placeholders"
sha = lambda p: hashlib.sha256(open(p, "rb").read()).hexdigest()
recs = json.load(open(LEDGER, encoding="utf-8"))["records"]
changed_fb, changed_ph = [], []
for r in recs:
    fb = os.path.join(FB, r["slug"] + ".webp")
    if os.path.exists(fb) and sha(fb) != r["sha256"]:
        changed_fb.append(r["slug"])
    ph = os.path.join(PH, r["slug"] + ".webp")
    if sha(ph) != r.get("placeholderSha256"):
        changed_ph.append(r["slug"])
print("fallback changed vs ledger:", changed_fb)
print("placeholders changed vs ledger:", changed_ph)
print("regen files:", len(os.listdir(REGEN)))
print("cadence regen dims:", end=" ")
from PIL import Image
im = Image.open(os.path.join(REGEN, "cadence-crop-tee.webp")); print(im.width, im.height)
