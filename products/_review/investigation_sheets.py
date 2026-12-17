import os
from PIL import Image, ImageDraw
NEW = r"F:\vortex\client\public\images\products\new photos"
OUT = r"F:\vortex\products\_review\investigation\sheets"
os.makedirs(OUT, exist_ok=True)
names = sorted(os.listdir(NEW), key=lambda s: s.lower())
cols, rows = 6, 3
per = cols * rows
cw, ch, lh = 230, 290, 26
for si in range(0, len(names), per):
    chunk = names[si:si + per]
    sheet = Image.new("RGB", (cols * cw, rows * (ch + lh)), (255, 255, 255))
    d = ImageDraw.Draw(sheet)
    for i, n in enumerate(chunk):
        im = Image.open(os.path.join(NEW, n)).convert("RGB")
        im.thumbnail((cw - 8, ch - 8))
        c = Image.new("RGB", (cw, ch), (200, 200, 200))
        c.paste(im, ((cw - im.width) // 2, (ch - im.height) // 2))
        x, y = (i % cols) * cw, (i // cols) * (ch + lh)
        sheet.paste(c, (x, y + lh))
        label = n[:-5]
        d.text((x + 3, y + 3), label[:34], fill=(0, 0, 0))
        d.text((x + 3, y + 14), f"{im.size if False else ''}", fill=(0, 0, 0))
    out = os.path.join(OUT, f"sheet_{si // per + 1}.png")
    sheet.save(out)
    print(out, chunk[0], "...", chunk[-1])
