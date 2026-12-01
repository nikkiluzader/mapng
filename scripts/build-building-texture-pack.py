#!/usr/bin/env python3
"""Builds MapNG's optional building texture pack (refs/output/buildings-plan.md, step 3).

  python scripts/build-building-texture-pack.py <out dir> --texconv <folder holding texconv.exe> [--quality 1k,2k] [--only ID,ID] [--redo ID,ID]

Writes <out>/<quality>/ for each quality: the pack's textures cooked to DDS the way BeamNG's own are (read from the
game's archives: base colour BC7 sRGB, normal BC5, roughness and ambient occlusion BC4 at half the colour's size, full
mip chains), named as the game's texture cooker names them (<id>_b.color.dds, <id>_nm.normal.dds, <id>_r.data.dds,
<id>_ao.data.dds: a material names the .png and the game takes the .dds beside it), and manifest.json: the pack's
version and quality and, per set, its kind, source page, licence, the day the licence was checked, the metres one
repeat stands for, its mean colour, and each file's size and SHA-256.

1k: colour and normal 1,024 px (BeamNG's own tiling wall textures are 512 and 1,024 px, a few 2,048); 2k: 2,048 px.

The sets in SETS come from ambientCG, whose assets are all CC0 1.0 (https://docs.ambientcg.com/license/): each set's
2K JPG archive is downloaded once (kept in <out>/_src), one request at a time with a pause between (their server,
their rate). GENERATED are patterns MapNG draws itself (lap siding, board and batten, asphalt shingles, standing-seam
metal).

Cooking is done by Microsoft's texconv (DirectXTex, MIT: https://github.com/microsoft/DirectXTex/releases), a Windows
program: --texconv names a folder on a Windows drive that holds texconv.exe (from WSL, under /mnt/c); it is also the
work folder. Needs Pillow and numpy.
"""
import hashlib, io, json, os, subprocess, sys, time, urllib.request, zipfile, datetime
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
    'Bricks089': ('wall', 'stone', 3.2, 'rubble stone'),
    'Bricks008': ('wall', 'stone', 3.2, 'dressed stone blocks'),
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
    # ── added 2026-11-30 (the user: "more would be even better ... more variety"). Metres None: counted from the
    # picture (courses_of below: the rows of bricks, boards or tiles times a real row's height).
    'Bricks005': ('wall', 'brick', None, 'red brick'),
    'Bricks009': ('wall', 'brick', None, 'fine red brick'),
    'Bricks012': ('wall', 'brick', None, 'red brick, dark foot'),
    'Bricks017': ('wall', 'brick', None, 'pale red brick'),
    'Bricks020': ('wall', 'brick', None, 'purple-red brick'),
    'Bricks025': ('wall', 'brick', None, 'clean orange brick'),
    'Bricks030': ('wall', 'brick', None, 'pale mixed brick'),
    'Bricks031': ('wall', 'brick', None, 'red multi brick'),
    'Bricks033': ('wall', 'brick', None, 'grey brick'),
    'Bricks052': ('wall', 'brick', None, 'salmon brick'),
    'Bricks054': ('wall', 'brick', None, 'brown mixed brick'),
    'Bricks057': ('wall', 'brick', None, 'brown brick'),
    'Bricks059': ('wall', 'brick', None, 'red brick, white joints'),
    'Bricks061': ('wall', 'brick', None, 'grey painted brick'),
    'Bricks073A': ('wall', 'brick', None, 'rustic red brick'),
    'Bricks074': ('wall', 'brick', None, 'fine red brick, patched'),
    'Bricks077': ('wall', 'brick', None, 'pink-red brick'),
    'Bricks085': ('wall', 'brick', None, 'red brick, pale joints'),
    'Bricks086': ('wall', 'brick', None, 'orange-red brick'),
    'Bricks092': ('wall', 'brick', None, 'orange brick'),
    'Bricks093': ('wall', 'brick', None, 'cream brick'),
    'Bricks101': ('wall', 'brick', None, 'red-orange brick, clean'),
    'Bricks104': ('wall', 'brick', None, 'red brick, wide white joints'),
    'Bricks105': ('wall', 'brick', None, 'buff brick'),
    'Bricks075A': ('wall', 'stone', 3.2, 'random rubble, pale'),
    'Bricks076A': ('wall', 'stone', 3.2, 'coursed rough stone'),
    'Bricks083': ('wall', 'stone', 3.2, 'thin-bedded limestone'),
    'Bricks084': ('wall', 'stone', 3.2, 'pale coursed stone'),
    'Bricks091': ('wall', 'stone', 3.2, 'sandstone blocks'),
    'Bricks108A': ('wall', 'stone', 3.2, 'grey dressed blocks'),
    'Bricks109A': ('wall', 'stone', 3.2, 'coursed sandstone'),
    'Plaster002': ('wall', 'stucco', 2.5, 'smooth pale render (takes a tint)'),
    'Plaster004': ('wall', 'stucco', 2.5, 'trowelled pale render (takes a tint)'),
    'Plaster005': ('wall', 'stucco', 2.5, 'pale render, marked (takes a tint)'),
    'Plaster006': ('wall', 'stucco', 2.5, 'pale render, worn (takes a tint)'),
    'PaintedPlaster017': ('wall', 'stucco', 2.5, 'white roughcast (takes a tint)'),
    'PaintedBricks004': ('wall', 'brick', None, 'white painted brick (takes a tint)'),
    'WoodSiding001': ('wall', 'timber', None, 'dark brown boards'),
    'WoodSiding002': ('wall', 'timber', None, 'red-brown boards'),
    'WoodSiding003': ('wall', 'timber', None, 'olive-brown boards'),
    'WoodSiding004': ('wall', 'timber', None, 'brown boards'),
    'WoodSiding006': ('wall', 'timber', None, 'brown log boards'),
    'WoodSiding008': ('wall', 'timber', None, 'dark boards'),
    'WoodSiding010': ('wall', 'shingle', 1.8, 'weathered wood shingles, grey'),
    'WoodSiding012': ('wall', 'shingle', 1.8, 'weathered wood shingles, dark'),
    'RoofingTiles002': ('roof', 'slate', 2.0, 'grey slate, fish-scale'),
    'RoofingTiles004': ('roof', 'slate', 2.0, 'grey slate, small'),
    'RoofingTiles005': ('roof', 'slate', 2.0, 'grey-green slate'),
    'RoofingTiles015B': ('roof', 'slate', 2.4, 'purple-grey slate, weathered'),
    'RoofingTiles013B': ('roof', 'dark', 3.0, 'dark flat tiles, weathered'),
    'RoofingTiles008': ('roof', 'clay', 2.4, 'dark clay pantiles'),
    'RoofingTiles011B': ('roof', 'clay', 3.0, 'plain clay tiles, weathered'),
    'RoofingTiles012A': ('roof', 'clay', 3.0, 'plain clay tiles, clean orange'),
    'RoofingTiles014B': ('roof', 'clay', 3.0, 'clay tiles, weathered'),
    'CorrugatedSteel002': ('roof', 'metal', 2.0, 'red corrugated sheet'),
    'CorrugatedSteel004': ('roof', 'metal', 2.0, 'pale corrugated sheet (takes a tint)'),
    'ThatchedRoof001B': ('roof', 'thatch', 3.0, 'dark thatch'),
    'ThatchedRoof002B': ('roof', 'thatch', 3.0, 'mossy thatch'),
    # ── ground (added 2026-12-01: the user wants MapNG's own look on squares, paved streets and walks too). The
    # family is the paving it stands for (services/plazas.js SETS, beamngRoadStyles.js PAVING_MATERIALS). The metres
    # are the usual size of these scans, to be checked in game set by set.
    'PavingStones008': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones022': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones026': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones030': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones044': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones052': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones056': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones085': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones092': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones114': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones118': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones124': ('ground', 'bricks', 2.0, 'brick paving'),
    'PavingStones001': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones004': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones006': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones014': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones015': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones017': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones024': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones029': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones037': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones071': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones075': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones078': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones098': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones107': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones109': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones128': ('ground', 'pavers', 2.0, 'concrete pavers'),
    'PavingStones009': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones010': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones033': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones034': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones041': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones046': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones047': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones050': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones057': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones070': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones116': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones119': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones143': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones151': ('ground', 'sett', 2.0, 'stone setts'),
    'PavingStones005': ('ground', 'cobble', 2.0, 'rounded cobbles'),
    'PavingStones016': ('ground', 'cobble', 2.0, 'rounded cobbles'),
    'PavingStones018': ('ground', 'cobble', 2.0, 'rounded cobbles'),
    'PavingStones055': ('ground', 'cobble', 2.0, 'rounded cobbles'),
    'PavingStones115A': ('ground', 'cobble', 2.0, 'rounded cobbles'),
    'PavingStones134': ('ground', 'cobble', 2.0, 'rounded cobbles'),
    'PavingStones142': ('ground', 'cobble', 2.0, 'rounded cobbles'),
    'PavingStones002': ('ground', 'flagstone', 3.0, 'stone flags'),
    'PavingStones038': ('ground', 'flagstone', 3.0, 'stone flags'),
    'PavingStones054': ('ground', 'flagstone', 3.0, 'stone flags'),
    'PavingStones069': ('ground', 'flagstone', 3.0, 'stone flags'),
    'PavingStones105': ('ground', 'flagstone', 3.0, 'stone flags'),
    'PavingStones125A': ('ground', 'flagstone', 3.0, 'stone flags'),
    'PavingStones126A': ('ground', 'flagstone', 3.0, 'stone flags'),
    'PavingStones132': ('ground', 'flagstone', 3.0, 'stone flags'),
    'PavingStones145': ('ground', 'flagstone', 3.0, 'stone flags'),
}
# How often a set is taken among its family's (1 where not named): MapNG's own pale patterns carry most houses, the
# odd ones are rare.
WEIGHT = {'Bricks083': 0.25, 'Bricks084': 0.25, 'Bricks091': 0.5, 'MapngClapboard': 8, 'MapngBoardBatten': 2, 'MapngShingle3Tab': 5, 'MapngShingleArch': 5, 'MapngStandingSeam': 4, 'RoofingTiles001': 0,
          'RoofingTiles002': 0.4, 'RoofingTiles015A': 0.5, 'RoofingTiles015B': 0.5, 'RoofingTiles009': 0.6, 'RoofingTiles010': 0.6, 'Bricks061': 0.4, 'Bricks033': 0.5, 'Bricks104': 0.5,
          'ThatchedRoof001B': 0.5, 'ThatchedRoof002B': 0.3}
# A real row's height by family, for sets whose metres are counted from the picture.
ROW_M = {'brick': 0.075, 'timber': 0.14, 'siding': 0.14}


def courses_of(colour):
    """The rows (of bricks, boards) up a tileable picture: the period of its horizontal joints, from the
    autocorrelation of each row's vertical-edge strength. Returns a whole number of rows."""
    import numpy as np
    g = np.asarray(colour.convert('L').resize((512, 512), Image.LANCZOS), dtype=float)
    prof = np.abs(np.roll(g, -1, axis=0) - g).mean(axis=1); prof = prof - prof.mean()
    ac = np.fft.irfft(np.abs(np.fft.rfft(prof)) ** 2); ac = ac / ac[0]
    lo, hi = 8, 128                                       # between 4 and 64 rows
    # the shortest period that is a clear peak (a bond's pattern repeats every second row too: the tallest peak may
    # be twice the row)
    seg = ac[lo:hi]; top = seg.max()
    peaks = [i for i in range(1, len(seg) - 1) if seg[i] >= seg[i - 1] and seg[i] >= seg[i + 1] and seg[i] >= 0.55 * top]
    k = lo + (peaks[0] if peaks else int(np.argmax(seg)))
    return max(1, round(512 / k))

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
            # (tabs near one tone: at 0.16 a roof read as camouflage from across the street, in game 2026-11-30)
            tone = 0.62 + (r.random() - 0.5) * (0.06 if architectural else 0.07)
            lam = architectural and r.random() < 0.5
            col[y0:y1, a:b] = tone - (0.025 if lam else 0)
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


# ── MapNG's window sheet ─────────────────────────────────────────────────────────────────────────────────────────
# Every house window used to be one cut-out of one game texture (the user, 2026-11-30: "almost every single window on
# every single building looks almost exactly the same"). One sheet of 4 x 4 cells: the top two rows are the styles by
# day, the bottom two the same styles lit from inside (the emissive map glows only there). A cell is one whole window
# with its frame, stretched over the window's quad; the last style is a louvred shutter, pale, to take a tint.
# (2026-12-01: four more for larger buildings and churches: a three-light and a wide two-light apartment window, a
# pointed lancet in a dressed stone surround, a round window in a stone panel)
WINDOW_STYLES = ['sash1', 'sash2', 'sash6', 'casement', 'picture', 'transom', 'cottage', 'louvre', 'apt3', 'apt2', 'lancet', 'rose']
WINDOW_GRID = (4, 6)


def gen_windows(n):
    """The window sheet at n x n: {'Color', 'NormalGL', 'Roughness', 'Emissive'} as PIL images."""
    import numpy as np
    from PIL import ImageDraw, ImageFilter
    S = 2; N = n * S; c = N // 4; ch = N // WINDOW_GRID[1]   # drawn at twice the size, then reduced; a cell is c wide, ch high
    col = Image.new('RGB', (N, N), (236, 234, 228)); hgt = Image.new('L', (N, N), 255); rough = Image.new('L', (N, N), 150); emi = Image.new('RGB', (N, N), (0, 0, 0))
    dc, dh, dr, de = ImageDraw.Draw(col), ImageDraw.Draw(hgt), ImageDraw.Draw(rough), ImageDraw.Draw(emi)
    rng = np.random.default_rng(31)
    FRAME = (238, 236, 230); SHADOW = (150, 150, 148)

    def glass(x0, y0, x1, y1, lit, curtain):
        if x1 - x0 < 2 or y1 - y0 < 2: return
        g = Image.new('RGB', (x1 - x0, y1 - y0)); gd = ImageDraw.Draw(g); H = y1 - y0
        glow = Image.new('RGB', (x1 - x0, y1 - y0)); gl = ImageDraw.Draw(glow)
        for yy in range(H):
            t = yy / max(1, H - 1)
            # by day: the sky's blue-grey up the pane, darker toward the sill (the room behind); lit: warm, brighter low
            # by day: the sky's blue-grey up the pane, darker toward the sill (the room behind); the glow, for the
            # emissive map alone: warm, brighter low (a lit window's own colour is the day's: at noon it is no lamp)
            gd.line([(0, yy), (x1 - x0, yy)], fill=(int(96 - 44 * t), int(118 - 52 * t), int(140 - 58 * t)))
            if lit: gl.line([(0, yy), (x1 - x0, yy)], fill=(int(255 - 20 * t), int(214 - 30 * t), int(150 - 40 * t)))
        if curtain:                                    # a drawn curtain down one or both sides, or a blind's upper part
            W = x1 - x0; cw = int(W * 0.24); tone = (232, 226, 212); warm = (255, 236, 196)
            boxes = [[0, 0, W, int(H * 0.42)]] if curtain == 'blind' else [[0, 0, cw, H]] + ([[W - cw, 0, W, H]] if curtain == 'both' else [])
            for bx in boxes:
                gd.rectangle(bx, fill=tone)
                if lit: gl.rectangle(bx, fill=warm)
        col.paste(g, (x0, y0)); dh.rectangle([x0, y0, x1 - 1, y1 - 1], fill=70); dr.rectangle([x0, y0, x1 - 1, y1 - 1], fill=30)
        if lit: emi.paste(glow, (x0, y0))
        dc.line([(x0, y0), (x1, y0)], fill=SHADOW, width=max(2, c // 90)); dc.line([(x0, y0), (x0, y1)], fill=SHADOW, width=max(2, c // 110))   # the frame's shadow on the glass

    def bars(x0, y0, x1, y1, nx, ny, w):
        for i in range(1, nx):
            x = x0 + (x1 - x0) * i // nx; dc.rectangle([x - w // 2, y0, x + w // 2, y1], fill=FRAME); dh.rectangle([x - w // 2, y0, x + w // 2, y1], fill=200); dr.rectangle([x - w // 2, y0, x + w // 2, y1], fill=150); de.rectangle([x - w // 2, y0, x + w // 2, y1], fill=(0, 0, 0))
        for j in range(1, ny):
            y = y0 + (y1 - y0) * j // ny; dc.rectangle([x0, y - w // 2, x1, y + w // 2], fill=FRAME); dh.rectangle([x0, y - w // 2, x1, y + w // 2], fill=200); dr.rectangle([x0, y - w // 2, x1, y + w // 2], fill=150); de.rectangle([x0, y - w // 2, x1, y + w // 2], fill=(0, 0, 0))

    STONE = (196, 190, 176)

    def stone_window(cx, cy, style, lit):
        """A church window in dressed stone: the cell is the stone surround, the glass a pointed arch or a circle with
        its tracery; leaded glass, dark by day with a little colour, glowing in colours when lit."""
        import math
        dc.rectangle([cx, cy, cx + c, cy + ch], fill=STONE); dh.rectangle([cx, cy, cx + c, cy + ch], fill=230); dr.rectangle([cx, cy, cx + c, cy + ch], fill=190)
        m = int(c * 0.14); gx0, gx1 = cx + m, cx + c - m; w = gx1 - gx0
        if style == 'lancet':
            spring = cy + int(ch * 0.36); foot = cy + ch - int(ch * 0.07); top = cy + int(ch * 0.05)
            pts = [(gx0, foot), (gx0, spring)] + [(gx0 + w * (0.5 - 0.5 * math.cos(a)), spring - (spring - top) * math.sin(a) ** 0.8) for a in [math.pi * i / 24 for i in range(1, 24)]] + [(gx1, spring), (gx1, foot)]
        else:
            r = min(w, ch - 2 * int(ch * 0.1)) / 2; mx = cx + c / 2; my = cy + ch / 2
            pts = [(mx + r * math.cos(2 * math.pi * i / 48), my + r * math.sin(2 * math.pi * i / 48)) for i in range(48)]
        mask = Image.new('L', (N, N), 0); ImageDraw.Draw(mask).polygon(pts, fill=255)
        box = (cx, cy, cx + c, cy + ch); mk = mask.crop(box)
        pane = Image.new('RGB', (c, ch)); pd = ImageDraw.Draw(pane); glow = Image.new('RGB', (c, ch)); gw = ImageDraw.Draw(glow)
        tints = [(70, 84, 120), (96, 70, 78), (64, 92, 84), (104, 92, 62)]; warm = [(255, 196, 96), (236, 120, 96), (150, 200, 150), (255, 226, 150)]
        cols = 4; rws = 9
        for iy in range(rws):
            for ix in range(cols):
                q = int(rng.integers(0, 4)); bx = [ix * c // cols, iy * ch // rws, (ix + 1) * c // cols, (iy + 1) * ch // rws]
                pd.rectangle(bx, fill=tints[q]); gw.rectangle(bx, fill=warm[q])
        lead = max(2, c // 110)
        for ix in range(1, cols): pd.line([(ix * c // cols, 0), (ix * c // cols, ch)], fill=(30, 30, 34), width=lead); gw.line([(ix * c // cols, 0), (ix * c // cols, ch)], fill=(0, 0, 0), width=lead)
        for iy in range(1, rws): pd.line([(0, iy * ch // rws), (c, iy * ch // rws)], fill=(30, 30, 34), width=lead); gw.line([(0, iy * ch // rws), (c, iy * ch // rws)], fill=(0, 0, 0), width=lead)
        col.paste(pane, (cx, cy), mk); hgt.paste(Image.new('L', (c, ch), 70), (cx, cy), mk); rough.paste(Image.new('L', (c, ch), 40), (cx, cy), mk)
        if lit: emi.paste(glow, (cx, cy), mk)
        # the stone mullion up the middle (a lancet) or the spokes (a rose), and the moulding round the opening
        mw = max(4, c // 40)
        if style == 'lancet': dc.line([(cx + c // 2, cy + int(ch * 0.2)), (cx + c // 2, cy + ch - int(ch * 0.07))], fill=STONE, width=mw); de.line([(cx + c // 2, cy + int(ch * 0.2)), (cx + c // 2, cy + ch - int(ch * 0.07))], fill=(0, 0, 0), width=mw)
        else:
            for i in range(4):
                a = math.pi * i / 4; ex, ey = r * math.cos(a), r * math.sin(a)
                dc.line([(mx - ex, my - ey), (mx + ex, my + ey)], fill=STONE, width=mw); de.line([(mx - ex, my - ey), (mx + ex, my + ey)], fill=(0, 0, 0), width=mw)
        dc.line(pts + [pts[0]], fill=(150, 146, 136), width=max(3, c // 60)); de.line(pts + [pts[0]], fill=(0, 0, 0), width=max(3, c // 60))

    for k, style in enumerate(WINDOW_STYLES):
        for lit in (False, True):
            cx = (k % 4) * c; cy = (k // 4 + (WINDOW_GRID[1] // 2 if lit else 0)) * ch
            f = int(c * 0.085); fy = int(ch * 0.085); x0, y0, x1, y1 = cx + f, cy + fy, cx + c - f, cy + ch - int(fy * 1.5)     # the frame, a deeper sill
            if style in ('lancet', 'rose'):
                stone_window(cx, cy, style, lit); continue
            dc.rectangle([cx, cy + ch - int(fy * 0.55), cx + c, cy + ch], fill=(200, 198, 192))         # the sill's shadowed lip
            curtain = ([None, 'left', 'both', 'blind', None, 'both', 'left', None, 'blind', 'left', None, None] if not lit else [None, 'both', None, 'blind', 'both', None, 'left', None, None, 'both', None, None])[k]
            thin = max(3, c // 60); mid = max(5, c // 26)
            if style == 'louvre':
                dc.rectangle([cx, cy, cx + c, cy + ch], fill=(226, 226, 226)); dh.rectangle([cx, cy, cx + c, cy + ch], fill=150); dr.rectangle([cx, cy, cx + c, cy + ch], fill=170)
                fr = int(ch * 0.09); nl = 22
                for j in range(nl):
                    ya = cy + fr + (ch - 2 * fr) * j // nl; yb = cy + fr + (ch - 2 * fr) * (j + 1) // nl
                    dc.rectangle([cx + fr, ya, cx + c - fr, yb], fill=(214, 214, 214)); dc.rectangle([cx + fr, yb - max(2, (yb - ya) // 3), cx + c - fr, yb], fill=(140, 140, 140))
                    for yy in range(ya, yb): dh.line([(cx + fr, yy), (cx + c - fr, yy)], fill=int(90 + 130 * (yy - ya) / max(1, yb - ya)))
                mr = cy + ch // 2; dc.rectangle([cx + fr, mr - fr // 2, cx + c - fr, mr + fr // 2], fill=(226, 226, 226)); dh.rectangle([cx + fr, mr - fr // 2, cx + c - fr, mr + fr // 2], fill=150)
                continue
            if style in ('sash1', 'sash2', 'sash6'):
                ym = (y0 + y1) // 2
                glass(x0, y0, x1, ym - mid // 2, lit, curtain if curtain == 'blind' else None); glass(x0, ym + mid // 2, x1, y1, lit, curtain if curtain != 'blind' else None)
                dc.rectangle([x0, ym - mid // 2, x1, ym + mid // 2], fill=FRAME)                    # the meeting rail
                nx = {'sash1': 1, 'sash2': 2, 'sash6': 3}[style]; ny = 2 if style == 'sash6' else 1
                bars(x0, y0, x1, ym - mid // 2, nx, ny, thin); bars(x0, ym + mid // 2, x1, y1, nx, ny, thin)
            elif style == 'casement':
                glass(x0, y0, x1, y1, lit, curtain); bars(x0, y0, x1, y1, 2, 1, mid)
            elif style == 'picture':
                glass(x0, y0, x1, y1, lit, curtain)
            elif style == 'transom':
                yt = y0 + (y1 - y0) * 28 // 100
                glass(x0, y0, x1, yt - mid // 2, lit, None); glass(x0, yt + mid // 2, x1, y1, lit, curtain)
                dc.rectangle([x0, yt - mid // 2, x1, yt + mid // 2], fill=FRAME); bars(x0, yt + mid // 2, x1, y1, 2, 1, mid); bars(x0, y0, x1, yt - mid // 2, 2, 1, thin)
            elif style == 'cottage':
                glass(x0, y0, x1, y1, lit, curtain); bars(x0, y0, x1, y1, 2, 2, mid)
            elif style == 'apt3':
                glass(x0, y0, x1, y1, lit, curtain); bars(x0, y0, x1, y1, 3, 1, mid)
            elif style == 'apt2':
                glass(x0, y0, x1, y1, lit, curtain); bars(x0, y0, x1, y1, 2, 1, mid); bars(x0, y0, x1, y0 + (y1 - y0) // 4, 1, 1, thin)
                yt = y0 + (y1 - y0) // 4; dc.rectangle([x0, yt - thin, x1, yt + thin], fill=FRAME); de.rectangle([x0, yt - thin, x1, yt + thin], fill=(0, 0, 0))
    out = {}
    red = lambda im: im.resize((n, n), Image.LANCZOS)
    col = red(col); h = np.asarray(red(hgt.filter(ImageFilter.GaussianBlur(S * 1.2))), dtype=float) / 255
    k = 3.0 * n / 512
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * k; dy = (np.roll(h, 1, axis=0) - np.roll(h, -1, axis=0)) * k
    nz = 1 / np.sqrt(dx * dx + dy * dy + 1)
    normal = np.stack([(-dx * nz) * 0.5 + 0.5, (-dy * nz) * 0.5 + 0.5, nz * 0.5 + 0.5], axis=2)
    out['Color'] = col; out['NormalGL'] = Image.fromarray((np.clip(normal, 0, 1) * 255).astype('uint8'), 'RGB')
    out['Roughness'] = red(rough); out['Emissive'] = red(emi)
    return out


GENERATED = {
    'MapngClapboard': ('wall', 'siding', 1.76, 'pale lap siding (takes a tint)', lambda n: gen_clapboard(n, 11)),
    'MapngBoardBatten': ('wall', 'siding', 1.8, 'pale board and batten (takes a tint)', lambda n: gen_board_batten(n, 12)),
    'MapngShingle3Tab': ('roof', 'shingle', 2.44, 'asphalt shingles, three-tab, pale grey (takes a tint)', lambda n: gen_shingles(n, 13)),
    'MapngShingleArch': ('roof', 'shingle', 2.44, 'asphalt shingles, architectural, pale grey (takes a tint)', lambda n: gen_shingles(n, 14, True)),
    'MapngStandingSeam': ('roof', 'metal', 1.6, 'standing-seam metal, pale (takes a tint)', lambda n: gen_standing_seam(n, 15)),
    # (the window sheet: whole pictures made by gen_windows, not a height field; a cell is one window)
    'MapngWindows': ('window', 'house', 1.0, 'house windows: seven styles and a louvred shutter, by day and lit', None),
}


def generated_images(sid, size):
    """The maps of one of MapNG's own patterns, as PIL images by map name."""
    import numpy as np
    h, col, rough = GENERATED[sid][4](size)
    # the normal from the height (OpenGL: green up the image, i.e. toward smaller row numbers); the height's step is
    # scaled with the size so the bevels keep their steepness
    k = 2.2 * size / 512
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * k; dy = (np.roll(h, 1, axis=0) - np.roll(h, -1, axis=0)) * k
    nz = 1 / np.sqrt(dx * dx + dy * dy + 1)
    normal = np.stack([(-dx * nz) * 0.5 + 0.5, (-dy * nz) * 0.5 + 0.5, nz * 0.5 + 0.5], axis=2)
    to8 = lambda a: (np.clip(a, 0, 1) * 255).astype('uint8')
    return {'Color': Image.fromarray(to8(np.stack([col] * 3, axis=2)), 'RGB'), 'NormalGL': Image.fromarray(to8(normal), 'RGB'),
            'Roughness': Image.fromarray(to8(rough), 'L')}, round(float(col.mean()), 3)


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


QUALITIES = {'1k': 1024, '2k': 2048}
FORMATS = {'Color': ('b.color', 'BC7_UNORM_SRGB', ['-srgb']), 'NormalGL': ('nm.normal', 'BC5_UNORM', []),
           'Roughness': ('r.data', 'BC4_UNORM', []), 'AmbientOcclusion': ('ao.data', 'BC4_UNORM', []),
           'Emissive': ('e.color', 'BC7_UNORM_SRGB', ['-srgb'])}


def cook(texconv_dir, png_names, fmt, extra):
    """texconv on PNGs lying in <texconv_dir>/in, DDS into <texconv_dir>/out (relative paths: the program is Windows')."""
    r = subprocess.run(['./texconv.exe', '-nologo', '-f', fmt, *extra, '-m', '0', '-y', '-o', 'out', *[f'in/{n}' for n in png_names]],
                       cwd=texconv_dir, capture_output=True, text=True)
    if r.returncode != 0: raise SystemExit(f'texconv failed: {r.stdout[-400:]} {r.stderr[-400:]}')


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    opt = {a: sys.argv[i + 1] for i, a in enumerate(sys.argv) if a.startswith('--') and i + 1 < len(sys.argv)}
    if not args or '--texconv' not in opt: sys.exit(__doc__)
    args = [a for a in args if a not in opt.values()]
    out = args[0]; tc = opt['--texconv']; only = set(opt['--only'].split(',')) if '--only' in opt else None
    qualities = opt.get('--quality', '1k,2k').split(',')
    redo = set(opt['--redo'].split(',')) if '--redo' in opt else set()
    if 'all' in redo: redo = set(SETS) | set(GENERATED)   # sets built again though they are there
    src_dir = os.path.join(out, '_src'); os.makedirs(src_dir, exist_ok=True)
    for d in ('in', 'out'): os.makedirs(os.path.join(tc, d), exist_ok=True)
    today = datetime.date.today().isoformat()
    ids = [i for i in list(SETS) + list(GENERATED) if not only or i in only]
    for q in qualities:
        size = QUALITIES[q]; qdir = os.path.join(out, q); os.makedirs(qdir, exist_ok=True)
        mpath = os.path.join(qdir, 'manifest.json')
        manifest = json.load(open(mpath)) if os.path.exists(mpath) else {'sets': {}}
        for sid in ids:
            if sid not in redo and sid in manifest['sets'] and all(os.path.exists(os.path.join(qdir, f['name'])) for f in manifest['sets'][sid]['files']):
                continue
            if sid in SETS:
                kind, family, metres, note = SETS[sid]
                zpath = os.path.join(src_dir, f'{sid}_2K-JPG.zip')
                if not os.path.exists(zpath):
                    open(zpath, 'wb').write(fetch(f'https://ambientcg.com/get?file={sid}_2K-JPG.zip')); time.sleep(1.5)
                z = zipfile.ZipFile(zpath); names = z.namelist(); images = {}
                for src, _s, mode in MAPS:
                    n = next((x for x in names if x.endswith(f'_{src}.jpg')), None)
                    if not n:
                        if src in ('Color', 'NormalGL'): raise SystemExit(f'{sid}: no {src} map in {names}')
                        continue
                    images[src] = Image.open(io.BytesIO(z.read(n))).convert(mode)
                mean = [round(v / 255, 3) for v in images['Color'].resize((1, 1), Image.BOX).getpixel((0, 0))]
                rows = courses_of(images['Color']) if family in ROW_M else None
                if metres is None:
                    metres = round(rows * ROW_M[family], 2)
                    # (a count outside what a 2K scan of a wall shows is a miscount: the usual size instead)
                    if not 0.85 <= metres <= 2.4: metres = 1.3 if family == 'brick' else 1.8
                meta = {'source': f'https://ambientcg.com/a/{sid}', 'author': 'ambientCG', 'licence': LICENCE, 'licenceUrl': LICENCE_URL}
            else:
                kind, family, metres, note, _make = GENERATED[sid]
                rows = None
                if sid == 'MapngWindows': images = gen_windows(size); mean = [0.5, 0.5, 0.5]
                else: images, g = generated_images(sid, size); mean = [g, g, g]
                meta = {'source': 'https://github.com/nikkiluzader/mapng/blob/main/scripts/build-building-texture-pack.py', 'author': 'MapNG (drawn by this script)',
                        'licence': 'MIT', 'licenceUrl': 'https://github.com/nikkiluzader/mapng/blob/main/LICENSE'}
            files = []
            for src, im in images.items():
                suffix, fmt, extra = FORMATS[src]
                # (as the game ships its own: roughness and ambient occlusion at half the colour's size)
                n = size if src in ('Color', 'NormalGL', 'Emissive') else size // 2
                if im.size != (n, n): im = im.resize((n, n), Image.LANCZOS)
                png = f'{sid}_{suffix}.png'; im.save(os.path.join(tc, 'in', png), 'PNG')
                cook(tc, [png], fmt, extra)
                dds = f'{sid}_{suffix}.dds'; b = open(os.path.join(tc, 'out', dds), 'rb').read()
                open(os.path.join(qdir, dds), 'wb').write(b)
                os.remove(os.path.join(tc, 'in', png)); os.remove(os.path.join(tc, 'out', dds))
                files.append({'name': dds, 'material': png, 'map': src, 'px': n, 'size': len(b), 'sha256': hashlib.sha256(b).hexdigest()})
            manifest['sets'][sid] = {'kind': kind, 'family': family, 'note': note, 'tint': 'takes a tint' in note, 'weight': WEIGHT.get(sid, 1), 'metresPerRepeat': metres, 'meanColour': mean, **meta, 'licenceChecked': today, 'files': files}
            if sid == 'MapngWindows': manifest['sets'][sid]['cells'] = {'cols': WINDOW_GRID[0], 'rows': WINDOW_GRID[1], 'styles': WINDOW_STYLES}
            manifest['version'] = today; manifest['quality'] = q; manifest['px'] = size
            json.dump(manifest, open(mpath, 'w'), indent=1)
            print(f'{q} {sid}: {len(files)} maps, {sum(f["size"] for f in files) / 1e6:.1f} MB, {metres} m a repeat' + (f' ({rows} rows counted)' if rows else ''), flush=True)
        total = sum(f['size'] for st in manifest['sets'].values() for f in st['files'])
        print(f'{q}: {len(manifest["sets"])} sets, {total / 1e6:.0f} MB in {qdir}', flush=True)


if __name__ == '__main__':
    main()
