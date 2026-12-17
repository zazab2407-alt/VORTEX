import os, sys
from PIL import Image, ImageDraw

SRC = r"F:\vortex\products\products\ai"
OUT = r"F:\vortex\products\_review\sheets"
os.makedirs(OUT, exist_ok=True)

names = sorted({f.rsplit("-sm", 1)[0] if f.endswith("-sm.webp") else f[:-5] for f in os.listdir(SRC) if f.endswith(".webp")})
print(len(names), "products")

def cell(path, w, h):
    im = Image.open(path).convert("RGB")
    im.thumbnail((w, h))
    canvas = Image.new("RGB", (w, h), (235, 235, 235))
    canvas.paste(im, ((w - im.width) // 2, (h - im.height) // 2))
    return canvas

def sheet(items, out, cols, cw, ch):
    rows = (len(items) + cols - 1) // cols
    label_h = 22
    sheet_img = Image.new("RGB", (cols * cw, rows * (ch + label_h)), (255, 255, 255))
    draw = ImageDraw.Draw(sheet_img)
    for i, (label, path) in enumerate(items):
        x = (i % cols) * cw
        y = (i // cols) * (ch + label_h)
        sheet_img.paste(cell(path, cw, ch), (x, y + label_h))
        draw.text((x + 4, y + 4), label, fill=(0, 0, 0))
    sheet_img.save(out, "PNG")
    print("wrote", out)

full = [(n, os.path.join(SRC, n + ".webp")) for n in names]
half = len(full) // 2
sheet(full[:half], os.path.join(OUT, "full_a.png"), 4, 300, 375)
sheet(full[half:], os.path.join(OUT, "full_b.png"), 4, 300, 375)
thumbs = [(n + " (sm)", os.path.join(SRC, n + "-sm.webp")) for n in names if os.path.exists(os.path.join(SRC, n + "-sm.webp"))]
sheet(thumbs, os.path.join(OUT, "thumbs.png"), 6, 200, 250)
