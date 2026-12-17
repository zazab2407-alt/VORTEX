from PIL import Image
import os
files = {
  "fallback/cadence": r"F:\vortex\client\public\images\products\fallback\cadence-crop-tee.webp",
  "placeholders/cadence (live)": r"F:\vortex\client\public\images\products\placeholders\cadence-crop-tee.webp",
  "backup original": r"F:\vortex\products\_review\originals\placeholders\cadence-crop-tee.original.webp",
  "regen new": r"F:\vortex\products\_review\regen\placeholders\cadence-crop-tee.webp",
}
for k, p in files.items():
    im = Image.open(p)
    print(k, im.size, os.path.getsize(p))
