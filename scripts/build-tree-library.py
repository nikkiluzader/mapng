#!/usr/bin/env python3
"""
Generate services/beamngTreeLibrary.js: MapNG's regional tree palette.

Groups of stock BeamNG tree / bush shapes with their measured heights, after
BeamNG.Earth's catalog (refs/BeamNG.Earth-main, mod/.../beamngEarth/trees.lua,
MIT; heights measured from TSStatic world boxes in-game), so an export can
pick a regionally sensible species and the model nearest a tree's real height.

Each shape becomes a TSForestItemData template whose wind / physics fields
are copied from the vanilla level that owns it (any level's
managedItemData.json entry with the same shapeFile), so trees sway like they
do in the official maps. Item names are the shape's file name; a clash
between levels is an error. Items are named "mapng_tree_<shape>": a bare
shape name can collide with a material of the same name (Italy's
"scots_pine" material made BeamNG reject the scots_pine ForestItemData).

SHAPE_IMPOSTER_FILES lists, for every tree shape an export may place (this
library's and the biome catalog's), the shipped imposter companions
(.dae.imposter.dds, .dae.imposter_normals.dds, .dae.asset.json). Exports
link-mirror shapes into the level folder, where the engine finds no imposter
and bakes its own from defaults (a 256x128 sheet whose opaque normals drew a
black square round far palms); linking the companions next to the mirrored
.dae makes it use the shipped ones.

The materials these shapes bind are harvested by
scripts/build-shape-material-library.py (it reads this file as the
"tree_library" set) and checked by scripts/audit-official-paths.py.

Run from the repo root after every BeamNG update:
    python3 scripts/build-tree-library.py
    python3 scripts/build-shape-material-library.py
    python3 scripts/audit-official-paths.py
"""
import glob
import json
import os
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTENT = os.path.join(REPO, "refs/beamng/content")
OUT = os.path.join(REPO, "services/beamngTreeLibrary.js")

ECA = "/levels/east_coast_usa/art/shapes/"
WCA = "/levels/west_coast_usa/art/shapes/"
UT = "/levels/Utah/art/shapes/"
JV = "/levels/johnson_valley/art/shapes/"
JRI = "/levels/jungle_rock_island/art/shapes/"
IT = "/levels/italy/art/shapes/"
SI = "/levels/small_island/art/shapes/"
DT = "/levels/driver_training/art/shapes/"
ATT = "/levels/automation_test_track/art/shapes/"

# group -> [(shape path without .dae, measured height m)]
GROUPS = {
    "deciduous": [
        (ECA + "trees/trees_oak/tree_oak_sml_a", 8.6), (ECA + "trees/trees_oak/tree_oak_sml_b", 9.5),
        (ECA + "trees/trees_aspen/tree_aspen_small_a", 8.3), (ECA + "trees/trees_aspen/tree_aspen_small_c", 9.7),
        (ECA + "trees/trees_beech/tree_beech_small_c", 9.9), (ECA + "trees/trees_oak/tree_oak_large_a", 13.2),
        (ECA + "trees/trees_oak/tree_oak_large_b", 15.9), (ECA + "trees/trees_oak/tree_oak_large_c", 15.5),
        (ECA + "trees/trees_oak/tree_oak_forest_a", 15.9), (ECA + "trees/trees_oak/tree_oak_forest_b", 16.0),
        (ECA + "trees/trees_beech/tree_beech_large_c", 17.4), (ECA + "trees/trees_aspen/tree_aspen_forest_b", 18.5),
        (ECA + "trees/trees_beech/tree_beech_forest_a", 20.2), (ECA + "trees/trees_beech/tree_beech_large_b", 21.1),
    ],
    "conifer": [
        (ECA + "trees/trees_douglasfir/tree_douglasfir_small_b", 11.2),
        (ECA + "trees/trees_douglasfir/tree_douglasfir_small_a", 13.4),
        (ECA + "trees/trees_douglasfir/tree_douglasfir_large_c", 18.9),
        (ECA + "trees/trees_douglasfir/tree_douglasfir_large_a", 19.6),
        (ECA + "trees/trees_douglasfir/tree_douglasfir_large_b", 21.4),
        (ECA + "trees/trees_douglasfir/tree_douglasfir_large_d", 21.7),
        (IT + "trees/trees_italy/scots_pine", 18.9),
    ],
    "shrub": [
        (ECA + "trees/ECA_coast_bush/generibush", 1.8), (ECA + "trees/trees_aspen/tree_aspen_bush_a", 2.2),
        (ECA + "trees/trees_douglasfir/tree_douglasfir_bush_a", 2.7), (ECA + "trees/trees_oak/tree_oak_bush_c", 3.1),
        (ECA + "trees/trees_beech/tree_beech_bush_b", 3.3), (ECA + "trees/trees_beech/tree_beech_bush_c", 3.9),
        (ECA + "trees/trees_oak/tree_oak_bush_b", 4.1),
        # (heights of the additions measured in game from TSStatic world boxes, 2026-10-28)
        (ECA + "trees/trees_beech/tree_beech_bush_a", 1.2), (ECA + "trees/trees_oak/tree_oak_bush_a", 1.3),
        (ECA + "trees/ECA_coast_bush/generibush_small", 2.1), (ECA + "trees/trees_douglasfir/tree_douglasfir_bush_b", 2.1),
        (ECA + "trees/trees_aspen/tree_aspen_bush_b", 2.5), (ECA + "trees/trees_aspen/tree_aspen_bush_c", 3.3),
    ],
    # West Coast chaparral and Mediterranean scrub (California coast, the
    # Mediterranean, other summer-dry coasts): wide, low, grey-green bushes
    "shrub_west": [
        (SI + "trees/trees_italy/fluffy_bush", 2.8), (SI + "trees/trees_italy/cork_oak_bush_medium", 3.0),
        (WCA + "trees/trees_shrub/shrub_e", 3.2), (WCA + "trees/trees_shrub/shrub_f", 3.2),
        (WCA + "trees/trees_shrub/shrub_a", 3.6), (WCA + "trees/trees_shrub/shrub_d", 3.8),
        (SI + "trees/trees_italy/scraggly_bush", 3.8), (WCA + "trees/trees_shrub/shrub_c", 4.0),
        (WCA + "trees/trees_shrub/shrub_b", 4.2), (WCA + "trees/trees_shrub/shrub_g", 5.0),
        (SI + "trees/trees_italy/maritime_pine_bush", 5.1),
    ],
    # forest floor of temperate woods
    "fern": [
        (ECA + "groundcover/lush_ferns_01_a", 1.0), (DT + "groundcover/lush_ferns_02_a", 1.1),
        (DT + "groundcover/lush_ferns_01_b", 1.5), (DT + "groundcover/lush_ferns_02_b", 1.5),
    ],
    # broad-leaved plants under tropical trees
    "tropical_understory": [
        (JRI + "trees/tropical_wide_leaves/tropical_plant_02_a", 2.8),
        (JRI + "trees/tropical_wide_leaves/tropical_plant_03_a", 3.3),
        (JRI + "trees/tropical_wide_leaves/tropical_plant_01_b", 3.6),
        (JRI + "trees/bush_tropical_1/tro_bush_small", 3.9), (JRI + "trees/bush_tropical_2/tro_bush_2_tiny", 5.2),
        (JRI + "trees/tropical_wide_leaves/tropical_plant_01_a", 6.0),
        (JRI + "trees/tropical_wide_leaves/tropical_plant_03_c", 6.2),
    ],
    "pine_west": [
        (WCA + "trees/trees_conifer/pine_radiata_small", 8.6), (WCA + "trees/trees_conifer/pine_radiata_forest", 13.3),
        (WCA + "trees/trees_conifer/pine_radiata_large", 13.2), (WCA + "trees/trees_conifer/pine_radiata_weathered", 13.2),
        (ECA + "trees/trees_douglasfir/tree_douglasfir_large_a", 19.6),
        (ECA + "trees/trees_douglasfir/tree_douglasfir_large_d", 21.7),
        (IT + "trees/trees_italy/scots_pine", 18.9), (WCA + "trees/trees_conifer/redwood_tall", 38.5),
        (WCA + "trees/trees_conifer/redwood_split", 38.1), (WCA + "trees/trees_conifer/redwood_broad", 38.5),
    ],
    "oak_west": [
        (WCA + "trees/trees_oak/oak_d", 7.1), (WCA + "trees/trees_oak/oak_b", 8.2), (WCA + "trees/trees_oak/oak_c", 8.4),
        (WCA + "trees/trees_oak/oak_a", 9.6), (WCA + "trees/trees_eucalyptus/eucalyptus_double", 14.7),
        (WCA + "trees/trees_eucalyptus/eucalyptus_tall", 22.5),
    ],
    "palm": [
        # (not palm_short: it binds leaves_strong_005 / leaves_thin_005, which no game file defines)
        (JRI + "trees/trees_palm/palm_small", 8.9),
        (WCA + "trees/trees_palm/fanpalm_short", 10.6), (WCA + "trees/trees_palm/fanpalm_skirt", 11.7),
        (WCA + "trees/trees_palm/fanpalm_full", 13.8), (JRI + "trees/trees_palm/palm_medium", 18.0),
        (WCA + "trees/trees_palm/fanpalm_tall", 18.5), (WCA + "trees/trees_palm/fanpalm_slim", 20.8),
        (JRI + "trees/trees_palm/palm_tall", 25.3),
    ],
    "juniper": [
        (UT + "trees/Juniper/Juniper_bush_large_01", 2.6), (UT + "trees/Juniper/Juniper_tree_04", 4.5),
        (UT + "trees/Juniper/Juniper_tree_03", 5.2), (UT + "trees/Juniper/Juniper_tree_01", 6.3),
        (UT + "trees/Juniper/Juniper_tree_02", 7.4), (UT + "trees/Juniper/Juniper_ancient_01", 7.5),
    ],
    # (not JV's deserttree_bush_tiny: it ships no imposter, and BeamNG.Earth found the one the
    # engine baked while its leaf material was unresolved stays orange for good)
    "desert_shrub": [
        (UT + "groundcover/s_gc_utah_grey_bush_01", 0.7), (JV + "groundcover/s_gc_jv_dry_bush_01", 0.7),
        (UT + "groundcover/s_gc_utah_grey_bush_03", 1.0), (JV + "groundcover/s_gc_jv_dry_bush_03", 1.0),
        (UT + "trees/Juniper/Juniper_bush_small_01", 1.2), (UT + "trees/Juniper/Juniper_bush_small_dry_01", 2.0),
        (UT + "trees/Juniper/Juniper_bush_medium_01", 2.4), (JV + "trees/deserttrees/deserttree_bush_medium", 2.9),
        (UT + "trees/Juniper/Juniper_bush_small_02", 2.1), (UT + "trees/Juniper/Juniper_bush_small_dry_02", 2.2),
        (UT + "trees/Juniper/Juniper_bush_small_dry_03", 2.9), (UT + "trees/Juniper/Juniper_bush_large_dry_01", 2.6),
        (UT + "trees/Juniper/Juniper_bush_large_dry_02", 2.9), (JV + "trees/deserttrees/deserttree_bush_medium_dead", 2.5),
    ],
    "tropical": [
        (JRI + "trees/bush_tropical_1/tro_bush_huge", 5.5), (JRI + "trees/bush_tropical_2/tro_bush_2_small", 6.1),
        (JRI + "trees/trees_tropical_2/tro_tree_2_filler", 20.2), (JRI + "trees/trees_tropical_1/tro_tree_1_huge", 20.6),
        (JRI + "trees/trees_tropical_1/tro_tree_1_filler", 33.0),
    ],
}

WIND_FIELDS = ("radius", "tightnessCoefficient", "detailFreq", "windScale", "detailAmp", "branchAmp",
               "trunkBendScale", "dampingCoefficient", "mass", "rigidity", "annotation", "collidable")
# fallbacks when no vanilla entry exists (vanilla medians for trees / bushes)
DEFAULT_TREE = {"radius": 0.5, "windScale": 0.5, "trunkBendScale": 0.01, "branchAmp": 0.05,
                "detailAmp": 0.2, "detailFreq": 0.5, "mass": 1, "rigidity": 10, "dampingCoefficient": 0.7,
                "tightnessCoefficient": 0.4}
DEFAULT_BUSH = {"radius": 0.3, "windScale": 0.4, "trunkBendScale": 0.02, "branchAmp": 0.05,
                "detailAmp": 0.3, "detailFreq": 0.5, "collidable": False}


def lenient_json(b):
    return json.loads(re.sub(r",\s*([}\]])", r"\1", b.decode("utf-8", "replace")))


def crown_ratio(data):
    """A shape's crown width over its height, from its densest visible mesh's box (DAE vertices; collision, billboard
    and imposter meshes left out). The mean of its two widths: a diameter_crown=* tree's model and scale come from
    it (services/beamngTrees.js chooseTreeItem). None when the file has no readable mesh."""
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        return None
    ns = {"c": root.tag.split("}")[0][1:]} if root.tag.startswith("{") else {"c": ""}
    up = (root.findtext(".//c:up_axis", default="Z_UP", namespaces=ns) or "Z_UP").strip()
    best = None
    for g in root.iterfind(".//c:geometry", ns):
        gid = (g.get("name") or g.get("id") or "").lower()
        if "col" in gid or "billboard" in gid or "imposter" in gid:
            continue
        verts = g.find("c:mesh/c:vertices", ns)
        inp = verts.find("c:input[@semantic='POSITION']", ns) if verts is not None else None
        src = g.find(f"c:mesh/c:source[@id='{inp.get('source')[1:]}']", ns) if inp is not None else None
        arr = src.find("c:float_array", ns) if src is not None else None
        if arr is None or not (arr.text or "").strip():
            continue
        v = [float(x) for x in arr.text.split()]
        xs, ys, zs = v[0::3], v[1::3], v[2::3]
        if up == "Y_UP":
            ys, zs = zs, ys
        if best is None or len(xs) > best[0]:
            best = (len(xs), (max(xs) - min(xs) + max(ys) - min(ys)) / 2, max(zs) - min(zs))
    return best[1] / best[2] if best and best[2] > 0 else None


# Below this height a model's geometry is in a vehicle's way (a lorry's clearance).
LOW_REACH_TOP_M = 4.5
# Below this one it is in a car's way: the trunk, its roots, a bough on the ground.
TRUNK_REACH_TOP_M = 2.0


def low_reach(data, height, top=LOW_REACH_TOP_M):
    """How far a shape stands out from its own axis below `top`, in metres at its measured height: the
    farthest vertex of its visible meshes under that height (roots, a leaning trunk, low boughs, a bush's whole
    body). Collision, billboard and imposter meshes left out; the scale from the densest mesh, as crown_ratio.
    A road's edge keeps that far from the trunk (services/beamngStageObjects.js). None when unreadable."""
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        return None
    ns = {"c": root.tag.split("}")[0][1:]} if root.tag.startswith("{") else {"c": ""}
    up = (root.findtext(".//c:up_axis", default="Z_UP", namespaces=ns) or "Z_UP").strip()
    meshes = []
    for g in root.iterfind(".//c:geometry", ns):
        gid = (g.get("name") or g.get("id") or "").lower()
        if "col" in gid or "billboard" in gid or "imposter" in gid:
            continue
        verts = g.find("c:mesh/c:vertices", ns)
        inp = verts.find("c:input[@semantic='POSITION']", ns) if verts is not None else None
        src = g.find(f"c:mesh/c:source[@id='{inp.get('source')[1:]}']", ns) if inp is not None else None
        arr = src.find("c:float_array", ns) if src is not None else None
        if arr is None or not (arr.text or "").strip():
            continue
        v = [float(x) for x in arr.text.split()]
        xs, ys, zs = v[0::3], v[1::3], v[2::3]
        if up == "Y_UP":
            ys, zs = zs, ys
        meshes.append((xs, ys, zs))
    if not meshes:
        return None
    big = max(meshes, key=lambda m: len(m[0]))
    z0 = min(big[2])
    mesh_h = max(big[2]) - z0
    if mesh_h <= 0:
        return None
    s = height / mesh_h
    r2 = 0.0
    for xs, ys, zs in meshes:
        for x, y, z in zip(xs, ys, zs):
            if (z - z0) * s < top:
                r2 = max(r2, x * x + y * y)
    return round(r2 ** 0.5 * s, 1)


def main():
    zips = glob.glob(os.path.join(CONTENT, "levels/*.zip")) + glob.glob(os.path.join(CONTENT, "assets/*.zip"))
    entries = {}
    vanilla = {}          # lowercase shape path (no leading /) -> item data
    owner = {}            # lowercase path -> its zip
    for z in zips:
        with zipfile.ZipFile(z) as zf:
            for n in zf.namelist():
                entries.setdefault(n.lower(), n)
                owner.setdefault(n.lower(), z)
                if n.endswith("managedItemData.json"):
                    try:
                        d = lenient_json(zf.read(n))
                    except Exception:
                        continue
                    for v in d.values():
                        if isinstance(v, dict) and v.get("shapeFile"):
                            vanilla.setdefault(v["shapeFile"].lstrip("/").lower(), v)

    items, groups, problems = {}, {}, []
    for group, shapes in GROUPS.items():
        groups[group] = []
        for path, height in shapes:
            dae = path + ".dae"
            rel = dae.lstrip("/").lower()
            if rel not in entries and rel[:-4] + ".cdae" not in entries:
                problems.append(f"{dae}: not in game")
                continue
            name = "mapng_tree_" + os.path.basename(path)
            if name in items and items[name]["shapeFile"].lower() != dae.lower():
                problems.append(f"{name}: two shapes share the name")
                continue
            if name not in items:
                src = vanilla.get(rel)
                base = DEFAULT_BUSH if height < 3.0 else DEFAULT_TREE
                fields = {k: src[k] for k in WIND_FIELDS if src and k in src} if src else dict(base)
                items[name] = {"name": name, "internalName": name, "class": "TSForestItemData",
                               "shapeFile": dae, **fields}
            crown = None
            reach = None
            trunk = None
            if rel in owner:
                with zipfile.ZipFile(owner[rel]) as zf:
                    data = zf.read(entries[rel])
                ratio = crown_ratio(data)
                crown = round(ratio * height, 1) if ratio else None
                reach = low_reach(data, height)
                trunk = low_reach(data, height, TRUNK_REACH_TOP_M)
            groups[group].append([name, height, crown, reach, trunk])

    for p in problems:
        print("PROBLEM:", p, file=sys.stderr)
    if problems:
        return 1

    # Imposter companions for every tree shape an export may place.
    catalog = open(os.path.join(REPO, "services/beamngBiomeCatalog.js"), encoding="utf-8").read()
    shapes = {it["shapeFile"] for it in items.values()}
    shapes |= set(re.findall(r"shapeFile:\s*'([^']+\.dae)'", catalog))
    companions = {}
    for dae in sorted(shapes):
        rel = dae.lstrip("/").lower()
        found = [sfx for sfx in (".imposter.dds", ".imposter_normals.dds", ".asset.json") if rel + sfx in entries]
        if ".imposter.dds" in found:
            companions[rel] = found

    version = "unknown"
    integrity = os.path.join(REPO, "refs/beamng/integrity.json")
    if os.path.exists(integrity):
        version = json.load(open(integrity)).get("version", version)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("// GENERATED by scripts/build-tree-library.py from the BeamNG install; do not edit.\n")
        f.write("// Tree groups and measured heights after BeamNG.Earth (MIT, refs/BeamNG.Earth-main).\n")
        f.write(f"export const TREE_LIBRARY_VERSION = '{version}';\n\n")
        f.write("// group -> [[item name, measured height m, crown diameter m (its mesh's width at that height; null: unread),\n")
        f.write("//            low reach m (how far its mesh stands out from its axis below 4.5 m; null: unread),\n")
        f.write("//            trunk reach m (the same below 2 m: trunk, roots, a bough on the ground; null: unread)], ...]\n")
        f.write("export const TREE_GROUPS = {\n")
        for group, members in groups.items():
            f.write(f"  {group}: [\n")
            for name, height, crown, reach, trunk in members:
                f.write(f"    [{json.dumps(name)}, {height}, {json.dumps(crown)}, {json.dumps(reach)}, {json.dumps(trunk)}],\n")
            f.write("  ],\n")
        f.write("};\n\n")
        f.write("// item name -> TSForestItemData template (wind / physics from the owning vanilla level)\n")
        f.write("export const TREE_ITEMS = {\n")
        for name in sorted(items):
            it = items[name]
            body = ",\n".join(f"    {k}: {json.dumps(v)}" if k != "shapeFile" else f"    shapeFile: '{v}'"
                              for k, v in it.items())
            f.write(f"  {json.dumps(name)}: {{\n{body},\n  }},\n")
        f.write("};\n\n")
        f.write("// lowercase shape path (no leading slash) -> shipped imposter files to link beside a mirrored copy\n")
        f.write("export const SHAPE_IMPOSTER_FILES = {\n")
        for rel, sfx in companions.items():
            f.write(f"  {json.dumps(rel)}: {json.dumps(sfx)},\n")
        f.write("};\n")
    print(f"imposter companions for {len(companions)} shapes", file=sys.stderr)
    print(f"Wrote {OUT}: {len(items)} items in {len(groups)} groups (game {version}); "
          f"{sum(1 for n in items if items[n].get('windScale') is not None)} with wind data")
    return 0


if __name__ == "__main__":
    sys.exit(main())
