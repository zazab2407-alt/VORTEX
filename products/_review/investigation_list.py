import os, hashlib, json
from PIL import Image
NEW = r"F:\vortex\client\public\images\products\new photos"
REVIEW = r"F:\vortex\products\_review\investigation"
def info(path):
    st = os.stat(path)
    data = open(path, "rb").read()
    try:
        im = Image.open(path); dims, fmt = f"{im.width}x{im.height}", im.format
    except Exception as e:
        dims, fmt = "ERR", str(e)[:40]
    return {"bytes": st.st_size, "sha256": hashlib.sha256(data).hexdigest(), "dims": dims, "format": fmt}
files = {}
for root, _, fns in os.walk(NEW):
    for fn in fns:
        p = os.path.join(root, fn)
        files[os.path.relpath(p, NEW)] = info(p)
rep = json.load(open(os.path.join(REVIEW, "inventory.json"), encoding="utf-8"))
rep["new_photos"] = files
json.dump(rep, open(os.path.join(REVIEW, "inventory.json"), "w", encoding="utf-8"), indent=1)
print("files in new photos:", len(files))
for k in sorted(files):
    v = files[k]
    print(f"{k} | {v['dims']} | {v['bytes']} | {v['sha256'][:12]}")
