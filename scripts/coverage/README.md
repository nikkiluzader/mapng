# The coverage level

A synthetic level built from MapNG's own lists, so every tag MapNG builds, every game model it places and every model
it generates can be checked in one export, without exporting a real town (asked for by the user, 2026-11-24).

## Steps

```
# 1. the synthetic test area(s), 2048 m at 1 m: a hill with a road and a rail tunnel, a river with a bridge of each
#    structure type, a footbridge and a dam, the sea with a coastline and piers, a railway with a level crossing, a
#    station platform and a siding, power lines, a lake, a wood, a scrub, an arboretum of single trees 30 m apart,
#    and one 60 m plot per tag of data/osm-tag-library.json MapNG builds (and per model-pick rule of
#    data/tag-models.json), each with the context MapNG needs (a fence for a gate, a junction for a stop sign...)
node scripts/coverage/buildCoverageArea.mjs na_east        # or: na_west | europe | tropical | asia | all

# 2. the export, offline (the area carries its own land cover and tree mix; the game texture is painted without
#    a satellite, as for a user without imagery)
NAPI_CANVAS=$PWD/desktop/node_modules/@napi-rs/canvas \
  node scripts/sweep/exportArea.mjs coverage_na_east mh mapng_coverage_na_east --out scratch/coverage --fix-stubs

# 3. the offline check against the game's files (refs/beamng): exit 1 on a missing material or texture
python3 scripts/coverage/check_coverage.py scratch/coverage/mapng_coverage_na_east.zip na_east --json scratch/coverage/na_east.check.json

# 4. in the game: install the zip as .zip.part then rename, clear temp/levels/<level>, load with
#    freeroam_freeroam.startFreeroam('/levels/<level>/main.level.json') (docs/known-issues.md has why free-roam),
#    then the tour: one framed shot per asset, about half a second each, the sun held at noon
python3 scripts/coverage/tour_targets.py coverage_na_east scratch/coverage/mapng_coverage_na_east.zip scratch/coverage/tour_targets.lua
#    copy tour_targets.lua to <userfolder>/covtour/targets.lua and ingame_tour.lua to <userfolder>/covtour/tour.lua,
#    then in the game's Lua: ui_visibility.set(false); loadstring(readFile('/covtour/tour.lua'))()
#    shots land in <userfolder>/screenshots/mcp/cov/, the log in <userfolder>/covtour/log.tsv

# 5. contact sheets, 12 labelled shots each, for the review
conda run -n laneextraction python scripts/coverage/contact_sheets.py <shots folder> scratch/coverage/tour_targets.lua scratch/coverage/sheets
```

## The themed test levels

The same plumbing makes one level per kind of situation (`scripts/coverage/testLevels.mjs`, user 2026-11-24):

```
node scripts/coverage/testLevels.mjs all na_east     # or roads | structures | terrain | sidewalks | winter
# export each as above (area test_<suite>_na_east, level mapng_test_<suite>_na_east), then
python3 scripts/coverage/addLabels.py <level.zip> test_<suite>_na_east
```

- **roads** (flat): lanes 4 -> 3 -> 2 -> 1 -> 4, a one-way pair, a dual carriageway with slip roads, T / cross /
  staggered / Y / five-way / skewed junctions, roundabouts (mini, r 15, r 40, two-lane), turn lanes at signals,
  zebra and signalled crossings, a level crossing, curve radii 30-200 m, every road class, sidewalk options, widths,
  lit, every surface, a car park, lane-change dividers (change:lanes) and centre lines by overtaking=* and change=*
  (mixed solid and dashed, double, solid), short ways a whole number of node steps long (painted lines across the
  road), a taper longer than the piece at its joint, a road of default width meeting measured lanes, turn arrows in lanes of
  mapped widths, a road mapped in pieces of 8 and 10 m (its lines through the joints), and paved areas of 6 m² beside a
  street, a walk in paving stones beside plain slab along a street at an angle to the grid (a straight edge), two
  one-way roads with turn lanes running into one (arrows clear of the other road), and turn lanes not as many as the
  mapped lanes (no arrows). (A road cut at a chunk seam cannot be shown in a level of one piece: tests/chunkCut.test.mjs holds that case.)
- **structures**: a 45 m gorge bridged by each structure type (beam, truss, arch, suspension, cable-stayed, stone
  arch, viaduct) with both ends labelled, a valley viaduct, rail bridge and footbridge, overpasses on the flat, a
  ridge with short, long diagonal, curved, graded, rail and twin tunnels, both portals labelled, and a forked tunnel
  (two carriageways part and meet inside it, a service tunnel leaving through the tube's wall at a fork), three
  single-track rail tunnels side by side with ends of different lengths (built as one tube), a building mapped
  over the rail tunnel's mouth (its wall opens over the tube), and a road on a 6 m embankment with a footway and a
  cycleway mapped as tunnels through it (each a small underpass on the path's own level, the path drawn through
  it) beside a footway mapped as a tunnel on flat ground (no lid over it: left out, as before).
- **terrain**: a 350 m mountain with a switchback pass, a steep ridge road, a steep street grid, roads across
  rolling hills, a valley road along a river, and paths on a rough tilted field (a footway along the contour, a
  cycleway down the slope, a path through a street, a dirt trail), and snow and ice (2026-12-15, the game's 0.41
  ground models): a snow cap on the summit from the land cover (Snow ground; the ridge road under snow with
  ploughed banks, on packed snow, only inside the cap), a mapped glacier on bare rock with a winter road across
  it, a road tagged `surface=snow` and an ice road. This level is exported with "Level the ground
  under paths" on (`exportOptions` in its meta.json, read by `exportArea.mjs`): the ground under each path is
  smooth along it and level across it, the field beside it keeps its bumps. `EXPORT_OPTS='{"levelPaths":false}'`
  gives the same level with the paths on the ground as surveyed.
  Since 2026-12-15 also BeamNG 0.41's shared models: North American signs mapped along a road of their own (icy
  road, dead end, side road, truck crossing), a one-way street with DO NOT ENTER at its far end, a fire lookout, a
  notice board, and snow stakes along the snow, ice and winter roads.

`addLabels.py` puts the labels in the level (an extension loaded with the mod): every situation's name floats over it
in game, 250 m round the camera; `mapngTestLabels.toggle()` hides them.

## What the check reports

- **models**: placed (official, generated) and, of the tag library's models in use for the region, which were not
  placed (variants are picked by region and seed; a gap in the layout to close, not a failure).
- **materials undefined**: a placed model uses a material no level or game materials file defines: in game, the
  orange NO TEXTURE. Official models seen textured in game although nothing defines their materials (the engine
  falls back to the model's own data) are listed in `seen_in_game.json` and reported as warnings.
- **textures missing**: a level material names a texture that is not in the level, not behind a working link, and not
  in the game; textures the game's own materials name and lack too are warnings.
- **billboard models**: official models with an auto-billboard node, for the in-game step (black boxes on a first
  load unless the level script reloads textures).

## Runs

- **2026-11-24, na_east, 1024 m (two tours, 238 and 280 shots).** Every official model drew textured; no black
  boxes; zero missing textures. Found and fixed: test exports had no grass (Node polyfill, docs/known-issues.md);
  the OSM reader dropped line piers (closed longer ones), single shrubs and line platforms (services/osm.js, tests in
  tests/osmClip.test.mjs). Found, in the backlog: `building=roof` built as a closed shed; greenhouse, container,
  ruins and small churches look like other buildings; land cover alone plants no trees; line breakwaters and groynes
  not built; short rivers and canals on ground with no channel are a 0.2 m film of water that barely shows.
  Layout faults fixed for the next run: 20 m-high coast, lake across the tunnels, railway across the hill's foot (it
  came out on a viaduct), side roads ending in the next street's sidewalk.
- **2026-11-24, all four levels after the fixes (coverage 301 shots, structures 215, terrain 89).** Everything the
  first tours and the user's fly-throughs found is fixed (refs/output/history.md, "Test levels"); the follow-ups left
  are in the backlog (areas 5 and 6). Water was also shot up close, one shot per kind: the camera north-east of the
  water, about 0.4 x its size up, looking down past its middle, at time 0.12 (about 3 pm in late November at 40 N: the
  sun low in the south-west, ahead of the camera), so the reflections and ripples show
  (`scratch/coverage/plots/water_sun.jpg`). Distance shots do not judge water.

## Publishing the official test levels

Users download them from the app (web footer: "Official test levels"; desktop: the levels list's "Download official
test levels", straight into the mods folder). To publish a new set:

```
# 1. fresh exports of all four, with the real reflection files, labels, and the offline check
NAPI_CANVAS=$PWD/desktop/node_modules/@napi-rs/canvas node scripts/sweep/exportArea.mjs <area> mh mapng_<area> --out scratch/coverage/levels --title "MapNG Test: Roads" --fix-stubs
python3 scripts/coverage/addLabels.py scratch/coverage/levels/mapng_<area>.zip <area>
python3 scripts/coverage/check_coverage.py scratch/coverage/levels/mapng_<area>.zip na_east
# 2. a manifest { version, commit, levels: [{ id, kind (coverage|roads|structures|terrain), file, size, sha256 }] }
#    beside the zips in scratch/coverage/upload, then each file to the bucket (ask the user first)
scripts/r2.sh copyto scratch/coverage/upload/<file> r2:mapng-osm/test-levels/<file>
```

The desktop app checks each zip against the manifest's SHA-256, so upload the zips before the manifest when
replacing a set.

## The sidewalk level's tour

Its streets are lined with houses, so a camera from a fixed side shows roofs. Aim each spot down its street first:

```
node scripts/coverage/testLevels.mjs sidewalks na_east
python3 scripts/coverage/aim_tour.py scratch/levelprobe/data/test_sidewalks_na_east 30
```

then export, label and tour as above. In game, set the free camera before starting the tour
(`commands.setFreeCamera()`): with the spawned car's camera active every shot is the same.
- **winter** (512 m, `winterScene.mjs`): Winter Wonderland, which the area turns on by itself (meta.json
  `exportOpts`). A square and a market place (decorated trees, presents, candy canes, a Santa), a park with a pond
  and a playground (snowmen, the pond frozen), a lake with a road along it (frozen; the road iced), a river under a
  bridge (open water, the deck iced, lights on the parapets), houses and shops (lights on eaves, snow on roofs),
  mapped trees (firs with lights from the lowest branches), a footway, a pedestrian street, a service road and a
  gravel track (snow), a road of ice by its tags, a wood and a scrub. Top view of what was built:
  `python scripts/coverage/plot_winter.py <level.zip> <out.png>`.

