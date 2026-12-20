# MapNG open items

Last reviewed: 2026-12-20 (nightly planet job off; main = dev, pushed on the user's go-ahead; before that main = dev at d0e9ce6f, pushed on the user's go-ahead; test build 0.3.13-dev.3 published; 0.3.13 itself not released)

**Owed after 0.3.11:** the Windows installer and portable
build not run; the catalogue backups refreshed after the user's look through the organiser; snow and ice not driven.

The short "now" board: current work, what waits on someone, and checks owed on shipped work. The other tracking
files: `refs/output/backlog.md` holds everything wanted later, by area; `refs/output/releases.md` what shipped;
`refs/output/history.md` finished narratives; `refs/output/decisions.md` choices made and why. Items move between
these files; they are never copied.

**"H > X"** below means `refs/output/history.md`, section "Moved from open items, 2026-11-25", sub-section X. That
is where each item's full text, numbers and file names now live.

## Discord, last 100 messages checked 2026-12-17

- **Far-apart tiles gave one coarse asset file (spittlebug, 2026-12-17; the user: "I'll get that fixed").** Five 5 km
  tiles over a 21 x 49 km box: the map is generated in chunks, its grid is the overview (at most 4096 px a side, here
  13 m/px), and the export panel hid "one file per tile" for a chunked map. Fixed on dev: a chunked map's 2D files,
  GeoTIFF and .ter are always made per tile, each tile generated on its own at full resolution on the level's lattice
  (`services/tileAssets.js`, `ExportPanel.vue` buildFullTile, `desktop/main.js` keeps the map's session,
  `tests/tileAssets.test.mjs`). Checked in the web app: two 512 px tiles 18 km apart, heightmap 2 x 512 x 512 16 bit,
  satellite per tile (`scratch/verify-pw/e2e_tile_assets.mjs`). On the 0.3.13 draft page.
  - Follow-up the same day (the user: do the unchecked points and the rough edges, then a desktop end to end):
    - **One build per tile for every chosen file:** the box has checkboxes for the nine kinds of file and one button;
      a single button still makes one kind for every tile.
    - **Downloads at Generate:** a chunked map of tiles fetches each tile whole when asset files are wanted and its
      chunks only when a level is (`chunkedGenerate.js` tileRects / prefetch, `td.chunked.prefetched`); the Generate
      key carries what is made for such a map, so another choice asks for Generate again (cached). A level export of
      a map made for assets only logs that its chunks are downloaded then.
    - **3D models per tile:** GLB and DAE of such a map are made from each tile at full resolution and placed where
      the tile lies in the map (the area picker and the surroundings choice are hidden there).
    - **Shared height range:** a switch, on by default, for per-tile files of any map: heightmap, .ter and 3D model
      on the whole map's lowest and highest point (a chunked map: taken from the tiles at Generate,
      `td.chunked.tileHeightRange`). The old batch mode had this as an option, switched on by itself for offset tiles.
      This changes the default of the per-tile files of a small map too (each tile had its own range).
    - Checked: web app (`e2e_tile_assets.mjs`: 2 builds for 2 tiles x 5 kinds, heightmaps 0..5799 and 54359..65535
      on 79.4 to 1233.4 m, models 17,920 m apart); desktop app in development mode (`e2e_desktop_tile_assets.mjs`,
      logs `scratch/tileassets/`): the same with 512 px tiles, the map's own session kept while the tiles are built,
      then Both, Generate again and a level exported (51.7 MB); and two 5461 px tiles 21.8 km apart (see the log).
    - Not checked: the packed desktop app and Windows; the "another choice asks for Generate again" notice in the
      panel (the key is unit-level only); a tile's files in an editor or another game.
  - **Pictures named for what they hold (the user, 2026-12-17):** the satellite picture is a JPEG and was saved as
    `texture_….png`; a downloaded picture's ending and type now follow its bytes (`assetExports.js` pictureKind /
    pictureFileName, `tests/assetExports.test.mjs`), and the Satellite button says JPEG. Seen in the web app:
    `texture_…_tile1.jpg`.
  - A .ter is always a power-of-two square (the file format: the user, 2026-12-17): a 5461 px tile gives the largest
    that fits, 4096 (`exportTer.js`). The square was taken from the map's north-west corner, not its middle:
    now cut from the middle, as the level export cuts its map (`tests/exportTer.test.mjs`). The level's own .ter
    was never affected (its map is already a power-of-two square).
- **thecoachtoma's reports of 2026-12-17 evening (Kaunas, his own OSM file and lidar).** Screenshots,
  reports and notes in `scratch/toma1217/`; his files are still on Discord (kaunas.osm 241 MB "for both" small
  levels, hmap.7z 529 MB, level zips pramon_s_pr 39 MB, draugyst_s_g 41 MB, b_sruogos_g 473 MB).
  1. **Pramonės pr. at VI forto žiedas: fixed on dev 2026-12-18** (rebuilt from the map data in his level, 512 px
     at 0.25 m, flat). The one-lane link no longer runs across the arriving lanes, the island has its gap, the wide
     road keeps its width, the wedge at the ring's bend is gone (cause and fix: docs/known-issues.md, last entry;
     `tests/placedLinks.test.mjs`; roads test level scenes 12 L and M). Still open here:
     - to tell him (his data): the main road's ways count three backward lanes where two are also mapped as the
       links; the ring is one lane wide for 5.5 m before the two-lane exit leaves it (a lane-wide dark patch);
     - a thin dark seam between the ring's inner lane and the lane beside it (their mapped lines stand a little over a
       lane apart), and a small dark nose where the two links part at the node;
     - no lane lines on the main road's backward side over the 11 m where the three-lane link begins (both ways'
       lines are cut by the other's surface);
     - the ring has no lane lines through the junction (cut where the links cross);
     - roads test level scene 12 M: the ring's drawn edge swings about 0.8 m outward over the last 14 m before its
       bend (not seen with the same ways in the unit test; cause not looked for);
     - scenes 12 L and M checked by diagram only: look at them in the game with the next upload of the test levels
       (ask first); no Mapillary view fetched.
  2. **Draugystės g. bus bay: fixed on dev 2026-12-18** (rebuilt from the map data in his level; flat ground).
     Hooks in the lines and the dark wedges at the bay's joints are gone in the diagram and in the game (cause and
     fix: docs/known-issues.md, last entry; `tests/busBay.test.mjs`; roads test level scene 12 K). Still open here:
     - his aerial shows a dashed edge line along the bay; MapNG draws the solid edge line out round it;
     - the stop lines at the crossing after the bay run about 1 m past the road's edge (x 24.5 south, 30.6 north in
       `scratch/toma1217/after_zoom.png`);
     - scene 12 K is checked by diagram only: look at it in the game with the next upload of the test levels (ask
       first); no Mapillary view fetched, his aerial was the photo reference.
  3. **Bumps and steps on his lidar: one cause fixed on dev 2026-12-18** (level `b_sruogos_g`, 8192 at 0.5 m in 16
     chunks; his level and hmap.7z compared square by square, two places rebuilt at 1024 px from the map data in his
     level over his own heights: areas `toma_parodos`, `toma_petrausko`). Not the chunk seams: 16 of the 52 sharpest
     steps on carriageways lie within 70 m of a seam, 25 % is chance. His "ridge across a road at a junction" is
     Parodos g. (the game view matches his screenshot): a five-lane placed road in two drawn pieces, a driveway at
     each joint. Cause and fix: docs/known-issues.md, last entry; `tests/placedHillRoad.test.mjs`; terrain test
     level scene "lane begins at a driveway on a 7.5 % hill". Steps over 0.15 m on carriageways in the two rebuilt
     areas: 10 -> 4 and 3 -> 0 (none over 0.3 m left; `scratch/toma1217/stepcount.py`). Checked in the game on
     fresh builds, before and after. Still open here:
     - his level was built with "Roads follow the survey" switched off: main roads then take their class grade and
       sit up to 0.75 m off his lidar (K. Petrausko g. lowered 0.5 m along its length, a kink where it meets
       Perkūno al.). To tell him: leave it on for lidar;
     - his other two screenshots (the mound beside a traffic island, the step across both carriageways with the
       lines jogging) are not located: no coordinates in his map shots. Likely the same cause (placed roads in
       several pieces); ask him to look again on the next build and send a camera position if they remain;
     - steps of 0.1 to 0.2 m left in the rebuilt areas on Laisvės al. (pedestrian street) and K. Donelaičio g.: not
       looked at;
     - the new test-level scene is checked by diagram only (in the game with the next upload, ask first); no
       Mapillary view fetched; no sweep run yet on this batch (bus bay, placed links, this): owed before main.
  Sweep on the batch, 2026-12-18 (smoke set, every terrain quality and Terrain choice): one regression, ams_centraal
  shortX 1-3 -> 4-6 in six cells, from the placed-links fix: the check read a piece's end carried on over the next
  piece (a lap at a fork) as a road crossing the other branch. The check now reads each piece to its joint
  (structures/metrics.js roadLinesFromDecals); ams_centraal's matrix passes again. Not looked at in the game: a
  ground piece's lapped end reaching onto a bridge deck's piece (Prins Hendrikkade / Odebrug).
  Order: all three looked at and swept; main waits on the user's go-ahead.
- **thecoachtoma, questions waiting on the user:** `height:range=7-12` and `species` on trees (is there a list of
  species handled?); `placement:backward=right_of:1` on a one-way link (JOSM draws it joined to the second lane:
  would MapNG?); a node tagged `building=yes` + `direction` + `mng_model=<name>` to place the user's own model from
  a zip (the user: not hard, desktop only, never in public OSM); a roll-up of small issues promised after his
  current road.
- **.tabularasa.: terraces in a heightmap** brought into another game; thecoachtoma's reading: the picture was
  resized and saved at 8 bit in an editor. Files asked for, none sent yet. Nothing to do unless the original
  heightmap shows steps.

## Now: Winter Wonderland (the user, 2026-12-15; shipped in 0.3.12, what is left)

- **An export extra: Setup > Extras > Winter Wonderland. Built on dev, checked in game on St. Augustine's old town
  (`staug_dt`, 2048, Mapterhorn) and on the winter test level; released in 0.3.12.** Snow on all ground, roofs, sidewalks
  and squares; roads, paths, corners and service roads as the snow road (one decal a piece, banks only on open
  roads); ice on bridge decks and on roads within 14 m of mapped water; lakes, ponds, reservoirs and basins frozen
  into ice sheets to drive on (rivers and the sea open); every tree a fir, every bush a fir bush; the game's
  Christmas lights on eaves, parapets and half the trees near a road (on each fir's own outline, from the lowest
  branches); a decorated tree with presents on squares and in parks, snowmen, one Santa; the game's own snowfall. Two switches of its own under it, both on by default: Icy roads, Snowfall
  (the user, 2026-12-15).
  Code: `services/winterWonderland.js` and the steps that read it; tests `tests/winterWonderland.test.mjs`;
  test level `scripts/coverage/winterScene.mjs` (`node scripts/coverage/testLevels.mjs winter`, area
  `test_winter_na_east`, which turns the extra on by itself); top view `scripts/coverage/plot_winter.py <zip> <png>`;
  draft page `public/updates/0.3.12/`.
- **Open on it:**
  - the winter test level is in the official set since 2026-12-15 (first in manifest `2026-12-15b`; current set `2026-12-16`, kind `winter`); the web
    list shows it once the app's change (the `winter` kind and its name in 7 languages) is on main;
  - checked end to end in the packed Linux app and the unpacked Windows build (`scratch/verify-pw/e2e_desktop_winter.mjs`,
    `e2e_win_winter.mjs`: the switches, an export with all on, one with icy roads and snowfall off; screenshots in
    `scratch/winter/desktop`); the 2D and 3D previews do not show the snow;
  - ice and snow not driven (grip not felt), frame rate not measured; St. Augustine has 9,570 decal roads with the
    extra on, about 350 more than without;
  - a texture pack's own roof sets keep their look (no snow on them);
  - the base texture is put under snow up to 8192 px only; larger single textures stay as they are;
  - a decorated tree keeps clear of lamps and signs by their positions only (not of benches' length or of trees);
  - the plain candy cane, candles and the game's light-string models are not used (the first has an empty material
    in the game that a level's would fight);
  - a chunked export places one Santa a chunk.

## Now: mcct's reports on 0.3.11 (Discord, 2026-12-15)

- **The app froze on the street map in a wide window: fixed, released in 0.3.12.** A 21:9 screen; the
  street map's renderer never settled its labels on a window of more than 16 tiles (docs/known-issues.md, last entry;
  check: scratch/verify-pw/lag_street.mjs). Open: mcct says other map layers lagged too, not reproduced (satellite and
  topo at 3440 px: no slow frame); wants a patch release or a test build, and his word that it is gone.
- **His 8192 level in 16 chunks: found 2026-12-16, fixed on dev, not released.** His area was turned 90 degrees, and a
  chunk of a turned map lost the turn: map data laid north-up over turned ground (docs/known-issues.md, last entry;
  his report in refs/mcct/export_report.json). Checked: unit test, 4096 before / after against the one-grid export
  (89 m -> 0.00 m), his setup in the desktop app at 8192 (road nodes more than 2 m off the ground 0.3 %), in game on
  the 4096 level (reservoir in its basin behind the dam, river in its valley), smoke sweep 147 cells clean. Owed: a
  release or test build for him (ask first), a turned and chunked scene in the test levels, an in-game look at 8192.
- **"I selected OSM and it makes satellite ground textures" (mcct 2026-12-16): not reproduced.** His options say
  `baseTexture: osm`; the same setup in the desktop app (8192, turned, OSM) gives the OSM texture. The export fell back
  to the satellite picture without a word when the asked-for texture was missing; it now says so in the log
  (`[Base texture] Asked for ...`). To ask him: was it a fresh Generate or Update / Modify of a level from before, and
  which Ground texture the Export step showed. scratch/verify-pw/e2e_desktop_update_texture.mjs (the Update path) did
  not get as far as an update: unfinished.
- **"Installed the newest version and whole map is once again less detailed as it should" (mcct, 2026-12-17, the
  user's screenshot of his message; the message is in no channel the bot reads): not reproduced, cause not known.**
  One small in-game shot from high over his lake: smooth ground, grey water, few buildings. No version, game build,
  export report or log with it. Ruled out by reading the code: a chunked level is never built from the coarse
  overview (every chunk is generated again at full size, `exportBeamNGLevel.js` exportChunkedFromOverview), and
  0.3.13-dev.3's tile changes leave the chunks out only for two or more tiles made for asset files. His setup at
  8192 was whole on the dev.2 code (scratch/mcct/e2e_8192.log). To ask him: MapNG version, game build (his earlier
  "plain" level was an internal build), the level's export report, and what is less detailed (ground shape, ground
  picture, trees and buildings). His setup again on today's code (2026-12-18, desktop app, 8192 turned 90, OSM texture; scratch/mcct/e2e_8192_dev3.log): whole, 282 MB as on dev.2, Mapterhorn lidar on 100 % of the area, 8192 terrain with fine heights, 817,260 forest items, 3,729 decal roads, 7,467 models, 944 water blocks. In the public game (2026-12-18, a fresh 8192 build): whole, the game holds all 817,260 forest items, 7,467 models, 3,729 decal roads and 944 water blocks; trees, lake water and the dam seen from high over the lake (scratch/mcct/dev3_8192_ingame_high.jpg, _lake.jpg). His shot has no trees and grey flat water: as his earlier internal-build level. One error in the load log: `DecalRoad [m_dirt_road] packed position exceeded supported local range` (see "Seen on the way" below: same kind). Not checked: his own settings or elevation source.
  His export report for that level (2026-12-18, refs/mcct/export_report.json and .md; level chrzaszczyrzewoszycee,
  0.3.13-dev.3 desktop, build 83a931e, 2026-12-17 22:43 UTC, 8192 at 1 m in 16 chunks, turned 90, Polish survey
  elevation (NMT EVRF2007), OSM texture, dense trees, no backdrop): the export is whole. All 16 chunks merged, one
  8192 terrain with 13 materials, 114,238 map features in (106,952 vegetation, 3,364 buildings, 1,242 roads), 58,000
  to 111,000 object lines per chunk, 91,193 trees in the first chunk alone. The step that only runs on coarse 30 m
  ground did not run, so the heights are the survey's, and the survey's index lists a 1 m grid on all 20 sheets of
  his area (index asked 2026-12-18, no sheet downloaded). Nothing in it explains a less detailed level. The merged report did not say which elevation was used (only the chunks' own
  reports did): it now carries the first chunk's level-wide lines (chunkedExport.js chunkLevelFacts). Built on the Polish survey itself and
  loaded in the public game (2026-12-18, desktop app on dev f3a8a5d0, his centre, 8192 turned 90, OSM texture, dense
  trees; scratch/mcct/e2e_8192_kron86.log): 20 survey sheets of 2025 at 1 m, no missing heights, 280 MB, chunk
  figures within a fraction of a percent of his report's. In the game: whole, 1,386,269 forest items, 7,374 models,
  3,707 decal roads, 1,325 water blocks, an 8192 terrain at 1 m with fine relief (scratch/mcct/
  kron86_8192_ingame_lake.jpg, _dam.jpg). Only difference from his settings: street parking assumed (his on,
  mine off). Not done: his level in his game build. Still to ask him: game build, load log, what is
  less detailed.
- **Backdrop picture: satellite or OSM (mcct, 2026-12-17, an idea).** The backdrop always wears the satellite picture
  (`backdropImagery.js`, `beamngBackdrop.js`); a level on the OSM or Game texture meets a photo at its edge. Not
  started; waits on the user.
- **His feedback on 0.3.13-dev.1 (2026-12-16, level pokrzywnik, 8192 turned 90 degrees): fixes on dev, smoke sweep
  clean (147 cells).** Notes and pictures in scratch/mcct; docs/known-issues.md, the last four entries.
  - Blocks in the lake: fixed (stray survey pixels, low islets with water all round, thin tongues at the shore).
  - Buildings on roads / roads too wide: streets of no tagged width and no walls facing each other capped to clear
    the wall nearest their line (largely on a road 14 -> 9, cut back 64 -> 46). The 9 left: 6 have the OSM road line
    running 3 to 11 m through the building (ways 174071528, 307370299, 1567297893 twice, 202115589, 259653789), 3 are
    sheds of 14 to 23 m2 at the road's edge. scratch/mcct/nine.mjs lists them. OSM fix proposals not made.
  - Dam crest road: fixed (3.6 m -> 5.5 m; photo 7 m between railings).
  - Road by the railway: as mapped (`width=2`, the mapper's note "very narrow road"); the photo shows a one-lane sett
    road about 3 m wide (scratch/mcct/photos/narrow_1.jpg). Built at the 2.5 m floor. His "too wide" road: not
    identified, to ask him where.
  - 20 fps places: lake blocks 2,025 -> 941 (water out to the bank, biggest rectangles first; the user's idea),
    Render looking at the lake 11.9 -> 7.3 ms. Still open: some 520 tiny blocks round small ponds on open ground
    (known-issues, last entry).
  - Test levels: "Village street" (roads) and "Survey lake" with its dam crest road (terrain) added and seen in
    game; the official set of six re-uploaded 2026-12-16 (manifest `2026-12-16`, commit 0118ac6). The terrain scene's
    dam stands on a hillside bank and shows as two pieces of concrete beside the road: a better dam scene is owed.
  - 0.3.13 draft page: public/updates/0.3.13/ (noindex). The crest shot has the game's HUD in it: retake.
  - Test build 0.3.13-dev.2 (tag at d187a154, 2026-12-16) holds all of the above; main pushed with it.
  - Owed: OSM fix proposals for the 6 road lines through buildings (photos first, then ask), his answer on which
    road was too wide, the big-block lake in the official test levels (set not re-uploaded since), a line and
    pictures for the lake blocks on the 0.3.13 draft page.
- **Seen on the way, open:**
  - **The Pilchowice dam "all jacked up" (the user, 2026-12-18): the level was 30 m ground, not the survey.**
    Fixed on dev: the survey's requests are retried, and a map says how much of it the survey did not cover
    (docs/known-issues.md, the last entry; my earlier note that the survey holds the dam was wrong). On real survey
    heights the dam is built well (in game: scratch/mcct/dam/ingame_survey_air_side.jpg, _water_side.jpg). Open:
    the first 8192 build lost the survey without a fallback in its reports (log not kept): build 8192 in the app
    again and read its Generate log; the water side shows the wall some metres over the lake in the game build
    and a thin vertical line in the water (not looked at); no photo of the real dam compared yet; the dam scene
    in the test levels still owed. mcct's own level has survey heights (his report's 230.67 to 507.25 m match).
  - his report: 9 road ends at chunk seams not at one height, the worst 31.09 m on a driveway by a dam
    (`dr_service_driveway_205177826`, chunks 1_1 / 1_2): two chunks solved the dam differently;
  - BeamNG 0.41 logs for the terrain test level: `SceneStaticDecalRoadManager: DecalRoad [road_asphalt_2lane] packed
    position exceeded ... by inf`, road `dr_Mountain_pass_s10_b`: one road's batch has an infinite corner;
  - web report MR-S5PP42 (0.3.11, 16384 at 6 m per pixel, Iran): "Chunk 0_0 (1 of 64): the export gave no material
    layers; the level's terrain cannot be written."

## Now: in step with BeamNG 0.41 (the user, 2026-12-15)

The game went to 0.41 (North Cascades, level `snowy_mountain`: snow and ice ground models, baked Hero Roads, 202 new
shared models). The user's order: the six changes below in this order, **and the new shared models mapped into
exports**. Findings in refs/output/beamng-master-reference.md section 14; probes in `scratch/bng041/` (scene.py,
terplot.py); test area `snow_kaunertal` (a glacier road), terrain test level scenes for snow and ice.

1. **Snow and ice ground: done on dev, seen in the game.** Permanent snow (land cover) and mapped glaciers are the
   Snow terrain material (ground model SNOW); ground over 50 degrees stays rock; one snow edge for the material, the
   texture and the roads (docs/known-issues.md, four entries of 2026-12-15).
2. **Snowy and icy roads: done on dev, seen in the game.** Packed snow under a road through snow, snow laid over it
   with ploughed banks (decals over the shared textures); `surface=snow / ice`, `winter_road`, `ice_road` built whole.
   Open: bridge decks and tunnels are left clear (a deck's grip is its mesh material's: with step 3); the snow's
   edge is hard, in 10 m steps smoothed; not driven yet (grip felt from the seat).
3. **Hero Roads as the official level lays them out: not started.** Groups `hero_roads/<name - uuid>`, decals over
   the mesh with `overObjects`, fewer DecalRoads underneath, `_snow / _ice / _wet` mesh material variants and
   surface stamps from the level script (services/heroRoadsLua.js).
4. **The new shared models into the catalogue and the exports: first batch on dev (2026-12-15).** 423 models new
   in 0.41 (786 files less the 363 baked Hero Road pieces) photographed in the game, sorted and merged into the
   catalogue (`refs/output/tag-library`, ids 05949 to 06371; tools `scratch/bng041/classify041.py`, sheets in
   `scratch/bng041/sheets`): 212 are copies of models catalogued before, 99 use, 92 maybe, 20 skip. In exports now:
   North America's signs the old set lacked (DO NOT ENTER at a one-way street's far end, dead end, icy road, side
   road, truck crossing, parking, pedestrian crossing: `data/traffic-signs.json`), snow stakes along roads in
   permanent snow and tagged winter roads (`services/roadSigns.js`), a fire lookout
   (`man_made=tower` + `emergency=fire_lookout`) and a second notice board (model picks). Open:
   - the user's look through the organiser page (`node refs/output/tag-library/organizer-server.mjs`), then the
     catalogue backups (`~/mapng-asset-catalogue`, private R2) refreshed;
   - not wired yet: the 3-wire rural power pole and its sagging wire spans (230 + 660 placed in the official level:
     a pole type for mountain and forest areas), the rural lamp post, log piles and timber stacks for
     `craft=sawmill` yards, the three bridge kits (with the bridge work), drains, snowbanks and overhangs (step 6),
     Douglas firs (step 5), the place-name signs (their text is the official level's);
   - the fuel pumps, chargers, guard rails and floodlights of the list were in the catalogue already (the 0.41
     files are copies); the one new guard-rail piece is an end cap.
5. **A conifer biome (Pacific Northwest, alpine): not started.** The Douglas firs are in the level's own folder.
6. **Roadside drains and overhang lips along cut slopes: not started.**

- **Owed after the game update:** the audit ran clean (1,653 official paths, 0 missing); the shape material
  library was rebuilt on 0.41 (2026-12-15: a few shared metal and trim materials changed; the signal lamp material is
  now pinned in the script); `scripts/build-texture-link-targets.py` and the terrain material library not re-run yet.
- **My own choice, to confirm:** the snow paint no longer asks the satellite image to be white there (a summer image
  left a snowfield gravel while the ground under the tyres was snow).
- **0.41.0 has no mesh cache** (BeamNG's QA, 2026-12-15): first loads of official levels are minutes long until
  their patch.
- **Release page 0.3.11 (the user, 2026-12-15: everything since 0.3.10, with diagrams, game shots and app shots):**
  32 pictures now (snow, sawtooth, chunk seams, knots, short pieces, merge arrows, squares at a width change, a
  mapped tree, Setup's chunk choice and paths option, the export card and its finished window). Still text only:
  water by tunnels, open roofs on posts, the double solid line on wide roads, Road mode, Downloads and storage
  (desktop), grass on model-ground levels. Tools: scratch/rel0311/page.py, scratch/verify-pw/rel0311_shots.mjs
  (app shots, vite on 5198), rel0311_pagecheck.mjs.
- **Test levels:** the terrain level has new scenes (snow cap, glacier, winter, snow and ice roads): the official
  set is due a re-upload with scenes Q to Y of the roads level (ask first).

## Start here (a new session, 2026-11-30)

`docs/handoff.md` is from 0.3.7 and out of date except its "Traps" and "Useful places"; this section is the start.

1. **0.3.10 is published** (2026-12-04 01:42 UTC, Latest, tag v0.3.10 at 01ba2a9; refs/output/releases.md). Before it,
   **0.3.9** (2026-11-30 22:46 UTC, Latest, tag v0.3.9 at 96f4526; refs/output/releases.md): the 3D
   preview and 3D model export of a turned area (found by the user after 0.3.8, published 21:25 UTC the same day).
   Owed: the Windows installers of 0.3.8 and 0.3.9 not run; the GLB / DAE export of a turned area not looked at
   (shared code fixed); the turned 2D preview's zoom fix and the Game Texture default not seen on Windows.
2. **Official test levels re-uploaded 2026-11-30** (manifest 2026-11-30a, from 76c9785; all five checked through
   mapng.com by checksum; lint clean; the sidewalk level's offline check still names the stairs model, backlog 10).
   **Now: the buildings plan** (`refs/output/buildings-plan.md`, agreed 2026-11-30): steps 1, 2 and 2b on dev, seen in
   the game on the user's Cadiz Street level (area `cadiz`). Next: step 3, the texture pack. Owed: the other two
   reference streets, a street-level look, frame rate, the sweep, the release page.
3. **The user's list of 2026-11-30, not started, in the order proposed to them** (they have not confirmed the order):
   - a turned backdrop (backlog area 6: the files and what "done" means), then turned tile groups, uploads and levels
     in pieces (`refs/output/rotation-plan.md`);
   - the open review findings below, as a batch;
   - Fizz_Mechanic's structure points and the joins in levels built in pieces ("Carried from 0.3.7" under Now).
4. **Next version:** nothing started. The desktop version is 0.3.10; the next test build is 0.3.11-dev.1 (ask first).
5. **Cost:** the user asked on 2026-11-30 to keep usage down: no subagents unless they ask, short Discord reads (the
   last 10 messages), one item at a time.

## Branch state

- **2026-12-12, on dev:** the tunnel, underpass, paths, centre-line and chunk follow-ups of 2026-12-11/12
  (refs/output/releases.md 0.3.11; draft page public/updates/0.3.11/, noindex). Tests 1800 pass, build clean.
  **Sweep matrix 2026-12-12:** 146 of 147 cells as before; deckpark_g@t30/ready spikes 20 -> 23: 12 ground points
  inside the east portal's headwall, left at the lid's height now that no paving is graded inside a tunnel's mouth
  (tunnel models byte for byte the same, compared against 83463b1b in a worktree); baseline saved for that area
  (also tunnelsLeft 0 -> 8 there: the footpath tunnel pieces left out are counted).
- **C: space 2026-12-12:** fell to 8 GB free while the game loaded the 16384 test level (41 GB committed and growing, the page
  file grew) beside the nightly planet job. The machine restarted during the night (the nightly job was cut off; its nightly.lock is still in ~/osm-planet/live, the user's to clear); 77 GB free after. The game's cache of old test levels (temp/levels, 37 GB, of which about
  30 GB are ab_* chunk test levels no longer installed) is worth deleting; the user's to do or allow.
- Mods folder: no test levels of mine (ab_app16kb.zip removed 2026-12-12).

- **main = dev** at 01ba2a9 (2026-12-04): **v0.3.10 published** as Latest (refs/output/releases.md). Since dev.10:
  the website's Generate out of memory said plainly (reports MR-APA89Q, MR-ZSGHPD), version, update page, sitemap.
  Reports of 2026-12-01 to 03 (18, scratch/reports/r1203) all read: the rest answered by earlier fixes or by design
  (the website's size limit). Owed: the release's Windows installer and portable build not run here; the user's
  installer run. The desktop version is 0.3.10; the next test build is 0.3.11-dev.1 (ask first).
- **Sidewalks with no kerb join the road** (.splatplays 2026-12-04; decision 2026-12-04, explicit no-kerb only): on dev,
  services/kerblessSidewalks.js; test level plot 8,3 (checked in game, top view and heights). Official test levels not
  re-uploaded yet (ask first). splat_armadale is a new test area
  (scratch/levelprobe/data, not in the sweep matrix yet).
- **Pedestrian streets paved to their building walls** (2026-12-04, St. George Street's bare strips along the shop
  fronts): on dev, services/pedestrianFill.js; seen in game 2026-12-05 (scratch/swarea/staug/6_, 7_st_george_*after.jpg).
  Owed: a test-level scene.
- **Sidewalks on bridge approaches** (tester list; 2026-12-05): sidewalk streets go up and down with their approach to
  the deck, the fill and wing walls composed out past their sidewalks within 40 m of a deck (terrainCompose.js
  approachWalk, eased in from junctions), a node put back to its laid height where the ground at its sidewalk's outer edge
  could not follow (another road beside, a mapped sidewalk past the fill). Test level: sidewalk level plot 3,6; in game
  scratch/swarea/ramp/ (before/after), sections scratch/swarea/run/sect_*.png. Left: the deck itself carries no sidewalks
  on a sidewalk=both bridge (both before and after); a sidewalk=separate bridge's mapped footways float up to 4 m off the
  ground along its ramps (unchanged by this, plot 3,6 east); the wing wall's top is a 5 m concrete slab where the
  sidewalk meets the deck end.
- **Corner ends at crosswalks** (St. Augustine shots 2026-12-04): a mapped sidewalk ends in a wedge and the curb strip
  stops square short of it (scratch/swarea/run/corner63.png); cause not traced yet.
- Next by the user's word: back to sidewalks, roads, bridges and tunnels (the sidewalk pedestrian-area scoping is in
  backlog area 2, scratch/swarea).
- **Sweep matrix:** 147/147 on 7c10a300 (2026-12-03; the 399-cell --all run identical too), every number the same as the morning run. Baselines from
  2026-11-30. The --all run's areas outside that set: axen@t30/untouched (lint: tunnels but no Zone) and gt_tignes
  (mh/ready bumps 29 -> 32, t30/noshape creases 71 -> 160) fail the same on 3bc4d941: older than today's work, to
  look at.
- Tests: 1713 pass. Official paths audit clean on game 0.40.6.0 (2026-12-03).
- Official test levels: manifest **2026-12-03a** (from 01ba2a9, uploaded 2026-12-04, checked by checksum through
  mapng.com).
- Mods folder: only the user's levels (verona_way, pacetti_road, RC2K packs); no test levels.
- No dev servers or background jobs left running.

## Now: square maps in chunks with one real terrain (2026-12-06)

- **Every map size exports in chunks; one terrain.ter; parallel on the desktop** (user 2026-12-06, after
  thecoachtoma's 27 GB 16k export). Plan: refs/output/chunked-pipeline-plan.md "Phase 2"; layouts
  scratch/chunk1ter/layouts.png. Status: on dev since 7eb9c1cd (layout, chunk cutter, level terrain,
  merge terrain mode; Chicago 4096: one 4096 terrain from 4 chunks, peak 7.1 GB vs 10.6 GB one grid, land within 1 mm,
  scratch/chunk1ter/terdiff_chi4k.png). Open:
  - **Review against the one-grid export, 2026-12-08 (Chicago 4096, same cached sources; tools scratch/chunkab:
    cmp.py objects and level-wide files, heights.py terrain and road nodes, roaddiff.py roads by name, sect.py long
    sections, rivers.py).** Fixed in this pass, each with a test: (1) measured bridge heights (US lidar) were skipped
    in every chunk (each asked for survey pieces Generate had not downloaded): read once for the level now and handed
    to each chunk; roads over 0.5 m off one grid 478 -> 93 (0.16 % of nodes), terrain over 1 m off 1.31 % -> 0.33 %;
    Lake Shore Drive's viaduct no longer dips to the street (scratch/chunkab/sect_lsd.png, in game
    scratch/chunkab/ingame_f52.jpg); (2) the spawn, its camera bookmark and the flag were the first chunk's (943 m
    off the centre): every chunk offers a spawn scored from the level's centre, the merge keeps the best; the user's
    spawn points come from the chunks that hold them (they were lost outside the first chunk); (3) road node spacing
    chosen for the whole level (chunks at 2 m made 740,858 DecalRoad nodes against one grid's 474,995; past ~800k
    no road draws); (4) the water plan keyed by outline, not OSM id (a multipolygon's small ring made the whole South
    Branch standing water with no bed); (5) cubemap, flag and bundled map data once at the root (zip 581 -> 467 MB,
    one grid 460); (6) the level's centre stands for the place in every chunk (road rules, sky, clock, description,
    mapng.json); fog with the view distance; sky, clouds and water plane not moved with the first chunk; (7) long
    tunnels planned once on the square route too.
  - **Second pass, 2026-12-08 (Chicago 4096 with the backdrop on, both exports from the same code: ab_one4kg /
    ab_app4kh, logs scratch/chunk1ter/chi4k_oneg.log, chi4k_apph.log).** Done, each with a test:
    - **The level's backdrop** (services/levelBackdrop.js): built once by the merge from the finished terrain's
      border, backdrop water included. Against one grid: 12 meshes, the same 149,508 vertices in plan, heights within
      1 mm at p99; 183 water objects at the same places, surfaces within 0.11 m.
    - **Regional look** chosen once for the level (each chunk chose from its own window).
    - **River surfaces across a seam** (services/chunkSeamRivers.js): a chunk plans rivers with a projection that
      does not squeeze outside points onto its edge, and takes the finished neighbour's surface by place. South Branch:
      4.39 m both sides of y 0 (was 4.39 / 3.14), then down to 2.73 by y -558 (one grid by y -471).
    - **The level's report data and the export's result** (structure checks, in-game probes, report JSON).
    - **Paint between two runs**: the ground texture's grain was random; seeded. One grid against chunks still differs
      on 0.83 % of squares (real, at seams and tunnels).
    - **Folded tunnel** (Lower Wacker Service Drive at Garvey Court): docs/known-issues.md; plot
      scratch/riverhole/chain_before_after.png.
    - **A tunnel the finished neighbour left on the ground** is left on the ground in the next chunk too when its own
      line lies over 3 m under the neighbour's road (two station tunnels no longer come up out of the ground at y 0).
    - **The web app's chunk store** (browser private storage) checked in a headless browser: Flagstaff 4096, 4 chunks,
      3 min 35 s, 243 MB zip, heap peak 2.4 GB, 511 MB of inputs in the store, emptied afterwards
      (scratch/verify-pw/e2e_chunks_web.mjs, chunks_web.log).
  - **Still different from one grid (open):**
    - **A long tunnel chain cut by a chunk's grid gets its own verdict in each chunk.** Chicago's station tracks
      (33 ways, 1712 m): one grid leaves the whole chain on the ground (a cut-and-cover box would dig 7.0 m into ground
      at road level); chunk 0_0 sees part of it with its south end cut, bores 13 ways; chunk 0_1 bores 963 m. The
      streets over the trench (West Adams, South Canal by (-800, -75)) are then carried on a deck 8 m up
      (scratch/chunkab/sect_adams_g.png): most of the 93 roads over 0.5 m off. Wanted: the bored-or-not verdict made
      once for the level, like the water plan (services/levelTunnelPlan.js has the lines, not the verdicts). West
      Jackson Boulevard's bridge by (-721, -215), 6.5 m lower in the chunk, is beside it: look again after.
    - **Content caps are per chunk:** one grid stops at 50,000 barrier pieces for the level (Chicago 4096 hits it,
      fences missing in the south-west), each chunk has its own 50,000: the chunked level has ~4,500 more objects.
      A decision for the user: caps per level (the same as one grid) or per chunk (more built).
    - TerrainBlock stores 105 m (40 m margins) against one grid's 30 m: 1.6 mm steps, left as planned.
    - In game 2026-12-08 (ab_app4kh; sheets scratch/chunkab/ingame2/sheet1.jpg, sheet2.jpg, cameras on them): the
      backdrop stands round the map and joins it, its river carries on from the map's; the South Branch has no band
      at y 0; the Garvey Court tunnel is one line. Not seen: the dry strips beside tunnels and the streets over the
      station tracks (towers in the way of every 35-degree view: wants driver's-seat shots).
    - Sweep matrix 2026-12-08: 147 cells, none failing (scratch/sweep_chunk2.log).
    - **16384 run, 2026-12-08** (Chicago, 64 chunks, the app's route with the disk store; log
      scratch/chunk1ter/chi16k_app.log): Generate 232 s, export 2062 s (city chunks 36-49 s, lake chunks 6-11 s),
      zip 3.7 GB, 56,298 files; memory 10.4 GB at the median, 11.7 GB at the peak (4096: about 5 GB), so something
      grows with the map: to trace. 8406 km of roads: nodes every 6 m to stay within what the game draws. Not loaded
      in game.
    - Not run yet: parallel waves on the desktop.
  - water: lakes now planned once from the whole map (services/levelWater.js, 2026-12-07): which outlines are water,
    their levels and beds; chunks take their part (Lake Michigan 2.4 m as one grid; Chicago 4096 |dh| p99 0.16 m,
    scratch/chunk1ter/terdiff_chi4k_water.png). River surfaces stay per chunk: planned on Generate's ground they came
    out 1.6 m over one grid down the South Branch (one grid plans them after the roads cut the ground at bridges);
    per chunk ~0.2 m off. Left: the seam spot x 2023, y 1243 (one grid 13 m higher just south of the river, by
    Wacker Drive: scratch/chunk1ter/zoom_seam1250.png, terzoom.py), the dark patch near x 1400, y 2300.
  - Wired in 2026-12-07 (dev 7eb9c1cd): exportBeamNGLevel sends every square map over 2048 px to the chunks (web,
    desktop runner, sweep); `squareChunks: false` exports one grid; shaped levels and ground as models stay one grid.
    Each chunk's input (heights, land cover, textures as PNG, its part of the lake beds) is cut to disk before the first
    export (services/chunkWork.js; desktop userData/chunk-work, web OPFS mapng-chunks), the map let go on the desktop;
    every finished chunk kept (zip, heights, layers, roads) so a stopped run resumes; the store cleared when the level is
    whole; too little free space falls back to cutting in memory. Progress card lines in 7 languages (why, water plan,
    saving, cutting, chunk done, taken from the last try, merge, ZIP contents). Chicago 4096 through the app route:
    4:36, peak 5.3 GB (6.9 GB before the store), terrain the same as before (p99 0.161 m,
    scratch/chunk1ter/terdiff_chi4k_app.png). Left: parallel waves (desktop, from free RAM); 8192/16384 runs; the web
    run checked in a browser (OPFS).
  - In game 2026-12-07 (ab_app4kb, then ab_app4kc): one TerrainBlock; ground and roads continuous across both seams
    (x seam worst extra step 0.25 m; y seam one spot 0.74 m at x -1357). Found and fixed (dev 7eb9c1cd): each chunk
    judged riverbank outlines as area water or ribbon from its own window: a ribbon down the main stem to the seam over
    the plan's lake tiles (a colour line in the water at x 0), and ribbon plus tiles on the South Branch. planRivers now
    takes the plan's levelOf (beamngWater.js, test in beamngWater.test.mjs); plots scratch/chunk1ter/river_seam_before.png
    / _after.png, shots river4k_after_sheet.jpg, sbranch4k_sheet.jpg. The South Branch is now lake tiles where one grid
    has a ribbon (the plan judges on Generate's ground). Resume: heights identical to an uninterrupted run; layers vary
    ~0.09 % between ANY two runs (resume or not): own item, not traced.
  - Hole in the main stem's water by x -30 (Chicago 4096), found 2026-12-07, fixed 2026-12-08 (dev 007f5602, in-game
    check of ab_app4kd owed): a tunnel portal on the bank at (-20, 759), its road 6.7 m over the river; its open-cut
    and headwall dry zones (33-37 m wide from a 22 m widening at the portal) and its tube zone cleared every lake tile
    within reach, ~40 m into the river. Every dry zone now carries its road height and clears only water standing
    over that road or less than 0.5 m under it (beamngWaterClip.js; test in beamngWaterClip.test.mjs); plot
    scratch/riverhole/hole_zone_before_after.png. The export log now has a "Lake tiles at tunnels" line (pieces cut,
    held, left out, and where, with the zone that decided). Chicago 4096 still drops 224-737 tiles per chunk where a
    tube runs along the river at water level (water between its road and roof, beside its wall): look at those strips.
  - In game 2026-12-08, Chicago 8192 (ab_app8k, 16 chunks): seams clean (worst extra steps 0.42 / 0.31 m at x -2048,
    0.31 at x 0, 0.30 at y 2048, none elsewhere); 838 s level load, 70 s texture reload after it (as intended).
    Innsbruck 4096 (ab_ibk4k): seams clean in 12 shots (scratch/chunk1ter/ibk_seam_sheet.jpg); a grey sheet over
    the east bank was the engine's mesh budget after loading the 8k level first, not the export (docs/known-issues.md).
  - zip: 479 MB against one grid's 470 MB at Chicago 4096 (was 584: the cubemap, flag and map data were in every chunk).
  - **Buildings and bridges in the seam band were built by both chunks** (user in game 2026-12-08, Chicago 4096:
    "the textures are literally jumping up and down" by (-31, 353)): fixed, uncommitted to main, in-game checked
    (ab_app4kk: 2.01 % of pixels changing between frames before, 0.00 % after). 414,074 building vertices and 12,459
    bridge vertices stood twice along the two seams; now 131 and 265 (touching neighbours). Each building, fountain,
    pool, field and stand mesh goes to the chunk whose core holds its ring's middle (beamngBuildings.js ringOwned);
    bridge models are cut to the core triangle by triangle (beamngStructureModels.js). Model data 889 + 179 MB
    against one grid's 890 + 182. Plots scratch/chunkab/dup_before_after.png, jump_before_after.jpg; check tool
    scratch/chunkab/dupgeo.py and dupmap.py; docs/known-issues.md. Seen beside it, not fixed: the white columns of a
    roofed building by (-48, 345) carry a wall texture in stretched bands.
  - **Tunnel verdict made once for the level** (2026-12-08): every laid tunnel a chunk window cuts is solved whole
    on a window of the map by the real road and tunnel steps (levelTunnelPlan.js verdictWindows, exportBeamNGLevel.js
    levelTunnelVerdicts); chunks follow it. Chicago 4096 against one grid: 235 of 252 tunnel ways the same, the
    streets over the station tracks on the ground again, road nodes over 0.5 m off 0.179 % -> 0.069 %, terrain p99
    0.151 -> 0.092 m; the pass costs 18 s in 2 windows. Plot scratch/chunkab/tunnel_verdict_before_after.png. Still
    different: North Garvey Court and rail ways 606126168 / 769465853 / 769465858 (the level says built, one chunk's
    piece "not under ground"), ways 234319699 / 234347829 (built in a chunk, left by one grid: branches inside the
    tunnel), a 15 m bridge part (way 981135346) missing in chunk 1_0, South Lower Wacker Drive 6.5 m spike at
    (-564, 71), North Lower Michigan Avenue -1.9 m at (491, 1150).
  - **Content caps: a chunk has the caps of a map built in one piece** (decision 2026-12-08; 20,000 buildings,
    50,000 barrier pieces a chunk, the same on web and desktop); the export panel's note says so for maps over 2048.
  - **Memory at 16384:** the map's texture canvases, blob URLs and land cover are let go once the chunks are cut
    (squareChunks.js releaseMap): 6.0 GB at the second chunk's start, was 7.4-8.3. A full 16384 run with it is owed
    (the earlier one peaked at 11.7 GB); about 3 GB from Generate's own peak is not accounted for.
  - **Checked in game 2026-12-11** (Chicago 4096 in four chunks, driver's seat along the rail lines and from
    outside; shots scratch/chunkab/drive, drive2): no water stands in the tubes or the open trench; the streets over
    the station tracks lie on the ground. Carroll Avenue's tunnel across the seam now matches the one-grid export
    (docs/known-issues.md). Sweep matrix on ca47ffcb and again with the tunnel change: 147 of 147 cells, no metric
    changed (scratch/sweep/matrix_ca47ffcb.json, matrix_tunnelfork.json).
  - **Tunnel defects seen there 2026-12-11, fixed 2026-12-11/12** (all the same in the one-grid export):
    - Carroll Avenue's wall across the track: building walls over a low tunnel start on the tube's roof; barrier
      pieces reaching across a drawn track are dropped; nothing stands in a tunnel's mouth (6 m in front of a portal).
    - Chicago Subdivision tunnel: the three single-track tunnels side by side are one wide tube (shots
      scratch/chunkab/subc, scratch/coverage/side/ru.jpg).
    - open roofs on posts: plain concrete posts.
    - North Garvey Court and East Lower North Water Street: a chunk's part takes the whole map's answer where the
      part's middle by length lies; a part past the whole tunnel's end, or beside its open cutting (the crossover
      606126168 / 769465853 in the trench at Randolph Street), stays on the ground as in the whole map, logged, no
      mismatch line. Last run: see "Chicago 4096, final build" below.
  - **Forked-tunnel test scene:** the service drive is built as a bore of its own from a bay in the main tube
    (structures test level, scratch/coverage/side/se.jpg).
  - **Whole-map limits still logged at Chicago** (design limits, not chunk differences): North Lower Michigan
    Avenue's side tunnels "could not be bored on its own" (x2), 1527646519 "could not be bored", East Lower North
    Water Street's 191 m loop "leaves it too squarely for a bay": left on the ground by the whole map and the chunks
    alike. Open: a side tunnel leaving at a right angle.
  - **Footpath underpasses:** the path's own paving runs to the mouth (the tunnel's footprint for the paving is the
    tube alone for a path: an asphalt footway stopped 14 m short, 2026-12-12); in game
    public/updates/0.3.11/images/underpass.jpg. Seen beside it, not changed: a paved footway far from any road lies
    flush with the ground and steps up 0.2 m where it comes within reach of a road (pavedSidewalks.js heightAt: no
    road near means the ground's height, a road near means the walk's height + walkH); in backlog area 2.
  - **Chicago 4096, final build 2026-12-12** (scratch/chunk1ter/chi4k_appz.log, 386 s): no "mismatch with the
    level" line left. In game (shots scratch/chunkab/final2): Carroll Avenue's tube clear end to end both ways (rays
    along the track reach x = 147, were stopped at x = 54), the Subdivision tunnel's north mouth clear (rays out to
    y = 677, were stopped at 648), a Pedway underpass (283 m) with its entrance box and a clean lit corridor, the
    elevated line across the y = 0 seam unbroken.
  - **Level the ground under paths, in chunks** (2026-12-12, Chicago 4096 with the option on): steps across the two
    seams under path-touched ground are no bigger than 400 m inside the chunks (median 1-2 cm, p95 0.15-0.47 m with
    the option, 0.20-0.56 m without). Found there and fixed: ground 1.5 m or more off the path's height is left
    alone (a wall's foot had come up 1.5 m and the paving's grading finished a 4 m shelf); diagram
    scratch/pathground/wall_before_after.png. The same Chicago run with the fix (2026-12-12 morning): points moved
    by more than 1.5 m against the option off 2006 -> 405 (of 16.7 million; 100 spots, the biggest 70 points), where a
    later step answers differently to the levelled ground (the cut by the Subdivision tunnel at (-685, 522), steps,
    paving at wall ends). Open, small: trace two or three of them.
  - **8192 one chunk at a time, 2026-12-12:** 15 min 07 s, peak 6.5 GB, zip 1264 MB (scratch/chunk1ter/chi8k_seq.log).
  - **8192 with chunks side by side, 2026-12-12** (POOL=1, 4 asked for, 3-4 helpers at a time; chi8k_pool.log): the
    level is the same as the one-at-a-time one: terrain heights and layer map identical at every point, the same
    23,755 files by name, the same 388,901 objects by class. Export 541 s against 828 s (the one-at-a-time run had
    the nightly job beside it), main process peak 5.6 GB.
  - **Owed:**
    - the helpers in the desktop app end to end and packaged (stage.mjs carries chunkJob.mjs; not run). Until then
      they are off unless MAPNG_CHUNKS_AT_ONCE is set (desktop/runner/chunkPool.mjs);
    - a 16384 level in game: tried 2026-12-12 with a 3.4 GB zip of 11,334 model files; the game's committed memory
      grew past 41 GB over 50 minutes without the level coming up, C: fell to 8 GB free and the machine restarted. As
      built, such a level is not loadable here: the open point is the level's model count and size, not the export.
      Don't repeat the load without a plan for that (fewer, merged model files; steps of 4096, 8192 with the user at
      the machine).
  Step 0 done (Chicago 4096 A/B: per-chunk fixed cost ~5 s; the overview must be coarse). Done means a 16384 export on the
  desktop within a few GB, sweep matrix clean, seams clean in game, terrain paintable in the World Editor.

## From the user, 2026-12-12 (in v0.3.11-dev.4, tagged at e152c4b0)

- **Downloads and storage froze the desktop window**: fixed (docs/known-issues.md); not run on Windows.
- **Export card on chunked levels**: three stages; seen in a real 4096 browser export (scratch/verify-pw/chunks-web-25.png).
- **Build big maps in chunks: Automatic / Always / Never** (refs/output/decisions.md). Checked: unit tests, the Setup
  row in the browser, one-grid and chunked 4096 exports through the runner script. Not checked: a desktop app export
  end to end with each choice; one grid at 8192 and up ("Never") is untried since chunking landed. The Automatic
  threshold rests on one measurement.

## Discord, checked 2026-12-13 (messages since the dev.4 post)

- **Marking "knots" at lane islands** (thecoachtoma 2026-12-13, web build 8d4d0ee, Kaunas Pramonės pr., level
  pramon_s_pr, 512 px at 0.7 m, centre 54.919947, 23.982725, their own OSM file with extra ways and placement tags):
  an edge line makes a U round a 4 m patch of bare ground at a gap in the median; two in one small export.
  **Not found yet.** Test area `toma_pramones` (from their zip, flat ground) exports the same road pieces as theirs,
  and in both no line decal turns more than 26 degrees, so the U in the screenshots is not in the level's
  DecalRoads as I read them (their zip was written 37 s before the message: the shots may be of an earlier export).
  Loaded their zip in the game 2026-12-13: the two median gaps and the junctions seen from above show no line
  bending round a patch (scratch/reports/toma1213/game_gap_-18_-3.jpg); the nearest thing is the median at about
  -30, 34 (game_median_-30_34.jpg: lines meeting in a V at its nose, a square notch at its other end where a wide
  piece meets a narrow one). Next: ask Toma for the spot (or the camera position) and the export it was taken in. Plots and
  tools: scratch/reports/toma1213/ (marks.py top view of roads and lines, signs.png); their zip in the session
  scratchpad only.
- **Toma's "big report", 2026-12-14** (answering "is this the right export?"; level v_kr_v_s_pr, 8192 at 0.5 m in 16
  chunks, zip 245 MB + report + kaunas.osm on the message; "confirmed to be in this export"; each shot comes with a
  map shot marking the place; copies in the session scratchpad d1214, sheet_a/b/c.jpg):
  - *The knots:* **fixed on dev 2026-12-14** (docs/known-issues.md, "Painted lines running across the road"):
    root cause found (a road's last node step of millimetres) and fixed at the source; 15 bent lines in their level,
    none in a rebuild. Two more were abrupt tapers on short pieces, fixed with a new taper rule. Seen in the game
    (scratch/reports/toma1213/game_k54_after.jpg; camera -462, 386, 62 looking down and north-east). Scenes Q, R, S
    in the roads test level; the level not yet seen in the game with them, the official set not re-uploaded (ask).
  - *Rows of grey triangles across the whole carriageway* (a3), and "a bunch of road decals don't appear" on bigger
    exports: **fixed on dev 2026-12-14.** A road cut at a chunk seam kept a node centimetres from the cut; the game
    draws such a road as slivers (docs/known-issues.md). 227 roads in their level; none at a seam in a rebuild. Seen in
    the game before and after (scratch/reports/toma1213/game_slivers_before.jpg, game_slivers_after.jpg; camera
    -912, 14, 70 looking straight down).
  - *A double solid centre line through a turn arrow* (b1): **fixed on dev 2026-12-14.** Arrows stand in the lanes as
    painted (mapped lane widths), not in equal lanes. Roads test level scene T.
  - *Two sidewalk areas placed by hand not built* (b3): **fixed on dev 2026-12-14** as far as it can be told from the
    shot: mapped pedestrian areas under 12 m² were left out; they are laid from 0.5 m². The exact spot of the shot was
    not found (Savanorių pr. has 139 hand-drawn areas); done means Toma confirms on the next build. Scene V.
  - *Centre line missing* (c1, c3, c4): **fixed on dev 2026-12-14.** Found at Pramonės pr. (level 955, 1308): pieces of
    8 and 10 m, the lines cut for 5 m at each joint by the piece two joints on (scratch/reports/toma1213/
    v_pram16_cmp.jpg; test area `toma_pram16`). Scene U.
  - "Black splotches on the texture" on bigger exports: no shot of it; nothing like it seen in the rebuild from above
    at the four places visited. Waits on a screenshot from Toma.
  - Seen in the game on a rebuild of the whole map (level mapng_toma_full3, left installed for a look): the bus stop
    drawn whole, the centre line through Pramonės pr. (scratch/reports/toma1213/game_pram16_after.jpg; camera
    956, 1306, 78 looking straight down), arrows in their lanes on Savanorių pr. (game_arrows_after.jpg; camera
    -1862, -722, 70 looking straight down). Measured on it: 0 bent lines, 0 seam slivers, 1 arrow within 0.9 m of a
    centre line (0.71 m, Žeimenos g.) against 5 before.
  - *Found on the way, fixed 2026-12-14 (docs/known-issues.md, four entries):* the sawtooth edge on sidewalks with a
    stone walk (the user's find, Taikos pr.; scene W); arrows on the other road's edge line where two roads run into
    one (rows move back; scene X); route names on unnamed roads (our reader, not Toma's file); four turn lanes on
    three mapped lanes (no arrows, logged; scene Y; the OSM tag on way 1224790972 is the real fix: an OSM edit to
    propose). Whole map rebuilt (mapng_toma_full4) and seen in the game 2026-12-14: the walk's edge straight on Taikos
    pr. (game_saw_after.jpg), arrows back on their own lanes at VI forto žiedas (game_arrows_merge_after.jpg): 8 of 895 arrows within 0.9 m of a line
    (24 of 906 before), 26225 slab triangles cut along walk edges. Open: the 8 left (Draugystės žiedas, VI forto
    žiedas, Pramonės pr. where its halves join). The walk and the slab beside it stay two pavings (the user, 2026-12-14:
    refs/output/decisions.md).
  - Sweep matrix (smoke set, 147 cells) 2026-12-14 on 53852985: no regression, no failed export
    (scratch/sweep/matrix_1214.log). v0.3.11-dev.5 cut after it, the user's go-ahead.
  - Scenes Q to Y are in the roads test level (top views scratch/reports/toma1213/scenes_qrs.jpg, scenes_tuv.jpg,
    scene_w.png, scene_xy.png); the
    official set is not re-uploaded (ask first).
- **Road mode: "No way along the roads to there"** (glitter_shitter 2026-12-13, desktop 0.3.11-dev.4, Araku Valley
  road, India): not reproduced (scratch/verify-pw/e2e_road_araku.mjs routes along that road before and after).
  On dev b1d27785: a box read again routes over its own roads, a wider read when no way is found, and a message of
  its own for a click over 250 m from a drivable road (docs/known-issues.md). Done means: glitter confirms on the
  next test build, or sends the log lines "[Road mode] no way: ...".
- **Steep sawtooth banks beside roads on coarse mountain terrain** (glitter_shitter, same map, "a second smoothing
  pass after the roads are built", asked twice). Looked at on test area `araku_ghat` (30 m elevation, 1 m grid;
  scratch/reports/glitter1213/ter_all.png, ter_z1.jpg, mesh_z1.png): the road bench meets the hillside over a fixed
  6 m (services/roadSmoother.js FEATHER_M), so a 10 m cut stands at 60 degrees or more and shows as teeth on a 1 m
  grid; the ground models hold the grid within 5 cm, they are not the cause. Proposed, not built: the blend width
  growing with the cut's height so a bank is never steeper than about 45 degrees (cap about 24 m), on coarse
  elevation only. Waits on the user's yes (it changes every hilly map; roadprobe and a sweep first). Also seen: a
  pit at the inside of a tight bend (mesh_z1.png, about -252, -26 in that area), not traced.
- **A tree whose collision reaches past its trunk** (glitter_shitter, same map): not looked at; needs the game.
- **Sidewalk slab** (the user 2026-12-12, two shots in #general, "this whole slab of sidewalk"): not looked at; the
  user has not asked for it here.

## Discord, last 100 messages checked 2026-12-12

- **v0.3.11-dev.3 tagged 2026-12-12 at 3253a97b** (the user's go-ahead): the paving, tree-bed and mapped-tree fixes below. No sweep matrix run on the dev.2 or dev.3 changes yet: owed before main.
- **URGENT, fixed on dev 2026-12-12: "jumbled mess", buildings and pedestrian areas in the wrong places**
  (thecoachtoma, web build 8f9fff9, 4096 at 0.5 m in 4 chunks, their own OSM file). Cause: chunked level zips dated
  every file 1980-01-01, so the game kept the compiled meshes of the earlier export of the same level name
  (docs/known-issues.md, "Two test levels with the same name"). Their level loads clean here. In dev.1 for every map
  over 2048; fixed in v0.3.11-dev.2 (tagged 2026-12-12 at 14a90764). To tell testers: delete `temp/levels/<level name>` in the BeamNG user folder once (or
  export under a new name) for levels made with dev.1.
- **Fixed on dev 2026-12-12: "the pedestrian zones are being trimmed incorrectly"** (thecoachtoma, Kaunas Savanorių
  pr., web build 77f23f7, level tvirtov_s_al). Squares were cut by a road piece's widest width; now along the drawn
  edge node by node (docs/known-issues.md; test area `toma_tvirtoves`; plots scratch/reports/toma1212/). 48 m² more
  paving in that area, seen in game old against new. Test-level scene added (sidewalk level, plot 3,7 "square beside a tapering road"; top view scratch/reports/toma1212/scene_taper.png); not yet seen in game, and the official set is not re-uploaded.
  Still open from the same shot: a thin green strip between asphalt and sidewalk on the other side (not looked at),
  and 615 m² of sidewalk-mesh area measured over asphalt in that level, before and after alike (not traced).
- **Fixed on dev 2026-12-12: "the tree got pushed out of its square"** (thecoachtoma, same place). The mapped tree
  was judged against the road's widest width and moved 1.8 m as if on the asphalt; trees and furniture are now judged
  by the drawn width at each point (0 moved in that area). Trees added to the test scene (plot 3,7). Toma also asked
  that node trees are never moved at all: decided by the user the same day, the dev.2 move rule is removed
  (refs/output/decisions.md).
- **Paved service areas** (thecoachtoma 2026-12-12): `area=yes` + `highway=service` + `surface=asphalt` (a filling
  station's yard) is not painted asphalt. Not looked at yet.
- **Done on dev:** multipolygon squares paved, window=no, cycle paths on asphalt, centre lines as mapped (overtaking
  and change tags), footpath underpasses, the option to level the ground under paths (all thecoachtoma, 2026-12-05 to
  12-09; refs/output/releases.md 0.3.11).
- **Second pass 2026-12-12 (messages of that morning), done on dev:**
  - *Trees in the road* (glitter_shitter's "tree deadzone", thecoachtoma and fringey on street trees): the jungle
    models sprawl 4-12 m at ground level and every tree kept only 2 m off the edge. Now each model keeps its own
    measured reach below 4.5 m (+0.5 m) off roads, sidewalks and railways; mapped trees and rows stay, but one
    mapped on a driving surface moves 1 m off its edge, and one whose trunk-level reach (below 2 m) lies over the
    lane is drawn as a slimmer model of its kind. scripts/build-tree-library.py measures both reaches. Diagram
    scratch/treereach/before_after.png (area jungle_road). Seen in game 2026-12-12 (level of the jungle_road area, ground as models): the road clear from
    the driver's seat, mapped trees at the kerb, 0 of 2,320 lane rays at 1.2 m blocked. Owed: a scene in the test
    levels. No setting was added: say so if a user-set distance is still wanted.
  - *No grass on the 16 k level* (glitter_shitter, report "Bandiguda" in #general, ground as models): the 1.5 million
    clump cap gave 0.013 clumps/m², 0.2 % of a terrain level. Now, where the cap leaves under half the asked
    density, the grass goes along the roads first (the widest of 64/32/16 m that gets half of it). Araku 20 km as
    models: 0.255/m² within 16 m of a road against 0.004 everywhere. Grass clumps seen on the verges in game (a 1 km level, where the cap does not bite;
    the capped case is checked by the test and the export log only). This is very likely also
    thecoachtoma's "ground cover broke on a big export" if theirs was a shaped or model-ground level; a terrain
    level's ground cover is untouched by this and their report is still wanted.
- **"MapNG" band across the big map** (glitter_shitter, game 0.40.4, MapNG 0.3.10, ground as models): the band is
  the MapNG flag's own texture (public/mapng_flag_static.zip mapng_flag_d.png: pale, with a strip of "MapNG" twice
  between lines) drawn over the ground in their big map. Not reproduced on game 0.40.6 with a ground-as-models level
  (2026-12-12): the big map shows the level as it is. Why their game binds the flag's picture to the ground there is
  not known; to ask them: update the game, and say whether it still shows.
  - **6-lane streets "without middle line"** (thecoachtoma 2026-12-12): done on dev. An untagged two-way road with two
    lanes or more each way had a dashed centre line like its lane lines; now a double solid one (outside the Americas,
    which had their double yellow). Kaunas M. K. Čiurlionio g. seen in game.
- **Ground cover / world texture breaks on larger sizes** (thecoachtoma 2026-12-10; a smaller export is fine): the
  user asked for a report; none yet. Likely the chunked path (maps over 2048); to look at with the report.
- **Car parks of asphalt or concrete as mesh** (thecoachtoma 2026-12-10): the user answered in the channel
  2026-12-12: mesh only for paving stones, by choice; paint on the terrain otherwise (lighter, follows the ground).
  Asked the testers for their thoughts; nothing to build unless that changes (decisions.md).
- **16k export stuck at 75 %** (phenombird): the chunked export is the answer (0.3.11); to confirm with a test build.
- fidwix's "bug?": OSM data and a car mod by others' answers; koenqr: nothing to do.

## Discord, last 100 messages checked 2026-12-08

- **Multipolygons do not make paved areas** (thecoachtoma 2026-12-07, with a picture; the user said they would look
  in the morning). Not looked at yet. Where: the paved-area pass (plazas and courtyards in
  services/beamngStageObjects.js, area highways). Done means: a multipolygon relation tagged as a paved area gets
  its paving, holes kept, with a scene in the test levels.
- **koenqr 2026-12-07** asks whether the point-cloud conversion code can be shared (Netherlands): the user's to
  answer.
- thecoachtoma's 2026-12-05 notes are in refs/output/backlog.md; nothing else unanswered.

## Now: nightly planet updates and the dead man's switch (2026-12-04)

- **Nightly planet tile update: OFF since 2026-12-20** (user's decision, to free disk space). Task Scheduler task
  "MapNG planet nightly" disabled (`schtasks /change /tn "MapNG planet nightly" /enable` turns it back on). R2 archives
  stay live on the 2026-11-30 snapshot (some groups newer). Last night's run (2026-12-20) died at group 3-1-2 extract
  with C: near full. Also off: the watchdog email (mapng-planet-ops schedule removed via the API, crons [] in its
  wrangler.json) and the weekly DMS handoff refresh (the guide in R2 stays as last built; the switch itself runs).
  Local planet data deleted (planet file, work/built, pilots); ~/osm-planet keeps state, logs and the code worktree.
  Turning it back on means a fresh planet download (~90 GB) and a full block build first. Notes below: the old setup.
- (was) **Nightly planet tile update** (decision 2026-12-04, on the user's PC). Code on dev 4405c758 + 97e2f0ef:
  scripts/planet/nightly.py, scripts/planet/windows/, worker-planet-ops/ (deployed by hand). Task Scheduler
  "MapNG planet nightly" 01:00 daily (wakes the PC), runs ~/osm-planet/live/run-nightly.sh from the worktree
  ~/osm-planet/live/code (move it to a new commit with `git -C ~/osm-planet/live/code checkout --detach <sha>`).
  Planet planet-261130.osm.pbf in ~/osm-planet/live (md5 OK). First nights: seed split, then a full build (no
  uploads until every block is built), then all 63 groups uploaded (~9 h at 40 Mbit/s), then the rotation.
  Morning email 13:00 UTC (mapng-planet-ops); status in R2 ops/planet/status.json and the admin dashboard card.
  - 2026-12-05: the first real night stopped 1 s in (bare `node` not on Task Scheduler's PATH, in the weekly
    handoff refresh, which the dry run skips). Fixed in 4e8f82ee and run by hand from 08:07 instead: seed split,
    all 831 blocks built (0 failed) by 18:36, then all 63 groups uploaded 18:36-04:13 on 2026-12-06 (Europe 40 GB
    took 2 h 20 min). Every group is now live on the 2026-11-30 snapshot. The 01:00 scheduled run found the lock
    and left it be, as it should. Next: the nightly rotation from 2026-12-06/07.
  - Public page mapng.com/planet.html: the nightly job now writes osm/planet-progress.json every 5 min (stage,
    blocks, regions on the new snapshot); the page reads each region's live date from the planet manifest. On
    main (c8d3ceb9, 81c2e9cd); a run started from older code gets `nightly.py --report-progress` beside it.
  - Checks owed: the first nights' log (~/osm-planet/live/nightly.log); disk at the first rotation night (planet
    update writes a second 96 GB copy: about 65 GB left on C: at that moment); compare a rebuilt group with live OSM
    (scripts/planet/compareTiles.mjs) before trusting the rotation.
  - Waiting on the user: Windows Update active hours over the night.
- **Dead man's switch** (decision 2026-12-04). mapng-dms Worker deployed (daily 15:00 UTC); guide source
  refs/output/dms/handoff.md, built and uploaded by scripts/dms/build.mjs (weekly by the nightly job).
  - Live on main 12a53dbd; CONTACT_TO and GITHUB_TOKEN set (2026-12-04).
  - Waiting on the user: the [FILL IN] parts of the guide;
    GitHub's account successor setting and a Discord co-admin (their own accounts).
  - The desktop app shows the notice from the next release on.

## Done on dev since v0.3.8-dev.8 (2026-11-30)

From three read-only reviews of the 0.3.6 / 0.3.7 work (`0514745~1..v0.3.7`, about 7,500 added lines), the 17 reports
of 2026-11-25 to 30 (R2 `crash-reports/`) and the user's list. Each finding was read again before it was touched.

- GeoTIFF export placed by the map's bounds (every tile of a map got the same spot; wrong size off 1 m/px); one asset
  export at a time (`exportGeoTiff.js`, `ExportPanel.vue`).
- Exit ramps and long slip roads: each merge worked out on its own piece (`mergingLinks.js` linkPiece / roadPiece).
- Levels in pieces: seam road pins match a way the footprint clip cut (`chunkSeamRoads.js`); merged files written as
  bytes in parts (report MR-6YXDBM: 49 km, 784 pieces, "Invalid string length" at the last write).
- Desktop: Generate after Modify fetches afresh when the level's saved data is gone (reports MR-KFYN7E, MR-8HP2RY);
  the test-level download handles a failed write (`desktop/main.js`).
- A picture canvas without memory is said as out of memory (report MR-EVAS7R).
- A damaged .shp no longer spins; road mode's open roundabout arc never wraps; fastHypot in the sidewalk grading.
- A bridge's deck moves with a placed road (structures level scene "placed bridge", seen in game).
- Left-hand traffic: two-way lane lines, mapped lane widths, lane-change lines and turn arrows (`markingLaneCounts`
  leftHand; roads level scene O; the asia region's roads level built and seen in game).
- The Surrounding tiles download one tile at a time: the likely cause of recklessandfeckless's crash with the backdrop
  on (not reproduced, no size or build given; `scratch/verify-pw/e2e_surround.mjs`). Ask the reporter if it still
  happens.

**Open, from the reviews (not started):**
- A placed way in a tunnel is drawn off its tube (the decal is shifted, the tube is built from the way's own line by
  the tunnel builder). The bridge half of this is fixed: the deck's line moves with the road (structures level scene
  "placed bridge", seen in game 2026-11-30).
- Carriageway splits keep one plan per way: a carriageway that leaves one split and arrives at another loses one end
  (`carriagewaySplits.js` plans.set / tapers.set).
- A width taper carries the lane lines onto the next piece in that piece's own node order, wrong where the two ways run
  opposite and the lanes are not symmetric (`findWidthTapers` mapOffset / dividerOnto: `sign` is not used there).
- `laneCounts` ignores `lanes:both_ways`, and takes a link with no oneway tag for two-way (`lanePlacement.js`).
- Level tunnel plan: an underground fork is read as a portal, ways of different `layer` never chain, `zAt` answers by
  position alone (`levelTunnelPlan.js`; levels in pieces, tunnels over 100 m cut by a piece's grid).
- Road mode across the antimeridian: the corridor's box is a plain min / max of longitudes (`roadCorridor.js`).
- Level-crossing barriers can stand in a neighbouring track's bed (two tracks 4 m apart, `levelCrossingBarriers.js`).
- A path crossing one rail edge twice gets one pad; two paths within 2 m share the first one's width (`railTrack.js`).
- A skipped release stops later test-build offers (`desktop/updater.js` check()).
- Open-roof posts across a canopy's driveways (`beamngBuildings.js` buildOpenRoof); the merging-link search has no
  spatial index (`mergingLinks.js`, slow on a freeway-heavy area); a level named with `mapng_ground_` breaks its
  chunk references (`chunkMerge.js` rename).

**Reports with nothing to fix here:** five "still running when the page closed" (the user left); two website exports
and one Generate out of memory at 16384 (told so); MR-5JTN9C Generate at 16384 with 5.4 GB free (native out of
memory); MR-23SJBF access violation at 16384 on 0.3.6 and two crashes without a log or dump (MR-TFFCZK on
0.3.8-dev.1 "a small area in Latvia", MR-3DVBKW): nothing to go on.

## Left from the review of the 0.3.8 work (2026-11-29)

- **A turned backdrop** (switched off for turned maps in 33151d5; backlog area 6).
- **Modify on a turned level:** run on the Linux and Windows builds of 0.3.8-dev.9, 0.3.8 and 0.3.9 (2026-11-30): the
  angle comes back and the level exports again.
- All the in-game looks owed from that review were done on 2026-11-29.

## Now (0.3.8)

A new session starts with `docs/handoff.md` ("Work list").

- **Sidewalk fixes (0.3.8 target; the user chose all three, 2026-11-26).** Their St. Augustine level
  (`scratch/stagsw/`: user_level.zip, area `st_aug_sw` from its own map data, tools/ for extract, curb check, back
  heights, sections, corner plots, Mapillary fetch; photos in mapillary/). Three faults:
  - (3) **back edges flush: on dev 796e139.** Edges over 10 cm proud 72 % -> 19 %; sections `sect_king.png`, game
    `backedge_game_before_after.jpg`; sweep no failing cell. On the 0.3.8 draft page.
  - (2) **verge between road and a mapped sidewalk: on dev ce9a180.** With (3) the sidewalk sits flush with its verge;
    town roads' edge blends are asphalt into grass only (no random dirt), concrete roads have no blend. Ponce de Leon
    Blvd before/after `verge_game_before_after.jpg`. Left: a grey strip there from the terrain paint under the verge
    (the base texture's road width, not a decal); the sidewalk 8 cm under the uncurbed trunk road.
  - (1) **corners: on dev 6430ad6.** Rounded corners keep clear of every road (the 1.5 m lean of 00608b7 put a curb
    in King St.'s lane, the user's screenshot); where none fits and only the corner's own two streets are in the way, the
    corner is paved square to the curb (clearing the raster's overreach in it, 2 m back over the sidewalks' ends), never
    round a roundabout or with a road's centre line inside it (val_disere). The export log counts them (St. Augustine
    508: 498 rounded, 8 square, 2 open). Checked against the user's photo of the Lightner Museum corner: the real one is a
    wider apron to the planting beds; ours is a sidewalk-wide L (a wider apron would be a further step, not started).
  - **Scenes: sidewalk test level plot 7,1** (side street jogging into a crossroads, two-width T with a square corner,
    concrete trunk with a mapped sidewalk), checked in game. Official test levels re-uploaded 2026-11-26 (manifest
    2026-11-26b, from 7565a3d), all five checked through mapng.com.
  - Found on the way, not sidewalk work: a hole in the road surface where a street's width steps at a junction (the
    two-width T, 7 to 13 m); St. Augustine's grey strip under Ponce de Leon's verge is the terrain paint.
  Joins "sidewalks at banks and the water", the sidewalk order of 2026-11-24 and the stairs model (backlog 10).
- **v0.3.8-dev.1 cut 2026-11-27 (6e8d5f8)**, the user's go-ahead: the St. Augustine sidewalk fixes (back edges, verges,
  corners, courtyard mesh 4eadc23, set-back verges 334b05c, shore edge 5271c23), markings on placed roads d551ff0,
  joint shift 87db1e0, width:lanes:start/end 1da6525, service roads in nav 12d9231, tagged widths to 2.5 m f0d7888
  (sweep baselines for w_barcelona and dev_pilchowice re-recorded, accepted by the user). Test levels not re-uploaded
  yet (roads G/I/J/K, sidewalks "set back"): ask first.
- **Parking per way** (thecoachtoma 2026-11-27, his report pramon_s_pr, area `toma_parking`): done eedc9e9 (after
  dev.1). **Smoothing between roads** (his screenshot `scratch/discord/2026-11-27/smoothing_0224.png`, "road by road
  instead of the local road layout"; and a wish to level road and sidewalk together): asked for a report of a small area
  like the parking one; goes with the smoothing follow-ups.
- **Trenches beside roads raised above a generation-time bench (own tests, Latvia, 2026-11-27; likely Toma's
  smoothing lumps).** Five hilly Latvian areas on 30 m (`lv_sigulda`, `lv_cesis`, `lv_sabile`, `lv_gaizins`,
  `lv_sigulda03`); only Sabile shows it: 26 uphill-side samples with a trench > 0.5 m, deepest 0.97 m, all on Meža iela
  (secondary, down the Abava valley at up to ~14% on 30 m), plus a junction centre 0.54 m low (Kandavas / Talsu / Meža)
  and 7 creases. Cause: on coarse data main roads keep their class grade (profileSolve `allowedRise`, secondary ~11.6%),
  so the export bridges the concave stretch up to 1.4 m above ground, and its side slopes stop at the bench the
  generation step (`smoothRoadsInHeightmap`) cut under the old line, leaving that bench as a trench; each road's corridor
  ends at its own edge, so junctions dip. RAW (export shaping only) has none (deepest 0.22 m). Fix to design: side slopes
  run out to the ground outside the generation bench (or the bench re-graded to the export profile), and junction
  corridors blended as one envelope. Tools: `scratch/kaunas/` rough.py, ditch.py (trench count), sections.py,
  longsec.py, junction_view.py; plots in `scratch/kaunas/lv/`.
- **Simple 3D Buildings (building:part) not read at all** (thecoachtoma 2026-11-27, test file
  `scratch/discord/2026-11-27/toma_s3db/test.osm`, OSM2World render beside it): parts not fetched (overpassQuery wayKeys)
  nor typed (osm.js). Waiting on the user's buildings plan (with lominsax's Blender addon idea; local generation, no mesh
  downloads). OSM2World (LGPL) for comparison and ideas only.
- **MapNG-only tags (thecoachtoma 2026-11-27):** `mng_flat=true` on an area (flatten the whole polygon, e.g. a
  parking lot) and `mng_no_lane_smoothing=true` on a way (no width taper, e.g. a square parking bay). Needs the user's
  call on a tag namespace (outside OSM: tagging for the renderer if uploaded; fine in a local file).
- **Smoke check's intermittent 404:** a Mapterhorn z17 tile over the app's Flagstaff start (no lidar there); upstream,
  harmless; the smoke script could ignore /api/mapterhorn 404s.
- **From thecoachtoma 2026-11-27:** his service roads with sidewalk=left came out bare; the code builds them since 0.3.7
  (on level ground, pieces of 8 m+). Waiting on his way ID or coordinates to see which rule dropped them.
- **Discord feedback after 0.3.7 (2026-11-26), in the order agreed** (the user: "proceed with your recommendations"):
  1. **Stop lines and zebra crossings ignore placement** (thecoachtoma): done d551ff0 (centred on the drawn road;
     roads scene G has a zebra; checked in game on his Savanoriu area).
  2. **A sideways shift at a joint does not blend** (thecoachtoma, screenshot + satellite in
     `scratch/discord/2026-11-26/`): the left lane ends as a right lane begins, same width, the road steps sideways with
     grass at the step; the taper only starts on a width change. Done 87db1e0 (shift-only taper; roads scene I).
  3. **`width:lanes:start` / `:end`**: done 1da6525 (roads scene J); squeezed on divided roads mapped on their median
     edge until 7ac9047 (the twin fit reads placement now; thecoachtoma's Pramonės pr., area `tsm_pr`).
  4. **A guide to manual improvements** (Splatplays): how to tag OSM or fix a level after export. Scope and place the user's.
  5. **Road mode: more points along the road** (glitter_shitter): done (waypoints: click on to extend, drag to re-route,
     double-click to remove; a click never replaces the road). scratch/verify-pw/e2e_road_via.mjs.
  6. **"Surrounding tiles" and "include backdrop" together crashed a computer** (recklessandfeckless): to reproduce
     (which build, web or desktop, map size).
- **Placed roads in the ground + placement=transition** (thecoachtoma, Discord 2026-11-27; his roundabout area
  `tsm_rb`, plots `scratch/transition/`). Done 2026-11-27: the ground's materials (and so the grass foliage) painted
  where placed roads are built; transition ways joined to their neighbours' drawn roads (services/placedRoads.js), the
  neighbours no longer eased into them; roads test level scene G. Open: an in-game look at his roundabout, the north
  spot where four pieces meet.
- **Done 2026-11-28/29, in test builds dev.4 to dev.7** (thecoachtoma, glitter_shitter): turned maps' material layer,
  land cover, canopy grid, backdrop water (f293088, the user's Daytona level); spawn points in road mode (d58f514);
  twin fit and placement (7ac9047); lane dividers from change:lanes (bba3050, roads scene M); turn lanes full width
  to a crossing road (f10c245, area `tsm_sav`, roads scene N, seen in game by the user).
- **Waiting on thecoachtoma:** which arrow he means by "merge arrows drawn as opposite turn arrows" (merge values paint
  nothing; the arrow at his spot is the next way's `left||`, placed "from the way's own line"); an area for the parking
  + left_of / right_of inconsistency; what he wants from Relation:connectivity (backlog area 2).
- **Turned areas (0.3.8 target).** thecoachtoma's rotated box; plan `refs/output/rotation-plan.md`, scope one tile
  (decided 2026-11-27). Status 2026-11-27: on dev (d3fae10 + the 2D preview commit): map handle + angle field, Generate,
  OSM clip, export, sky turned (checked in game: sun 30 degrees off at a 30 degree turn), 2D preview overlays, 3D preview checked; web
  end-to-end `scratch/verify-pw/e2e_turned.mjs` (Kaunas 512 m at 30 degrees, every road check zero); test exporter
  `ANGLE`/`TURN_SIZE`. In test builds since dev.3; the user's Daytona level (2048 m, 37 degrees) looked right in game after f293088. Open (and the review's points 1, 3, 4, 7 above):
  - spawn heading, map screen picture and minimap on a turned level, looked at on purpose;
  - desktop end-to-end (the job carries generationOptions, untested);
  - a turned scene in the synthetic test levels (they are north-up by build: needs a turned coverage export);
  - later: tile groups, uploads, levels in pieces.
- **Carried from 0.3.7** (`docs/handoff.md`): Fizz_Mechanic's remaining points (road-to-bridge/tunnel joins, lake
  galleries, the dam's tunnel box, bridge width: needs the place); long bridges in levels built in pieces; slip roads
  at the outer lane (five points); Mesh Road joins and hairpins; the ride-alongs. Toma's notes of 2026-11-24 (a)
  road smoothing beside another ground road, (b) smoothing under paths (backlog area 1).
- **Left from the 0.3.7 street work** (backlog): Toma's Kaunas junctions once his placement edits are on OSM; painted
  asphalt not tapered at a lane gain; the painter assumes right-hand traffic for two-way placement:forward/backward;
  the 16 m Savanoriu piece widens over a short run.

## Housekeeping after 0.3.7

- Dependabot: open alerts on vite (1 high, 7 medium, 1 low) and esbuild (dev tools, not in the app) and minimatch in
  /desktop (medium). Left for after 0.3.7.
- The user: run the signed Windows installer (not run here since 0.3.6).

## Smaller open points from the moved sections

Each was open when its section moved. Detail in the H section named.

- **Test levels:** the other four regions; a test that fails when a tag lacks a plot (`docs/handoff.md`). The
  sidewalk level as a sweep area; the trunk's narrow median (plot 6,3) shows no jersey barrier (check if still
  open). H > Now: the sidewalk test level.
- **Levels in pieces (chunked):** paths and service roads jump where one piece has an open tunnel cutting and its
  neighbour has ground over it; a street on a lid over a tunnel trench on a join can dip (Frederiks gate); no real
  mountain tunnel built end to end yet; a long bridge or tunnel reaching more than 128 m past its piece's core is
  cut. H > Priority list (items 3 and 7), H > Now: review of last week's work, H > Now: tiles in step 1.
- **Chunked on desktop:** downloads saved with the project (Modify), memory measured, the 23 km road end to end in
  game; the per-chunk prefetch at Generate runs the whole Generate (a downloads-only pass would halve it).
  H > Now: tiles in step 1. (Check if still open.)
- **Tiles plan:** step 4 (speed for big shapes); the stats page's batch counters. `refs/output/tiles-plan.md`;
  H > Now: tiles in step 1. (Check if still open.)
- **Code review leftovers:** no test runs a two-chunk export and merge, the corridor against the real bounds, or a
  share round trip; the seam blend skips silently on a size mismatch; 16384 is written in three places. H > Now:
  review of last week's work. Map-frame leftovers: `refs/output/map-frame-plan.md`. (Check if still open.)
- **Shaped levels:** not looked at: the big map's picture in the game's own map view; a plain square ground-model
  level's rim. H > Priority list (item 5).
- **App look checks:** the progress card during a real desktop export, and the "export complete" window and report
  dialog; the thumbnail on the game's level list screen (preview.png itself checked); an anchor at a free point (if
  wanted) and an export with the anchor off tile 1, in game. H > Now: the user's dev notes.
- **Memory:** the website export's peak never measured on a dense city (the 15,000-road warning comes from the
  reports alone); window out-of-memory reports MR-SGQTD6 and MR-VYQGBY have no log. H > Priority list (item 9),
  H > Now: reports since 2026-11-22, H > Now: crash reports.
- **Sidewalk drift traced to three causes;** Amsterdam Centraal's clusters listed, not sectioned. H > Priority list
  (item 10).
- **Fizz 0.3.5, beyond the handoff's list:** [11] and [14] not matched to a gallery; the other eight galleries not
  exported one by one; [05] a road that narrows, [07] a wall too wide; [18] the dam's dark face in normal mode; [15]
  small bridges solid underneath; sidewalk slabs tilted at a roundabout; wing walls at a city's tall approach (naldo)
  not seen in game; Zion's "spikes near structures" 0 -> 927 not checked in pictures; a road level's picture in game.
  H > Fizz_Mechanic's feedback on 0.3.5.
- **Fizz 0.3.3, still listed:** 2.4 (cliff beside a covered bore, t001's south portal, side opening); 2.8 Rue de la
  Poste lifted by a driveway apex pin; item 4's road points (1.1, 1.3, 1.6, 1.8, 4.3, 4.4, 9.2, 9.3; check 1.2,
  1.5); 4.2 a building over a portal; 3.5 and 2.7 to look at; item 8's Mesh Road points; 5.1 single objects in the
  World Editor; regional looks for the Andes and Colorado (backlog). H > Fizz_Mechanic's 0.3.3 list. (Check which
  are still open; much of it overlaps the handoff's Fizz item.)
- **Before 0.3.5 leftovers:** hairpin arms whose surfaces touch (a sheer step); steep cut/fill faces on hillsides;
  the road levelling at Generate reaches the export as "survey"; road edges on steep ground (relax the seam);
  sidewalk tilt with shaping off; more jagged-edge examples wanted from the user. H > Before 0.3.5. (Check if still
  open.)
- **The user:** ran the signed Windows installer of 0.3.8-dev.9 on 2026-11-30 ("the installer works"). The
  installers of the 0.3.8 and 0.3.9 releases themselves have not been run. H > Priority list.
- **Toma (LAZ uploads):** check the gap fill on a dev build; a two-sided outlier filter and Kriging left for later.
  H > Before 0.3.5.
- **The user (optional):** a second update key pair, so the first can be retired (its public half into
  `UPDATE_KEYS`). H > Now: security pass 2026-11-23.
- **The user:** post the draft answers to Fizz (`scratch/fizz033/replies_draft.md`), and tell Toma and
  thecoachtoma what is on dev (never post to Discord ourselves). (Check if still open.)
- **The user:** brokenbraincells_ asked (2026-11-20) whether the Game texture paints real tileable materials.
  (Check if still open.)
- **A BeamNG developer:** whether dev.7 ends the console errors and the low frame rate on a lake-country level.
- **A BeamNG developer:** whether `utcOffset` reads right (it tested correct in game here).
- **The tester who asked about smooth roads:** what he makes of Mesh Roads.
- **Questions for the project owner:**
  - A Performance / Balanced / Quality preset (needs measuring on more than one PC first; backlog area 9, "Export
    quality for weaker PCs").
  - System specs optional in reports, plus the CPU model.
  - Geo data back in Basic mode.
  - Removing the old `osm/` archives from storage.
  - The Base Texture size behind a 2:36 Generate; what was seen with the desktop comparison report; the map size
    where the blend slider lagged.
- **Reminder, 2028-11-16:** the Azure secret `mapng-client-secret` expires; replace it and `AZURE_CLIENT_SECRET`
  before then, or Windows tag builds fail. H > Now: security pass 2026-11-23.

- **Car parks and tree sizes** (thecoachtoma, Discord 2026-12-03, report algirdo_g, area `toma_algirdo`; the user
  2026-12-03): stone car parks paved like squares (`plazas.js isPavedLot`); paved car parks are the terrain's asphalt
  paint with their aisle decals dropped inside (nav roads kept, `beamngPedestrian.js outsideLots`), no aisles and no
  satellite grain painted in them in the game texture (`carParks.js`, `osmTexture.js`, `satelliteDetailStrip.js`
  value 2; unpaved car parks alike, wheel stops instead of lines (`beamngParking.js buildWheelStops`, the game's `s_curb_module`), `surface=unpaved` gravel; coverage scene `paintedLots`); trees sized from height=* / diameter_crown=* (`beamngTrees.js fitMappedSize`). Mesh slabs for every car
  park were tried and taken out the same day (too many triangles; decision in refs/output/decisions.md). Checked in
  game on St. Augustine (`scratch/discord/2026-12-03/staug_lots/game_paint_*.jpg`) and the coverage scene `pavedLots`.
  Open: bare ground where an OSM car park outline stops short of the street (the aisle decal bridges it, as before).
- **Dependabot security check fails** (seen 2026-12-03 on e3486789 and 3bc4d941): `security_update_not_possible`, an
  alert whose fix Dependabot cannot apply by itself; builds and deploys are unaffected. Open: read the alert in the
  repo's Security tab and update the package by hand (lock file rule: commit package-lock.json).
- **Grass on model ground** (glitter_shitter, Discord 2026-12-03: a road-mode level had no 3D grass; road mode and
  several tiles always export model ground). Forest clumps from the GroundCover types, on by default for model
  ground (`services/grassClumps.js`; decision 2026-12-03; measurements in backlog "ground as models"). Open:
  - a coverage scene on model ground with Lawn, Grass and DirtGrass side by side (owed under the test-levels rule);
  - thinner than a terrain level from above, above all on DirtGrass; a higher budget on small maps could close it;
  - the model ground's own material looks pale and sandy beside the terrain's grass detail on the same layer;
  - checked on one fast PC only; a weaker GPU wants a look.

## Checks owed on shipped work

1. "Extremely heavy" card, the Mapterhorn base tile and the new size selector looked at in the running app.
2. The new 3D model rows (Area, Tiles, Point spacing) in all seven languages.
3. The two sweep areas BeamNG developers exported (dev_szczyrk, dev_pilchowice, added 2026-11-16) have baselines
   recorded as they are, not looked at in game: the dam area shows ground through a deck at 3 places and 5 spikes
   on the coarse survey with Ready to drive, and 4 spikes on the fine one.
4. Amsterdam Centraal after the river-width fix (2026-11-16): the station's island is back on its surveyed ground,
   and the ground now comes through the raised decks in far more places (Mapterhorn Ready 42 -> 323, 30 m Ready
   11 -> 63; baselines re-recorded). Not looked at in game. In 2D (2026-11-16, scratch/devareas/amc_comb.png) the worst
   spots are the road ramps diving under the station: the export cuts the two carriageways to -3 m where the survey
   has one gentle ramp down to about +1 m, and leaves a ridge at +5 m under the deck between them (b019). Needs the
   structure solver looked at for a tunnel approach beside a deck; not fixed.
5. tychonas on GPXZ (30 m there, not lidar): the centre street is still held to its class grade in a trench up to
   6 m deep with toothed sides. By design on coarse data; on the 1 m lidar it follows the hill (checked in game
   2026-11-16). A small deck fragment at the map's east edge (500, -338) is a mess of slabs.
6. Security pass: the Windows build with fuses not started on Windows; on mapng.com, `/admin` carries the content
   policy and Cloudflare's injected script takes its nonce. H > Now: security pass 2026-11-23. (Check if still
   open.)

- **Buildings and the texture pack (2026-11-30 to 12-01, on main since 6d8120e, no release yet).** Status and open points:
  `refs/output/buildings-plan.md` (status log). Draft notes: `refs/output/release-notes-0.3.10.md`.
  - Live since 2026-12-01: pack on R2 (`building-textures/`), route `/api/building-textures/…` on main (6d8120e),
    the choice in the export panel; checked in a browser on mapng.com. No release cut: the desktop app gets it
    with the next version (a test build first: ask).
  - Checks owed: Leeds and tychonas with the pack; frame rate on a dense tile; the desktop app end to end (download
    into the app's data folder, export) on a test build; the pack's 2K quality in game; sizes of the paving sets.
  - Left in the user's mods folder for looking: `cadiz_street_new_roofs.zip`, `cadiz_street_textures.zip`.
  - Test build v0.3.10-dev.2 (2026-12-01): Linux and Windows portable pass at 1K and 2K; waiting on the user's
    run of the signed Windows installer.
  - **thecoachtoma, building parts, 2026-12-01 evening** (on dev.3): "a bug with complex buildings ... you never render
    an outline", a building mapped as a `type=building` relation (outline + 7 parts), his file and micro export in
    `scratch/discord/2026-12-01/toma_parts/`. Two things: (1) **his parts are local JOSM edits, not uploaded**
    (negative ids; 4,411 new and 730k edited elements in his kaunas.osm), so his export, read from the live servers,
    had no parts at all and the server's outline (building=yes, 13 nodes): MapNG can only build them from his file
    loaded in the app, or once uploaded. (2) From his file, MapNG left 6 of the 7 parts out: the large L-shaped part's
    vertex middle lies outside the outline, so it matched no outline, and the rest covered under half. Fixed on dev:
    relation membership ties parts to their outline (osm.js tags `mapng:building_rel`), and a part is matched by a
    point surely inside it. His building now: 7 parts in place of the outline (`parts_plan.png`). The user says he
    had loaded his own file when he reported it. Seen in game from his file: the parts built, the outline not; they
    first took a wall and roof each, now one look for the building (`ingame_parts_mixed.jpg`,
    `ingame_parts_one_look.jpg`); the commercial part still differs from the residential ones (its own class).
 the sweep matrix first (147 cells, no regression,
    `scratch/sweep/matrix_2026-12-01b.log`). Adds to dev.2: thecoachtoma's two road fixes, building parts, the
    Open Source rename and credits, the failed-download notice, one copy of the pack in levels built in pieces.
    Not run on dev.3: the end-to-end checks on the Linux and Windows builds; the user's installer run.
  - On dev after dev.2 (not in a build, not on main): the pack's download state under its choice with "Try again"
    (2aea8f6, checked in a browser with the route failing, then serving); the pack's textures once at the root of a
    level built in pieces (a83360f, checked by merging one export as two pieces; not loaded in the game).
  - Done 2026-12-01: Leeds and tychonas looked at with the pack; the choice renamed (Native / Open Source 1k / 2k)
    with credit links; building parts (Simple 3D Buildings) read and checked (thecoachtoma's file, Potsdamer
    Platz, the previews, a scene in the coverage test level). Official test levels re-uploaded 2026-12-01 (version 2026-12-01b, live): the building-in-parts scene and roads scene J3.

- **thecoachtoma, Game texture overriding mapped grass (Discord 2026-12-02).** Done on dev: small or narrow mapped
  areas painted as mapped by default, "Ground under mapped areas: Map only" in the panel (seven languages, saved with
  the session). Pictures `scratch/discord/2026-12-02/toma_grass/compare.jpg`. Checked in game 2026-12-02 on toma_parts (before / default / map only: `game_compare_close.jpg`). Not checked: the desktop
  runner reading the choice at Generate (it reads the page's settings as the blend does); thresholds on a rural area.
- **thecoachtoma, round paved area outlines (Discord 2026-12-02).** Done on dev: Map data > Round paved area outlines
  (off by default, seven languages, saved with the session); coverage scene at (210, -266), checked in game. Plots
  `scratch/discord/2026-12-02/paved_round/top.png` (his Kaunas file: 28 of 64 paved areas rounded). Desktop app checked
  2026-12-02 (Kaunas, Dainava: 6 areas rounded at 39 corners); walls along an edge follow the curve (847c59d6);
  the user confirmed it in game 2026-12-02 (`edge_line_close.jpg`, the mapped outline drawn over the paving). The effect
  is a few tenths of a metre on finely mapped curves, clear only up close. Full sweep 2026-12-02
  clean (147 cells, choice off), web and desktop e2e passed; in 0.3.10-dev.5.
- **thecoachtoma, Game texture asphalt wider than the roads (Discord 2026-12-02).** Done on dev: pieces with mapped
  widths painted at their own (not the corridor's widest), width:lanes:start/:end narrowing, street parking only when
  assumed (as the export), road ends capped at the narrowest road there. Measured on his area and the roads and
  sidewalks test levels (`scratch/discord/2026-12-02/toma_roadpaint/`: area_*.png, which.py, diff_under.py); checked
  in game. Not checked: desktop app; a sweep (texture only). Waiting on the user: corner cut-off 60 vs 70 degrees and
  skipping symmetric shapes for Round paved area outlines (held).
- **thecoachtoma, park as gravel and a big lawn grey (Discord 2026-12-02).** Done on dev: green areas (grass, park,
  garden, village green, recreation ground...) painted as mapped whatever their size, areas inside them too, other land
  cover and grass painted largest first; commercial / retail / industrial concrete turned lawn where the satellite
  shows green (the user's note); export report line for the ground setting. Areas `toma_perkaso`, `toma_kalnieciai`;
  checked in game. Not checked: the commercial lawns in a real export (the test export has no satellite classes;
  unit test only), desktop app.
- **thecoachtoma, mapped trees dropped (Discord 2026-12-02).** Done on dev: every natural=tree point built (his area
  54 -> 128 of 128); report and log counts; coverage scene at (270, -266). Checked in game. Sweep clean 2026-12-02 (147 cells); in 0.3.10-dev.6.
- **Crash reports, the latest 20 read 2026-12-01 (27 Nov to 1 Dec; copies in `scratch/crash/`).** Already handled:
  MR-6YXDBM, KFYN7E, 8HP2RY, EVAS7R, 5JTN9C (listed above). The rest:
  - **MR-HJ3MPX, RYBVAC, V82NW6 (one computer, 0.3.9, Windows build 26300, 16384 at 4 m): "spawn EPERM".** Windows
    refused to start the app's own node.exe (both programs are validly signed: checked on dev.3). The message said
    nothing useful: now a plain reason in seven languages (security software, Smart App Control, a company policy;
    allow MapNG and resources\node\node.exe), on dev. The person cannot be asked (reports are anonymous).
  - **MR-AH2C65 (website, build 46f58ed = dev.3's code, 3906 px at 10 m, 97 chunks):** the browser could not read
    back a file it held ("NotReadableError"), at chunk 1 of 97. Shown to them as the browser-storage message. Odd
    that it came at the first chunk (not storage running out late): not looked into further. Its log also says the
    export downloaded 3 Mapterhorn tiles the data step should have.
  - **MR-QWHVSD, V8TXGP (website export, 16384 at 1 m), K89EJT (website Generate, 16384):** out of memory, told so;
    the website's limit. **MR-5VV7FB, TVC4JC, JDW9RB:** "too big for the website", by design. **MR-TVAS8R (0.3.8):**
    disk full, told so. **MR-CTHXEN, MNFRCJ, V5PEKQ, JBTN34:** the tab closed while a job ran (no error to fix).
- **Discord, read 2026-12-01 (#general; #bug-reports quiet since August).** New:
  - **thecoachtoma, a bug: lane lines at a road join ignore `width:lanes:start` / `:end`** ("it has a chance to
    ignore them completely and try to do blending ... especially when there's a lane count difference"; his view:
    widths given at start and end are followed whatever else). His picture, micro export and report:
    `scratch/discord/2026-12-01/toma_join/` (Savanorių pr.; the report's log: 8 ways with widths along the way, 2
    joints left square, 2 pieces "narrowed to the next piece of the same road"). His 238 MB kaunas.osm is on the
    message, not fetched. **Fixed on dev 74ce477 (2026-12-01):** the cause was a lane mapped 0 wide at one end
    of a way (it opens or closes along it): a 0 in the list was refused, the way fell back to equal lanes and its
    ends were blended. Now read; and a joint with mapped lane widths on both sides gets no taper of MapNG's own.
    Drawings `out/before_after.jpg` (top view), `out/ingame_after.jpg`; roads test level scene J3. Not run: the
    sweep (needed before main: road output changed).
    **His answer the same day** (to the user's posting of the drawing): "save for the broken lines in that one bit
    it's good", the bit being where the two carriageways part; and, of the lanes, "if mapng just did a straight
    lane width at start -> lane width at end instead of trying to guess work it would be fine" (which the fix
    does). The broken lines: a split's two carriageways cut each other's lane lines along the gore beyond the
    first piece of each. Fixed on dev (the pieces a branch carries on into count as its partners, up to four):
    `out/gore_before_after.jpg`. Left: tiny line stubs (about 0.3 m) at some joints; not seen in game after this
    second fix.
  - **thecoachtoma, wanted most: `change=*`** (the whole key, for solid / double solid / dashed and their mixes on
    the lines; `change:lanes` is read since 0.3.8). And **red cycle paths** by a `colour=red` tag on the way (the
    user answered that colour might be detected from the satellite picture; he wants the tag too, for paths under
    trees or bridges).
  - **lominsax** is making a texture pack (starts 2026-12-02; told: PNG is fine, a permissive licence is needed) and
    grass and earth textures with less visible repeat; says roof tiles look blurry and brick and tile look flat in
    the game even with normal and AO maps. He could not find the pack's textures: he was on 0.3.9.
  - The user's own next big feature, said there: an editor in the app (OSM edits in the 2D preview kept local,
    terrain edits in the 3D preview).
