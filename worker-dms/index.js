// mapng-dms: MapNG's dead man's switch. Once a day (15:00 UTC):
//   1. the newest check-in: an admin dashboard visit (ops/dms/checkin-admin.json, written by the site's worker), the
//      developer's newest commit on GitHub, or the day the switch was armed;
//   2. after a trigger, any newer check-in resets the switch (the notice goes away, /dms hides again);
//   3. otherwise, by days of silence: reminders to the developer at 60, 75 and 85 days, a note to the trusted person
//      at 85, and at 90 days the trigger (ops/dms/state.json triggered_at; the site reads it).
// On the 1st of each month it also sends the developer a check-in email (its button opens the admin dashboard).
const STATE_KEY = 'ops/dms/state.json';
const ADMIN_CHECKIN_KEY = 'ops/dms/checkin-admin.json';
const GUIDE_KEY = 'ops/dms/site/handoff.md';
export const REMINDER_DAYS = [60, 75, 85];
export const CONTACT_DAY = 85;
export const TRIGGER_DAY = 90;
const DAY_MS = 86400000;

async function readJson(env, key) {
  const o = await env.OSM_TILES.get(key);
  return o ? o.json() : null;
}
const putJson = (env, key, v) => env.OSM_TILES.put(key, JSON.stringify(v, null, 1), { httpMetadata: { contentType: 'application/json' } });

async function githubLatest(env) {
  // (the developer's newest commit on the repo; no token needed for a public repo; a failure counts as nothing)
  try {
    const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/commits?author=${env.GITHUB_USER}&per_page=1`, {
      headers: { 'User-Agent': 'mapng-dms', Accept: 'application/vnd.github+json', ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) },
    });
    if (!r.ok) return null;
    const [c] = await r.json();
    return c?.commit?.committer?.date || c?.commit?.author?.date || null;
  } catch { return null; }
}

/** What to do today, from the state and the check-ins (pure; exported for tests). */
export function decide(state, checkins, now = Date.now()) {
  const times = Object.entries(checkins).filter(([, t]) => t && !Number.isNaN(Date.parse(t)));
  const [source, last] = times.reduce((a, b) => (Date.parse(b[1]) > Date.parse(a[1]) ? b : a), ['armed', state.armed_at]);
  const days = Math.floor((now - Date.parse(last)) / DAY_MS);
  const actions = [];
  const next = { ...state, last_checkin: last, last_source: source, days_silent: days };
  if (state.triggered_at) {
    if (Date.parse(last) > Date.parse(state.triggered_at)) {
      actions.push('reset');
      Object.assign(next, { triggered_at: null, reminders: {}, contact_warned: null, reset_at: new Date(now).toISOString() });
    }
    return { next, actions, days };
  }
  // a check-in since the last reminder starts the reminders over
  const reminders = { ...(state.reminders || {}) };
  for (const d of Object.keys(reminders)) if (Date.parse(reminders[d]) < Date.parse(last)) delete reminders[d];
  let contactWarned = state.contact_warned && Date.parse(state.contact_warned) > Date.parse(last) ? state.contact_warned : null;
  for (const d of REMINDER_DAYS) {
    if (days >= d && days < TRIGGER_DAY && !reminders[d]) { reminders[d] = new Date(now).toISOString(); actions.push(`remind-${d}`); }
  }
  if (days >= CONTACT_DAY && days < TRIGGER_DAY && !contactWarned) { contactWarned = new Date(now).toISOString(); actions.push('contact'); }
  if (days >= TRIGGER_DAY) { actions.push('trigger'); next.triggered_at = new Date(now).toISOString(); }
  Object.assign(next, { reminders, contact_warned: contactWarned });
  return { next, actions, days };
}

const ADMIN_URL = 'https://mapng.com/admin.html';

async function mail(env, to, subject, text) {
  if (!to) return;
  try { await env.MAIL.send({ to, from: { email: env.MAIL_FROM, name: 'MapNG switch' }, subject, text }); } catch (e) { console.error('dms mail', e?.message); }
}

async function copyToGitHub(env) {
  if (!env.GITHUB_TOKEN) return 'no GITHUB_TOKEN: not copied';
  const guide = await env.OSM_TILES.get(GUIDE_KEY);
  if (!guide) return 'no guide in R2';
  const text = await guide.text();
  const h = { 'User-Agent': 'mapng-dms', Accept: 'application/vnd.github+json', Authorization: `Bearer ${env.GITHUB_TOKEN}` };
  const api = `https://api.github.com/repos/${env.GITHUB_REPO}`;
  const out = [];
  const existing = await fetch(`${api}/contents/HANDOFF.md`, { headers: h });
  const sha = existing.ok ? (await existing.json()).sha : undefined;
  const bytes = new TextEncoder().encode(text);
  let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
  const put = await fetch(`${api}/contents/HANDOFF.md`, { method: 'PUT', headers: h, body: JSON.stringify({ message: 'Handoff guide: the dead man\'s switch triggered', content: btoa(bin), ...(sha ? { sha } : {}) }) });
  out.push(`HANDOFF.md ${put.status}`);
  const issue = await fetch(`${api}/issues`, { method: 'POST', headers: h, body: JSON.stringify({ title: 'The developer is unavailable: MapNG needs a new maintainer', body: 'MapNG\'s dead man\'s switch triggered after 90 days without a sign from the developer. This does not have to mean anything happened to them: life changes can stop maintenance too.\n\nThe handoff guide is in [HANDOFF.md](HANDOFF.md) and at https://mapng.com/dms (while the domain lasts).' }) });
  out.push(`issue ${issue.status}`);
  return out.join(', ');
}

export async function run(env, now = Date.now()) {
  let state = await readJson(env, STATE_KEY);
  if (!state) state = { armed_at: new Date(now).toISOString(), reminders: {} };
  const admin = await readJson(env, ADMIN_CHECKIN_KEY);
  // (a source that does not answer today keeps its last known time: a GitHub outage must never count as silence)
  const known = state.checkins || {};
  const newer = (a, b) => (a && (!b || Date.parse(a) > Date.parse(b)) ? a : b || null);
  const checkins = { admin: newer(admin?.at, known.admin), github: newer(await githubLatest(env), known.github) };
  const { next, actions, days } = decide(state, checkins, now);
  next.checked_at = new Date(now).toISOString();
  next.checkins = checkins;
  const left = TRIGGER_DAY - days;
  for (const a of actions) {
    if (a.startsWith('remind-')) {
      await mail(env, env.MAIL_TO, `MapNG switch: ${days} days without a check-in, ${left} left`,
        `MapNG's dead man's switch has not heard from you for ${days} days (last: ${next.last_source}, ${next.last_checkin}).\n\nIn ${left} days it shows the "developer unavailable" notice on mapng.com and in the app, and reveals the handoff page.\n\nTo check in, open the admin dashboard and sign in: ${ADMIN_URL}\n(A push to the mapng repo on GitHub counts too.)`);
    } else if (a === 'contact') {
      await mail(env, env.CONTACT_TO, 'MapNG: have you heard from the developer?',
        `You are listed as the trusted contact for MapNG (mapng.com). The project's automatic switch has not had a sign from its developer for ${days} days. In ${left} days it will show a "developer unavailable" notice and reveal a handoff page for a new maintainer.\n\nIf you know they are fine, ask them to sign in to the MapNG admin dashboard; that stops it. Nothing else is needed from you.`);
    } else if (a === 'trigger') {
      next.github = await copyToGitHub(env);
      const text = `MapNG's dead man's switch triggered after ${days} days without a check-in. mapng.com and the app now show the notice, and the handoff guide is at https://mapng.com/dms.\nGitHub copy: ${next.github}.\n\nIf this is a mistake, sign in to ${ADMIN_URL}: the next daily run resets it.`;
      await mail(env, env.MAIL_TO, 'MapNG switch: TRIGGERED', text);
      await mail(env, env.CONTACT_TO, 'MapNG: the developer is unavailable', `MapNG's automatic switch has triggered: its developer has given no sign for ${days} days. The handoff guide for a new maintainer is at https://mapng.com/dms. Thank you for being their contact.`);
    } else if (a === 'reset') {
      await mail(env, env.MAIL_TO, 'MapNG switch: reset', `Welcome back. Your check-in (${next.last_source}, ${next.last_checkin}) reset the switch: the notice is gone and /dms is hidden again. A HANDOFF.md or issue on GitHub, if one was made, stays until you remove it.`);
    }
  }
  const today = new Date(now);
  const month = today.toISOString().slice(0, 7);
  if (today.getUTCDate() === 1 && next.monthly_sent !== month && !next.triggered_at) {
    next.monthly_sent = month;
    await mail(env, env.MAIL_TO, 'MapNG monthly check-in',
      `The monthly check-in for MapNG's dead man's switch. Open the admin dashboard and sign in to check in: ${ADMIN_URL}\n\nLast check-in: ${next.last_source}, ${next.last_checkin} (${days} days ago). Reminders start at ${REMINDER_DAYS[0]} days; it triggers at ${TRIGGER_DAY}.`);
  }
  await putJson(env, STATE_KEY, next);
  return { actions, days, last: next.last_checkin, source: next.last_source };
}

export default {
  async scheduled(_e, env, ctx) { ctx.waitUntil(run(env)); },
  async fetch() { return new Response('Not Found', { status: 404 }); },
};
