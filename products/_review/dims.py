import os
from PIL import Image
roots = {
    "placeholders": r"F:\vortex\client\public\images\products\placeholders",
    "fallback": r"F:\vortex\client\public\images\products\fallback",
    "demo": r"F:\vortex\client\public\images\products\demo",
}
for label, d in roots.items():
    sizes = {}
    for f in sorted(os.listdir(d)):
        if not f.endswith(".webp") and not f.endswith(".jpg"):
            continue
        im = Image.open(os.path.join(d, f))
        key = f"{im.width}x{im.height}"
        sizes.setdefault(key, []).append(f)
    print(f"== {label}")
    for k, v in sizes.items():
        print(f"  {k}: {len(v)} files, e.g. {v[:4]}")
