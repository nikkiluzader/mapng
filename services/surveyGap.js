// The chosen elevation source missing on part of a map (its grid points filled from the global 30 m).
// Open sea is such a gap too (a survey stops at the shore), so a share alone says little:
//   - the user is told after Generate when downloads failed and SURVEY_GAP_NOTICE of the grid or more is missing,
//     or when nearly all of it is (SURVEY_MOSTLY_MISSING);
//   - from SURVEY_MOSTLY_MISSING on, the map is shaped and reported as the 30 m terrain it is (services/terrain.js).
export const SURVEY_GAP_NOTICE = 0.02;
export const SURVEY_MOSTLY_MISSING = 0.9;

/** Whether a generated terrain's missing survey share is worth telling the user (terrainData from fetchTerrainData). */
export function surveyGapWorthTelling(td) {
  const g = td?.surveyGap; if (!g || !(g.share > 0)) return false;
  if (g.share >= SURVEY_MOSTLY_MISSING) return true;
  const k = td?.kron86Sheets;
  return g.share >= SURVEY_GAP_NOTICE && !!(k && (k.failed?.length || k.yearsUnread?.length));
}
