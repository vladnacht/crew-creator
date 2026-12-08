#!/usr/bin/env node
// Final report of a run, built only from files the run already wrote
// (consolidated.json, matrix/coverage.json, run.json): report.md, report.html
// and, when the catalog asks for a pdf, the PDF printed by Chromium.
//
//   node report.mjs --run RUN [--out DIR] [--no-pdf]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { launchChromium, CREW_HOME } from './lib/browser.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const fail = msg => { console.error(msg); process.exit(2); };
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const readIf = f => (fs.existsSync(f) ? readJson(f) : null);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const CATALOG_FILE = process.env.CREW_CATALOG || path.join(CREW_HOME, 'references', 'checks.json');
if (!fs.existsSync(CATALOG_FILE)) fail(`catalog not found: ${CATALOG_FILE}`);
const CATALOG = readJson(CATALOG_FILE);
const SEVERITIES = Object.keys(CATALOG.severity || {});

// <NAME>_OUTPUT_DIR, then the system's Downloads folder whatever its display
// name (Téléchargements on a French desktop), created if missing.
export function downloadsDir(env = process.env, home = os.homedir()) {
  const v = `${CATALOG.name.toUpperCase().replace(/-/g, '_')}_OUTPUT_DIR`;
  if (env[v]) return path.resolve(env[v]);
  if (process.platform === 'linux') {
    try {
      const d = execSync('xdg-user-dir DOWNLOAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      if (d && d !== home && fs.existsSync(d)) return d;
    } catch {}
  }
  for (const name of ['Downloads', 'Téléchargements']) if (fs.existsSync(path.join(home, name))) return path.join(home, name);
  return path.join(home, 'Downloads');
}

const pct = r => (r?.cells ? `${Math.round((100 * (r.cells - r.empty - r.blocked)) / r.cells)} %` : '—');
const COV_HEAD = ['Domain', 'Cells', 'Pass', 'Fail', 'NA', 'Blocked', 'Empty', 'Filled'];
const covRows = cov => Object.entries(cov?.by_domain || {}).map(([d, r]) => [d, r.cells, r.pass, r.fail, r.na, r.blocked, r.empty, pct(r)]);
const sevRows = issues => SEVERITIES.map(s => [s, issues.filter(i => i.severity === s).length]);
const detailRows = i => [
  ['Units', (i.units || []).join(', ')], ['Cells', i.cells], ['Expected', i.expected], ['Actual', i.actual],
  ['Cause', i.cause], ['Verification', i.verification], ['Retest', i.retest], ['Suggestion', i.suggestion],
  ['Evidence', (i.evidence || []).map(e => `${e.kind}: ${e.ref}`).join('; ')],
].filter(([, v]) => v !== undefined && v !== '');

function renderMarkdown(d) {
  const table = (head, rows) => `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.map(r => `| ${r.join(' | ')} |`).join('\n')}\n`;
  const out = [`# ${d.title}\n`];
  if (d.summary) out.push(`${d.summary}\n`);
  out.push('## Coverage by domain\n', table(COV_HEAD, covRows(d.cov)), '## Issues by severity\n', table(['Severity', 'Issues'], sevRows(d.issues)));
  out.push('## Issues\n', d.issues.map(i => `- ${i.id} [${i.severity}] (${i.status}) ${i.title}`).join('\n') + '\n');
  for (const i of d.issues) {
    out.push(`## ${i.id} — ${i.title}\n`, `${i.severity} · ${i.status}\n`);
    if ((i.repro || []).length) out.push('Repro:\n', i.repro.map((s, n) => `${n + 1}. ${s}`).join('\n') + '\n');
    out.push(detailRows(i).map(([k, v]) => `- **${k}**: ${v}`).join('\n') + '\n');
  }
  if (d.systemic.length) out.push('## Systemic\n', d.systemic.map(s => `- ${s.title}${s.merged_from ? ` (${s.merged_from.join(', ')})` : ''}`).join('\n') + '\n');
  if (d.notCovered.length) out.push('## Not covered\n', d.notCovered.map(n => `- ${n.area}: ${n.reason} — ${n.todo}`).join('\n') + '\n');
  return out.join('\n');
}

function renderHtml(d) {
  const table = (head, rows) => `<table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const sections = d.issues.map(i => `<section class="issue"><h2 id="${esc(i.id)}">${esc(i.id)} — ${esc(i.title)}</h2>
<p>${esc(i.severity)} · ${esc(i.status)}</p>${(i.repro || []).length ? `<p>Repro:</p><ol>${i.repro.map(s => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
<dl>${detailRows(i).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.title)}</title><style>
@page { size: A4; margin: 16mm 14mm }
body { font: 10pt/1.45 system-ui, sans-serif; color: #1c1f24 } h1 { font-size: 18pt } h2 { font-size: 13pt }
table { border-collapse: collapse; margin: 2mm 0 } th, td { border: 1px solid #d5d9e0; padding: 1mm 2mm; text-align: left }
dt { font-weight: 600 } dd { margin: 0 0 1mm } .issue { break-before: page }
</style></head><body><h1>${esc(d.title)}</h1>${d.summary ? `<p>${esc(d.summary)}</p>` : ''}
<h3>Coverage by domain</h3>${table(COV_HEAD, covRows(d.cov))}
<h3>Issues by severity</h3>${table(['Severity', 'Issues'], sevRows(d.issues))}
<h3>Issues</h3><ul>${d.issues.map(i => `<li><a href="#${esc(i.id)}">${esc(i.id)}</a> [${esc(i.severity)}] (${esc(i.status)}) ${esc(i.title)}</li>`).join('')}</ul>
${sections}
${d.systemic.length ? `<h3>Systemic</h3><ul>${d.systemic.map(s => `<li>${esc(s.title)}${s.merged_from ? ` (${esc(s.merged_from.join(', '))})` : ''}</li>`).join('')}</ul>` : ''}
${d.notCovered.length ? `<h3>Not covered</h3><ul>${d.notCovered.map(n => `<li>${esc(n.area)}: ${esc(n.reason)} — ${esc(n.todo)}</li>`).join('')}</ul>` : ''}
</body></html>`;
}

async function writePdf(htmlFile, pdf) {
  fs.mkdirSync(path.dirname(pdf), { recursive: true });
  const { browser } = await launchChromium({ quiet: true });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
    await page.pdf({ path: pdf, format: 'A4', printBackground: true, preferCSSPageSize: true });
  } finally { await browser.close(); }
}

async function main() {
  const run = path.resolve(opt('run') || fail('usage: report.mjs --run RUN [--out DIR] [--no-pdf]'));
  const cons = readIf(path.join(run, 'consolidated.json')) || fail(`no consolidated.json in ${run}`);
  const meta = readIf(path.join(run, 'run.json')) || {};
  const project = path.basename(meta.project || cons.project || path.resolve(run, '..', '..', '..'));
  const runId = meta.run_id || cons.run_id || path.basename(run);
  const issues = [...(cons.issues || [])].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.id.localeCompare(b.id));
  const d = {
    title: `${CATALOG.title || CATALOG.name} report — ${project} — ${runId}`, summary: cons.summary, issues,
    cov: readIf(path.join(run, 'matrix', 'coverage.json')), systemic: cons.systemic || [], notCovered: cons.not_covered || [],
  };
  fs.writeFileSync(path.join(run, 'report.md'), renderMarkdown(d));
  const htmlFile = path.join(run, 'report.html');
  fs.writeFileSync(htmlFile, renderHtml(d));
  console.log(`report: ${path.join(run, 'report.md')}\nhtml: ${htmlFile}`);
  if (args.includes('--no-pdf') || CATALOG.output?.format !== 'pdf') return;
  const pdf = path.join(path.resolve(opt('out') || downloadsDir()), `${CATALOG.name}-report-${project}-${runId}.pdf`);
  try { await writePdf(htmlFile, pdf); console.log(`pdf: ${pdf}`); }
  catch (e) {
    if (e.code !== 'NO_BROWSER') throw e;
    console.log(`no browser: HTML kept at ${htmlFile} (fix: cd ${CREW_HOME} && npm install && npx playwright install chromium)`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
