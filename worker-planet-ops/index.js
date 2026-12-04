// mapng-planet-ops: the morning report and watchdog of the nightly planet tile update.
//
// The job runs on the developer's PC (scripts/planet/nightly.py) and keeps ops/planet/status.json in the private R2
// bucket current while it runs (the site's tile route serves only osm/, osm-all/ and basemap/ archives, so this file
// is never public). Every day at 13:00 UTC (07:00 in Texas in winter) this reads it and emails:
//   - a report of last night's run, or
//   - an alert when no run has written anything for 20 hours (the PC off, asleep, or the job stuck).
// Nothing else: no routes, no requests answered.
const STATUS_KEY = 'ops/planet/status.json';
const STALE_H = 20;

const hoursSince = (iso) => (Date.now() - Date.parse(iso)) / 3.6e6;
const fmtH = (h) => (h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`);

/** Subject and text of the morning email for a status (null: no status file at all). Exported for tests. */
export function composeReport(st, now = Date.now()) {
  if (!st) {
    return { subject: 'MapNG planet update: no status yet', text: `No ${STATUS_KEY} in the bucket: the nightly job has never run, or wrote nowhere.` };
  }
  const age = (now - Date.parse(st.updated_at)) / 3.6e6;
  const r = st.last_run || {};
  const lines = [];
  let subject;
  if (!(age < STALE_H)) {
    subject = `MapNG planet update: ALERT, nothing for ${fmtH(age)}`;
    lines.push(`The nightly job last wrote its status ${fmtH(age)} ago (${st.updated_at}), during phase "${st.phase || '?'}".`,
      'Is the PC on and awake? Check Task Scheduler ("MapNG planet nightly") and ~/osm-planet/live/nightly.log.', '');
  } else if (st.phase && st.phase !== 'idle' && st.phase !== 'done') {
    subject = `MapNG planet update: still running (${st.phase})`;
  } else if ((r.failed || []).length || (r.errors || []).length) {
    subject = `MapNG planet update: done with problems (${(r.failed || []).length} blocks failed)`;
  } else {
    subject = `MapNG planet update: OK, ${r.built ?? 0} blocks, ${(r.uploaded || []).length} archives uploaded`;
  }
  lines.push(
    `Phase now: ${st.phase || '?'} (status written ${st.updated_at})`,
    `Run: ${r.started || '?'} to ${r.finished || 'not finished'}${r.stopped_for_morning ? ' (stopped at the morning deadline; continues tonight)' : ''}`,
    `Planet data as of: ${st.planet_timestamp || '?'}`,
    `Blocks rebuilt: ${r.built ?? 0} of ${r.planned ?? '?'} planned; failed: ${(r.failed || []).join(', ') || 'none'}`,
    `Archives uploaded: ${(r.uploaded || []).join(', ') || 'none'}`,
    `Blocks waiting: ${st.queue ?? '?'}; oldest block data: ${st.oldest_block || '?'}`,
    `Disk: ${st.disk_free_gb ?? '?'} GB free on C:`,
  );
  if ((r.errors || []).length) lines.push('', 'Errors:', ...r.errors.slice(0, 20).map((e) => `- ${e}`));
  if (st.log_tail) lines.push('', 'End of the log:', st.log_tail);
  return { subject, text: lines.join('\n') };
}

async function report(env) {
  const o = await env.OSM_TILES.get(STATUS_KEY);
  const st = o ? await o.json() : null;
  const { subject, text } = composeReport(st);
  await env.MAIL.send({ to: env.MAIL_TO, from: { email: env.MAIL_FROM, name: 'MapNG planet' }, subject, text });
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(report(env));
  },
  async fetch() {
    return new Response('Not Found', { status: 404 });
  },
};
