#!/usr/bin/env node
// crew core CLI: the deterministic half of the crew. Everything that decides
// *what* must be reviewed (inventory completeness, the coverage matrix and
// batches, and later report validation and coverage merge) lives here, so the
// agents cannot silently skip a case. The crew is described by its catalog,
// references/checks.json next to this script (or $CREW_CATALOG).
//
//   node crew.mjs init <project> [--run-id ID]
//   node crew.mjs graph-check <unit-graph.json> [--discovery FILE]
//   node crew.mjs matrix <unit-graph.json> --run RUN --depth <depth>
//   node crew.mjs batches --run RUN --domain D --wave 1|2 [--max-cells 60]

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
    if (DEPTH_ORDER.indexOf(check.depth) > DEPTH_ORDER.indexOf(depth) && !extra.has(check.id)) continue;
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

// ---------------------------------------------------------------- main

const COMMANDS = { init, 'graph-check': graphCheck, matrix, batches };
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
