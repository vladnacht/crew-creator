#!/usr/bin/env node
// crew core CLI: the deterministic half of the crew. Everything that decides
// *what* must be reviewed (inventory completeness, the coverage matrix and
// batches, report validation and the coverage merge) lives here, so the
// agents cannot silently skip a case. The crew is described by its catalog,
// references/checks.json next to this script (or $CREW_CATALOG).
//
//   node crew.mjs init <project> [--run-id ID]
//   node crew.mjs graph-check <unit-graph.json> [--discovery FILE]
//   node crew.mjs matrix <unit-graph.json> --run RUN --depth <depth>
//   node crew.mjs batches --run RUN --domain D --wave 1|2 [--max-cells 60]
//   node crew.mjs reports --project DIR [--batch B.json] <report.json>...
//   node crew.mjs coverage --run RUN
//   node crew.mjs wave2 --run RUN
//   node crew.mjs status --run RUN --wave 1|2

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { opts._.push(a); continue; }
    const [k, v] = a.slice(2).split('=');
    const val = v ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true);
    if (opts[k] === undefined) opts[k] = val;
    else opts[k] = [].concat(opts[k], val);
  }
  return opts;
}

const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (f, data) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(data, null, 2) + '\n'); };
const fileOf = ref => String(ref).replace(/^\.\//, '').replace(/:\d+(-\d+)?$/, '');
const asList = v => (v === undefined ? [] : [].concat(v));
const fail = msg => { console.error(`[crew] ${msg}`); process.exit(1); };
const isEmpty = v => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

// ---------------------------------------------------------------- catalog

const CATALOG_FILE = process.env.CREW_CATALOG
  || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'references', 'checks.json');
if (!fs.existsSync(CATALOG_FILE)) fail(`catalog not found: ${CATALOG_FILE} (keep references/checks.json next to scripts/, or set CREW_CATALOG)`);
let CATALOG;
try { CATALOG = readJson(CATALOG_FILE); } catch (e) { fail(`cannot read catalog ${CATALOG_FILE}: ${e.message}`); }
const UNIT = CATALOG.unit;
const KINDS = asList(UNIT.kinds);
const REQUIRED = asList(UNIT.required);
const DEPTH_ORDER = Object.keys(CATALOG.depths || {});
const DIM_ORDER = Object.keys(CATALOG.dimensions || {});
const SEVERITIES = Object.keys(CATALOG.severity || {});
const EVIDENCE_KINDS = asList(CATALOG.evidence_kinds);
const STATUS_RANK = { fail: 4, pass: 3, na: 2, blocked: 1 };
const CONFIDENCE = ['high', 'medium', 'low'];
const DOMAIN_WIDTH = Math.max(12, ...Object.keys(CATALOG.domains).map(d => d.length));

// ---------------------------------------------------------------- init

function init(opts) {
  const project = path.resolve(opts._[0] || fail('usage: init <project> [--run-id ID]'));
  if (!fs.existsSync(project)) fail(`project not found: ${project}`);
  const d = new Date(), p2 = n => String(n).padStart(2, '0');
  let runId = opts['run-id'] || `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
  let run = path.join(project, CATALOG.run_dir, 'runs', runId);
  for (let i = 2; fs.existsSync(run); i++) run = path.join(project, CATALOG.run_dir, 'runs', `${runId}-${i}`);
  runId = path.basename(run);
  for (const sub of ['matrix', 'missions/batches', 'missions/wave2', 'reports', 'leads', 'screens', 'scratch'])
    fs.mkdirSync(path.join(run, sub), { recursive: true });
  const exclude = path.join(project, '.git', 'info', 'exclude');
  const entry = `${CATALOG.run_dir}/`;
  if (fs.existsSync(path.join(project, '.git', 'info'))) {
    const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
    if (!cur.split('\n').includes(entry)) fs.appendFileSync(exclude, (cur && !cur.endsWith('\n') ? '\n' : '') + entry + '\n');
  }
  writeJson(path.join(run, 'run.json'), { run_id: runId, project, crew: CATALOG.name, created_at: d.toISOString() });
  console.log(`RUN_ID=${runId}`);
  console.log(`RUN=${run}`);
}

// ---------------------------------------------------------------- graph

function schemaIssues(g) {
  const issues = [];
  const add = (rule, msg) => issues.push({ rule, msg });
  if (!Array.isArray(g.units)) { add(5, '"units" must be an array'); return issues; }
  const ids = new Set();
  for (const u of g.units) {
    const where = u?.id || '(unit without id)';
    if (!u?.id || !/^[a-z0-9][a-z0-9._-]*$/.test(u.id)) add(5, `${where}: id must match [a-z0-9][a-z0-9._-]*`);
    if (ids.has(u?.id)) add(5, `${where}: duplicate id`);
    ids.add(u?.id);
    if (!KINDS.includes(u?.kind)) add(5, `${where}: kind "${u?.kind}" not in ${KINDS.join(', ')}`);
    for (const k of ['title', ...REQUIRED]) if (isEmpty(u?.[k])) add(5, `${where}: missing "${k}"`);
    const src = u?.source;
    if (!Array.isArray(src) || !src.length || src.some(s => typeof s !== 'string' || !s.trim()))
      add(5, `${where}: "source" must be a non-empty list of strings`);
  }
  for (const grp of asList(g.groups)) {
    const where = grp?.id || '(group without id)';
    if (!grp?.id || !grp.title) add(5, `${where}: group needs id and title`);
    if (ids.has(grp?.id)) add(5, `${where}: group id collides with a unit id`);
    if (!asList(grp?.steps).length) add(5, `${where}: group without steps`);
    for (const s of asList(grp?.steps)) if (!ids.has(s)) add(5, `${where}: step "${s}" does not exist`);
  }
  for (const e of asList(g.edges)) {
    if (!ids.has(e?.from)) add(5, `edge ${e?.from} → ${e?.to}: "from" does not exist`);
    if (!ids.has(e?.to)) add(5, `edge ${e?.from} → ${e?.to}: "to" does not exist`);
  }
  return issues;
}

// rule 6: every line of the independent discovery is covered by a unit, skipped with a reason, or out of scope
function discoveryIssues(g, file, graphFile) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { fail(`cannot read ${file}: ${e.message}`); }
  const units = asList(g.units).filter(u => u?.id);
  const sources = units.flatMap(u => asList(u.source).map(fileOf));
  const fieldValues = new Set(units.flatMap(u => REQUIRED.flatMap(k => asList(u[k]).map(v => fileOf(String(v).trim())))));
  const skippedFile = path.join(path.dirname(graphFile), 'discovery-skipped.txt');
  const skipped = new Set(fs.existsSync(skippedFile) ? fs.readFileSync(skippedFile, 'utf8').split('\n')
    .map(l => l.split('\t')).filter(([, reason]) => (reason ?? '').trim().length >= 5).map(([item]) => fileOf(item.trim())) : []);
  const outOfScope = new Set(asList(g.out_of_scope).map(o => fileOf(String(o?.item ?? '').trim())));
  const covered = l => sources.some(s => s === l || s.startsWith(l + '/')) || fieldValues.has(l) || skipped.has(l) || outOfScope.has(l);
  // lines, sources, skips and out_of_scope items all go through fileOf so `./src/a.ts` matches `src/a.ts:1`
  return text.split('\n').map(l => fileOf(l.trim())).filter(l => l && !covered(l))
    .map(l => ({ rule: 6, msg: `${l} is not the source of any unit (add it, or list it in discovery-skipped.txt with a reason)` }));
}

function graphCheck(opts) {
  const file = opts._[0] || fail('usage: graph-check <unit-graph.json> [--discovery FILE]');
  let g;
  try { g = readJson(file); } catch (e) { fail(`cannot read ${file}: ${e.message}`); }
  const issues = schemaIssues(g);
  if (opts.discovery) issues.push(...discoveryIssues(g, opts.discovery, file));

  for (const i of issues) console.log(`[${i.rule}] ${i.msg}`);
  const units = asList(g.units).filter(u => u?.id);
  const stats = `${units.length} ${UNIT.plural} (${KINDS.map(k => `${k}=${units.filter(u => u.kind === k).length}`).join(' ')}) · ${asList(g.groups).length} ${UNIT.groups?.plural ?? 'groups'} · ${asList(g.edges).length} edges`;
  if (issues.length) { console.log(`graph NOT OK — ${issues.length} issue(s) · ${stats}`); process.exit(1); }
  console.log(`graph OK — ${stats}`);
}

// ---------------------------------------------------------------- matrix

const groupsOf = g => asList(g.groups).map(grp => ({ ...grp, kind: 'group' }));

function targetsOf(g, depth) {
  const units = asList(g.units);
  const groups = groupsOf(g);
  if (!CATALOG.depths[depth].critical_only) return { units, groups, baseline: [] };
  const critGroups = groups.filter(grp => grp.critical);
  const keep = new Set(units.filter(u => u.critical).map(u => u.id));
  for (const grp of critGroups) for (const s of asList(grp.steps)) keep.add(s);
  // the other units still get the depth's baseline checks: a critical_only depth never leaves a unit unchecked
  return { units: units.filter(u => keep.has(u.id)), groups: critGroups, baseline: units.filter(u => !keep.has(u.id)) };
}

const conditionHolds = (target, cond) => (cond === 'critical' ? !!target.critical : !isEmpty(target[cond]));

function dimValues(dim, check, target, depth) {
  const def = CATALOG.dimensions?.[dim];
  if (def?.from === 'field') {
    const v = asList(target[def.field]).filter(x => !isEmpty(x));
    return v.length ? v : ('default' in def ? [def.default] : []);
  }
  if (def?.from === 'fixed') {
    // a depth missing from by_depth (or no by_depth at all) gets every value; values is an object or a list
    const v = def.by_depth?.[depth] ? asList(def.by_depth[depth]) : (Array.isArray(def.values) ? def.values : Object.keys(def.values || {}));
    return Array.isArray(check[dim]) ? v.filter(x => check[dim].includes(x)) : v;
  }
  throw new Error(`unknown dimension ${dim}`);
}

function cartesian(dims) {
  return dims.reduce((acc, [k, vals]) => acc.flatMap(a => vals.map(v => ({ ...a, [k]: v }))), [{}]);
}

const cellId = (target, check, dims) =>
  [target.id, check.id, ...DIM_ORDER.filter(k => k in dims).map(k => `${k}=${dims[k]}`)].join('::');

function matrix(opts) {
  const file = opts._[0] || fail(`usage: matrix <unit-graph.json> --run RUN --depth ${DEPTH_ORDER.join('|')}`);
  const run = path.resolve(opts.run || fail('--run is required'));
  const depth = opts.depth || 'standard';
  if (!CATALOG.depths[depth]) fail(`--depth must be one of ${DEPTH_ORDER.join(', ')}`);
  const g = readJson(file);
  const schema = schemaIssues(g);
  if (schema.length) fail(`the graph has ${schema.length} schema issue(s); run graph-check first`);
  const { units, groups, baseline } = targetsOf(g, depth);
  const baselineChecks = new Set(asList(CATALOG.depths[depth].baseline));
  const extra = new Set(asList(CATALOG.depths[depth].extra));
  const cells = [];
  for (const check of CATALOG.checks) {
    if (DEPTH_ORDER.indexOf(check.depth) > DEPTH_ORDER.indexOf(depth) && !extra.has(check.id) && !baselineChecks.has(check.id)) continue;
    const spec = CATALOG.specialists[check.specialist];
    for (const t of [...units, ...groups, ...(baselineChecks.has(check.id) ? baseline : [])]) {
      if (!asList(check.applies).includes(t.kind)) continue;
      if (!asList(check.when).every(c => conditionHolds(t, c))) continue;
      const dims = asList(check.per).map(d => [d, dimValues(d, check, t, depth)]);
      if (dims.some(([, v]) => v.length === 0)) continue;
      for (const combo of cartesian(dims))
        cells.push({ id: cellId(t, check, combo), unit: t.id, kind: t.kind, check: check.id, agent: check.specialist, domain: spec.domain, dims: combo, title: check.title });
    }
  }
  const dup = cells.length - new Set(cells.map(c => c.id)).size;
  if (dup) fail(`${dup} duplicate cell id(s): check for repeated values in a dimension field`);
  writeJson(path.join(run, 'matrix', 'cells.json'), { depth, generated_at: new Date().toISOString(), cells });
  for (const agent of Object.keys(CATALOG.specialists)) {
    const own = cells.filter(c => c.agent === agent);
    const f = path.join(run, 'missions', `${agent}.json`);
    if (own.length) writeJson(f, { agent, domain: CATALOG.specialists[agent].domain, wave: 1, cells: own });
    else if (fs.existsSync(f)) fs.rmSync(f);
  }
  console.log(`depth=${depth} targets: ${units.length} ${UNIT.plural}, ${groups.length} ${UNIT.groups?.plural ?? 'groups'}` +
    (baseline.length ? ` + ${baseline.length} non-critical ${UNIT.plural} with the ${baselineChecks.size} baseline checks` : ''));
  for (const [domain, d] of Object.entries(CATALOG.domains)) {
    const per = Object.entries(CATALOG.specialists).filter(([, s]) => s.domain === domain)
      .map(([a]) => `${a}=${cells.filter(c => c.agent === a).length}`);
    console.log(`${d.title.padEnd(20)} ${String(cells.filter(c => c.domain === domain).length).padStart(5)}  ${per.join(' ')}`);
  }
  console.log(`total ${cells.length} cells · wrote ${path.join(run, 'matrix', 'cells.json')} and missions/<agent>.json`);
}

// ---------------------------------------------------------------- batches

function batches(opts) {
  const run = path.resolve(opts.run || fail('--run is required'));
  const domain = opts.domain || fail('--domain is required');
  if (!CATALOG.domains[domain]) fail(`--domain must be one of ${Object.keys(CATALOG.domains).join(', ')}`);
  const wave = Number(opts.wave || 1);
  const maxCells = Number(opts['max-cells'] || 60);
  const g = readJson(path.join(run, 'unit-graph.json'));
  const targets = new Map([...asList(g.units), ...groupsOf(g)].map(t => [t.id, t]));
  const outDir = path.join(run, 'missions', 'batches', `w${wave}`);
  fs.mkdirSync(outDir, { recursive: true });
  const agents = Object.entries(CATALOG.specialists).filter(([, s]) => s.domain === domain).map(([a]) => a);
  let written = 0;
  for (const agent of agents) {
    for (const old of fs.readdirSync(outDir).filter(f => f.startsWith(`${agent}-b`))) fs.rmSync(path.join(outDir, old));
    const src = wave === 1 ? path.join(run, 'missions', `${agent}.json`) : path.join(run, 'missions', 'wave2', `${agent}.json`);
    if (!fs.existsSync(src)) continue;
    const cells = readJson(src).cells || [];
    if (!cells.length) continue;
    // a target's cells stay together, even past --max-cells
    const byUnit = new Map();
    for (const c of cells) byUnit.set(c.unit, [...(byUnit.get(c.unit) || []), c]);
    const packs = [];
    for (const group of byUnit.values()) {
      const last = packs[packs.length - 1];
      if (last && last.length + group.length <= maxCells) last.push(...group);
      else packs.push([...group]);
    }
    packs.forEach((pack, i) => {
      const unitIds = [...new Set(pack.map(c => c.unit))];
      const related = new Set(unitIds);
      for (const id of unitIds) for (const s of asList(targets.get(id)?.steps)) related.add(s);
      const checks = Object.fromEntries([...new Set(pack.map(c => c.check))].map(id => [id, CATALOG.checks.find(k => k.id === id)?.title || '']));
      const f = path.join(outDir, `${agent}-b${i + 1}.json`);
      writeJson(f, { agent, domain, wave, batch: `b${i + 1}`, notes: '', checks, cells: pack,
        units: [...related].map(id => targets.get(id)).filter(Boolean) });
      console.log(`${f}  cells=${pack.length} units=${unitIds.length}`);
      written++;
    });
  }
  if (!written) console.log(`no cell for domain ${domain} in wave ${wave}`);
}

// ---------------------------------------------------------------- reports

function checkCodeRef(root, ref, cache) {
  const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(ref);
  if (!m) return 'code ref must be "path:line" or "path:start-end"';
  const abs = path.join(root, m[1]);
  if (!fs.existsSync(abs)) return `file not found: ${m[1]}`;
  if (!cache.has(abs)) cache.set(abs, fs.readFileSync(abs, 'utf8').split('\n').length);
  const n = cache.get(abs);
  if (Number(m[3] || m[2]) > n) return `line ${m[3] || m[2]} beyond end of ${m[1]} (${n} lines)`;
  return null;
}

function inferBatch(reportFile) {
  const m = /^(.+)-w(\d+)-b(\d+)\.json$/.exec(path.basename(reportFile));
  if (!m) return null;
  return path.join(path.dirname(path.dirname(reportFile)), 'missions', 'batches', `w${m[2]}`, `${m[1]}-b${m[3]}.json`);
}

// one evidence item { kind, ref, excerpt? }: a malformed item makes the report invalid, a ref that does not resolve is dangling
function checkEvidence(e, where, root, cache, problems, dangling) {
  if (!EVIDENCE_KINDS.includes(e?.kind)) { problems.push(`${where}: evidence kind "${e?.kind}" not in ${EVIDENCE_KINDS.join(', ')}`); return; }
  if (!String(e.ref ?? '').trim()) { problems.push(`${where}: evidence without ref`); return; }
  if (e.kind === 'command' && !String(e.excerpt ?? '').trim()) problems.push(`${where}: command evidence needs a non-empty "excerpt" (its output)`);
  if (e.kind === 'code') { const err = checkCodeRef(root, e.ref, cache); if (err) dangling.push(`${where}: ${err}`); }
  if ((e.kind === 'screenshot' || e.kind === 'snapshot') && !fs.existsSync(path.join(root, e.ref))) dangling.push(`${where}: missing file ${e.ref}`);
}

function validateReport(r, root, batch) {
  const problems = [], dangling = [], cache = new Map();
  if (!r.agent) problems.push('missing "agent"');
  if (!Array.isArray(r.cells)) problems.push('"cells" must be an array');
  if (!Array.isArray(r.findings)) problems.push('"findings" must be an array');
  const findingIds = new Set();
  for (const [i, f] of (r.findings || []).entries()) {
    const where = f?.id || `findings[${i}]`;
    if (f?.id && findingIds.has(f.id)) problems.push(`duplicate finding id ${f.id}`);
    findingIds.add(f?.id);
    for (const k of ['id', 'title', 'severity', 'confidence', 'category', 'expected', 'actual'])
      if (f?.[k] === undefined || f[k] === '') problems.push(`${where}: missing "${k}"`);
    if (f?.severity && !SEVERITIES.includes(f.severity)) problems.push(`${where}: severity "${f.severity}" not in ${SEVERITIES}`);
    if (f?.confidence && !CONFIDENCE.includes(f.confidence)) problems.push(`${where}: confidence "${f.confidence}" not in ${CONFIDENCE}`);
    if (f?.units !== undefined && !Array.isArray(f.units)) problems.push(`${where}: "units" must be an array of unit ids`);
    if (!Array.isArray(f?.repro) || !f.repro.length) problems.push(`${where}: "repro" must be a non-empty array of steps`);
    if (!Array.isArray(f?.evidence) || !f.evidence.length) problems.push(`${where}: "evidence" must be a non-empty array`);
    for (const e of asList(f?.evidence)) checkEvidence(e, where, root, cache, problems, dangling);
  }
  const checkCell = (c, label) => {
    if (!c?.id) { problems.push(`${label}: cell without id`); return; }
    if (!STATUS_RANK[c.status]) { problems.push(`${c.id}: status "${c.status}" not in pass, fail, na, blocked`); return; }
    if (c.status === 'pass' && isEmpty(c.evidence)) problems.push(`${c.id}: pass without "evidence"`);
    if (c.status === 'fail' && !findingIds.has(c.finding)) problems.push(`${c.id}: fail must point to a finding of this report (got "${c.finding}")`);
    if ((c.status === 'na' || c.status === 'blocked') && !(c.reason && String(c.reason).length >= 15)) problems.push(`${c.id}: ${c.status} needs a precise "reason"`);
    if (c.status !== 'pass' || isEmpty(c.evidence)) return;
    // a cell id is <unit>::<check>[::dim=value…]; an X- cell names no catalog check, so it has no proof rule
    const proof = asList(CATALOG.checks.find(k => k.id === String(c.id).split('::')[1])?.proof);
    if (typeof c.evidence === 'object') {
      const items = asList(c.evidence);
      if (proof.length && !items.some(e => proof.includes(e?.kind))) problems.push(`${c.id}: proof requires evidence of kind ${proof.join(', ')}`);
      for (const e of items) checkEvidence(e, c.id, root, cache, problems, dangling);
    } else if (proof.length) problems.push(`${c.id}: proof requires evidence of kind ${proof.join(', ')}`);
    // free-text evidence: check every image path it cites, not the whole string
    else for (const img of String(c.evidence).match(/[^\s;,'"`()]+\.(?:png|jpe?g|webp)\b/gi) || [])
      if (!fs.existsSync(path.join(root, img))) dangling.push(`${c.id}: missing file ${img}`);
  };
  for (const c of r.cells || []) checkCell(c, 'cells');
  for (const c of r.extra_cells || []) {
    checkCell(c, 'extra_cells');
    if (c?.id && !c.id.startsWith('X-')) problems.push(`${c.id}: extra cell ids must start with "X-"`);
    if (!c?.unit || !c?.title) problems.push(`${c?.id}: extra cell needs "unit" and "title"`);
  }
  for (const o of r.observations || [])
    if (!CATALOG.specialists[o?.for]) problems.push(`observation for "${o?.for}": not a ${CATALOG.name} specialist (${Object.keys(CATALOG.specialists).join(', ')})`);
  let missing = 0;
  if (batch) {
    const got = new Set((r.cells || []).map(c => c?.id));
    const expected = new Set(batch.cells.map(c => c.id));
    for (const id of expected) if (!got.has(id)) { missing++; if (missing <= 20) problems.push(`missing cell ${id}`); }
    if (missing > 20) problems.push(`… and ${missing - 20} more missing cells`);
    for (const id of got) if (!expected.has(id)) problems.push(`cell ${id} is not in the batch (typo?) — put new checks in extra_cells`);
  }
  return { problems, dangling, missing };
}

function reports(opts) {
  const root = path.resolve(opts.project || fail('--project is required'));
  const files = opts._;
  if (!files.length) fail('usage: reports --project DIR [--batch BATCH.json] <report.json>...');
  if (opts.batch && files.length > 1) fail('--batch works with a single report');
  let invalid = 0;
  for (const file of files) {
    let r;
    try { r = readJson(file); } catch (e) {
      console.log(`✗ ${file}: ${e.code === 'ENOENT' ? 'missing' : 'invalid JSON: ' + e.message}`); invalid++; continue;
    }
    const batchFile = opts.batch || inferBatch(path.resolve(file));
    const batch = batchFile && fs.existsSync(batchFile) ? readJson(batchFile) : null;
    const { problems, dangling } = validateReport(r, root, batch);
    const tally = s => (r.cells || []).filter(c => c?.status === s).length;
    const sev = SEVERITIES.map(s => `${s}=${(r.findings || []).filter(f => f?.severity === s).length}`).join(' ');
    const ok = problems.length === 0;
    if (!ok) invalid++;
    console.log(`${ok ? '✓' : '✗'} ${path.basename(file)} agent=${r.agent ?? '?'} cells=${(r.cells || []).length}${batch ? `/${batch.cells.length}` : ' (no batch found)'} ` +
      `pass=${tally('pass')} fail=${tally('fail')} na=${tally('na')} blocked=${tally('blocked')} extra=${(r.extra_cells || []).length} findings=${(r.findings || []).length} ${sev}`);
    for (const p of problems) console.log(`    invalid: ${p}`);
    for (const d of dangling) console.log(`    dangling evidence: ${d}`);
  }
  process.exit(invalid ? 1 : 0);
}

// ---------------------------------------------------------------- coverage

function coverage(opts) {
  const run = path.resolve(opts.run || fail('--run is required'));
  const base = readJson(path.join(run, 'matrix', 'cells.json')).cells;
  const cells = new Map(base.map(c => [c.id, { ...c, status: 'empty' }]));
  const wave2Dir = path.join(run, 'missions', 'wave2');
  if (fs.existsSync(wave2Dir)) for (const f of fs.readdirSync(wave2Dir).filter(f => f.endsWith('.json')))
    for (const c of readJson(path.join(wave2Dir, f)).cells || []) if (!cells.has(c.id)) cells.set(c.id, { ...c, status: 'empty' });
  const reportDir = path.join(run, 'reports');
  const unreadable = [];
  for (const f of fs.existsSync(reportDir) ? fs.readdirSync(reportDir).filter(f => f.endsWith('.json')).sort() : []) {
    let r;
    try { r = readJson(path.join(reportDir, f)); } catch { unreadable.push(f); continue; }
    const take = (c, extra) => {
      if (!c?.id || !STATUS_RANK[c.status]) return;
      let cur = cells.get(c.id);
      if (!cur && extra) {
        const spec = CATALOG.specialists[r.agent] || {};
        cur = { id: c.id, unit: c.unit, check: 'extra', agent: r.agent, domain: spec.domain, dims: {}, title: c.title, status: 'empty' };
        cells.set(c.id, cur);
      }
      if (!cur) return;
      if (cur.status === 'empty' || STATUS_RANK[c.status] > STATUS_RANK[cur.status]) {
        Object.assign(cur, { status: c.status, source: f, finding: c.finding, evidence: c.evidence, reason: c.reason });
      }
    };
    for (const c of r.cells || []) take(c, false);
    for (const c of r.extra_cells || []) take(c, true);
  }
  const all = [...cells.values()];
  const count = (list, s) => list.filter(c => c.status === s).length;
  const row = list => ({ cells: list.length, pass: count(list, 'pass'), fail: count(list, 'fail'), na: count(list, 'na'), blocked: count(list, 'blocked'), empty: count(list, 'empty') });
  const byDomain = Object.fromEntries(Object.keys(CATALOG.domains).map(d => [d, row(all.filter(c => c.domain === d))]));
  const byAgent = Object.fromEntries(Object.keys(CATALOG.specialists).map(a => [a, row(all.filter(c => c.agent === a))]).filter(([, v]) => v.cells));
  const totals = row(all);
  writeJson(path.join(run, 'matrix', 'coverage.json'), { generated_at: new Date().toISOString(), totals, by_domain: byDomain, by_agent: byAgent, cells: all });
  const group = s => {
    const out = {};
    for (const c of all.filter(c => c.status === s)) (out[c.agent] ||= []).push(s === 'blocked' ? { id: c.id, unit: c.unit, check: c.check, reason: c.reason } : { id: c.id, unit: c.unit, check: c.check });
    return out;
  };
  writeJson(path.join(run, 'matrix', 'gaps.json'), { empty: group('empty'), blocked: group('blocked') });
  const pct = r => (r.cells ? Math.round(100 * (r.cells - r.empty) / r.cells) : 100);
  console.log(`${'domain'.padEnd(DOMAIN_WIDTH)}  cells   pass   fail     na blocked  empty  filled`);
  for (const [d, r] of [...Object.entries(byDomain), ['TOTAL', totals]])
    console.log(`${d.padEnd(DOMAIN_WIDTH)} ${[r.cells, r.pass, r.fail, r.na, r.blocked, r.empty].map(n => String(n).padStart(6)).join(' ')}  ${String(pct(r)).padStart(5)}%`);
  const added = all.filter(c => c.check === 'extra').length;
  if (added) console.log(`of which ${added} extra cell(s) added by specialists (X-…), on top of the ${all.length - added} cells of the matrix and wave 2`);
  if (unreadable.length) console.log(`unreadable reports (ignored): ${unreadable.join(', ')}`);
  console.log(`wrote ${path.join(run, 'matrix', 'coverage.json')} and gaps.json`);
  if (totals.empty) { console.log(`${totals.empty} empty cell(s) — see matrix/gaps.json`); process.exit(1); }
}

// ---------------------------------------------------------------- wave2

function wave2(opts) {
  const run = path.resolve(opts.run || fail('--run is required'));
  const cov = readJson(path.join(run, 'matrix', 'coverage.json'));
  const todo = cov.cells.filter(c => c.status === 'empty' || c.status === 'blocked');
  const byAgent = {};
  for (const c of todo) (byAgent[c.agent] ||= []).push({
    id: c.id, unit: c.unit, kind: c.kind, check: c.check, agent: c.agent, domain: c.domain, dims: c.dims, title: c.title,
    ...(c.status === 'blocked' ? { previous: { status: 'blocked', reason: c.reason, source: c.source } } : {}),
  });
  const dir = path.join(run, 'missions', 'wave2');
  for (const [agent, cells] of Object.entries(byAgent)) {
    const f = path.join(dir, `${agent}.json`);
    const existing = fs.existsSync(f) ? readJson(f).cells || [] : [];
    const ids = new Set(cells.map(c => c.id));
    const merged = [...cells, ...existing.filter(c => !ids.has(c.id))];
    writeJson(f, { agent, domain: CATALOG.specialists[agent]?.domain, wave: 2, cells: merged });
    console.log(`${f}  cells=${merged.length} (empty=${cells.filter(c => !c.previous).length} blocked=${cells.filter(c => c.previous).length})`);
  }
  if (!todo.length) console.log('nothing to retry: no empty or blocked cell');
}

// ---------------------------------------------------------------- status

// Subagents run in the background: a lead can end its turn while its
// specialists still work. Files are the only reliable completion signal.
function status(opts) {
  const run = path.resolve(opts.run || fail('--run is required'));
  const wave = Number(opts.wave || 1);
  const dir = path.join(run, 'missions', 'batches', `w${wave}`);
  const byDomain = new Map();
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort() : []) {
    const m = f.match(/^(.+)-b(\d+)\.json$/);
    if (!m) continue;
    const domain = CATALOG.specialists[m[1]]?.domain || '?';
    const report = path.join(run, 'reports', `${m[1]}-w${wave}-b${m[2]}.json`);
    if (!byDomain.has(domain)) byDomain.set(domain, { done: [], waiting: [] });
    byDomain.get(domain)[fs.existsSync(report) ? 'done' : 'waiting'].push(`${m[1]}-b${m[2]}`);
  }
  const pending = [];
  for (const domain of Object.keys(CATALOG.domains)) {
    const lead = path.join(run, 'leads', wave === 1 ? `${domain}.json` : `${domain}-w2.json`);
    const b = byDomain.get(domain);
    let state = !b ? 'not started' : b.waiting.length ? 'specialists running' : 'to consolidate';
    if (fs.existsSync(lead)) try { readJson(lead); state = 'consolidated'; } catch { state = 'lead file is not valid JSON'; }
    if (state !== 'consolidated' && (b || fs.existsSync(lead))) pending.push(domain);
    console.log(`${domain.padEnd(DOMAIN_WIDTH)} ${state.padEnd(20)} reports ${b ? b.done.length : 0}/${b ? b.done.length + b.waiting.length : 0}` +
      (b?.waiting.length ? `  missing: ${b.waiting.join(' ')}` : ''));
  }
  console.log(pending.length ? `waiting: ${pending.join(' ')}` : `wave ${wave}: every started domain is consolidated`);
}

// ---------------------------------------------------------------- main

const COMMANDS = { init, 'graph-check': graphCheck, matrix, batches, reports, coverage, wave2, status };
const opts = parseArgs(process.argv.slice(2));
const cmd = opts._.shift();
if (!COMMANDS[cmd]) {
  console.error('usage: crew.mjs <' + Object.keys(COMMANDS).join('|') + '> … (see the header of this file)');
  process.exit(1);
}
try {
  COMMANDS[cmd](opts);
} catch (e) {
  console.error(`[crew] ${cmd}: ${e.message}`);
  process.exit(1);
}
