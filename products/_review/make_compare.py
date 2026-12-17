import os
from PIL import Image, ImageDraw

DEMO = r"F:\vortex\client\public\images\products\demo"
AI = r"F:\vortex\products\products\ai"
OUT = r"F:\vortex\products\_review\sheets\compare.png"

pairs = [
    ("pulse CURRENT (demo)", os.path.join(DEMO, "pulse-cropped-hoodie.webp")),
    ("pulse NEW (ai)", os.path.join(AI, "pulse-cropped-hoodie.webp")),
    ("stealth CURRENT (demo)", os.path.join(DEMO, "stealth-windrunner-jacket.webp")),
    ("stealth NEW (ai)", os.path.join(AI, "stealth-windrunner-jacket.webp")),
    ("titan CURRENT (demo)", os.path.join(DEMO, "titan-compression-tank.webp")),
    ("titan NEW (ai)", os.path.join(AI, "titan-compression-tank.webp")),
    ("velocity CURRENT (demo)", os.path.join(DEMO, "velocity-joggers.webp")),
    ("velocity NEW (ai)", os.path.join(AI, "velocity-joggers.webp")),
]
cw, ch, label_h = 300, 375, 22
cols = 4
rows = (len(pairs) + cols - 1) // cols
sheet = Image.new("RGB", (cols * cw, rows * (ch + label_h)), (255, 255, 255))
draw = ImageDraw.Draw(sheet)
for i, (label, path) in enumerate(pairs):
    im = Image.open(path).convert("RGB")
    im.thumbnail((cw, ch))
    x = (i % cols) * cw
    y = (i // cols) * (ch + label_h)
    canvas = Image.new("RGB", (cw, ch), (235, 235, 235))
    canvas.paste(im, ((cw - im.width) // 2, (ch - im.height) // 2))
    sheet.paste(canvas, (x, y + label_h))
    draw.text((x + 4, y + 4), label + f"  {im.width}x{im.height}", fill=(0, 0, 0))
sheet.save(OUT, "PNG")
print("wrote", OUT)
