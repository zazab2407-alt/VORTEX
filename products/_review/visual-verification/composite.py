import os
from PIL import Image, ImageDraw
D = r"F:\vortex\products\_review\visual-verification"
SLUGS = ["aura-seamless-sports-bra", "flux-high-waist-leggings", "elevate-longline-bra", "stretch-band-set"]
def composite(kind, vp, out, cell_w, cell_h):
    tiles = []
    for s in SLUGS:
        p = os.path.join(D, f"{vp}-{kind}-{s}.png")
        if os.path.exists(p):
            tiles.append((s, Image.open(p).convert("RGB")))
    if not tiles:
        return None
    ths = []
    for s, im in tiles:
        im = im.copy()
        im.thumbnail((cell_w, cell_h))
        ths.append((s, im))
    W = len(ths) * (cell_w + 12)
    H = max(im.height for _, im in ths) + 30
    sheet = Image.new("RGB", (W, H), (255, 255, 255))
    d = ImageDraw.Draw(sheet)
    for i, (s, im) in enumerate(ths):
        x = i * (cell_w + 12)
        sheet.paste(im, (x, 26))
        d.text((x + 4, 6), s, fill=(0, 0, 0))
    sheet.save(os.path.join(D, out))
    return out
print(composite("shop", "desktop", "evidence_desktop_shop_cards.png", 340, 460))
print(composite("shop", "mobile", "evidence_mobile_shop_cards.png", 200, 280))
print(composite("pdp", "desktop", "evidence_desktop_pdp.png", 380, 480))
print(composite("pdp", "mobile", "evidence_mobile_pdp.png", 230, 500))
