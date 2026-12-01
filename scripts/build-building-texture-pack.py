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
Needs Pillow.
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
    manifest['version'] = today
    json.dump(manifest, open(manifest_path, 'w'), indent=1)
    total = sum(f['size'] for s in manifest['sets'].values() for f in s['files'])
    print(f'{len(manifest["sets"])} sets, {total / 1e6:.0f} MB in {out}')


if __name__ == '__main__':
    main()
