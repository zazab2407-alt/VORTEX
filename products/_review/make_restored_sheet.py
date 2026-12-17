import os
from PIL import Image, ImageDraw
D = r"F:\vortex\products\_review\restored"
OUT = r"F:\vortex\products\_review\sheets\restored.png"
names = sorted(f for f in os.listdir(D) if f.endswith(".HEAD.webp"))
cw, ch, lh = 260, 325, 22
sheet = Image.new("RGB", (len(names) * cw, ch + lh), (255, 255, 255))
d = ImageDraw.Draw(sheet)
for i, n in enumerate(names):
    im = Image.open(os.path.join(D, n)).convert("RGB")
    im.thumbnail((cw - 6, ch - 6))
    c = Image.new("RGB", (cw, ch), (225, 225, 225))
    c.paste(im, ((cw - im.width) // 2, (ch - im.height) // 2))
    sheet.paste(c, (i * cw, lh))
    d.text((i * cw + 3, 4), n.replace(".HEAD.webp", ""), fill=(0, 0, 0))
sheet.save(OUT)
print(names)
