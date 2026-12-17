import os, hashlib, json, subprocess
from PIL import Image

NEW = r"F:\vortex\new photos"
REVIEW = r"F:\vortex\products\_review\investigation"
os.makedirs(REVIEW, exist_ok=True)
REPO = r"F:\vortex"

def info(path):
    st = os.stat(path)
    with open(path, "rb") as f:
        data = f.read()
    try:
        im = Image.open(path)
        dims, fmt, mode = f"{im.width}x{im.height}", im.format, im.mode
    except Exception as e:
        dims, fmt, mode = "ERR", str(e)[:40], ""
    return {"bytes": st.st_size, "sha256": hashlib.sha256(data).hexdigest(), "dims": dims, "format": fmt, "mode": mode}

report = {"new_photos": {}, "git_head_missing": {}}
for root, _, files in os.walk(NEW):
    for fn in files:
        p = os.path.join(root, fn)
        report["new_photos"][os.path.relpath(p, NEW)] = info(p)

missing = [
    "client/public/images/products/demo/photo-01.webp",
    "client/public/images/products/demo/photo-07.webp",
    "client/public/images/products/demo/photo-17.webp",
    "client/public/images/products/demo/photo-45.webp",
    "client/public/images/products/demo/stretch-band-set.webp",
    "client/public/images/products/fallback/lagoon-two-piece-set.webp",
    "client/public/images/products/fallback/lagoon-two-piece-set3.webp",
]
for rel in missing:
    out = os.path.join(REVIEW, rel.replace("/", "__"))
    res = subprocess.run(["git", "-C", REPO, "show", f"HEAD:{rel}"], capture_output=True)
    if res.returncode == 0:
        open(out, "wb").write(res.stdout)
        report["git_head_missing"][rel] = {"in_head": True, **info(out)}
    else:
        report["git_head_missing"][rel] = {"in_head": False, "error": res.stderr.decode(errors="replace")[:200]}

json.dump(report, open(os.path.join(REVIEW, "inventory.json"), "w", encoding="utf-8"), indent=1)
print("new files:", len(report["new_photos"]))
for k, v in report["git_head_missing"].items():
    print(k, v.get("in_head"), v.get("dims"), v.get("bytes"))
