import hashlib, json, os, shutil

FB = r"F:\vortex\client\public\images\products\fallback"
PH = r"F:\vortex\client\public\images\products\placeholders"
RESTORED = r"F:\vortex\products\_review\restored"
LEDGER = r"F:\vortex\server\src\seed\fallbackLedger.json"

def sha(path):
    return hashlib.sha256(open(path, "rb").read()).hexdigest()

os.makedirs(PH, exist_ok=True)
doc = json.load(open(LEDGER, encoding="utf-8"))
copied = []
for r in doc["records"]:
    slug = r["slug"]
    dst = os.path.join(PH, slug + ".webp")
    if r["status"] == "placeholder":
        src = os.path.join(FB, slug + ".webp")           # generated placeholder, still in place (hash matches ledger)
        if sha(src) != r["sha256"]:
            raise SystemExit("placeholder changed unexpectedly: " + slug)
    else:
        src = os.path.join(RESTORED, slug + ".HEAD.webp")  # original generated placeholder recovered from git HEAD
    shutil.copyfile(src, dst)
    r["placeholderSha256"] = sha(dst)
    copied.append(slug)

doc["_about"] = ("Visual review of every product's fallback image (client/public/images/products/fallback). "
                 "'placeholder' is the branded generated placeholder; the same placeholder is kept in client/public/images/products/placeholders/<slug>.webp "
                 "(placeholderSha256). The storefront shows the placeholder whenever the real photo is not approved. "
                 "A real photo is shown only when its status is 'approved' AND its hash matches sha256 AND a source and licence are recorded.")
json.dump(doc, open(LEDGER, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
open(LEDGER, "a", encoding="utf-8").write("\n")
print("placeholders:", len(copied))
