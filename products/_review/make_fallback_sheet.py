import os
from PIL import Image, ImageDraw

FB = r"F:\vortex\client\public\images\products\fallback"
OUT = r"F:\vortex\products\_review\sheets\fallback_all.png"
names = sorted(f for f in os.listdir(FB) if f.lower().endswith((".webp", ".jpg", ".jpeg", ".png")))
cw, ch, lh, cols = 180, 225, 30, 8
rows = (len(names) + cols - 1) // cols
sheet = Image.new("RGB", (cols * cw, rows * (ch + lh)), (255, 255, 255))
draw = ImageDraw.Draw(sheet)
for i, n in enumerate(names):
    p = os.path.join(FB, n)
    st = os.stat(p)
    im = Image.open(p).convert("RGB")
    im.thumbnail((cw - 6, ch - 6))
    x = (i % cols) * cw
    y = (i // cols) * (ch + lh)
    canvas = Image.new("RGB", (cw, ch), (225, 225, 225))
    canvas.paste(im, ((cw - im.width) // 2, (ch - im.height) // 2))
    sheet.paste(canvas, (x, y + lh))
    draw.text((x + 2, y + 2), n[:26], fill=(0, 0, 0))
    draw.text((x + 2, y + 14), f"{st.st_size//1024}KB", fill=(90, 90, 90))
sheet.save(OUT, "PNG")
print(len(names), "files ->", OUT)
