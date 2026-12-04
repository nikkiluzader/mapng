// The dead man's switch's handoff page (decision 2026-12-04): builds it from the private source and, with --upload,
// puts it in the private R2 bucket under ops/dms/site/, where mapng.com/dms serves it only once the switch has
// triggered (worker/dms.js). Also uploads cleaned copies of the tracking files the page links to.
//   node scripts/dms/build.mjs [--upload] [--out <dir>]
// Source: refs/output/dms/handoff.md in the developer's checkout (git-ignored: the page stays private until the
// trigger). The nightly planet job runs this with --upload once a week (scripts/planet/nightly.py), so the copy in R2
// stays current; the last copy is what a successor finds.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hideSecretsInText } from '../../services/personalKeys.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const REFS = process.env.DMS_REFS || path.join(os.homedir(), 'dev', 'mapng', 'refs', 'output');
const TRACKING = ['backlog.md', 'decisions.md', 'releases.md', 'history.md'];

/** Text safe to hand on: no keys, no addresses, no local paths. */
export function clean(text) {
  return hideSecretsInText(text)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[address]')
    .replace(/\/home\/[a-z0-9_-]+/g, '~')
    .replace(/C:\\Users\\[^\\\s]+/gi, '%USERPROFILE%')
    .replace(/\/mnt\/c\/Users\/[^/\s]+/gi, '%USERPROFILE%');
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t, u) => (/^(https?:\/\/|[a-z0-9._-]+\.md$)/i.test(u) ? `<a href="${u}">${t}</a>` : t))
    .replace(/(^|[\s(])(https:\/\/[^\s<)]+)/g, '$1<a href="$2">$2</a>');
}

/** The small Markdown subset the guide uses: headings, paragraphs, nested lists, tables, rules. */
export function markdownToHtml(md) {
  // (a list item's wrapped lines joined onto it first, so bold or a link across the wrap still pairs up)
  const lines = [];
  for (const line of md.split('\n')) {
    const prev = lines.length ? lines[lines.length - 1] : '';
    if (/^\s+\S/.test(line) && !/^\s*([-*]|\d+\.)\s/.test(line) && /^\s*([-*]|\d+\.)\s/.test(prev)) lines[lines.length - 1] = `${prev} ${line.trim()}`;
    else lines.push(line);
  }
  const out = [];
  const stack = [];                                    // open lists: { indent, tag }
  const closeTo = (indent) => { while (stack.length && stack[stack.length - 1].indent >= indent) out.push(`</li></${stack.pop().tag}>`); };
  let para = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const indent = item[1].length; const tag = /\d/.test(item[2]) ? 'ol' : 'ul';
      const top = stack[stack.length - 1];
      if (!top || indent > top.indent) { out.push(`<${tag}><li>`); stack.push({ indent, tag }); } else {
        closeTo(indent + 1);
        const cur = stack[stack.length - 1];
        if (cur && cur.indent === indent) out.push('</li><li>'); else { out.push(`<${tag}><li>`); stack.push({ indent, tag }); }
      }
      out.push(inline(item[3]));
      continue;
    }
    if (stack.length && /^\s+\S/.test(line)) { out.push(' ' + inline(line.trim())); continue; }   // (a list item's next line)
    if (stack.length && line.trim() === '') { const next = lines[i + 1] || ''; if (/^\s*([-*]|\d+\.)\s/.test(next)) continue; closeTo(0); continue; }
    closeTo(0);
    if (/^\|/.test(line)) {
      flush();
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      out.push('<table><thead><tr>' + cells(rows[0]).map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>'
        + rows.slice(2).map((r) => '<tr>' + cells(r).map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) { flush(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    if (/^---+$/.test(line.trim())) { flush(); out.push('<hr>'); continue; }
    if (line.trim() === '') { flush(); continue; }
    para.push(line.trim());
  }
  flush(); closeTo(0);
  return out.join('\n');
}

export function page(md, builtAt) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MapNG: the developer is unavailable</title>
<meta name="robots" content="index, follow">
<style>
  body { font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1f2328; background: #fafaf7; margin: 0; }
  main { max-width: 52rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
  h1 { font-size: 2rem; line-height: 1.2; margin: 0 0 1rem; } h2 { margin-top: 2.2rem; border-bottom: 1px solid #ddd; padding-bottom: .3rem; }
  table { border-collapse: collapse; width: 100%; font-size: .93rem; margin: 1rem 0; } th, td { border: 1px solid #ddd; padding: .45rem .6rem; text-align: left; vertical-align: top; }
  th { background: #f0f0ea; } code { background: #eee; padding: .1rem .3rem; border-radius: 3px; font-size: .9em; }
  a { color: #0a58ca; } hr { border: 0; border-top: 1px solid #ddd; margin: 2.5rem 0 1rem; } .foot { color: #666; font-size: .85rem; }
  @media (prefers-color-scheme: dark) { body { background: #16171a; color: #e6e6e6; } th { background: #23252a; } th, td, h2, hr { border-color: #333; } code { background: #2a2c31; } a { color: #7fb0ff; } .foot { color: #999; } }
</style></head><body><main>
${markdownToHtml(md)}
<p class="foot">Copy of ${builtAt}.</p>
</main></body></html>
`;
}

function main() {
  const args = process.argv.slice(2);
  const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'dms-'));
  const src = path.join(REFS, 'dms', 'handoff.md');
  const md = clean(fs.readFileSync(src, 'utf8'));
  const builtAt = new Date().toISOString().slice(0, 10);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), page(md, builtAt));
  fs.writeFileSync(path.join(outDir, 'handoff.md'), md);
  for (const f of TRACKING) {
    const p = path.join(REFS, f);
    if (fs.existsSync(p)) fs.writeFileSync(path.join(outDir, f), `<!-- A cleaned copy of MapNG's tracking file, ${builtAt}. -->\n` + clean(fs.readFileSync(p, 'utf8')));
  }
  console.log(`built ${outDir}: ${fs.readdirSync(outDir).join(', ')}`);
  if (args.includes('--upload')) {
    for (const f of fs.readdirSync(outDir)) {
      execFileSync(path.join(REPO, 'scripts', 'r2.sh'), ['copyto', path.join(outDir, f), `r2:mapng-osm/ops/dms/site/${f}`], { stdio: 'inherit' });
    }
    console.log('uploaded to ops/dms/site/');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
