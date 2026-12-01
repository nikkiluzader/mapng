#!/usr/bin/env python3
"""Lays a built texture pack out as it is served (worker/buildingTextures.js), ready to upload.

  python scripts/stage-building-texture-pack.py <build dir> <stage dir>

<build dir> is what scripts/build-building-texture-pack.py wrote (1k/, 2k/ with manifest.json). <stage dir> gets
files/<sha256> (each file once, under its content's hash: hard links, no second copy) and <quality>/manifest.json.
Every file is hashed again and checked against its manifest before it is staged. Upload the files first and the
manifests last, so a manifest never names a file that is not there yet:

  scripts/r2.sh copy <stage dir>/files r2:mapng-osm/building-textures/files --progress
  scripts/r2.sh copyto <stage dir>/1k/manifest.json r2:mapng-osm/building-textures/1k/manifest.json
  scripts/r2.sh copyto <stage dir>/2k/manifest.json r2:mapng-osm/building-textures/2k/manifest.json
"""
import hashlib, json, os, shutil, sys


def main():
    if len(sys.argv) != 3: sys.exit(__doc__)
    build, stage = sys.argv[1], sys.argv[2]
    os.makedirs(os.path.join(stage, 'files'), exist_ok=True)
    for q in ('1k', '2k'):
        mpath = os.path.join(build, q, 'manifest.json')
        if not os.path.exists(mpath): print(f'{q}: no manifest, left out'); continue
        m = json.load(open(mpath)); n = 0; total = 0
        for sid, s in m['sets'].items():
            for f in s['files']:
                src = os.path.join(build, q, f['name']); b = open(src, 'rb').read()
                if hashlib.sha256(b).hexdigest() != f['sha256'] or len(b) != f['size']: sys.exit(f'{q} {f["name"]}: does not match its manifest (rebuild that set)')
                dst = os.path.join(stage, 'files', f['sha256'])
                if not os.path.exists(dst):
                    try: os.link(src, dst)
                    except OSError: shutil.copyfile(src, dst)
                n += 1; total += len(b)
        os.makedirs(os.path.join(stage, q), exist_ok=True)
        json.dump(m, open(os.path.join(stage, q, 'manifest.json'), 'w'))
        print(f'{q}: version {m.get("version")}, {len(m["sets"])} sets, {n} files, {total / 1e6:.0f} MB')
    print(f'{len(os.listdir(os.path.join(stage, "files")))} distinct files staged in {stage}/files')


if __name__ == '__main__':
    main()
