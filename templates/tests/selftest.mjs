#!/usr/bin/env node
// {{crew.name}} self-test: runs the engine on the fixture synthesized from crew.json (tests/fixture),
// checks that a complete run passes and that every planted defect is refused.
//
//   node tests/selftest.mjs        (or: npm run selftest)

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(HOME, 'tests', '.tmp');
const FIXTURE = path.join(HOME, 'tests', 'fixture');
const ENGINE = path.join(HOME, 'scripts', 'crew.mjs');
const CATALOG = JSON.parse(fs.readFileSync(path.join(HOME, 'references', 'checks.json'), 'utf8'));
const KINDS = {{json unit.kinds}};
const DOMAINS = [{{#each domains as d}}'{{d.id}}'{{#if @last}}{{else}}, {{/if}}{{/each}}];

let failures = 0;
const check = (label, cond, detail = '') => {
  console.log(`${cond ? '✓' : '✗'} ${label}${!cond && detail ? `\n    ${detail.trim().split('\n').slice(0, 12).join('\n    ')}` : ''}`);
  if (!cond) failures++;
};
// the engine must read this crew's own references/checks.json, whatever the caller's environment says
const { CREW_CATALOG, ...env } = process.env;
const crew = (...args) => {
  const r = spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', env });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof s === 'string' ? s : JSON.stringify(s, null, 2)); };

fs.rmSync(TMP, { recursive: true, force: true });
const project = path.join(TMP, 'project');
fs.cpSync(path.join(FIXTURE, 'project'), project, { recursive: true });
fs.mkdirSync(path.join(project, '.git', 'info'), { recursive: true });

// 1. init
const init = crew('init', project, '--run-id', 'selftest');
const RUN = /^RUN=(.+)$/m.exec(init.out)?.[1];
check('init creates the run folder', init.code === 0 && RUN && fs.existsSync(path.join(RUN, 'reports')), init.out);
if (!RUN) process.exit(1);
const graphFile = path.join(RUN, 'unit-graph.json');
fs.copyFileSync(path.join(FIXTURE, 'unit-graph.json'), graphFile);
const graph = readJson(graphFile);

// 2. graph-check, then with an orphan discovery line
let r = crew('graph-check', graphFile);
check('graph-check accepts the fixture graph, one unit per kind', r.code === 0 && r.out.startsWith('graph OK') && KINDS.every(k => r.out.includes(`${k}=1`)), r.out);
const discovery = path.join(RUN, 'discovery.txt');
write(discovery, fs.readFileSync(path.join(FIXTURE, 'discovery.txt'), 'utf8') + 'orphan.txt\n');
r = crew('graph-check', graphFile, '--discovery', discovery);
check('graph-check --discovery flags the orphan line, and only it [6]', r.code === 1 && /^\[6\] orphan\.txt /m.test(r.out) && r.out.includes(' 1 issue(s)'), r.out);

// 3. matrix and batches
r = crew('matrix', graphFile, '--run', RUN, '--depth', 'standard');
const total = Number(/total (\d+) cells/.exec(r.out)?.[1]);
check(`matrix --depth standard builds ${total} cells`, r.code === 0 && total > 0, r.out);
for (const d of DOMAINS) {
  r = crew('batches', '--run', RUN, '--domain', d, '--wave', '1');
  check(`batches --domain ${d}`, r.code === 0, r.out);
}
const batchDir = path.join(RUN, 'missions', 'batches', 'w1');
const batches = fs.readdirSync(batchDir).filter(f => f.endsWith('.json')).sort().map(f => ({ file: path.join(batchDir, f), ...readJson(path.join(batchDir, f)) }));
check(`the batches hold all ${total} cells`, batches.reduce((n, b) => n + b.cells.length, 0) === total);

// 4. one complete pass report per batch, with the evidence its checks require
const sampleOf = id => (graph.units.find(u => u.id === id.split('::')[0]) ?? graph.units[0]).source[0];
const evidenceFor = (id, agent) => {
  const proof = CATALOG.checks.find(k => k.id === id.split('::')[1])?.proof ?? [];
  if (!proof.length) return sampleOf(id);
  if (proof.includes('code')) return { kind: 'code', ref: sampleOf(id) };
  if (proof[0] === 'command') return { kind: 'command', ref: 'echo ok', excerpt: 'ok' };
  if (proof[0] === 'snapshot' || proof[0] === 'screenshot') {
    const file = path.join(RUN, 'screens', agent, 'x.txt');
    write(file, 'ok\n');
    return { kind: proof[0], ref: path.relative(project, file) };
  }
  return { kind: proof[0], ref: sampleOf(id) };
};
const reports = [];
for (const b of batches) {
  const file = path.join(RUN, 'reports', `${b.agent}-w1-${b.batch}.json`);
  const report = { agent: b.agent, batch: b.batch, run_id: 'selftest', generated_at: new Date().toISOString(),
    cells: b.cells.map(c => ({ id: c.id, status: 'pass', evidence: evidenceFor(c.id, b.agent) })), findings: [], observations: [] };
  write(file, report);
  reports.push({ batch: b, report });
  r = crew('reports', '--project', project, '--batch', b.file, file);
  check(`reports accepts ${path.basename(file)}`, r.code === 0 && r.out.startsWith('✓') && !r.out.includes('dangling'), r.out);
}

// 5. coverage and status once every report is in
r = crew('coverage', '--run', RUN);
check('coverage is complete after every report', r.code === 0, r.out);
const lead = DOMAINS.find(d => batches.some(b => b.domain === d));
const leadFile = path.join(RUN, 'leads', `${lead}.json`);
const status = () => crew('status', '--run', RUN, '--wave', '1').out;
let s = status();
check(`status: ${lead} is to consolidate before its lead file`, new RegExp(`^${lead} +to consolidate`, 'm').test(s), s);

// 6. planted defects, each on a copy of a valid file, each must be refused
const plant = (name, data) => { const f = path.join(RUN, 'scratch', name); write(f, data); return f; };
const [{ batch: first, report: valid }] = reports;
const noStatus = structuredClone(valid);
delete noStatus.cells[0].status;
r = crew('reports', '--project', project, '--batch', first.file, plant('no-status.json', noStatus));
check('planted: a cell without status is refused', r.code === 1 && r.out.includes('not in pass, fail, na, blocked'), r.out);

if (CATALOG.evidence_kinds.includes('code')) {
  const host = reports.find(x => x.report.cells.some(c => c.evidence?.kind === 'code')) ?? reports[0];
  const dangling = structuredClone(host.report);
  const cell = dangling.cells.find(c => c.evidence?.kind === 'code') ?? dangling.cells[0];
  cell.evidence = { kind: 'code', ref: sampleOf(cell.id).replace(/:\d+$/, ':999') };
  r = crew('reports', '--project', project, '--batch', host.batch.file, plant('dangling.json', dangling));
  check('planted: a code ref past the end of its file is dangling evidence', r.out.includes('dangling evidence'), r.out);
} else console.log('- planted dangling code ref skipped: this crew has no code evidence');

write(leadFile, '{');
s = status();
check('planted: an invalid lead file is reported by status', s.includes('lead file is not valid JSON'), s);

const nope = structuredClone(graph);
nope.units[0].kind = 'nope';
r = crew('graph-check', plant('unit-graph-nope.json', nope));
check('planted: a unit of an undeclared kind is refused [5]', r.code === 1 && /^\[5\] .*kind "nope"/m.test(r.out), r.out);

write(leadFile, '{}');
s = status();
check(`status: ${lead} is consolidated after a valid lead file`, new RegExp(`^${lead} +consolidated`, 'm').test(s), s);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
// a passing run leaves nothing behind (run.json holds an absolute path); a failing one keeps tests/.tmp to debug
if (!failures) fs.rmSync(TMP, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
