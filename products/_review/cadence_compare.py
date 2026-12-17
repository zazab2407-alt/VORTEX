import os
from PIL import Image, ImageDraw
orig = r"F:\vortex\products\_review\restored\cadence-crop-tee.orig.webp"
src_current = r"F:\vortex\client\public\images\products\placeholders\cadence-crop-tee.webp"
new = r"F:\vortex\products\_review\regen\placeholders\cadence-crop-tee.webp"
out = r"F:\vortex\products\_review\sheets\cadence_compare.png"
def cell(p, w=360, h=450):
    im = Image.open(p).convert("RGB"); im.thumbnail((w, h))
    c = Image.new("RGB", (w, h), (225, 225, 225)); c.paste(im, ((w - im.width)//2, (h - im.height)//2)); return c
pics = [("ORIGINAL (landscape, in 4:5 box)", src_current), ("NEW (1000x1250, same design)", new)]
sheet = Image.new("RGB", (2 * 360, 480), (255, 255, 255))
d = ImageDraw.Draw(sheet)
for i, (label, p) in enumerate(pics):
    sheet.paste(cell(p), (i * 360, 26)); d.text((i * 360 + 4, 6), label, fill=(0, 0, 0))
sheet.save(out)
print("ok", out)
