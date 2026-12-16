# Top view of a Winter Wonderland export, read from the level zip: road decals by surface (snow, ice, ploughed bank,
# anything left bare), the frozen water's ice sheets, the strings of lights (eaves, parapets, trees), the props.
#   python plot_winter.py <level.zip> <out.png> [--box x0,y0,x1,y1] [--cam x,y,tx,ty,label ...] [--title text]
import sys, zipfile, json, re, argparse
import numpy as np
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection, PolyCollection
ap = argparse.ArgumentParser(); ap.add_argument('zip'); ap.add_argument('out'); ap.add_argument('--box'); ap.add_argument('--cam', action='append', default=[]); ap.add_argument('--title', default='')
a = ap.parse_args()
Z = zipfile.ZipFile(a.zip)
roads = {'snow': [], 'ice': [], 'bank': [], 'bare': []}; props = {}; widths = {'snow': [], 'ice': [], 'bank': [], 'bare': []}
BARE = re.compile(r'asphalt|concrete|bricks|paving|sett|cobble|dirt|gravel', re.I)
for n in Z.namelist():
    if not n.endswith('items.level.json'): continue
    for line in Z.read(n).decode().splitlines():
        if '"DecalRoad"' in line:
            o = json.loads(line); m = o.get('material', ''); nodes = o.get('nodes') or []
            if len(nodes) < 2: continue
            k = 'ice' if m == 'mapng_road_ice' else 'bank' if 'snow_bank' in m else 'snow' if 'snow' in m else 'bare' if BARE.search(m) else None
            if k: roads[k].append(np.array([[p[0], p[1]] for p in nodes])); widths[k].append(nodes[0][3] if len(nodes[0]) > 3 else 3)
        elif '"winter_' in line and '"TSStatic"' in line:
            o = json.loads(line); kind = o['name'].split('_')[1]
            if kind in ('tree', 'present', 'cane', 'snowman', 'santa'): props.setdefault(kind, []).append(o['position'][:2])
def quads(prefix):
    # (triangles, from the shape's index list: the exporter shares vertices)
    out = []
    for n in Z.namelist():
        if '/winter/' + prefix in n and n.endswith('.dae'):
            t = Z.read(n).decode('utf8', 'replace'); m = re.search(r'<float_array id="[^"]*position[^"]*"[^>]*>([^<]*)<', t); pi = re.search(r'<p>([^<]*)</p>', t)
            if not (m and pi): continue
            v = np.array(m.group(1).split(), float).reshape(-1, 3); idx = np.array(pi.group(1).split(), int)
            stride = len(set(re.findall(r'<input semantic="(\w+)" source="[^"]*" offset="(\d+)"', t[t.index('<triangles'):])) and {o for _, o in re.findall(r'<input semantic="(\w+)" source="[^"]*" offset="(\d+)"', t[t.index('<triangles'):])})
            tri = idx.reshape(-1, stride)[:, 0].reshape(-1, 3)
            out.append(v[tri])
    return np.concatenate(out) if out else np.zeros((0, 3, 3))
ice = quads('ice_'); lights = quads('lights_')
eaves = []
for n in Z.namelist():
    if '/buildings' in n and n.endswith('.dae') and False: pass
fig, ax = plt.subplots(figsize=(13, 13), dpi=110); ax.set_facecolor('#eef2f6')
if len(ice): ax.add_collection(PolyCollection(ice[:, :, :2], facecolor='#8fd0f0', edgecolor='none', label='frozen water (ice sheet)'))
COL = {'snow': '#b9c2cc', 'ice': '#1e88e5', 'bank': '#ffffff', 'bare': '#d32f2f'}
LAB = {'snow': 'road, path or corner under snow', 'ice': 'ice over the road (bridge deck, beside water)', 'bank': 'ploughed bank', 'bare': 'left bare (asphalt, paving, dirt)'}
for k in ['bank', 'snow', 'bare', 'ice']:
    if roads[k]: ax.add_collection(LineCollection(roads[k], colors=COL[k], linewidths=[max(0.6, w * 0.22) for w in widths[k]] if k != 'bank' else 0.8, alpha=0.95 if k != 'snow' else 0.9, label=f'{LAB[k]} ({len(roads[k])})', zorder={'snow': 2, 'bank': 1, 'bare': 3, 'ice': 4}[k]))
if len(lights):
    c = lights.mean(axis=1); ax.scatter(c[:, 0], c[:, 1], s=1.2, c='#ff9800', label=f'light strings on trees and parapets ({len(lights)} strips)', zorder=5)
MK = {'tree': ('^', '#2e7d32', 90, 'decorated tree'), 'present': ('s', '#8e24aa', 10, 'present'), 'cane': ('|', '#e91e63', 40, 'candy cane'), 'snowman': ('o', '#000000', 22, 'snowman'), 'santa': ('*', '#d50000', 160, 'Santa')}
for k, pts in props.items():
    p = np.array(pts); m, col, s, lab = MK[k]; ax.scatter(p[:, 0], p[:, 1], marker=m, c=col, s=s, label=f'{lab} ({len(p)})', zorder=6, edgecolors='white' if k in ('tree', 'santa') else None, linewidths=0.5)
for i, cam in enumerate(a.cam):
    x, y, tx, ty, *lab = cam.split(','); x, y, tx, ty = map(float, (x, y, tx, ty))
    ax.annotate('', xy=(tx, ty), xytext=(x, y), arrowprops=dict(arrowstyle='->', color='#6a1b9a', lw=2), zorder=8)
    ax.scatter([x], [y], marker='D', c='#6a1b9a', s=50, zorder=9); ax.text(x, y, f'  cam {lab[0] if lab else i + 1}', color='#6a1b9a', fontsize=10, weight='bold', zorder=9)
if a.box: x0, y0, x1, y1 = map(float, a.box.split(',')); ax.set_xlim(x0, x1); ax.set_ylim(y0, y1)
else: ax.autoscale()
ax.set_aspect('equal'); ax.grid(color='white', lw=0.6); ax.set_xlabel('x east (m)'); ax.set_ylabel('y north (m)')
ax.legend(loc='upper left', fontsize=9, framealpha=0.95); ax.set_title(a.title or a.zip.split('/')[-1])
fig.tight_layout(); fig.savefig(a.out); print('wrote', a.out, {k: len(v) for k, v in roads.items()}, 'ice quads', len(ice), 'light strips', len(lights), {k: len(v) for k, v in props.items()})
