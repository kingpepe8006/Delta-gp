#!/usr/bin/env python3
"""Cut the Spa atlas PNGs into game textures. Usage: build_spa_francorchamps_textures.py <dir with atlas_*.png>"""
import sys, os
from PIL import Image, ImageChops, ImageFilter

ID = 'spa_francorchamps'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = sys.argv[1]
NAMES = ['01_road_and_kerbs', '02_barriers_and_fencing', '02b_fencing_alpha', '03_ardennes_architecture',
         '04_signage_stands_crowd', '05_flora_and_details']
# the sheets carry a black band below this row
HEIGHT = 896
A = {n[:3].strip('_'): Image.open(f'{SRC}/atlas_{n}.png').convert('RGB').crop((0, 0, 864, HEIGHT)) for n in NAMES}


def cut(a, box, size):
    return A[a].crop(box).resize(size, Image.LANCZOS)


def key(im, thicken=False):
    """White background to alpha; bleed colour outwards so mipmaps do not get white halos."""
    r, g, b = im.split()
    alpha = ImageChops.darker(ImageChops.darker(r, g), b).point(lambda v: 0 if v > 228 else 255)
    if thicken:
        alpha = alpha.filter(ImageFilter.MaxFilter(3))
    fill = Image.composite(im, Image.new('RGB', im.size, (0, 0, 0)), alpha)
    mask = alpha
    for _ in range(12):
        grown = fill.filter(ImageFilter.MaxFilter(3))
        fill = Image.composite(fill, grown, mask)
        mask = mask.filter(ImageFilter.MaxFilter(3))
    out = fill.convert('RGBA')
    out.putalpha(alpha)
    return out


def sponsors():
    # four rows of two boards, matching the row layout the barrier boards sample
    out = Image.new('RGB', (512, 256))
    boxes = [(x * 216 + 2, y, x * 216 + 214, y + 76) for y in (76, 293) for x in range(4)]
    for i, box in enumerate(boxes):
        out.paste(cut('04', box, (256, 64)), ((i % 2) * 256, (i // 2) * 64))
    return out


tiles = {
    'asphalt': cut('01', (8, 8, 424, 436), (512, 512)),
    'asphalt_patch': cut('01', (440, 8, 856, 436), (512, 512)),
    'kerb': cut('01', (0, 468, 864, 668), (512, 128)),
    'runoff_green': cut('01', (8, 720, 424, 888), (256, 128)),
    'armco': cut('02', (0, 14, 864, 284), (512, 160)),
    'blocks': cut('02', (0, 294, 862, 576), (512, 160)),
    'concrete': cut('02', (0, 584, 430, 860), (256, 160)),
    'tyres': cut('02', (436, 590, 864, 860), (256, 160)),
    'fence': key(cut('02b', (214, 148, 649, 808), (256, 384)), True),
    'rock': cut('03', (0, 0, 430, 430), (512, 512)),
    'stonewall': cut('03', (0, 726, 640, 890), (512, 128)),
    'pit': cut('03', (436, 4, 862, 436), (512, 512)),
    'chalet': cut('03', (436, 444, 862, 718), (512, 320)),
    'sponsors': sponsors(),
    'crowd': key(cut('04', (0, 686, 864, 864), (1024, 212))),
    'spruce': key(cut('05', (30, 15, 252, 440), (256, 512))),
    'birch': key(cut('05', (297, 30, 567, 440), (256, 384))),
    'fern': key(cut('05', (580, 312, 862, 436), (256, 112))),
    'gravel': cut('05', (6, 452, 428, 890), (256, 256)),
    'grass': cut('05', (438, 452, 860, 890), (256, 256)),
}
for tier in ('high', 'low'):
    d = f'{ROOT}/public/textures/{tier}/{ID}'
    os.makedirs(d, exist_ok=True)
    half = (lambda i: i.resize((i.width // 2, i.height // 2), Image.LANCZOS)) if tier == 'low' else (lambda i: i)
    for name, im in tiles.items():
        half(im).save(f'{d}/{name}.webp', quality=86)
    for n in NAMES:  # source atlases, cropped
        half(A[n[:3].strip('_')]).save(f'{d}/atlas_{n}.webp', quality=82)
print(len(tiles), 'tiles,', len(NAMES), 'atlases per tier')
