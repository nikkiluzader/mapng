#!/usr/bin/env python3
"""Builds MapNG's optional building texture pack (refs/output/buildings-plan.md, step 3).

  python scripts/build-building-texture-pack.py <out dir> [--only ID,ID] [--size 512]

For each set in SETS: downloads the 1K JPG archive from ambientCG (all of its assets are CC0 1.0:
https://docs.ambientcg.com/license/), and writes the maps BeamNG's materials read as PNG, named with the game's
texture cooker suffixes: <id>_b.color.png (base colour), <id>_nm.normal.png (OpenGL normal), <id>_r.data.png
(roughness), <id>_ao.data.png (ambient occlusion, where the set has one). Then manifest.json: the pack's version and,
per set, its kind, source page, licence, the day the licence was checked, the metres one repeat stands for, and each
file's size and SHA-256.

One request at a time, a pause between them (their server, their rate). The archives are deleted once read.
Then the patterns MapNG draws itself (GENERATED: lap siding, board and batten, asphalt shingles, standing-seam metal).
Needs Pillow and numpy.
"""
import hashlib, io, json, os, sys, time, urllib.request, zipfile, datetime
from PIL import Image

UA = 'mapng-texture-pack-builder/1.0'
LICENCE = 'CC0-1.0'
LICENCE_URL = 'https://docs.ambientcg.com/license/'
# id: (kind, family, metres per repeat, note). The metres are what one image shows (courses counted on the image
# times a real course: a brick course 75 mm, a slate 200 mm, a clay tile 300 mm), so the game draws them life size.
SETS = {
    # walls: brick
    'Bricks029': ('wall', 'brick', 1.3, 'red-orange brick'),
    'Bricks037': ('wall', 'brick', 1.5, 'old pale red brick'),
    'Bricks051': ('wall', 'brick', 1.1, 'clean red brick'),
    'Bricks053': ('wall', 'brick', 1.3, 'buff yellow brick'),
    'Bricks060': ('wall', 'brick', 1.3, 'whitewashed brick'),
    'Bricks097': ('wall', 'brick', 1.9, 'dark mixed red brick'),
    'Bricks042': ('wall', 'brick', 1.1, 'dark multi brick'),
    # walls: stone and render
    'Bricks089': ('wall', 'stone', 2.0, 'rubble stone'),
    'Bricks008': ('wall', 'stone', 2.0, 'dressed stone blocks'),
    'Plaster001': ('wall', 'stucco', 2.5, 'smooth pale render (takes a tint)'),
    'Plaster003': ('wall', 'stucco', 2.5, 'rough pale render (takes a tint)'),
    # walls: timber
    'WoodSiding009': ('wall', 'siding', 1.6, 'pale painted clapboard (takes a tint)'),
    'WoodSiding011': ('wall', 'shingle', 1.8, 'weathered wood shingles'),
    'WoodSiding013': ('wall', 'shingle', 1.8, 'weathered wood shingles, mossy'),
    'WoodSiding005': ('wall', 'timber', 1.8, 'dark red boards'),
    'WoodSiding007': ('wall', 'timber', 1.8, 'dark brown boards'),
    'CorrugatedSteel005': ('wall', 'metal', 2.0, 'pale sheet metal (takes a tint)'),
    'CorrugatedSteel009': ('roof', 'metal', 2.0, 'corrugated sheet'),
    # roofs
    'RoofingTiles003': ('roof', 'slate', 2.2, 'dark slate, square'),
    'RoofingTiles001': ('roof', 'slate', 1.6, 'dark slate, fish-scale'),
    'RoofingTiles015A': ('roof', 'slate', 2.4, 'purple-grey slate'),
    'RoofingTiles009': ('roof', 'slate', 2.0, 'black slate tiles'),
    'RoofingTiles010': ('roof', 'slate', 2.0, 'blue-grey slate tiles'),
    'RoofingTiles011A': ('roof', 'clay', 3.0, 'plain clay tiles, clean'),
    'RoofingTiles012B': ('roof', 'clay', 3.0, 'plain clay tiles, weathered'),
    'RoofingTiles014A': ('roof', 'clay', 3.0, 'clay tiles'),
    'RoofingTiles006': ('roof', 'clay', 2.4, 'large clay tiles'),
    'RoofingTiles007': ('roof', 'clay', 2.4, 'clay pantiles, mossy'),
    'RoofingTiles013A': ('roof', 'dark', 3.0, 'dark flat tiles'),
    'ThatchedRoof001A': ('roof', 'thatch', 3.0, 'thatch'),
    'ThatchedRoof002A': ('roof', 'thatch', 3.0, 'pale thatch'),
}
MAPS = [('Color', 'b.color', 'RGB'), ('NormalGL', 'nm.normal', 'RGB'), ('Roughness', 'r.data', 'L'), ('AmbientOcclusion', 'ao.data', 'L')]


# ── MapNG's own patterns ─────────────────────────────────────────────────────
# Simple, clean patterns no CC0 source has in a pale form: drawn here, so they are MapNG's own work (MIT, as the
# repository). Pale on purpose: a house's tint multiplies the texture, so one pale set gives every colour.
# Each returns (height 0..1, colour 0..1 grey, roughness 0..1) as float arrays of N x N, tileable.
def _noise(n, seed, scale=1.0):
    import numpy as np
    r = np.random.default_rng(seed)
    return r.random((n, n)) * scale


def _blur_wrap(a, k):
    import numpy as np
    for ax in (0, 1):
        acc = np.zeros_like(a)
        for d in range(-k, k + 1): acc += np.roll(a, d, axis=ax)
        a = acc / (2 * k + 1)
    return a


def gen_clapboard(n, seed):
    """Lap siding: 16 boards up the image (11 cm each at 1.76 m a repeat), each leaning out to its lower edge."""
    import numpy as np
    y = np.arange(n)[:, None] * np.ones((1, n)); boards = 16; t = (y * boards / n) % 1.0     # 0 at a board's top
    h = 0.25 + 0.6 * t                       # leans out toward the bottom
    shadow = np.clip(1 - t * 14, 0, 1)       # the dark line under the board above
    grain = _blur_wrap(_noise(n, seed), 1); grain = (np.roll(grain, 1, axis=1) + grain + np.roll(grain, -1, axis=1)) / 3
    col = 0.9 - 0.22 * shadow + 0.04 * (grain - 0.5)
    return h, col, 0.55 + 0.1 * grain


def gen_board_batten(n, seed):
    """Vertical boards 30 cm wide with 5 cm battens over the joints (6 boards across 1.8 m)."""
    import numpy as np
    x = np.ones((n, 1)) * np.arange(n)[None, :]; t = (x * 6 / n) % 1.0
    batten = (np.abs(t - 0.5) > 0.5 - 0.083).astype(float)
    edge = np.clip(1 - np.abs(np.abs(t - 0.5) - (0.5 - 0.083)) * 60, 0, 1)
    grain = _blur_wrap(_noise(n, seed), 1); grain = (np.roll(grain, 2, axis=0) + grain + np.roll(grain, -2, axis=0)) / 3
    col = 0.9 - 0.12 * edge + 0.04 * (grain - 0.5)
    return 0.3 + 0.5 * batten, col, 0.6 + 0.1 * grain


def gen_shingles(n, seed, architectural=False):
    """Asphalt shingles: 16 courses up 2.44 m (15 cm showing), tabs 30 cm wide and half a tab over course by course;
    architectural: laminated tabs of uneven width with a shadow band under each."""
    import numpy as np
    r = np.random.default_rng(seed); rows = 16; rh = n // rows
    h = np.zeros((n, n)); col = np.zeros((n, n))
    grit = _noise(n, seed + 1); fine = 0.5 * grit + 0.5 * _blur_wrap(_noise(n, seed + 2), 1)
    for k in range(rows):
        y0 = k * rh; y1 = (k + 1) * rh; yy = (np.arange(rh) / rh)[:, None]
        if architectural:
            cuts = [0]
            while cuts[-1] < n: cuts.append(cuts[-1] + int(r.integers(n // 14, n // 5)))
            cuts = [c for c in cuts if c < n] + [n]
        else:
            w = n // 8; off = (w // 2) * (k % 2); cuts = sorted({(off + i * w) % n for i in range(8)} | {0, n})
        for a, b in zip(cuts, cuts[1:]):
            tone = 0.62 + (r.random() - 0.5) * (0.16 if architectural else 0.07)
            lam = architectural and r.random() < 0.5
            col[y0:y1, a:b] = tone - (0.06 if lam else 0)
            h[y0:y1, a:b] = 0.35 + 0.45 * yy + (0.12 if lam else 0)     # thicker toward the exposed lower edge
            if b < n: col[y0:y1, max(a, b - 1):b] -= 0.18 if not architectural else 0.1; h[y0:y1, max(a, b - 1):b] = 0.2
        col[y0:y0 + max(1, rh // 10), :] -= 0.16      # the shadow under the course above
    col = col + 0.16 * (fine - 0.5)
    return h + 0.05 * grit, np.clip(col, 0, 1), 0.85 + 0.1 * grit


def gen_standing_seam(n, seed):
    """Standing-seam metal: a raised seam every 40 cm (4 across 1.6 m), flat pans between."""
    import numpy as np
    x = np.ones((n, 1)) * np.arange(n)[None, :]; t = (x * 4 / n) % 1.0
    seam = np.clip(1 - np.abs(t - 0.5) * 40, 0, 1)
    streak = _blur_wrap(_noise(n, seed), 2); streak = sum(np.roll(streak, d, axis=0) for d in range(-6, 7)) / 13
    col = 0.82 - 0.1 * seam * 0 + 0.05 * (streak - 0.5) - 0.12 * np.clip(1 - np.abs(np.abs(t - 0.5) - 0.03) * 60, 0, 1)
    return 0.3 + 0.7 * seam, col, 0.35 + 0.1 * streak


GENERATED = {
    'MapngClapboard': ('wall', 'siding', 1.76, 'pale lap siding (takes a tint)', lambda n: gen_clapboard(n, 11)),
    'MapngBoardBatten': ('wall', 'siding', 1.8, 'pale board and batten (takes a tint)', lambda n: gen_board_batten(n, 12)),
    'MapngShingle3Tab': ('roof', 'shingle', 2.44, 'asphalt shingles, three-tab, pale grey (takes a tint)', lambda n: gen_shingles(n, 13)),
    'MapngShingleArch': ('roof', 'shingle', 2.44, 'asphalt shingles, architectural, pale grey (takes a tint)', lambda n: gen_shingles(n, 14, True)),
    'MapngStandingSeam': ('roof', 'metal', 1.6, 'standing-seam metal, pale (takes a tint)', lambda n: gen_standing_seam(n, 15)),
}


def write_generated(out, manifest, size, today, only):
    import numpy as np
    for sid, (kind, family, metres, note, make) in GENERATED.items():
        if only and sid not in only: continue
        h, col, rough = make(size)
        # the normal from the height (OpenGL: green up the image, i.e. toward smaller row numbers)
        dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 2.2; dy = (np.roll(h, 1, axis=0) - np.roll(h, -1, axis=0)) * 2.2
        nz = 1 / np.sqrt(dx * dx + dy * dy + 1)
        normal = np.stack([(-dx * nz) * 0.5 + 0.5, (-dy * nz) * 0.5 + 0.5, nz * 0.5 + 0.5], axis=2)
        images = [('Color', 'b.color', Image.fromarray((np.clip(np.stack([col] * 3, axis=2), 0, 1) * 255).astype('uint8'), 'RGB')),
                  ('NormalGL', 'nm.normal', Image.fromarray((np.clip(normal, 0, 1) * 255).astype('uint8'), 'RGB')),
                  ('Roughness', 'r.data', Image.fromarray((np.clip(rough, 0, 1) * 255).astype('uint8'), 'L'))]
        files = []
        for src, suffix, im in images:
            name = f'{sid}_{suffix}.png'; buf = io.BytesIO(); im.save(buf, 'PNG', optimize=True); b = buf.getvalue()
            open(os.path.join(out, name), 'wb').write(b)
            files.append({'name': name, 'map': src, 'size': len(b), 'sha256': hashlib.sha256(b).hexdigest()})
        g = round(float(col.mean()), 3)
        manifest['sets'][sid] = {'kind': kind, 'family': family, 'note': note, 'metresPerRepeat': metres, 'meanColour': [g, g, g],
                                 'source': 'https://github.com/nikkiluzader/mapng/blob/main/scripts/build-building-texture-pack.py', 'author': 'MapNG (drawn by this script)',
                                 'licence': 'MIT', 'licenceUrl': 'https://github.com/nikkiluzader/mapng/blob/main/LICENSE', 'licenceChecked': today, 'files': files}
        print(f'{sid}: drawn, {sum(f["size"] for f in files) / 1e6:.2f} MB')


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args: sys.exit(__doc__)
    out = args[0]; os.makedirs(out, exist_ok=True)
    # (512 px: on a wall that repeats every 1 to 3 m that is 2 to 6 mm a pixel; at 1,024 a set is 2.6 to 4.3 MB of PNG and a
    # level using ten of them grows by 30 MB)
    only = None; size = 512
    for i, a in enumerate(sys.argv):
        if a == '--only': only = set(sys.argv[i + 1].split(','))
        if a == '--size': size = int(sys.argv[i + 1])
    today = datetime.date.today().isoformat()
    manifest_path = os.path.join(out, 'manifest.json')
    manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {'sets': {}}
    for sid, (kind, family, metres, note) in SETS.items():
        if only and sid not in only: continue
        if sid in manifest['sets'] and all(os.path.exists(os.path.join(out, f['name'])) for f in manifest['sets'][sid]['files']):
            print(f'{sid}: kept'); continue
        data = fetch(f'https://ambientcg.com/get?file={sid}_1K-JPG.zip')
        z = zipfile.ZipFile(io.BytesIO(data)); names = z.namelist(); files = []; mean = None
        for src, suffix, mode in MAPS:
            n = next((x for x in names if x.endswith(f'_{src}.jpg')), None)
            if not n:
                if src in ('Color', 'NormalGL'): raise SystemExit(f'{sid}: no {src} map in {names}')
                continue
            im = Image.open(io.BytesIO(z.read(n))).convert(mode)
            if im.size != (size, size): im = im.resize((size, size), Image.LANCZOS)
            if src == 'Color': mean = [round(v / 255, 3) for v in im.resize((1, 1), Image.BOX).getpixel((0, 0))]
            name = f'{sid}_{suffix}.png'; buf = io.BytesIO(); im.save(buf, 'PNG', optimize=True); b = buf.getvalue()
            open(os.path.join(out, name), 'wb').write(b)
            files.append({'name': name, 'map': src, 'size': len(b), 'sha256': hashlib.sha256(b).hexdigest()})
        manifest['sets'][sid] = {'kind': kind, 'family': family, 'note': note, 'metresPerRepeat': metres, 'meanColour': mean,
                                 'source': f'https://ambientcg.com/a/{sid}', 'author': 'ambientCG', 'licence': LICENCE, 'licenceUrl': LICENCE_URL, 'licenceChecked': today,
                                 'files': files}
        json.dump(manifest, open(manifest_path, 'w'), indent=1)
        print(f'{sid}: {len(files)} maps, {sum(f["size"] for f in files) / 1e6:.1f} MB (archive {len(data) / 1e6:.1f} MB)')
        time.sleep(1.5)
    write_generated(out, manifest, size, today, only)
    manifest['version'] = today
    json.dump(manifest, open(manifest_path, 'w'), indent=1)
    total = sum(f['size'] for s in manifest['sets'].values() for f in s['files'])
    print(f'{len(manifest["sets"])} sets, {total / 1e6:.0f} MB in {out}')


if __name__ == '__main__':
    main()
