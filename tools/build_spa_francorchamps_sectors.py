#!/usr/bin/env python3
"""Build public/tracks/spa_francorchamps/ (map.json + 32 sector files). Standard library only, runs in Colab.

Default input: centerline_tumftm.csv (TUMFTM racetrack-database, LGPL-3.0, local metres) with hand-keyed elevation,
so the output is flagged placeholder_loop.

Real GIS run (needs `pip install rasterio pyproj`):
    build_spa_francorchamps_sectors.py --centerline centerline.geojson --dem dem_wallonia_1m.tif
centerline.geojson is one closed LineString in lon/lat, drawn in driving direction, starting at the line.
"""
import argparse, json, math, os, random

ID = 'spa_francorchamps'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HERE = f'{ROOT}/data/{ID}/extracted_official_data'
LENGTH, SECTORS, STEP, CELL, SHOULDER = 7004.0, 32, 3.0, 14, 1.4

ap = argparse.ArgumentParser()
ap.add_argument('--centerline')
ap.add_argument('--dem')
args = ap.parse_args()
if args.dem and not args.centerline:
    ap.error('--dem needs a lon/lat --centerline')
random.seed(11)

# ---- centreline: [x east, z south, road width], plus lon/lat when given
lonlat = None
if args.centerline:
    gj = json.load(open(args.centerline))
    geom = next(f['geometry'] for f in gj['features'] if f['geometry']['type'] == 'LineString')
    lonlat = [c[:2] for c in geom['coordinates']]
    if lonlat[0] == lonlat[-1]:
        lonlat.pop()
    lo0, la0 = lonlat[0]
    k = 111320 * math.cos(math.radians(la0))
    raw = [[(lo - lo0) * k, -(la - la0) * 110940, 11.0] for lo, la in lonlat]
else:
    raw = []
    for line in open(f'{HERE}/centerline_tumftm.csv'):
        if line.startswith('#'):
            continue
        x, y, wr, wl = map(float, line.split(','))
        raw.append([x, -y, wr + wl, wr, wl])
    # shift the reference line to the middle of the road
    mid = []
    for i, p in enumerate(raw):
        a, b = raw[i - 1], raw[(i + 1) % len(raw)]
        tx, tz = b[0] - a[0], b[1] - a[1]
        l = math.hypot(tx, tz)
        off = (p[3] - p[4]) / 2
        mid.append([p[0] - tz / l * off, p[1] + tx / l * off, p[2]])
    raw = mid


def resample(pts):
    acc = [0.0]
    n = len(pts)
    for i in range(n):
        acc.append(acc[-1] + math.dist(pts[i][:2], pts[(i + 1) % n][:2]))
    total, count = acc[-1], int(LENGTH / STEP)
    out, j = [], 0
    for i in range(count):
        s = total * i / count
        while acc[j + 1] < s:
            j += 1
        t = (s - acc[j]) / max(1e-9, acc[j + 1] - acc[j])
        a, b = pts[j], pts[(j + 1) % n]
        out.append([a[c] + (b[c] - a[c]) * t for c in range(len(a))])
    return out, total


P, measured = resample(raw)
N = len(P)
scale = LENGTH / measured
P = [[x * scale, z * scale, w] for x, z, w in P]
cx, cz = sum(p[0] for p in P) / N, sum(p[1] for p in P) / N
offset = (cx, cz)
P = [[x - cx, z - cz, w] for x, z, w in P]
S = [LENGTH * i / N for i in range(N)]

# ---- elevation (metres above the lowest point, 364 m asl)
KEYS = [(0, 52), (300, 56), (430, 57), (700, 38), (930, 20), (1010, 23), (1130, 45), (1260, 60), (1600, 75), (2000, 90),
        (2330, 103), (2500, 100), (2750, 88), (3000, 74), (3300, 66), (3600, 52), (3900, 40), (4300, 32), (4650, 22),
        (4950, 4), (5150, 0), (5500, 12), (5900, 24), (6300, 38), (6750, 47), (7004, 52)]


def key_ele(s):
    for (a, ea), (b, eb) in zip(KEYS, KEYS[1:]):
        if a <= s <= b:
            t = (s - a) / (b - a)
            return ea + (eb - ea) * t


if args.dem:
    import rasterio
    from pyproj import Transformer
    ll, _ = resample([[lo, la] for lo, la in lonlat])
    with rasterio.open(args.dem) as ds:
        tr = Transformer.from_crs('EPSG:4326', ds.crs, always_xy=True)
        E = [float(v[0]) for v in ds.sample([tr.transform(lo, la) for lo, la in ll])]
    low = min(E)
    E = [e - low for e in E]
else:
    E = [key_ele(s) for s in S]
for _ in range(3):
    E = [sum(E[(i + d) % N] for d in range(-6, 7)) / 13 for i in range(N)]

W = [min(18.7, max(8.9, p[2])) for p in P]          # tarmac
D = [w + 2 * SHOULDER for w in W]                   # drivable: tarmac plus painted runoff, walls at the edge


def frame(s):
    i = int((s % LENGTH) / LENGTH * N) % N
    a, b = P[i - 1], P[(i + 1) % N]
    l = math.hypot(b[0] - a[0], b[1] - a[1])
    return i, (b[0] - a[0]) / l, (b[1] - a[1]) / l


buckets = {}
for i, p in enumerate(P):
    buckets.setdefault((int(p[0] // 60), int(p[1] // 60)), []).append(i)


def around(x, z, r):
    c = int(r // 60) + 1
    gx, gz = int(x // 60), int(z // 60)
    for a in range(gx - c, gx + c + 1):
        for b in range(gz - c, gz + c + 1):
            yield from buckets.get((a, b), ())


def clearance(x, z):
    """Distance to the nearest wall, negative on the drivable surface."""
    return min((math.hypot(P[i][0] - x, P[i][1] - z) - D[i] / 2 for i in around(x, z, 120)), default=999)


# ---- terrain
xs, zs = [p[0] for p in P], [p[1] for p in P]
x0, z0 = min(xs) - 420, min(zs) - 420
nx, nz = int((max(xs) + 420 - x0) / CELL) + 1, int((max(zs) + 420 - z0) / CELL) + 1
coarse = list(range(0, N, 12))
H = []
for j in range(nz):
    for i in range(nx):
        x, z = x0 + i * CELL, z0 + j * CELL
        num = den = 0.0
        near = 1e9
        for q in coarse:
            d2 = (P[q][0] - x) ** 2 + (P[q][1] - z) ** 2
            w = 1 / (d2 + 900) ** 2
            num += E[q] * w
            den += w
            near = min(near, d2)
        d = math.sqrt(near)
        h = num / den - 0.9
        h += max(0, min(1, (d - 50) / 220)) * (14 + 9 * math.sin(x / 190) * math.cos(z / 230) + 5 * math.sin((x + z) / 97))
        limit = [E[q] for q in around(x, z, 40) if math.hypot(P[q][0] - x, P[q][1] - z) < D[q] / 2 + CELL * 1.5]
        if limit:
            h = min(h, min(limit) - 0.9)
        H.append(h)


def ground(x, z):
    fx, fz = max(0, min(nx - 1.001, (x - x0) / CELL)), max(0, min(nz - 1.001, (z - z0) / CELL))
    i, j = int(fx), int(fz)
    u, v = fx - i, fz - j
    return (H[j * nx + i] * (1 - u) + H[j * nx + i + 1] * u) * (1 - v) + (H[(j + 1) * nx + i] * (1 - u) + H[(j + 1) * nx + i + 1] * u) * v


# ---- props
DIMS = json.load(open(f'{ROOT}/src/assets/manifests/{ID}.json'))['models']
props, taken, skipped = [], [], []


def footprint(name, x, z, yaw, sx=1.0, pad=0.0):
    lo, hi = DIMS[name]['min'], DIMS[name]['max']
    c, s = math.cos(yaw), math.sin(yaw)
    nu, nv = int((hi[0] - lo[0]) * sx / 3) + 1, int((hi[2] - lo[2]) / 3) + 1
    for a in range(nu + 1):
        for b in range(nv + 1):
            lx = (lo[0] + (hi[0] - lo[0]) * a / nu) * sx
            lz = lo[2] - pad + (hi[2] - lo[2] + 2 * pad) * b / nv
            yield x + lx * c + lz * s, z - lx * s + lz * c


def add(name, x, y, z, yaw, sx=1.0):
    props.append([name, round(x, 2), round(y, 2), round(z, 2), round(yaw, 3), round(sx, 3)])


def beside(name, s, side, gap=1.5, yaw_off=0.0, solid=True):
    """Place a model facing the track, pushed outwards until it is clear of every part of the circuit."""
    i, tx, tz = frame(s)
    rx, rz = -tz, tx
    yaw = math.atan2(-side * rx, -side * rz) + yaw_off
    back = DIMS[name]['max'][2]
    if abs(yaw_off) > 1:  # turned along the track
        back = DIMS[name]['max'][0]
    for extra in range(0, 46, 3):
        d = side * (D[i] / 2 + gap + extra + back)
        x, z = P[i][0] + rx * d, P[i][1] + rz * d
        pts = list(footprint(name, x, z, yaw))
        if any(clearance(px, pz) < 0.7 for px, pz in pts):
            continue
        if solid and any(math.hypot(px - qx, pz - qz) < 2 for px, pz in pts for qx, qz in taken):
            continue
        add(name, x, E[i], z, yaw)
        if solid:
            taken.extend(pts)
        return
    skipped.append(f'{name}@{s:.0f}')


def span(name, s, inner):
    i, tx, tz = frame(s)
    add(name, P[i][0], E[i], P[i][1], math.atan2(-tx, -tz), max(1.0, (D[i] + 3) / inner))


# overhead structures
span('start_finish_gantry', 14, 18.6)
for s in (560, 3450, 4380):
    span('sponsor_bridge_kemmel', s, 20)
span('timing_gantry_light', 5650, 17)
# pit complex (right of the main straight) and paddock
for k in range(5):
    beside('f1_pit_building_module', 6850 + k * 26, 1, 5)
    beside('pit_wall_canopy_12m', 6870 + k * 14, 1, 0.4, solid=False)
for k in range(4):
    beside('endurance_pit_module', 500 + k * 22, 1, 4)
for s in (6870, 6930, 6990):
    beside('paddock_hospitality_unit', s, 1, 24)
beside('uniroyal_style_timing_tower', 640, 1, 6)
# grandstands and landmarks
beside('gold1_main_grandstand', 40, -1, 5)
beside('gold1_main_grandstand', 6930, -1, 5)
beside('gold1_main_grandstand', 720, -1, 8)
beside('raidillon_grandstand', 1150, -1, 9)
beside('raidillon_chalet_landmark', 390, -1, 10)
beside('raidillon_chalet_landmark', 1320, 1, 9)
for s, side in ((2450, -1), (2520, -1), (4600, -1), (5080, 1), (5130, 1)):
    beside('ardennes_village_house', s, side, 22)
beside('access_tunnel_portal', 5750, 1, 14)
for s, side in ((880, 1), (1090, 1), (3950, -1), (4980, -1)):
    beside('shale_cliff_embankment_30m', s, side, 7)
# marshals, braking boards, billboards
for s in range(150, 7000, 520):
    beside('marshal_post_box', s, 1 if (s // 520) % 2 else -1, 2.2)
for apex, side in ((430, -1), (2340, -1), (3830, 1), (6760, -1)):
    for m, d in enumerate((150, 100, 50)):
        beside('braking_marker_board', apex - d - 20, side, 0.8, solid=False)
for s, side in ((230, 1), (1700, 1), (2100, -1), (2900, -1), (4100, 1), (5400, -1), (6100, 1), (6500, -1)):
    beside('fictional_billboard_8m', s, side, 2.5)
# permanent barrier hardware behind the walls at the heavy corners
for apex, side in ((430, -1), (2360, -1), (3010, -1), (6770, -1)):
    for k in range(-3, 4):
        beside('tire_wall_4m', apex + k * 4.4, side, 0.6, solid=False)
for apex, side in ((3850, 1), (4650, -1), (5900, 1)):
    for k in range(-3, 4):
        beside('tecpro_wall_6m', apex + k * 6.3, side, 0.6, solid=False)
for k in range(12):
    beside('armco_segment_10m', 1700 + k * 10.2, 1, 1.6, solid=False)
    beside('catch_fence_10m', 1700 + k * 10.2, 1, 2.2, solid=False)
# Eau Rouge stream culvert under the road, with a channel carved through the terrain
i, tx, tz = frame(975)
add('eau_rouge_culvert_bridge', P[i][0], E[i] - 6.2, P[i][1], math.atan2(-tz, tx))
for j in range(nz):
    for k in range(nx):
        dx, dz = x0 + k * CELL - P[i][0], z0 + j * CELL - P[i][1]
        across, along = -dx * tz + dz * tx, dx * tx + dz * tz
        if abs(along) < 16 and D[i] / 2 + 6 < abs(across) < 60:
            H[j * nx + k] = min(H[j * nx + k], E[i] - 6)

# hillside trees as models where they are seen up close
for _ in range(260):
    s, side = random.uniform(0, LENGTH), random.choice((-1, 1))
    beside(random.choice(('ardennes_spruce_card', 'ardennes_spruce_card', 'ardennes_deciduous_card')), s, side, random.uniform(5, 11))
for _ in range(200):
    beside('fern_shrub_cluster', random.uniform(1200, 6400), random.choice((-1, 1)), random.uniform(1.5, 4), solid=False)

# ---- forest: [x, z, kind 0 spruce / 1 birch, scale]
cells = {}
for x, z in taken:
    cells.setdefault((int(x // 10), int(z // 10)), True)
trees = []
for s0 in range(0, int(LENGTH), 9):
    open_area = s0 > 6500 or s0 < 800
    for side in (-1, 1):
        for _ in range(2 if open_area else 8):
            i, tx, tz = frame(s0 + random.uniform(0, 9))
            d = side * (D[i] / 2 + (45 if open_area else 10) + random.random() ** 1.4 * 110)
            x, z = P[i][0] - tz * d, P[i][1] + tx * d
            gx, gz = int(x // 10), int(z // 10)
            if clearance(x, z) < 7 or any((gx + a, gz + b) in cells for a in (-1, 0, 1) for b in (-1, 0, 1)):
                continue
            kind = 1 if (930 > s0 or 4800 < s0 < 5600) and random.random() < 0.6 else int(random.random() < 0.12)
            trees.append([round(x, 1), round(z, 1), kind, round(random.uniform(0.75, 1.3), 2)])

# ---- output
NAMES = [(0, 'Start / Finish Straight'), (330, 'La Source'), (600, 'Endurance Pits'), (900, 'Eau Rouge'), (1060, 'Raidillon'),
         (1350, 'Kemmel Straight'), (2270, 'Les Combes'), (2620, 'Malmedy'), (2900, 'Bruxelles'), (3250, "Speaker's Corner"),
         (3680, 'Pouhon'), (4420, 'Fagnes'), (4850, 'Stavelot'), (5300, 'Paul Frère'), (5850, 'Blanchimont'), (6600, 'Bus Stop')]
out = f'{ROOT}/public/tracks/{ID}'
os.makedirs(f'{out}/sectors', exist_ok=True)


def dump(obj, name):
    with open(f'{out}/{name}', 'w') as f:
        json.dump(obj, f, separators=(',', ':'), ensure_ascii=False)


sector_of = lambda i: min(SECTORS - 1, i * SECTORS // N)
secs = [{'track': [], 'trees': [], 'props': []} for _ in range(SECTORS)]
for i, p in enumerate(P):
    secs[sector_of(i)]['track'].append([round(p[0], 2), round(E[i], 2), round(p[1], 2), round(D[i], 2), round(W[i], 2)])


def home(x, z):
    return sector_of(min(range(N), key=lambda i: (P[i][0] - x) ** 2 + (P[i][1] - z) ** 2))


for t in trees:
    secs[home(t[0], t[1])]['trees'].extend(t)
for p in props:
    secs[home(p[1], p[3])]['props'].append(p)
for k, sec in enumerate(secs):
    half = max(t[3] for t in sec['track']) / 2
    sec['bounds'] = {'leftMax': round(half, 2), 'rightMax': round(half, 2)}
    dump(sec, f'sectors/sector_{k:02d}.json')
dump({
    'id': ID, 'name': 'Spa-Francorchamps', 'city': 'Stavelot', 'lengthM': LENGTH, 'sectors': SECTORS,
    'placeholder_loop': not (args.dem and args.centerline),
    'sources': {'centerline': args.centerline or 'TUMFTM racetrack-database Spa.csv (LGPL-3.0)',
                'elevation': args.dem or 'hand-keyed approximation, not survey data'},
    'tunnelZones': [],
    'sections': [[min(N - 1, int(s / LENGTH * N)), n] for s, n in NAMES],
    'terrain': {'x0': round(x0, 1), 'z0': round(z0, 1), 'cell': CELL, 'nx': nx, 'nz': nz, 'h': [round(h, 1) for h in H]},
}, 'map.json')
grade = max((E[(i + 10) % N] - E[i]) / (10 * LENGTH / N) for i in range(N))
print(f'N={N} sectors={SECTORS} sector_m={LENGTH/SECTORS:.0f} rise={max(E)-min(E):.1f} max_grade={grade*100:.1f}% '
      f'measured={measured:.0f} trees={len(trees)} props={len(props)} models_used={len({p[0] for p in props})}/{len(DIMS)} skipped={skipped[:8]} ({len(skipped)})')
