// The winter test level (Winter Wonderland, Setup > Extras; asked for by the user, 2026-12-15): one 512 m level
// with everything the extra changes, each thing labelled:
//
//   a town square with a market place beside it (a decorated tree, presents, candy canes, a Santa; the paving snowed
//   over), a park with a pond (a snowman or more; the pond frozen), a lake (frozen: ice to drive on) with a road
//   along its shore (iced within 14 m of the water) and a river (open water) under a road bridge (its deck iced,
//   strings on its parapets), a street of houses and shops with sidewalks (strings on eaves; snow on roofs and
//   sidewalks), a row of mapped trees along a street (firs, half of them wound with lights down to the lowest
//   branches), a footway, a pedestrian street and a service road (trodden snow), a gravel track (snow), a road of
//   ice by its tags (keeps its own surface), a wood and a scrub (firs and fir bushes).
//
// The area's meta.json carries exportOpts { winterWonderland: true }, which scripts/sweep/exportArea.mjs reads.
export function winter(regionKey, makeBuilder) {
  const SIZE = 512;
  const b = makeBuilder(regionKey, SIZE);
  const { way, area, run, label, drive, node } = b;
  const BASE = 20;

  // ── streets ──
  const main = run(-240, 0, 240, 0, 20, [[-120, 0], [0, 0], [120, 0]]);
  way(main, { highway: 'secondary', name: 'Winter Street', sidewalk: 'both', lit: 'yes' });
  way(run(-120, -200, -120, 200, 20, [[-120, 0], [-120, 120]]), { highway: 'residential', name: 'Fir Avenue', sidewalk: 'both' });
  way(run(120, -200, 120, 120, 20, [[120, 0]]), { highway: 'residential', name: 'Lake Road' });
  way(run(0, 0, 0, -200, 20), { highway: 'tertiary', name: 'Bridge Road' });
  drive('Winter Street, driver west to east: packed snow, ploughed banks, snowy sidewalks', -200, 0, 0);

  // ── the square and the market place (north-west block) ──
  area(-180, 60, 70, 60, { place: 'square', highway: 'pedestrian', area: 'yes', surface: 'paving_stones', name: 'Tree Square' });
  label('Town square: decorated tree, presents, candy canes, Santa; paving under snow', -180, 60, [45, 0]);
  area(-60, 60, 60, 50, { amenity: 'marketplace', name: 'Market' });
  label('Market place: a decorated tree', -60, 60, [40, 0]);

  // ── houses and shops along Winter Street (eave lights, snow on roofs) ──
  for (let i = 0; i < 8; i++) {
    const x = -220 + i * 26; if (Math.abs(x + 120) < 22 || Math.abs(x) < 22) continue;
    area(x, -24, 14, 11, { building: i % 3 === 0 ? 'retail' : 'house', 'building:levels': i % 3 === 0 ? '2' : '1', ...(i % 3 === 0 ? { shop: 'gift' } : { 'roof:shape': i % 2 ? 'gabled' : 'hipped' }) });
  }
  label('Houses and shops: strings of lights in swags along the eaves, snow on the roofs', -160, -24, [45, 0]);
  area(60, 36, 60, 30, { building: 'school', amenity: 'school', 'building:levels': '2' });

  // ── mapped trees along Fir Avenue (lights wound from the lowest branches up) ──
  for (let y = 30; y <= 190; y += 16) { node(-131, y, { natural: 'tree' }); node(-109, y, { natural: 'tree', height: String(8 + ((y / 16) % 4) * 3) }); }
  label('Mapped trees as firs, half with a string of lights from the lowest branches to the top', -120, 110, [40, 0]);

  // ── the park with a pond, a playground and paths (north-east) ──
  area(60, 130, 150, 110, { leisure: 'park', name: 'Snowman Park' });
  way([[20, 150], [40, 168], [70, 172], [92, 158], [88, 138], [60, 128], [30, 134], [20, 150]], { natural: 'water', water: 'pond', name: 'Skating Pond' });
  area(110, 100, 24, 20, { leisure: 'playground' });
  way(run(-10, 90, 130, 90, 14), { highway: 'footway', surface: 'asphalt', name: 'Park path' });
  way(run(-10, 118, 10, 180, 14), { highway: 'path', name: 'Pond path' });
  label('Park: snowmen, a decorated tree, a frozen pond, a footway under trodden snow', 60, 130, [70, 0]);
  label('Frozen pond: a sheet of ice in place of its water', 56, 150, [35, 0]);

  // ── a pedestrian street and a service road ──
  way(run(-240, 110, -120, 120, 15), { highway: 'pedestrian', name: 'Walking Street' });
  way(run(120, -60, 200, -60, 15), { highway: 'service', service: 'driveway', surface: 'asphalt' });
  way(run(120, -120, 230, -150, 15), { highway: 'track', surface: 'gravel', name: 'Gravel track' });
  way(run(-120, -140, -230, -140, 15), { highway: 'unclassified', surface: 'ice', ice_road: 'yes', name: 'Ice road by its tags' });
  label('Pedestrian street, service road and gravel track: snow, no bare asphalt or gravel', 160, -60, [45, 0]);

  // ── the lake and its shore road (south-east) ──
  way([[150, 20], [236, 24], [240, 110], [200, 118], [140, 100], [134, 50], [150, 20]], { natural: 'water', water: 'lake', name: 'Driving Lake' });
  label('Frozen lake: ice to drive on; Lake Road iced where it runs within 14 m of the water', 185, 70, [70, 0]);
  drive('Lake Road, driver north: ice beside the lake', 120, 20, Math.PI / 2);

  // ── the river (open water) and the bridge over it (south) ──
  const river = run(-250, -90, 250, -90, 25);
  way(river, { waterway: 'river', name: 'Open River', width: '18' });
  way([[-250, -99], [250, -99], [250, -81], [-250, -81], [-250, -99]], { natural: 'water', water: 'river' });
  way(run(0, -70, 0, -110, 10), { highway: 'tertiary', bridge: 'yes', layer: '1', name: 'Bridge Road' });
  label('River bridge: the deck iced, strings of lights along both parapets; the river stays open', 0, -90, [50, 0]);
  drive('Bridge Road, driver south onto the iced deck', 0, -40, -Math.PI / 2);

  // ── a wood and a scrub (firs, fir bushes) ──
  area(-190, -200, 100, 70, { natural: 'wood', leaf_type: 'broadleaved' });
  area(190, -210, 90, 60, { natural: 'scrub' });
  label('A broadleaved wood built as firs; a scrub as fir bushes', -190, -200, [70, 0]);

  // the river's bed 3 m down, the lake and pond 1.5 m, the rest flat
  const heightAt = (x, y) => {
    const dRiver = Math.abs(y + 90);
    if (dRiver < 16) return BASE - 3 * Math.min(1, (16 - dRiver) / 7);
    return BASE;
  };
  const landCover = () => 30;
  return { b, size: SIZE, heightAt, landCover, meta: { exportOpts: { winterWonderland: true } } };
}
