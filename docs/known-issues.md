# Known issues: seen before, how to recognise them, why, and the fix

Problems that have come up more than once or took long to pin down. Before chasing a strange sight in the game or
an odd test result, look here first. When one is solved, add it: what it looks like, the cause, how it was proven,
the fix and where it lives, and the traps when testing it. Keep each entry short; link to code and history.

Last updated: 2026-12-08.

---


## Textures jump between frames on walls, columns and bridge piers near a chunk seam (the same mesh built twice)

- **Seen:** a map over 2048 px (built in chunks), within about 128 m of a chunk seam (every 2048 px from the map's
  edge): with the camera still, a building's wall bricks shift up and down from frame to frame and columns or bridge
  piers show streaks that change every frame. Pausing the game does not stop it. Farther from the seam all is calm.
- **Cause:** every chunk is exported with a 128 px margin round its core, and both chunks built the buildings and the
  bridge models in that band. Two copies stood in exactly the same place with their textures offset (texture
  coordinates follow each chunk's own metres), and the renderer picked one or the other per pixel per frame.
  The building rule ("the chunk whose core holds its middle") sat inside the shaped-level branch, which square chunks
  with a real terrain do not take; a bridge was kept by its centre, and a viaduct cut at each window has a centre in
  each chunk.
- **Fix (2026-12-08):** each building, fountain, pool, field and stand mesh is built by the chunk whose core holds
  its ring's middle (services/beamngBuildings.js ringOwned, also on the worker threads); bridge models keep the
  triangles whose middle is in the core (services/beamngStructureModels.js). Chicago 4096: 414,074 doubled building
  vertices to 131, 12,459 bridge vertices to 265 (neighbours that touch).
- **How to check:** scratch/chunkab/dupmap.py draws every vertex two chunks share; dupgeo.py lists the model pairs.
  In game: a burst of screenshots from a still camera (scratch/chunkab/burstsheet.py gives the share of pixels that
  change). Hiding objects with setHidden does not help here: the view did not change.
- **Rule:** anything a chunk builds as a mesh needs a one-chunk rule that both neighbours work out the same way
  (a middle point in the core, or triangles by their middle). "Kept as built" doubles it in the margin.

## A chunked map's bridges dip to the street between their ramps (measured bridge heights skipped in every chunk)

- **Seen:** a map over 2048 px (built in chunks): a long viaduct rises, drops to ground level mid-span and rises
  again, where the one-grid export holds it level (Chicago, Lake Shore Drive: 15 to 20 m in one grid, 7 m at y 800
  in the chunked level). The export log has "Lidar decks: skipped: the survey could not be read (fetch refused: the
  export downloads nothing, and this is not in the download cache ...)" once per chunk.
- **Cause:** each chunk read the US lidar survey for its own bridges, which asks for other pieces of the survey than
  the data step downloaded for the whole map; the export never downloads, so every chunk went without.
- **Fix (2026-12-08):** the survey is read once for the level (services/exportBeamNGLevel.js) and each chunk reads
  its part in its own metres (services/beamngLidarDecks.js surveyForChunk). Check any new per-export download the
  same way: a chunk must not ask for anything the whole map's data step did not.
- **How to check:** scratch/chunkab/heights.py and sect.py on a one-grid zip and a chunked zip of the same place.

## A flat grey or dark sheet over a big level after loading another big level (mesh buffers full)

**Looks like:** a large part of the level shows a flat grey or dark sheet at about ground height, with no ground
texture, river or roads under it. Buildings, trees and lamps still stand in it. `beamng.log` shows
`|E|bindless| byte arena page cap reached (N pages)` and then thousands of
`|E|flexMesh| vertex buffer too small for mesh RootNode`. Hiding objects one group at a time points at one kind of mesh
(the sidewalk tiles of one chunk), but no single tile or group is to blame: only hiding all of them clears it, and the
meshes themselves are fine (no NaN, no big triangles).

**Cause:** the engine's GPU mesh budget ran out, after a 16-chunk 8192 level and then a 4096 level were loaded one
after the other in the same game session. The meshes that miss the budget are drawn broken. It is not the export.

**Check:** load a small official level (gridmap_v2), then the test level again. If the errors are gone and the view is
clean, it was the budget. If the errors come back on a fresh load of only that level, the level is too heavy and that
is an export problem.

**Seen:** 2026-12-07, Innsbruck 4096 chunked (`ab_ibk4k`) loaded after Chicago 8192 (`ab_app8k`); clean after reloading
through gridmap_v2.

---

## Imposter rebuild loop while the game window is minimised (log flood, no screenshots)

**Looks like:** `beamng.log` repeats `Rebuilding imposter '<shape>': mNeedUpdate flag is set` for a handful of
billboard shapes every ~30 ms, for as long as the window stays minimised; the log reaches its 15,000-line cap and
starts cutting ("The maximum of 15000 logs was reached"). Screenshots taken then (`screenshot.doScreenshot`, the MCP
`screenshot_image`) never get written; the camera still moves. `get_performance_metrics` shows `Render` at 0 and
`get_fps_limit_reason` `windowFocused: false` with the 30 fps background cap.

**Cause:** the game draws nothing while minimised, so a pending imposter bake never completes and is asked for again
each frame. Not the export: the same shapes bake once when the window draws.

**Seen:** 2026-12-07, Chicago 4096 (`ab_app4kb`): five shapes (`pole_light_signal1`, `celltower`, `powerpole`,
`hr_stadium_lights`, `italy_castle_statue`) about 1,450 rebuilds each over 70 minutes; it stopped as soon as the user
restored the window, and the shots then came out at once.

**Fix:** none needed in the export. For in-game checks, ask for the game window to be restored (not minimised; it
need not have focus) before taking shots, and read errors from the part of the log after the level's mount line.

---

## Black boxes at a distance (imposter bake on first load)

**Looks like:** solid black rectangles standing over or instead of objects far from the camera (poles, stadium
lights, palms and other billboard trees); close up the object looks right. Often a whole row of them along a
line of poles or at the map's edge. Gone on the second load of the same level.

**Cause:** a shape with an auto-billboard node (`bb_autobillboard25`, `bb__autobillboard25`) is drawn far away as a
flat picture, an *imposter*. The game keeps that picture in `temp/levels/<level>/...<shape>.dae.imposter.dds`. When
it finds none, or finds one older than the shape file, it bakes a new one ("Rebuilding imposter ...: shape file
... is newer than imposter", then "Creating imposters for: ..." in `beamng.log`). The freshly baked picture draws as
black until textures are reloaded; the file on disk is fine, so the next load is clean.

**Seen:** 2026-11-01 stadium floodlight poles (`hr_stadium_lights.dae`, Driver Training: ships no imposter);
billboard trees on first load (fixed in an earlier release); 2026-11-24 the power-line pole `powerpole4.dae` (West
Coast USA) brought in by the Perth power-line fix: a row of black boxes along the map's north edge.

**Fix (since 2026-11-24): hidden behind the loading screen.** On a first load (no sprites cached yet) the level
script holds the loading screen (`core_gamestate.requestEnterLoadingScreen('mapngSprites')`); the bake comes a
fraction of a second after the level has loaded, the textures are reloaded behind the screen, and the hold is let go
a second later (3 s at most with no bake, 20 s whatever happens, and when the level ends). A later load does not hold.
Log lines: `New shape sprites were baked: reloading textures behind the loading screen`, `Loading screen let go: ...`.

**Tried and not enough (2026-11-24):** a `.link` to the game's own imposter, beside the shape or under the zip's
`temp/levels/<level>/` path, even with the shape's link dated 2013 like the game's files: the imposter check wants a
real file. A real `.imposter.dds` beside the linked shape (dated no later than its link) does stop the bake, but a
browser export cannot copy game files and 11 of 73 billboard shapes (the traffic-signal pole among them) ship none.

**Earlier fix, still in place:** the generated `mainLevel.lua` (in `services/exportBeamNGLevel.js`, search
"spriteWatch") watches `temp/levels/<level>/**/*.imposter.dds` after the level starts and calls `reloadTextures()`
once when new ones appear, or when one was written in the last 10 minutes (a bake that finished during loading,
added 2026-11-24). It logs `mapng | New shape sprites were baked: reloading textures`. Cost: a few seconds on a big
level, first load only. The script unloads itself when its level ends (the game would otherwise keep running it on
the next map).

**What does NOT fix it (tried 2026-11-24):** linking the game's own shipped imposter (`<shape>.dae.imposter.dds`)
beside the linked shape. The copy of the shape in the level carries the export's date, so it is always newer than
the shipped picture and the game rebakes anyway (log line above). The tree library still links shipped imposters for
its trees (`SHAPE_IMPOSTER_FILES`, `scripts/build-tree-library.py`); harmless, but the reload script is what clears
the boxes.

**Proving it in the game:**
1. Look at the log for "Creating imposters for: <shape>" and the `.imposter.dds` files under
   `temp/levels/<level>/`.
2. Run `reloadTextures()` in the console: the boxes vanish at once if this is the cause.
3. To reproduce a first load, delete that level's folder under `temp/levels/` (literal path) before loading.

**Testing trap:** the reload script is `mainLevel.lua`, which only the game's **free-roam** loader loads (on
`onClientPreStartMission`) and unloads (on `onClientEndMission`). The MCP tool's `load_level` does not go through
free-roam, so the previous level's `mainLevel` (smallgrid has one) stays loaded under the same name and ours never
runs: black boxes in a test that players never see. Load test levels with
`freeroam_freeroam.startFreeroam('/levels/<level>/main.level.json')` when checking anything the level script does,
starting from smallgrid also loaded in free-roam. Check with `extensions.mainLevel.__extensionPath__`: it must name
the test level.

**Other causes of dark boxes to rule out:** distant stock traffic lights on low graphics settings (seen in Tokyo,
not ours); buildings at the map's edge seen against a bright sky look dark but are not black and do not vanish on
`reloadTextures()`.

---

## "Invalid ZIP file" when loading a test level

**Looks like:** the game refuses a level just copied into the mods folder, or loads it half-built.
**Cause:** the game reads the zip while it is still being copied. **Fix:** copy it as `<name>.zip.part`, then
rename to `<name>.zip`; check `FS:fileSize('/mods/<name>.zip')` before loading. (Memory: feedback-mods-copy-then-rename.)

---

## Test exports: the sky reflection files are 4-byte stubs

**Looks like:** in a level made by `scripts/sweep/exportArea.mjs`, `beamng.log` shows `DDSFile::readHeader -
incorrect header size` for `art/cubemaps/Universal_cubemap_reflection/cubemap/skybox*.hdr.dds`.
**Cause:** the Node test exporter writes a stub for the cubemap faces instead of the 5.5 MB files in
`public/cubemap/`. Real exports (browser and desktop app) carry the full files. Not a product bug; reflections in a
test level are not to be judged.

---

## Test exports: no grass on unmapped ground (fixed 2026-11-24)

**Looked like:** a level from `scripts/sweep/exportArea.mjs` with bare ground, short dirt-coloured tufts at most,
where the browser and desktop app grow full grass. More than half the terrain stayed `DefaultMaterial`, which no
ground cover grows on.
**Cause:** unmapped ground becomes Grass where the base texture is green (`buildVegetationMask`,
`services/exportBeamNGLevel.js`), read with `createImageBitmap` + `getImageData`. The Node polyfill
(`scripts/sweep/polyfill.mjs`) had neither pixel read, so the mask came back null without a word and every test
export (the sweep's too) had no grass there.
**Fix:** the polyfill decodes a resized bitmap to pixels (sharp) and answers `getImageData` from the window drawn.
Grass went from 3 % to 36 % of the coverage level.
**Related trap (synthetic areas):** the test painter (`scripts/sweep/gametexnode.mjs`) fetched the real satellite
image and land cover of the area's coordinates. For a synthetic area (`meta.synthetic`) it now paints without a
satellite and reads the area's own land cover.

---

## Edits to `services/` while a sweep runs

**Looks like:** a sweep result that matches neither the old nor the new code. **Cause:** the sweep runs the working
tree's code cell by cell, so a mid-run edit changes the later cells. **Fix:** do not edit `services/` (or exporters)
until the sweep is done; use a git worktree for parallel work (see `docs/handoff.md`, "Traps").

---

## Link files: what MapNG links, and what it must not

BeamNG's Link Files page (`refs/beamng-docs/Link Files.md`): a level should hold link files for shared assets and
only its own level files; links suit assets that reference nothing else (textures, raw mesh data).

**What MapNG links (reviewed 2026-11-24):**
- Every official model from another level (`.dae`): `services/beamngLinkFiles.js`, through `rewriteForLinks` on every
  object file that can hold a model (signs, street furniture, signals, fuel stations, level objects, vegetation,
  forest items, water, sky). Models in the game's shared `/art/` folder are used where they are (the page's own
  advice). The OSM tag library's models (`data/osm-tag-library.json`, `data/game-model-catalogue.json`) reach the
  level through the same path: nothing to add to the catalogue itself.
- Textures in the shape, biome, sign and fuel-station materials and on water, but only those the game ships as a
  real file under exactly that name: `services/textureLinkTargets.js`, made by
  `scripts/build-texture-link-targets.py` (re-run after a game update and after the material libraries change).

**What it must not link:**
- Terrain material textures: TerrainCellMaterial does not follow `.link` (verified 2026-07-22).
- Textures the game itself reaches through its own link file (many tree textures: `levels/jungle_rock_island/...
  /t_tro_vines_b.color.png.link` -> `/assets/...`, often a `.png` name whose cooked `.dds` lives in `/assets`). A MapNG
  link to such a path, or to where the game's chain ends, left the texture missing: `E|GFXTextureManager::_cookTexture|
  Missing source texture ...` in `beamng.log`, many times a second; the same level with direct paths had none. They
  keep their direct path; the game's own links resolve them.

**Not linkable because it is MapNG's own:** the reflection cubemap (`public/cubemap/`, 33 MB per level; not in the
game, checked against all its archives), the flag model, the facade light texture, every generated mesh.

**How to check a level:** load it in free-roam from an empty `temp/levels/<level>` and grep the log from its
"Level loading" line for `Missing source texture` / `NO TEXTURE`; there should be none.

---

## The game stuck in an error loop after many loads (seen once, 2026-11-24)

**Looked like:** the game seemed frozen; the log filled with `kdtreebox2d.lua:202: attempt to compare nil with number`
(from `gameplay/markerInteraction.lua`, mission markers) and `Cannot setCamera, camera not found: gameCamera`, many a
second, on the coverage level. **Context:** a game session about 17 hours old with dozens of test-level loads. A fresh
start loaded the same level and ran the same tour with neither error. **What to do:** restart the game; if it comes
back on a fresh session, the saved log tail is `scratch/coverage/crash_log_tail.txt`.

## Test layouts that misled a check (2026-11-24)

- A synthetic river over rolling ground lay buried under every hump (a river is held never to flow uphill): give a
  test valley a steady fall (`testLevels.mjs` terrain).
- Test roads crossing without a shared node made no junction: `run(..., through)` in `testLevels.mjs`.
- Two coast plots in one row laid their lines on top of each other: each gets its own offset.
- A 30 m square plot is no size for a canal, a track or a house: real sizes (`REAL_SIZE`, the water block).

## Headless test levels show a grey thumbnail and their file name in the game's list

- **Seen:** 2026-11-24, the first upload of the official test levels: grey cards titled "mapng_test_roads_na_east".
- **Cause:** the sweep's canvas stand-in (scripts/sweep/polyfill.mjs) draws nothing, and fixStubs.mjs filled the
  stub with grey; exportArea.mjs passed no title, so the level name became the title.
- **Fix:** fixStubs.mjs draws the real card (scripts/sweep/levelCard.mjs: the app's generatePreviewBlob on the
  desktop app's canvas, with the app's fonts); exportArea.mjs takes `--title`.
- **Also:** a level downloaded under a name the game's mod list already knows keeps that entry's on/off state
  (mods/db.json); names left switched off by a test run stay hidden from the level list.

## A road decal that overlaps another at the same render priority is not drawn at all

- **Seen:** 2026-11-24, the sidewalk test level: a cul-de-sac's bulb (a decal over the street's end) never drew, grass
  inside its curb ring; regenerating it by hand did nothing until its priority changed.
- **Cause:** the game drops a DecalRoad that overlaps another of the same `renderPriority`.
- **Fix:** the bulb one step off the street's priority (exportBeamNGLevel.js, cul-de-sacs). Any decal laid over another
  road's decal needs its own priority.

## A grass band between the asphalt and the curb on town streets

- **Seen:** 2026-11-24, every street of the sidewalk test level; brightest on the sunny side (ground cover).
- **Cause:** the base texture painted streets with the lane layout (6 m for a two-lane street) while the export
  built them 9 m curb to curb; the asphalt decal lets the ground show over its outer 2 m.
- **Fix:** osmTexture.js paints roads at the export's width (roadWidth.js estimateRoadCrossSection, same urban test).

## The game stuck in "Cannot setCamera, camera not found: gameCamera"

- **Seen:** twice on 2026-11-24, after leaving a test level with `endActiveGameMode()`; the next level never loaded.
- **Fix:** only a game restart cleared it. Switch levels with `startFreeroam` from inside the loaded level (mod
  deactivated, zip replaced, mod activated) instead of ending the game mode.
- **Also (2026-12-04/05, St. Augustine):** a test zip replaced in the mods folder while the game had the old one
  mounted. The log: `Path not found` for every file of the level (`items.level.json`, its materials), `MissionGroup
  not found`, then the camera loop; `FS:fileExists` says yes, `readFile` returns nil, `FS:fileSize` gives the old
  zip's size. The game reads the new bytes through the old zip's index; `core_modmanager.initDB()` does not remount,
  and a game restart doesn't help if the zip is swapped after the game starts. **Fix:** back to the menu,
  `core_modmanager.deactivateMod('<name>')`, then `activateMod('<name>')`; check `readFile` returns the file, then
  `freeroam_freeroam.startFreeroam('/levels/<name>/main.level.json')` (after `returnToMainMenu()` the menu stays drawn
  over the level until `guihooks.trigger('ChangeState', {state = 'play'})`).
- **Shorter (2026-12-15), and it recovered a load already stuck this way:** while another level (or none) is
  loaded, `FS:unmount('/mods/<name>.zip')`, replace the zip (`.zip.part`, then `mv`), `FS:mount('/mods/<name>.zip')`,
  check `FS:fileSize` and `FS:fileExists('/levels/<name>/main/items.level.json')`, then `startFreeroam`. Never
  replace the zip of the level that is loaded.
- **0.41.0 shipped without its mesh cache** (the user, 2026-12-15, from BeamNG's QA on Discord: "we forgot to
  include for this update"): official levels import their COLLADA files on first load (264 s into North Cascades
  reported). A long first load of an official level is that, not MapNG; a patch is expected.
- **Also (2026-12-11): the game's UI dead after a load.** The camera or the UI was touched (`setFreeCamera`,
  `ui_visibility`, a screenshot) while `core_gamestate.loading()` was still true: the load finished but the UI (CEF)
  stayed blank from then on, level after level, and the next loads hung at the loading screen. **Rule:** nothing but
  polling `core_gamestate.loading()` until it is false. **Getting by until the user restarts the game** (only they
  can): `core_modmanager.initDB()`, `freeroam_freeroam.startFreeroam('/levels/<name>/main.level.json')`, poll; where
  loading stays true, call `core_gamestate.loadingScreenActive()` (once so the old level unloads, again when
  `worldReadyState == -1`); once a Lua reload and a second `startFreeroam` were needed. For shots, hide the broken
  UI's layer with `document.documentElement.style.display = 'none'` through `ui_eval`.


## Paving in spikes, wedges and gaps round paths that enclose a lawn

- **Seen:** 2026-11-26, St. Augustine's Flagler College courtyard (the user's review level): the paths round two
  circles came out as jagged light wedges over the lawn with holes in the paths; curbs fine.
- **Recognise it:** the paving cells (zoom/curbcheck rasters) look right, the mesh triangles (plot them) do not; the
  slab's area exceeds the paved cells' area. Happens where sidewalks and paths close a loop, the lawn a hole in one
  outline; a change far away (a corner joining two sidewalks) can bring it on.
- **Cause:** buildPavedMesh clipped the outline and each hole to every 4 m square on its own; the clipped outline
  was the whole square with seams along its edges, the hole on those same edges, and the triangulation broke.
- **Fix:** 4eadc23, squares holding a hole use polyClip.difference first. Probe: dump the tile
  (scratch/swaudit/paveddump/hook.mjs) and mesh it with scratch/stagsw/probe/meshtile.mjs / persq.mjs.

## A picture laid over the Leaflet map is the wrong size between whole zoom steps

Seen 2026-11-30 (the user, on a turned area in the 2D preview): the satellite picture slid off the outline and the
roads when zooming in and out. How to recognise it: right at the zoom the map opens at, wrong after a wheel step that
ends on a fractional zoom or far out, and the error is a whole number of pixels per metre (512 px where 313 was due).
Cause: `map.latLngToLayerPoint` rounds to whole pixels, so a size taken from the distance between two near points is
rounded too (a metre is 1 px at 0.59 px per metre). Fix: `map.project(latlng, zoom)` (unrounded) over a long
baseline, less `map.getPixelOrigin()`: `services/turnedOverlay.js`, test `tests/turnedOverlay.test.mjs`. Check tool:
`scratch/verify-pw/turned_zoom_probe.mjs` logs the picture's size after each wheel step.

## On a turned map, something is drawn smaller, unturned and off its ground

Seen 2026-11-30 (the user, 0.3.8): in the 3D preview of a turned area every building, road and tree stood off the
ground picture, gathered toward the middle and not turned. How to recognise it: right on a north-up map, wrong on a
turned one, by tens of metres. Cause: code that places things by `bounds.west/east/north/south`. On a turned map
those are the north-up box ROUND the map (wider than the map, and not its axes). Fix: `frameUV(bounds, lat, lng)`
for a place and `mapWidthMetres(bounds)` for the width (services/mapFrame.js); services/export3d.js did neither, and
the terrain mesh took its height scale from the box. Test `tests/export3dTurned.test.mjs`. The level export was not
affected: checked by exporting the same place north-up and turned and fitting one onto the other
(`scratch/rel038/turnfit.py`: objects within 1 cm, ground heights within 10 cm over 81 m of relief). Grep for
`bounds.east - ` when adding anything that reads the map's size.

## Sidewalks (or any tile's meshes) missing up close near one object, there from far away

- **Seen:** 2026-12-01, the user's "Spanish Street" level with the texture pack: no sidewalks or curbs along some streets, though the level's sidewalk tiles were all there (16 objects, thousands of vertices in view) and a ray from above still hit the curb's collision.
- **Recognise it:** the missing stretch is one whole tile; that tile's `.dae` has a node whose name ends in digits beside nodes that do not (`plazas_PavingStones037` beside `sidewalks_a`).
- **Cause:** the game reads a number at the end of a mesh's name as its detail level (the size on screen from which that mesh is drawn). A mesh named after a texture set's id made itself a second detail level of the tile's shape, and the other meshes were then drawn only at the other level.
- **Fix:** mesh names never end in a digit: `services/plazas.js` names a pack-paved square `plazas_pack_<id>_set`, and `shapeMeshName` in `services/beamngModelFiles.js` guards every mesh the tile writer names. Test in `tests/groundTexturePack.test.mjs`. When naming a mesh after data (an id, a count), end the name with a letter.

## Two test levels with the same name: the second shows the first one's meshes

**Seen:** 2026-12-02, comparing Round paved area outlines off and on (two desktop exports of the same place, both
named `dainava`). The "on" level showed the "off" paving, corner for corner; the level's own files were rounded.

**Cause:** the game compiles each level mesh (.dae) to `temp/levels/<level>/.../<mesh>.cdae` and reuses the
compiled copy while it is newer than the .dae inside the zip. Export both levels first, load the first, and its
compiled meshes are newer than the second zip's: the second level loads the first one's shapes.

**Fix:** before loading a second level of the same name, delete that level's folder under `temp/levels/` (a literal
path), or give each export its own level name.

**The same from a chunked level, every time (2026-12-12, thecoachtoma's "jumbled mess", a 4-chunk level of Kaunas):**
buildings, sidewalks and squares stood in the wrong places while roads, terrain and paint were right. The level's own
files were correct (plots scratch/reports/toma1212/: models, roads and layer map line up; the level loaded clean on a
machine that had never loaded that name). `services/zipStreamWriter.js`, which writes every chunked level's zip,
stamped each entry 1980-01-01, so any compiled mesh the game already held for the same path was "newer" for good:
a level exported again under the same name kept the earlier export's meshes. Since 0.3.11-dev.1 every map over 2048
goes through that writer. **Fix:** the writer stamps the export's own time (zipEntryDate, the local clock), as the
one-grid export always did. A level exported with dev.1 still needs its `temp/levels/<level>` folder deleted once, or
a new name.

## Desktop test build: two draft releases for one tag, signing fails

**Seen:** 2026-12-02, v0.3.10-dev.5. The Windows and Linux build jobs each ran electron-builder's publish at the same
moment, each found no release for the tag and created one: two drafts named the tag, the Windows files on one, the
Linux files (and both checksum files) on the other. `sign-manifest` downloads by tag, found only `latest-linux.yml`
and failed ("the release does not hold both latest.yml and latest-linux.yml"); publishing was skipped.

**Recovery (done that day):** list the drafts with GraphQL (`releases { databaseId tagName isDraft releaseAssets }`;
the REST list hid them), download the Windows draft's four files by asset id, check them against
`SHA256SUMS-win32.txt`, upload them to the other draft (uploads.github.com, by release id), delete the emptied
draft, then `gh run rerun <run> --failed`.

**Fix (not made yet):** create the draft release once before the build jobs (a small job they `need`), so neither
build job creates one. See the backlog.

## A river stands lower on one side of a chunk seam (a pale band across the water)

**Seen:** 2026-12-08, Chicago 4096 in four chunks: the South Branch at 4.39 m north of y 0 and 3.14 m south of it,
where one grid holds 4.39 m for another 300 m.

**Cause:** `geoToWorldPoint` clamps a place to the terrain's bounds. For one grid that is right (Generate cuts the
map data to the map). A chunk holds the whole level's map data, so every river point outside its window landed on
the window's edge: the "river" ran along the edge, read the ground there, and the never-rising rule carried the
lowest of it down into the chunk.

**Fix:** in a chunk, rivers are planned with a projection that does not clamp (`services/chunkSeamRivers.js`
`freeProjection`), nodes outside the window take no height from the chunk's ground, and each finished chunk hands
its planned surfaces to the chunks after it (`finalRivers`, taken as roads' heights are). The export log has a
"River surfaces in this chunk" line. Anything else that walks a line of the map data in a chunk and reads
`geoToWorldPoint` for points outside the window has the same trap.

## A tunnel folds back on itself where a street's two carriageways part and meet again

**Seen:** 2026-12-07, Chicago, Lower Wacker Service Drive at North Garvey Court: one tube 22 m wide at a portal.

**Cause:** `chainTunnelParts` took the longest path through a group of joined tunnel ways as the main tunnel,
simple in its ways but not in its junctions: along the service drive, down one carriageway of Garvey Court to the
fork, back up the other.

**Fix:** the main path never passes a junction twice, never turns back by more than 120 degrees at a fork, and a
right-angle turn counts as 15 m less length (`services/beamngTunnels.js`). A branch runs on through a fork along
the part most in line. Diagram: `scratch/riverhole/chain_before_after.png`.

**Seen again, 2026-12-11** (the structures test level's forked tunnel): a side tunnel longer than the main tunnel's
last part was taken as the main tunnel, and the street's own far end was left on the ground over the hill. Now a
part of a lower road class than the group's highest counts for half its length (as a `_link` does), and a branch
ends where it rejoins the main tunnel instead of running on down the next side tunnel. Diagram and shots:
`scratch/coverage/fork/plan_before_after.png`, `a.jpg`, `b.jpg`, `c.jpg`, `o.jpg`.

## Two exports of the same place paint about 0.1 % of the terrain differently

**Seen:** 2026-12-07, any two runs (one grid too): Grass and gravel swapped with the default material in a speckle.

**Cause:** the generated ground texture's grain came from `Math.random` (`services/osmTexture.js`
`createNoisePattern`); where it tipped a pixel across a material's colour threshold, the paint differed.

**Fix:** the grain is seeded from the colour, the same every time. Two Generates now give identical textures
(`scratch/chunkab/texhash.mjs`), so two exports can be compared square by square (`scratch/chunkab/layers.py`).

## In a chunked map a tunnel is bored in one chunk and left on the ground in the next (streets over it on high decks)

**Seen:** 2026-12-08, Chicago 4096 in four chunks: the station tracks south of Union Station (33 ways, 1.7 km) were
bored for 963 m by one chunk and left on the ground by its neighbour and by the one-grid export. West Adams and
South Canal Street, which cross them, stood on decks 8 m over the street.

**Cause:** a chunk whose grid cuts a tunnel sees one end of it. The tests that need both ends pass by default there:
how deep a cut-and-cover box's trenches would dig (`cutCoverDig`, measured on the approaches) and how much of the
road is under ground. Each chunk made its own verdict from its own part.

**Fix:** the verdict is made once for the level (`services/exportBeamNGLevel.js` `levelTunnelVerdicts`). Every
planned tunnel that a chunk's grid cuts is solved whole, by the export's own road and tunnel steps, on a window of
the map round it with 350 m to spare (the road generator stops after the tunnels: `tunnelsOnly`). The plan keeps
"built" or "left on the ground" for its ways and the solved line (`services/levelTunnelPlan.js` `setVerdicts`,
`verdictForWays`); every chunk follows it, and an end cut by a chunk's grid takes its height from the solved line.
A cheaper solve on the level's map without the approach roads agreed with the one-grid export on only 43 of 68
tunnels, so the real steps are used. Check: `scratch/chunkab/tunnelcmp.py <one-grid report> <chunked zip>` lists
the ways whose verdict differs.

**Seen again, 2026-12-11** (Chicago, Carroll Avenue, a road tunnel and a rail tunnel side by side across a seam):
both chunks built it, but one as a low box and the other as a bore with a 60 m open cutting (a portal in the middle
of the tunnel), and the second chunk followed the first one's heights 4.1 m down, its roof 0.3 m over the rails.
The verdict passed only built / left and the heights of the cut ends. Now the level's solve also passes its kind
(bore, low box, cut and cover: `solveTunnel` `levelMode`, tried first) and its height at every station, by the
tunnel's own ways (`solvedZForWays`), which comes before a finished neighbour's heights. Check:
`scratch/chunkab/tunbox.py <zip> x0 x1 y0 y1` lists the tunnel models in a box; the chunked level's now match the
one-grid export's. Shots: `scratch/chunkab/drive2/a.jpg`, `b.jpg`, `o.jpg` (before: `scratch/chunkab/drive/`).

## A wall across the road or track inside a tunnel, where a building is mapped over it

**Seen:** driving a low tunnel under city blocks, a plain wall stands across the tube (Chicago, the tracks under the
blocks along Carroll Avenue, 2026-12-11; the same in a one-grid export). A ray along the tube stops at it;
`scratch/chunkab/rayhit.py` names the model: a building tile (`bld_*.dae`), not the tunnel.

**Cause:** a building's walls start 0.6 m under the lowest ground of its outline. Where the survey shows the tunnel's
own level there (an open trench beside the block, the ground under a lid), that foot lies under the tube's floor, and
the wall mapped across the tunnel's line stands in the tube.

**Fix:** `tubeOpenings` (services/buildingDetails.js): a stretch of wall that lies in a built tube, between its floor
and its roof, starts on the tube's roof. The tubes come from `tunnelTubes` (services/beamngTunnels.js). The export log
counts them ("Buildings over tunnels: ..."). Test scene: "building over the rail tunnel mouth" in the structures level.

## Tunnels side by side stand in each other (a headwall or a tube wall across the neighbour's track)

**Seen:** two or three single-track tunnels a few metres apart, each mapped as its own way with its own length
(Chicago, the three tracks south of Union Station, 2026-12-11): each was solved alone, so a shorter one's headwall
and wingwalls stood across the longer one's track and the tubes cut through each other.

**Cause:** nothing looked at a tunnel's neighbours.

**Fix (services/beamngTunnelGrading.js, `tubesCollide` / the "Tunnels side by side" block):** a tunnel whose tube would
cut into a longer one's, along it and within the widening's reach, is built as part of that tube: the longer tunnel
widened for it portal to portal, the shorter one's track on along whatever it is drawn on (also a switch part-way
along another way) and out through the same cutting. Three things go with it, each seen wrong on the way:
- the ways such a track runs on inside the tube are on the tube's floor however much ground lies over them
  (`takenIn`, read by `tubeAt` in beamngDecalRoads.js);
- the roads' terrain composition does not dig the hill down to them (their span is recorded like a gallery's
  inside), otherwise a slot of hillside opens into the tube 40 m from its mouth;
- tunnels that are only near each other, not in each other, pull their headwall and wingwalls in
  (`fitBesideRoads` with the neighbouring tunnels).
Test scene: "side-by-side rail tunnel 1..3" in the structures level; shots scratch/coverage/side/ru.jpg.

## A paved slab or sidewalk inside a tunnel's mouth

**Seen:** a piece of sidewalk standing in the tube just inside a portal (Chicago, 2026-12-11), where the survey shows
the trench floor and a footway is mapped at street level over it.

**Fix:** the paved sidewalks' "no paving here" mask (the sea's) also takes the terrain squares opened for tunnel mouths
and every square whose ground lies inside a tube between its floor and its roof (`markGroundInTubes`).

## A side tunnel that leaves a tunnel through its wall

**Seen:** a tunnel-tagged road branching off inside another tunnel and leaving sideways (the structures level's
"forked tunnel service drive"): left on the ground with "a ramp leaves the tube in a bore of its own", its bay in the
main tube ending at a wall.

**Fix (`sideTunnelStart`, services/beamngTunnels.js):** the main tube is widened beside the side road (a bay) up to the
station where that road with its own tube has room beside the main wall; the bay ends there in a wall across, and the
side tube starts just inside it, through an opening in that wall as wide as its mouth. The side tunnel is then solved
as a tunnel of its own with no portal at that end, at the main road's height. A first try that only opened the main
wall where the side road passed it left the stretch between wall and side tube open to the sky under the terrain.
Not built: a side road leaving at more than about 65 degrees from the tube's line (logged, left on the ground).


## A paved footway stops some metres short of its underpass

**Seen:** in the structures test level (2026-12-12) the asphalt footway to the footpath underpass ended about 14 m
before the mouth, bare ground between the slab and the underpass's apron.

**Cause:** the paving keeps clear of each tunnel's footprint, the tube and its approach cuttings
(`tunnelFootprints`, services/beamngDecalRoads.js). A path's underpass has the path itself as its approach.

**Fix:** for a path's underpass (`t.foot`) the footprint is the tube alone; the path's own paving runs to the mouth.
Check: the slab's vertices along the path in `sidewalks_*.dae` reach the mouth (gap only over the tube).

## A chunk's log calls a tunnel part "a mismatch with the level" though the level is right

**Seen:** Chicago 4096 in chunks: "this chunk's part cannot be built ... a mismatch with the level" for ways the
whole map builds.

**Causes, each now told apart in the log (services/beamngTunnelGrading.js):** the part's answer was read at its
middle vertex, not its middle by length (`partWhere`); the part lies past the end of the whole map's tunnel line or
beside its open cutting (`pastLevelLine`, `solvedPlaceForWays` in levelTunnelPlan.js): on the ground as in the whole
map; the part lies wholly in the chunk's margin (`chunkOwns`): nothing of it is kept from that chunk, its owner
builds it. A line that still says "mismatch" is a real one.

## FS:fileSize of a test zip over 2 GB reads 1.8e19

The game's `FS:fileSize` overflows on files over 2 GB (a 3.4 GB level zip reads 1.8446744072801e+19). The copy is
fine; compare sizes with `ls -l` on the mods folder for such a zip.


## Trees or their boughs lying across a road in woods

- **Seen:** a jungle road with a trunk at the verge and boughs or roots across the lane (2026-12-12, Araku).
- **Cause:** the clearance was one figure for every tree (2 m from the edge). Some models sprawl far at ground level:
  tro_tree_1_filler 12.2 m, tro_tree_2_filler 10.1 m below 4.5 m, the junipers 5-7 m.
- **Fix:** every model's reach below 4.5 m and below 2 m is measured from its mesh (scripts/build-tree-library.py,
  columns 4 and 5 of TREE_GROUPS) and kept off roads (beamngStageObjects.js exportVegetation). After a game update
  re-run the generator. A model the library does not know keeps the plain margin: the export log counts them.

## No grass to be seen on a very big level whose ground is models

- **Seen:** "Grass clumps: ... held to 0.013/m² by the 1500000 instance cap" in the log; bare ground in game.
- **Cause:** the cap spread evenly over 100+ km².
- **Fix:** along the roads first when the cap leaves under half the asked density (grassClumps.js clumpPlacements,
  roadDistanceGrid). Away from roads such a level still has no 3D grass: the cap is the Forest's load time.

## Paved squares stand back from a road in straight steps, bare ground between

**Seen:** beside a wide street, the paving of a pedestrian square or paved car park ends a metre or three short of
the asphalt over one stretch, a wedge of bare ground (or the road's ground paint) between, with a step where the
next piece of road begins (thecoachtoma, Kaunas Savanorių pr., 2026-12-12; plots and game shots in
scratch/reports/toma1212/: plaza_zoom1.png, game_before.jpg, game_after.jpg).

**Cause:** `buildPlazaMeshes` cut a square by each road piece's one half width (its widest), while the surface is
drawn by the half at each node where the road tapers or gains a lane (`halfAt`).

**Fix:** the cut follows `halfAt` node by node (services/plazas.js). Anything else cut back from roads must use
`halfAt` too, as the sidewalks do (beamngPedestrian.js, beamngSidewalks.js).
The same cause moved a mapped tree out of its bed (same report, later the same day): the vegetation's road strips
(`buildClearanceIndex`) took the widest half too, so a tree in a bed beside the narrow stretch counted as standing on
the asphalt and went 1.8 m aside. The index takes `halfAt` now; the furniture and vegetation callers pass it.

## The desktop window freezes when Setup > Downloads and storage opens

**Seen:** a delay of seconds on opening the section (clicks to close it queue behind it), again after changing either
setting there (user, 2026-12-12).

**Cause:** `desktop/main.js` `storageInfo()` sized four folders with `readdirSync` / `statSync` inside the IPC
handler, on the main process: 405,000 files in the user's data folder (354,000 of them the download cache), 4 s with
the disk cache warm, longer cold. The whole window stops while the main process is busy.

**Fix:** the settings come back at once; the sizes are a second call (`desktop:storageSizes`), counted through
`fs.promises` in the background, one count at a time, the last count kept until a job, a trim or a clear changes the
folders. Test: `scratch/verify-pw/e2e_desktop_storage_speed.mjs` (120,000 seeded files). **Rule:** nothing in an IPC
handler walks a data folder synchronously. Still sync: `trimDownloadCache` / `trimStepCache` (app start, a job's end,
a cache-size change).

## Road mode: "No way along the roads to there" on a road that routed before

- **Seen:** glitter_shitter, Discord 2026-12-13, desktop 0.3.11-dev.4, a mountain road in India: after waypoints
  were removed, no new point could be kept on the road. Not reproduced here (scratch/verify-pw/e2e_road_araku.mjs
  routes along that road before and after the change), so the two causes below are found by reading, not proven.
- **Cause 1:** a road leaving a read's box is cut at the edge into pieces numbered per read (`<way>_seg_0`, `_seg_1`,
  services/osm.js clipFeaturesToBounds), so one id names different pieces in different reads. A box read again was
  answered from one list merged by id, which kept one piece per id: winding roads lost stretches once a second box
  was read. Now a box read again is answered from that read's own roads (services/roadPick.js roadsOfEarlierRead).
- **Cause 2:** the roads were read with 700 m of room round the two points; a mountain road swings farther out. When
  no way is found the roads are read once more with 3 km of room.
- **Also:** a click more than 250 m from any drivable road said "No way along the roads"; it now says there is no
  drivable road near (error_noRoadNear). The log line "[Road mode] no way: ..." gives both distances.

## Painted lines running across the road at a piece's end ("knots")

- **Seen:** thecoachtoma, Discord 2026-12-13 and 12-14, Kaunas (their own OSM file with placement and lane-width
  tags): at the end of a road piece an edge line runs across all the lanes, or overshoots the end, crosses and comes
  back; a patch of bare ground at the joint. 15 bent lines in their 8192 level (v_kr_v_s_pr).
- **Recognise it:** in the level's DecalRoads, a line (m_line_white...) whose last or first node is mirrored to the
  other side of its road: a turn of 90 degrees or more at the end (scratch/reports/toma1213/bends.py lists them;
  marks.py draws a box).
- **Cause:** a road piece whose length is a whole number of node steps plus a little (16.002 m at 2 m steps) was
  laid out with a node at the last full step and the exact end 2 mm after it (resampleGeometryToSpacing appended the
  end unless it was within a micrometre). Three places then read the road's direction from that pair alone:
  offsetNodes (every line beside the road), the move of a placed way's nodes off its mapped line, and the end
  carried past a joint for a placed piece (up to 4 m, then carried back up the road). 14 such ends in one 1 km square
  of Toma's map; only some became knots (it takes a move that turns the pair round).
- **Fix:** at the source, services/beamngRoadNodes.js: a last step under 0.3 m (or a quarter step) is merged into
  the step before it. As a guard, services/beamngWidthTapers.js steadyDirAt reads a direction from nodes at least
  0.3 m apart, used in all three places. Toma's map rebuilt: 15 bent lines down to 0
  (scratch/reports/toma1213/k54_cmp.jpg, game_k54_after.jpg).
- **Two more bent lines there were tapers, not knots** (k24_cmp.jpg, p95_cmp.jpg): a road is cut into pieces where
  driveways meet it and where its tags change, and a taper was held to 45 % of the one piece at the joint: 4 m of
  narrowing in 5 m (V. Kreves pr.), 3 m in 1.8 m (Pramones pr.). Now (findWidthTapers): a taper too long for its
  piece runs on through the pieces behind it (same road, straight on, as wide, same lanes); and where the wider end's
  lanes were measured (width:lanes) and the narrower piece has no width tag at all, the narrower piece widens to the
  measured one instead of the measured one narrowing. The export log counts both.
- **Test scenes:** roads level Q (knots; it bends four lines with the two fixes switched off), R (short piece
  taper), S (default width into measured lanes), row y -895.
- **Test areas:** toma_full (the whole map, flat ground), toma_chunk11; scratch/reports/toma1213/crop.py cuts a
  smaller area from a bigger one. The 512 px zip of 2026-12-13 (pramon_s_pr) does not have the knots.

## A road's surface drawn as rows of grey triangles ("slivers") on a big level

- **Seen:** thecoachtoma, Discord 2026-12-14, Kaunas Savanorių pr. by a bus stop (their 8192 level in 16 chunks), also
  their "a bunch of road decals don't appear" on bigger exports: some 50 m of carriageway drawn as a sawtooth of grey
  triangles, the ground showing between.
- **Recognise it:** only on levels built in chunks, where a road crosses a chunk seam (level x or y a multiple of the
  chunk's size). The surface DecalRoad has two nodes well under a metre apart in the middle of its run
  (scratch/reports/toma1213/closenodes.py lists them: 227 of 9602 wide roads in that level, 0 in a level of one piece).
- **Cause:** the road is cut at the chunk core's edge and a node put there (beamngLevelFiles.js cutNodesTo); the road's
  own next node could lie centimetres from it. Joined back across the seam (chunkMerge.js) the road had an inner step
  of 0.2 to 0.4 m between 2 m steps, and the game draws a wide DecalRoad with such a step as slivers along its whole
  length. Proven in the game: deleting the one node and regenerate() draws the road whole; distanceFade and
  renderPriority make no difference.
- **Fix:** the cut leaves out the line's own node within 1 m of the node put on the edge (CUT_MIN_STEP_M), when the
  piece keeps three nodes. In a rebuild 6 of 9589 wide roads keep a step under 0.5 m (junction and taper nodes, none at
  a seam, all drawn whole in the game). Pictures scratch/reports/toma1213/game_slivers_before.jpg, game_slivers_after.jpg
  (camera -912, 14, 70 looking straight down). tests/chunkCut.test.mjs.
- **In-game trap met on the way:** a screenshot taken right after a change (regenerate, a camera move) can still show
  the frame before it; wait about 5 s.

## A turn arrow standing on the centre line

- **Seen:** thecoachtoma 2026-12-14, Savanorių pr.: a double centre line running through a turn arrow.
- **Cause:** the lines are painted at the mapped lane widths (width:lanes, :start, :end, a lane opening from nothing),
  the arrows stood in equal lanes (beamngTurnArrows.js), so with unequal lanes an arrow could land on a line.
- **Fix:** the carriageway record carries the painted lanes' boundaries at each node (laneBounds, the same frame the
  lines use, tapers included); each arrow stands in the middle of its own lane there, sized to it, and a lane under
  1.5 m wide at that place gets none. A second cause, same sight: ways of the same tags are drawn as one road, and a
  way ending along that road found no carriageway (matched by the first way's id and the road's ends only), so its
  arrows were set out from the way's own line and a guessed width, on the centre line where the way is mapped along it
  (placement). The carriageway now lists every way in it (wayIds) and the arrows stand on its lanes where the way
  ends. Equal lanes remain the fallback (no carriageway found, the count of tagged turn
  lanes not that of the painted lanes). The log says how many approaches used the painted lanes. Roads test level
  scene T; tests/junctionMarkings.test.mjs; scratch/reports/toma1213/arrowlines.py lists arrows near a line.

## The centre line and lane lines gone for a few metres at each joint of a road mapped in short pieces

- **Seen:** thecoachtoma 2026-12-14, Pramonės pr.: "the centre line is missing" where the lanes change, lane lines
  meeting in a point there.
- **Cause:** painted lines are cut where they run onto another road (beamngRoadLayers.js cutPaintAtOtherRoads); a road
  left alone itself and the piece it continues into, but not the piece after that. A piece's end reaches its half width
  and the lines' 2 m margin back along the road (round ends in roadMarkingCuts.js), so over a piece of 8 or 10 m the
  piece two joints on cut every line for about 5 m at each joint. The junction trim was not involved.
- **Fix:** the walk goes on through joints of exactly two roads until 30 m of road lie between (PAINT_CUT_CHAIN_M). A
  side road's junction still stops it. Before/after scratch/reports/toma1213/v_pram16_cmp.jpg; test area `toma_pram16`;
  roads test level scene U; tests/paintCutChain.test.mjs.

## Small paved areas drawn by hand are bare ground

- **Seen:** thecoachtoma 2026-12-14, Savanorių pr.: paved pieces drawn by hand (highway=pedestrian, area=yes) not built.
- **Cause:** plazas.js left out every square under 12 m² (a floor meant for courtyards found between buildings); the
  pads between street trees and at the kerb are 3 to 10 m².
- **Fix:** a mapped area is laid from 0.5 m² up; the 12 m² floor stays for courtyards. The log line "Plazas left out"
  counts what was left out and why (too small, too big, nothing left once cut round roads, buildings and water). Roads
  test level scene V; tests/courtyardPlazas.test.mjs.

## A stone walk's edge on the sidewalk is teeth 4 m long ("sawtooth footpaths")

- **Seen:** the user 2026-12-14, thecoachtoma's Kaunas, Taikos pr. (level -450,-410): beside the street the sidewalk
  changes paving along a line of big teeth, as if two footpaths overlapped.
- **Cause:** a walk mapped with a stone or brick surface a few metres from the kerb (footway=sidewalk,
  surface=paving_stones, width=3). The paved model fills the band from the kerb to the walk's far side; each of its 4 m
  triangles took one paving whole, by its middle (beamngSidewalks.js PartBuilder.tri with paveAt), so the edge between
  the stone strip and the plain slab ran along the grid's squares. A street at an angle to the grid makes it a saw.
- **Fix:** `splitByPaving`: a slab triangle the edge runs through is cut along it (down to 2 m pieces, the last cut at
  the crossing), each piece in its own paving. Log line "Sidewalks: N slab triangle(s) so far cut along the edge of a
  walk ...". Before/after scratch/reports/toma1213/saw_cmp.jpg; test area `toma_saw`; roads test level scene W;
  tests/splitByPaving.test.mjs.

## Turn arrows stand on the other road's edge line where two roads run into one

- **Seen:** 23 of 906 arrows in thecoachtoma's Kaunas (2026-12-14): entries to roundabouts, slip roads, the two halves
  of a divided road joining (Kovo 11-osios g. at VI forto žiedas, Šiaurės pr., Pramonės pr.).
- **Cause:** the surfaces of the two roads overlap for some metres before their shared node; each road's arrows stood a
  fixed distance back from the end, inside the overlap, where the other road's edge line runs.
- **Fix:** beamngTurnArrows.js lays the whole row out, and while any arrow of it is on another road's surface
  (roadMarkingCuts.js carriagewaysAt, beside the road, not round its end) moves the row back a metre at a time, to 30 m;
  with no clear place the approach gets none. Only roads meeting it at that end count (the other half of a divided
  road drawn close beside moved rows through the junction behind, first try), and a row stays on its own way.
  Kaunas whole map: 24 arrows within 0.9 m of a line before, 8 after, 65 rows moved, none lost. The lane boundaries the arrows use also carry a split branch's lane shift
  now. Log: "N row(s) of arrows moved back ...". Before/after scratch/reports/toma1213/arrows_merge_before.png,
  arrows_merge_after.png; test area `toma_rbt`; roads test level scene X.

## Unnamed roads carry a bus route's name

- **Seen:** thecoachtoma's Kaunas, 2026-12-14: roundabouts and slip roads named "Trolleybus 11: Islandijos pl. =>
  Kaniūkai", "Flixbus N1323: Vilnius, autobusų stotis => Berlin ZOB" (33 road pieces). Their file has those ways with
  no name (noname=yes); the name is the route relation's.
- **Cause:** our reader (osm.js parseOverpassResponse) gave every way of a route or site relation the relation's
  highway, name, surface, layer, bridge and tunnel where the way had none. The name is part of what joins ways into one
  road and of what the width tapers count as the same road, so such a piece counted as another street.
- **Fix:** a route's name (type=route, superroute, a network, route=*) is no longer handed down; a site's still is.
  tests/osmClip.test.mjs.

## Arrows across the lane lines where turn:lanes and the lane count disagree

- **Seen:** Kaunas, Taikos pr. (OSM way 1224790972): lanes:forward=3 with
  turn:lanes:forward=reverse|through|through|through;right (four). The next way has lanes:forward=4: the 3 is the
  mapper's slip.
- **Cause:** four arrows set out in equal lanes over three painted lanes: each across a lane line.
- **Fix:** an approach whose turn lanes are not as many as the lanes mapped for that direction (lanes:forward /
  lanes:backward; lanes on a one-way) gets no arrows; the log names the ways ("N approach(es) left without arrows,
  their turn lanes not as many ..."), so the tags can be put right. Roads test level scene Y;
  tests/junctionMarkings.test.mjs.

## "Missing Terrain texture: /" in the log, coloured specks in one ground material up close

- **Seen:** 2026-12-15, the first Snow terrain material: about 90 lines of `TerrainCellMaterial| Missing Terrain
  texture: /` per level load.
- **Cause:** a TerrainMaterial with empty texture slots. The game packs all fifteen (ao, baseColor, height, normal,
  roughness; each Base, Detail, Macro) for every material, used or not: a strength of 0 does not excuse a slot.
- **Fix:** fill every slot with a real PNG under `/assets/materials/terrain/...` (a dds-only texture is no good for a
  TerrainMaterial), strengths at 0 where it should not show. tests/snowGround.test.mjs checks the winter materials.

## Snow (or any ground painted late) speckled with pastel colours up close

- **Seen:** 2026-12-15, Kaunertal: the snowfield beside the road grey-white with peach and mauve specks.
- **Cause:** the snow was painted into the base texture before the satellite's detail was blended in, and the image
  was of some summer: its grain and colour over the snow were the rocks and the building site under it.
- **Fix:** the snow is painted after the satellite detail (osmTexture.js, the Game-texture generator). Test exports
  cache the base texture as `scratch/levelprobe/data/<area>/gametex.png`: delete it after changing the painter.

## An ice road is pink

- **Seen:** 2026-12-15, the terrain test level's ice road, mauve-pink from above.
- **Cause:** the only shared ice texture, Gridmap's `m_gm_ice`, has a flat mauve-grey base colour made for its
  test pads.
- **Fix:** `mapng_road_ice` takes the shared snow ground's near-white colour tinted ice blue, smooth and slightly
  mirror-like, with Gridmap's ice normal map (beamngRoadStyles.js UNPAVED_ROAD_MATERIALS.ice).

## The texture has snow where the ground material is rock (or the other way round)

- **Seen:** 2026-12-15, Kaunertal: half the base texture white, 1 % of the ground Snow.
- **Cause:** three passes each asked "is this snow?" their own way: the material layer paints mapped areas (scree,
  bare rock) first and lets the land cover fill what is left; the texture and the roads asked the land cover alone.
- **Fix:** one rule: the smallest mapped area round a place decides (a glacier is snow, any other area with a ground
  of its own is not), and unmapped ground follows the land cover's smoothed snow edge
  (osmTerrainMaterials.js buildSnowGround; the texture's paintLandCoverSnow holds mapped areas back the same way).
  Draw both with `scratch/bng041/terplot.py <zip> <out.png>` (material layer left, base texture right).

## Signal lamps go dead after rebuilding the shape material library

- **Seen:** 2026-12-03 and again 2026-12-15 (after the rebuild on BeamNG 0.41): `tests/shapeMaterialsSignals.test.mjs`
  fails; in the game the vehicle signal heads would show East Coast USA's animated cycle texture, not lamps the
  signal system switches.
- **Cause:** two materials in the game answer to the name `trafficLight` (West Coast USA's instanced one, East Coast
  USA's `trafficlight` for its pedestrian head). `scripts/build-shape-material-library.py` takes whichever it meets
  first, and that changes with the game's files.
- **Fix:** the script keeps `prop_library/trafficLight` as it stands in the file (its PINNED list) and prints
  "kept as it stood". Add a name there when another material must not be replaced by a rebuild.

## A new model's tag makes "the model catalogue is well formed" fail

- **Seen:** 2026-12-15, merging the 0.41 models: `maxspeed=30 mph`, `species=Pseudotsuga menziesii`.
- **Cause:** a tag in `refs/output/tag-library/use/final.json` may not hold a space; and tags that OSM does not have
  (`man_made=snow_pole`, `hazard=side_road`) must not be invented: check the wiki first (Key:hazard lists the values).
- **Fix:** correct the tags in `use/final.json`, then `build_organizer.py` and `node scripts/tag-library/from-catalogue.mjs`.

## The app stops answering on the street map in a large window

- **Seen:** 2026-12-15 (mcct, a 21:9 screen, 0.3.11 desktop): choosing an area was laggy, then the window froze for
  minutes; again after a restart. Reproduced in the web build at 3440 x 1380 over Poland: one zoom step in from the
  country view and the page answered nothing for over seven minutes.
- **Cause:** MapNG's own street map is drawn in the page (protomaps-leaflet). The renderer keeps the placed labels of
  16 tiles per zoom and drops the farthest tile's when a 17th is laid out. A large window shows 80 tiles and more:
  laying out one drops another still on screen, a label over a tile edge has that one drawn again, it is laid out
  again and drops a third, without end, on the main thread (the paused stack: layout > onTilesInvalidated >
  rerenderTile > renderTile > layout).
- **Fix:** services/ownBaseMap.js gives the layer room for every tile the screen can show, with a ring, twice
  (`labelledTilesFor`, `roomForLabels`); a test checks the renderer still takes the count there. Check with
  `BYPASS=... W=3440 H=1380 node scratch/verify-pw/lag_street.mjs` (zooms and drags over Poland with the CPU slowed
  four times; before: "page not answering", after: longest task 0.25 s).

## A cut-out model shows black where it should be see-through

- **Seen:** strings of Christmas lights as black bands with the bulbs on them (Winter Wonderland, in game 2026-12-15).
- **Cause:** a version 1.5 material is cut out by its `opacityMap`, not by the alpha of its `baseColorMap`.
  `alphaTest` alone does nothing without one.
- **Fix:** give the stage an `opacityMap` (the same texture works when it has an alpha channel), with
  `alphaTest`, `translucent: true` and `translucentBlendOp: 'None'`, as the game's chain link has
  (services/winterWonderland.js `xmasLightStage`, `XMAS_LIGHT_FLAGS`).
- **Which channel:** the cut reads the opacity map's alpha channel. The decorated tree's own alpha texture
  (christmas_tree_alpha_a.dds) as the opacity map cut the whole tree away; its colour map, whose alpha holds the
  needles' shape, is the one to give.
- **Also:** the game's old Christmas models (art/shapes/winter) have no material definitions left in 0.41; a level
  that uses their textures brings its own material. An emissive strip at 2500 nits blooms into white bars on the
  horizon by day; 1000 is enough at night.

## A game model draws bright orange

- **Seen:** the game's Christmas tree, presents, snowman and Santa (art/shapes/winter) as flat orange shapes.
- **Cause:** the game ships the models and their textures but no material for them any more (0.41): orange is the
  engine's "no material".
- **Fix:** the level brings a material whose `mapTo` is the model's own material name, over the textures beside the
  model (services/winterWonderland.js `getWinterDecorMaterialDefs`). Read the names from the DAE
  (`<triangles material="...">`, less the `-material` ending). Leave alone a name the game still defines, even
  empty (`candycane`): use the model's other variant.
- **Check:** `python3 scripts/coverage/check_coverage.py <zip> <region>` lists models with undefined materials.

## A turned map built in chunks: roads, water and buildings a quarter turn off the ground

- **Seen:** mcct, Discord 2026-12-16, desktop 0.3.11 and 0.3.12: an 8192 map (16 chunks) with the area turned 90
  degrees on the 2D map. In game: trenches cut across hillsides, sheets of water lying on slopes, a lake as a patch of
  squares, roads through the air, "the export still isn't working at all". The same place north-up exported well,
  which is why it was not reproduced on 2026-12-15 (the report was read without the turn). The export report gives it
  away: `terrain.bounds.angle` (90) in export_report.json, "Turned" in the report text.
- **Cause:** a chunk is cut from the finished map (services/squareChunks.js). Its heights were the turned map's, but
  its bounds came from `adjustBounds`, which gave the north-up lines of the box round the map and dropped
  `angle` / `frame`. Every chunk then laid its roads, water and buildings north-up over ground that was turned: on the
  check area the road nodes were a median 89 m from where the one-grid export puts them. Turning was built for one
  grid in 0.3.8; chunks for square maps came later and no check ran the two together.
- **Fix:** `windowBounds` in services/mapFrame.js: a window of a turned map is a turned map about its own centre,
  measuring by the whole map's metres per degree (`frame.kLat`), so its squares are the map's exactly;
  `adjustBounds` and the chunk lattice (`levelLattice(..., angle)`) use it. Crops and lidar deck windows of a turned
  map go the same way.
- **Check:** tests/squareChunks.test.mjs (a chunk's squares on the map's, three angles);
  `ANGLE=90 node scratch/chunk1ter/ab.mjs app 4096 <lat> <lng> <tag>` against the same with `single`, compared by
  scratch/mcct/compare_nodes.py (0.00 m after the fix); scratch/mcct/roads_on_ground.py draws roads and water over the
  level's own ground (pictures scratch/mcct/t90_before.png, t90_after.png);
  scratch/verify-pw/e2e_desktop_turned_chunks.mjs runs it in the desktop app at 8192.


## Small blocks standing in a lake near the shore

- **Seen:** mcct, Discord 2026-12-16, test build 0.3.13-dev.1, an 8192 map on 1 m lidar (Jezioro Pilchowickie, a
  reservoir 59 m deep at its dam): "weird terrain spikes", a row of small blocks and a square cluster in the water
  off a shore. In the terrain: single pixels at the survey's own height, 2 m over the water, left standing in a bed
  carved several metres down beside them.
- **Cause:** the survey holds boats, pontoons and seams between flights as ground a pixel or two wide. A big lake is
  judged on cells of several pixels (2 m and up), each by one pixel of it; a stray pixel between those points was
  never seen as a cell, so neither "water" nor the thin-strip rule (`LAKE_THIN_M`) caught it, and the per-pixel
  pass left every pixel over the water alone as shore.
- **Fix:** `carveLakeBeds` (services/beamngWater.js): a pixel standing over the water (under `LAKE_CUT_TOP_M`) in a
  cell taken for water, with water in every cell round it, is cut with the bed (`inOpenWater`). The log gives the
  count per lake ("N stray pixel(s) standing in open water cut with the bed"). Not at the shore: a pixel beside a
  shore cell stays (it may be the bank).
- **Also:** low ground with water all round it (under `LAKE_CUT_TOP_M` over the water, at most `LAKE_ISLET_MAX_M2`,
  not joined to the shore, a dam or higher ground) is water: a floating jetty's slab 75 m by 15 m stood 0.6 m over
  the water at the end of the mapped piers, on a bed tens of metres deep. An island mapped in OSM is a hole in the
  outline and stays. The user's decision, 2026-12-16 (refs/output/decisions.md). And a pixel of a strip under
  `LAKE_THIN_M` wide with water on both sides of it (`thinAt`) is cut: a boat moored to the bank stood as a nub.
- **Check:** tests/beamngWater.test.mjs (stray pixels, a slab and a tongue on a 2.2 km lake; a sloping islet and a
  rock stay); scratch/mcct/terdiff.py lists where two builds of a level differ in height;
  `python scratch/mcct/piers.py <zip> <out.png> <R> <x> <y> <title>` draws the bed's height and slope round a point
  (scratch/mcct/specks_before.png, specks_after.png); in game scratch/mcct/specks_after_ingame.jpg.

## Houses standing in a village street

- **Seen:** mcct, the same level: "some buildings on roads", and "some roads are too wide". On his map data 14 OSM
  buildings stood 30 to 80 % inside a road's lanes and were kept as mapped (the building check cuts back only up to
  30 %), 64 more were cut back.
- **Cause:** a street with no width in OSM gets its class default (5.5 m out of town, about 10 m built-up). The width
  measured between buildings (services/streetWidths.js) needed walls on both sides of most of the street; a village
  street has a house here and there, on one side.
- **Fix:** streetWidths.js `tightCap`: where two or more cross-sections of a street have a wall inside the road as it
  would be drawn, the road is capped to clear the nearest wall by 0.3 m, never under 4 m (5 m for tertiary and
  bigger: a way has one width along its whole length). A cap carries `mapng:width_cap=yes` and only ever narrows
  (roadWidth.js): the cap is found against the built-up default, and out of town the road is often drawn narrower
  already. Walls nearer than 1.8 m to the line are no road edge (the line runs through or against the building) and
  stay with the building check. Tagged widths and lane counts are never touched.
- **Result on his data:** kept though largely on a road 14 -> 9, cut back 64 -> 46. The 9 left have the road's line
  through the building or against its wall (ids in scratch/mcct/buildings_on_roads.mjs output): OSM data to look at.
- **Check:** tests/streetWidths.test.mjs (two tests); scripts/coverage/testLevels.mjs roads level, "Village street"
  (4 m in the export); scratch/mcct/street_dump.mjs + street_plot.py draw before / after
  (scratch/mcct/street_before_after.png); in game scratch/mcct/street_after_ingame.jpg.
- **Trap:** only streets with no walls facing each other across them (no pinch) take this cap. Where both sides
  are walled, a wall near the line means the line is mapped off the middle: the first version narrowed San
  Francisco's Jones Street (23 m between its walls) from 10.6 m to 7.7 m, caught by the sweep (`w_sf_russian`
  sidewalks buried 5 -> 8). scratch/mcct/caps_in_area.mjs lists the caps in any sweep area.
- **Trap:** a measured width over the drawn one widens the road (roadWidth.js gives the surplus to the edge strips).
  Without the cap flag the first version widened 5.5 m country roads to 7 to 9 m.

## A dam's crest road a car's width between its rails

- **Seen:** mcct, the same level: the road over the Pilchowice dam barely wider than a pickup. Mapillary shows 7 m of
  asphalt between the railings (scratch/mcct/crest_photo_mapillary.jpg).
- **Cause:** a service road with no width in OSM is 3.6 m, and the dam's rails stand 0.6 m outside the road.
- **Fix:** services/benchWidths.js: a road of no tagged width that runs on a mapped dam (waterway=dam, outline or line)
  for half its length takes the crest's level strip in the survey less a parapet each side, where the strip stands
  proud of the ground on both sides; where the survey shows no crest, 5.5 m at least (`DAM_ROAD_M`).
- **Trap:** Poland's ground model has no dam in it: the lake's level surface runs straight into the gorge's slope.
  The strip finder returned 3 m of noise there and narrowed the road; hence the "stands proud" test.
- **Check:** tests/benchWidths.test.mjs (a 7 m crest; a ground model without the dam); the log line
  `[Roads] Dam crests: ...`; in game scratch/mcct/crest_after_ingame.jpg.

## Low frame rate in places on a map with a big lake

- **Seen:** mcct, the same level: "weird places where I have like 20 fps", CPU 44.9 ms against GPU 14.2 ms.
- **Cause:** the level's lakes were 2,025 WaterBlocks, 1,466 of them strips up to 4.5 m wide: the tiles followed the
  mapped waterline exactly, one rectangle per row of a slanting shore, so their number went with the shoreline's
  length (15 km here). Each block in view costs the game's renderer about 5 microseconds of CPU, however small or
  far: from a village 2 km from the lake, looking at it, Render 11.9 ms with the blocks, 2.2 ms with them hidden.
  Block settings (occlusion query, full reflection) change nothing. The surveyed water reaches 3 to 10 m past the
  mapped outline nearly everywhere, so the ground at the outline is at the water's own height and hid no block's edge.
- **Fix (the user's idea, 2026-12-16):** services/beamngWater.js `tileOutline`. (1) Water out to the bank: ground at
  the lake's own height past the outline, joined to the lake within `FRINGE_MAX_M` and closed in by a bank, gets
  water, so blocks end under real banks. Level ground that runs on past the reach is open ground and stays dry (a
  pond in a level park keeps its outline); lower ground is never covered (the gorge below a dam). (2) The biggest
  rectangles first, not in scan order. The main reservoir 810 -> 158 blocks, the level 2,025 -> 941, Render looking
  at the lake 11.9 -> 7.3 ms; the stepped waterline on level shores is gone too (the water meets the terrain).
- **Still open:** 523 of the 941 are blocks of 40 m2 or less round some 80 small ponds on open ground (drawing
  scratch/mcct/water_blocks_pond.png). Idea not built: the water a little under the rim of a pond, so the ground all
  round hides one block.
- **How to measure:** `Engine.Debug.getLastPerformanceMetrics(t)` in the game's Lua, `t.Render`, the camera turned
  to the water (blocks out of view cost nothing); set `hidden` on the objects themselves (hiding the group does
  nothing). Not while a sweep or an export runs on the same PC. scratch/mcct/water_tiles.py and
  water_blocks_diagram.py draw a level's water blocks.
- **Check:** tests/beamngWater.test.mjs (the survey water past the outline in a few blocks, no water over a gorge;
  level ground and lower ground keep the outline); the log line `Lake blocks: ...`.

## A rectangular hole in a lake's water on a level built in chunks

- **Seen:** the user, 2026-12-16, mcct's 8192 level with the big lake blocks: 380 m by 180 m of bare bed in front of
  the dam, square-edged (scratch/mcct/gap_before_ingame.jpg, gap_after_ingame.jpg).
- **Cause:** `toNDJSON` (services/beamngLevelFiles.js) keeps a chunk's placed objects by their position: a WaterBlock
  with its middle in the next chunk's core was dropped whole, and the next chunk had tiled that water differently.
  Thin strips hid it; a block bigger than the seam's 128 px margin cannot.
- **Fix:** a chunk cuts each WaterBlock to its core (a quarter metre over the seam) and keeps the part inside; a
  lake's block no longer moves with the seam blend of the ground either (its level is the whole level's).
- **Check:** tests/chunkWaterBlocks.test.mjs; scratch/mcct/water_blocks_diagram.py over the seam.

## A dark wedge across the road where a lane opens or closes (a bus bay), hooks in the lane lines

- **Seen:** thecoachtoma, Kaunas Draugystės g., 2026-12-17: a bus bay mapped as a third lane 0 -> 2.4 -> 0 m wide
  (`width:lanes:forward:start` / `:end`, `placement:forward=left_of:1`). Every lane line kinked at both ends of the
  two short pieces; dark wedges from the kerb to the middle of the road at their joints.
- **Cause, the hooks:** on such a piece the drawn middle runs at a slant to the mapped line. The piece's end was carried
  on along that slant, and the lines were laid across the drawn direction, not across the road.
- **Cause, the wedges:** they are GAPS, not doubled asphalt. Where the road's cross-section turns from the slant to
  square over a short step (under about 1.5 m, less than the turn swings the kerb), the game's spline folds the inner
  edge (the same edge point repeated, seen with `getLeftEdgePosition` / `getRightEdgePosition`) and draws no triangle
  there; the terrain's road paint shows through.
- **Tried in the game:** asphalt laid over the next piece's asphalt (same material) does not show at all. So laps are
  free; gaps are what to avoid.
- **Fix:** services/beamngDecalRoads.js: nodes off the mapped line carry `across` (the mapped line's normal) and
  `offsetNodes` (beamngWidthTapers.js) lays lines along it; a slanted end at a plain joint is carried on along the
  mapped line by 1.5 to 4 m (twice what the slant swings the edge), marked `lap`, with no node closer to the end than
  that reach less 0.5 m; beamngRoadLayers.js leaves `lap` nodes out of the lines and the AI path.
- **Trap:** squaring the piece's end over its last metre (more nodes near the joint) makes the fold worse, not better.
- **Check:** tests/busBay.test.mjs; the log line `Placement, slanted ends: ...`; roads test level scene 12 K; diagrams
  scratch/toma1217/draug_before_after.png and scene_k_before_after.png; in game after_ingame_bay.jpg.

## A slip road drawn across the oncoming lanes at a junction mapped lane by lane

- **Seen:** thecoachtoma, Kaunas, Pramonės pr. at VI forto žiedas, 2026-12-17 ("this place completely breaks"):
  every way there carries `placement=left_of:1`; one-way links fork off each other beside a traffic island. A
  one-lane link and its edge line ran diagonally across the two-lane link arriving beside it; the island's ground
  lay partly under asphalt.
- **Cause:** the slip-road rules (services/mergingLinks.js, used in beamngDecalRoads.js) assume a link is mapped to
  the wide road's centre line and guess its side: `fanInShift` swung the link 7.4 m (road half less link half) to
  the far edge. The per-node placement move had put it in the right place; the guess came after.
- **Fix:** a link with a mapped placement is left out of both slip-road moves (fan-in and the cut at the outer lane);
  a placed two-way road is not narrowed to its two carriageways at a split (`splits.tapers`); at a fork or join of
  one-way roads (3+ pieces at the node, all one-way) a placed piece's end is carried past the node toward the piece it
  carries on into (bend up to 60 degrees), as at a plain joint.
- **How it was found:** `scratch/toma1217/subset.mjs <area> <way ids>` builds a few ways of an area alone and prints
  their drawn pieces; adding ways one at a time showed which neighbour moved the link. `plotways.py` draws the mapped
  ways with direction and tags over the drawn asphalt.
- **Not ours (his data, told to the user):** the main road's ways still count three backward lanes where two of them
  are also mapped as the links (lanes drawn twice; harmless for the asphalt, the lines mostly coincide); the ring is
  one lane wide for 5.5 m between its two-lane part and the node where the two-lane exit leaves (a dark patch of
  ground the width of a lane in the game).
- **Check:** tests/placedLinks.test.mjs; log lines `Slip roads merging into a wider road: ... with their place across
  the lanes mapped`, `Carriageway splits and placement`, `Placement, forks`; roads test level scenes 12 L and M;
  diagrams scratch/toma1217/pram_before_after.png; in game pram_after_ingame.jpg, pram_after_ingame_ring.jpg.

## A ridge across a main road on a hill at a driveway or side road (detailed elevation)

- **Seen:** thecoachtoma, Kaunas, Parodos g., 2026-12-17 ("bumps on lidar", 0.5 m heights of his own): a level shelf
  2.7 m long and a step of 0.3 m across the lanes of a five-lane road on a 7.5 % hill, at both driveways of one
  short stretch. The way carries `placement:forward=left_of:1`; the four-lane way before it carries none.
- **Not the cause:** the chunk seams (his level is 16 chunks). The steps are spread over the map as chance would
  have it, and a single 1024 px build of the place shows the same.
- **Cause, three parts:**
  1. beamngDecalRoads.js moved the road graph's stations of a placed way once for every drawn piece of it (one
     placement per piece, all with the way's id): two pieces, the ground shaped 3 m off the line, the asphalt 1.5 m.
  2. terrainCompose.js laid a piece's rounded end level at the end's height. Where the next piece of the road is
     not on the same line (a lane beginning on one side), the level end is the nearer line over part of the lanes.
  3. sideArms.js dropped a side road that is still under the through road's lanes at its own middle (a driveway
     19 m long at a road 15 m wide): it was composed as a road of its own.
- **Fix:** each station is moved once, by the piece nearest it; a ground road's end at a node where the road carries
  on in line (another arm within `THROUGH_COS`) is shaped at the road's grade over its last 5 m (`CARRY_GRADE_M`),
  not level; a short side road counts up to its last station before its middle.
- **Trap:** letting more road cores into the blend (leaving out the inner rounded ends, or not letting a yielding
  side road stop the blend) put new bumps of 0.15 m on the same road. Both tried and taken out.
- **How it was found:** `scratch/toma1217/`: tersteps.py and diffmap.py (his level's terrain against his source
  heights), dsteps.py (the sharpest steps MapNG made on carriageways, and their distance to the seams), mkarea.py
  (a test area cut from a level's bundled map data and a height GeoTIFF), wayprof.py (long sections along the mapped
  ways of several builds), stepcount.py (steps on carriageways, before and after).
- **Check:** tests/placedHillRoad.test.mjs; log lines `Placement: ... placed way(s) drawn in several pieces`, `Side
  roads at through roads`, `Road ends at a node the road carries on through`; terrain test level scene "lane begins
  at a driveway on a 7.5 % hill" (scratch/toma1217/scene_hill_before_after.png); in game par_ingame_before.jpg and
  par_ingame_after.jpg.

## A lidar map that is 30 m ground all over, its dam a slab over the gorge (Poland's survey)

- **Seen:** the user, 2026-12-18, an 8192 level round Jezioro Pilchowickie built in the desktop app on NMT
  EVRF2007: "the dam looks all jacked up". The dam's air face was one plane at 1 in 4 standing 10 to 20 m over the
  gorge. The whole level's ground was the global 30 m (84 % of 64 m cells over 2 m off a 4096 build of the same
  place, hills by 15 m), though every line of its reports named the survey. Likely what mcct meant by "whole map
  less detailed than it should" (2026-12-17); his own report's heights are the survey's.
- **Cause:** the survey for one map is some 30 requests over ten minutes and more (an index query per year, then a
  40 MB sheet each). One dropped connection (`net::ERR_NETWORK_CHANGED` on an index query, in the app's Generate
  log) threw the whole survey away and the map was made from the 30 m. The notice named unsupported tiles and
  reset the elevation choice to the default, so the next Generate asked another source. On the 30 m's rounded hump
  the dam code took the ground for the dam (`surveyed` in dams.js) and skinned it.
- **Not the cause:** the dam code on real survey heights (a 49 m dam with a crest, a battered air face and a
  wall to the water: scratch/mcct/dam/before_sections0.png, ingame_survey_air_side.jpg); chunks; turned maps; the
  projection (built in). The survey does not hold the dam: its lake surface runs into the gorge.
- **Fix:** kron86.js `fetchRetrying`: a request the network drops is tried twice more (2 s, 6 s; a server's answer
  never); an index year that still cannot be read is left out and named, not thrown; sheets that fail are listed.
  terrain.js counts the grid points the chosen source had nothing for (`surveyGap`, from the resampler's gap fill)
  and logs it; the report's elevation line says it; nearly all missing (`SURVEY_MOSTLY_MISSING`) is shaped and
  reported as 30 m terrain. The app tells the user (surveyGap.js `surveyGapWorthTelling`: failed downloads, or
  nearly all missing; not a strip of sea) and keeps the elevation choice when the server was unreachable.
- **How to recognise it:** `[Elevation] ...% of the grid ... had no height in the chosen source` in the Generate
  log; "Filling gaps from global elevation tiles" as a Generate status on a survey map; smooth hills.
  scratch/mcct/dam: terdiff2.py (two levels' terrains compared), onegrid.mjs (a Generate in a probe, FAIL=<text>
  drops requests), plot.py / mesh.mjs / hook.mjs (a dam's top view and sections), plotgame.py (sections measured in
  the game).
- **Check:** tests/surveyGap.test.mjs; onegrid.mjs with a sheet lost (19.5 % counted, the sheet named) and with an
  index query dropped once (retried, whole).
- **Open:** the first of the two 8192 builds lost the survey another way (its reports said NMT with no fallback):
  its log was not kept. The count above shows such a map now, whatever dropped the heights.

