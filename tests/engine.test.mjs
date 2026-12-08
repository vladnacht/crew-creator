import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'templates', 'scripts', 'crew.mjs');
const CATALOG = path.join(ROOT, 'tests', 'fixtures', 'catalog.json');
const TMP = path.join(ROOT, 'tests', '.tmp');

const engine = (args, { cwd = ROOT, env = {} } = {}) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, CREW_CATALOG: CATALOG, ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const tmpDir = name => { const d = path.join(TMP, `engine-${name}-${process.pid}`); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); return d; };
const lines = out => out.split('\n').filter(Boolean);

const validGraph = () => ({
  project: 'demo', generated_at: '2026-12-08T00:00:00Z', context: 'two changed files',
  units: [
    { id: 'src-a', kind: 'source', title: 'src/a.ts', source: ['src/a.ts:1'], path: 'src/a.ts', lang: 'ts' },
    { id: 'test-a', kind: 'test', title: 'tests/a.test.ts', source: ['tests/a.test.ts:1-20'], path: 'tests/a.test.ts', lang: 'ts' },
  ],
  groups: [{ id: 'feature-a', title: 'Feature A', steps: ['src-a', 'test-a'] }],
  edges: [{ from: 'test-a', to: 'src-a' }],
});
const writeGraph = (dir, g) => { const f = path.join(dir, 'unit-graph.json'); fs.writeFileSync(f, JSON.stringify(g)); return f; };

test('init creates the run folders, run.json and the git exclusion', () => {
  const project = tmpDir('init');
  fs.mkdirSync(path.join(project, '.git', 'info'), { recursive: true });
  const r = engine(['init', project, '--run-id', 'r1']);
  assert.equal(r.code, 0, r.err);
  const run = path.join(project, '.pr-review', 'runs', 'r1');
  assert.deepEqual(lines(r.out), ['RUN_ID=r1', `RUN=${run}`]);
  for (const sub of ['matrix', 'missions/batches', 'missions/wave2', 'reports', 'leads', 'screens', 'scratch'])
    assert.ok(fs.statSync(path.join(run, sub)).isDirectory(), sub);
  const meta = JSON.parse(fs.readFileSync(path.join(run, 'run.json'), 'utf8'));
  assert.deepEqual(Object.keys(meta).sort(), ['created_at', 'crew', 'project', 'run_id']);
  assert.equal(meta.crew, 'pr-review');
  assert.equal(meta.run_id, 'r1');

  const again = engine(['init', project, '--run-id', 'r1']);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /^RUN_ID=r1-2$/m);
  const exclude = fs.readFileSync(path.join(project, '.git', 'info', 'exclude'), 'utf8');
  assert.equal(exclude, '.pr-review/\n');
});

test('init fails on a missing project', () => {
  const r = engine(['init', path.join(TMP, 'does-not-exist')]);
  assert.equal(r.code, 1);
  assert.match(r.err, /project not found/);
});

test('a missing catalog fails with a clear message', () => {
  const r = engine(['graph-check', 'x.json'], { env: { CREW_CATALOG: path.join(TMP, 'nope.json') } });
  assert.equal(r.code, 1);
  assert.match(r.err, /catalog not found: .*nope\.json/);
});

test('a valid graph passes', () => {
  const dir = tmpDir('valid');
  const r = engine(['graph-check', writeGraph(dir, validGraph())]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /^graph OK/);
});

test('an undeclared kind is a [5] issue', () => {
  const dir = tmpDir('kind');
  const g = validGraph(); g.units[0].kind = 'binary';
  const r = engine(['graph-check', writeGraph(dir, g)]);
  assert.equal(r.code, 1);
  assert.match(r.out, /^\[5\] src-a: kind "binary" not in source, test, config, migration, doc$/m);
});

test('a missing required field is a [5] issue', () => {
  const dir = tmpDir('required');
  const g = validGraph(); delete g.units[1].lang;
  const r = engine(['graph-check', writeGraph(dir, g)]);
  assert.equal(r.code, 1);
  assert.match(r.out, /^\[5\] test-a: missing "lang"$/m);
});

test('bad ids, empty source, unknown group steps and edges are [5] issues', () => {
  const dir = tmpDir('refs');
  const g = validGraph();
  g.units.push({ ...g.units[0] });
  g.units[1].source = [];
  g.groups.push({ id: 'src-a', title: 'Clash', steps: ['ghost'] }, { id: 'empty', title: 'Empty', steps: [] });
  g.edges.push({ from: 'src-a', to: 'nowhere' });
  const r = engine(['graph-check', writeGraph(dir, g)]);
  assert.equal(r.code, 1);
  for (const msg of ['src-a: duplicate id', 'test-a: "source" must be a non-empty list of strings',
    'src-a: group id collides with a unit id', 'src-a: step "ghost" does not exist', 'empty: group without steps',
    'edge src-a → nowhere: "to" does not exist'])
    assert.ok(r.out.includes(`[5] ${msg}\n`), `${msg}\n---\n${r.out}`);
});

test('discovery: blank lines and trailing spaces are ignored, only uncovered lines are [6]', () => {
  const dir = tmpDir('discovery');
  const graph = writeGraph(dir, validGraph());
  const disc = path.join(dir, 'discovery.txt');
  fs.writeFileSync(disc, 'src/a.ts\n\n   \nsrc/zzz.ts  \n');
  const r = engine(['graph-check', graph, '--discovery', disc]);
  assert.equal(r.code, 1);
  assert.deepEqual(lines(r.out).filter(l => l.startsWith('[')),
    ['[6] src/zzz.ts is not the source of any unit (add it, or list it in discovery-skipped.txt with a reason)']);

  fs.writeFileSync(path.join(dir, 'discovery-skipped.txt'), 'src/zzz.ts\tgenerated file\n');
  const ok = engine(['graph-check', graph, '--discovery', disc]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /^graph OK/);
});

test('discovery: a directory prefix, a path field or out_of_scope covers a line; a short skip reason does not', () => {
  const dir = tmpDir('cover');
  const g = validGraph();
  g.units[0].source = ['src/lib/a.ts:3'];
  g.units[1].source = ['npm test'];
  g.out_of_scope = [{ item: 'vendor/x.js', reason: 'third-party code' }];
  const graph = writeGraph(dir, g);
  const disc = path.join(dir, 'discovery.txt');
  fs.writeFileSync(disc, 'src/lib\ntests/a.test.ts\nvendor/x.js\nsrc/li\nREADME.md\n');
  fs.writeFileSync(path.join(dir, 'discovery-skipped.txt'), 'README.md\tdoc\n');
  const r = engine(['graph-check', graph, '--discovery', disc]);
  assert.equal(r.code, 1);
  assert.deepEqual(lines(r.out).filter(l => l.startsWith('[')).map(l => l.split(' ')[1]), ['src/li', 'README.md']);
});

test('discovery: ./-prefixed lines, skips and out_of_scope items match unit sources without the prefix', () => {
  const dir = tmpDir('dot');
  const g = validGraph();
  g.out_of_scope = [{ item: './vendor/x.js', reason: 'third-party code' }];
  const graph = writeGraph(dir, g);
  const disc = path.join(dir, 'discovery.txt');
  fs.writeFileSync(disc, './src/a.ts\n./tests/a.test.ts\nvendor/x.js\n./gen/out.js\n./orphan.ts\n');
  fs.writeFileSync(path.join(dir, 'discovery-skipped.txt'), 'gen/out.js\tgenerated file\n');
  const r = engine(['graph-check', graph, '--discovery', disc]);
  assert.equal(r.code, 1);
  assert.deepEqual(lines(r.out).filter(l => l.startsWith('[')),
    ['[6] orphan.ts is not the source of any unit (add it, or list it in discovery-skipped.txt with a reason)']);
});

// ---------------------------------------------------------------- matrix and batches

// 2 units (src-a critical with callers, test-a plain) and 1 group
const matrixGraph = () => ({
  project: 'demo', generated_at: '2026-12-08T00:00:00Z', context: 'two changed files',
  units: [
    { id: 'src-a', kind: 'source', title: 'src/a.ts', source: ['src/a.ts:1'], path: 'src/a.ts', lang: 'ts', critical: true, callers: ['test-a'] },
    { id: 'test-a', kind: 'test', title: 'tests/a.test.ts', source: ['tests/a.test.ts:1-20'], path: 'tests/a.test.ts', lang: 'ts' },
  ],
  groups: [{ id: 'concern-1', title: 'Feature A', steps: ['src-a', 'test-a'] }],
});
// a modified copy of the fixture catalog, written under tests/.tmp, for CREW_CATALOG
const catalogWith = (dir, mutate) => {
  const c = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
  mutate(c);
  const f = path.join(dir, 'catalog.json');
  fs.writeFileSync(f, JSON.stringify(c));
  return f;
};
const runMatrix = (dir, g, depth, env) => {
  const run = path.join(dir, 'run');
  const r = engine(['matrix', writeGraph(dir, g), '--run', run, '--depth', depth], { env });
  const cellsFile = path.join(run, 'matrix', 'cells.json');
  return { ...r, run, matrix: fs.existsSync(cellsFile) ? JSON.parse(fs.readFileSync(cellsFile, 'utf8')) : null };
};
const idsOf = m => m.cells.map(c => c.id).sort();

test('matrix standard: hand-computed cell count, per-lang cells, group cells and missions', () => {
  const dir = tmpDir('matrix-standard');
  const r = runMatrix(dir, matrixGraph(), 'standard');
  assert.equal(r.code, 0, r.out + r.err);
  // standard keeps checks of depth quick or standard (not tst.quality.flaky, mnt.naming, mnt.dead-code):
  //   src-a  (source, critical, callers, lang=ts): cor.compiles, cor.logic.edges, cor.logic.errors, cor.data.contract,
  //          sec.secrets, sec.authz, sec.leaks, sec.input.validation, sec.input.injection, tst.coverage.new, mnt.readability = 11
  //   test-a (test, lang=ts): cor.compiles, sec.secrets, tst.coverage.run, tst.quality.assert = 4
  //   concern-1 (group): cor.group.coherent, tst.group.plan = 2
  //   total 11 + 4 + 2 = 17 (one value per lang dimension, so no multiplication)
  assert.equal(r.matrix.cells.length, 17);
  assert.equal(r.matrix.depth, 'standard');
  assert.ok(r.matrix.generated_at);
  const byId = Object.fromEntries(r.matrix.cells.map(c => [c.id, c]));
  assert.deepEqual(byId['src-a::cor.compiles::lang=ts'], {
    id: 'src-a::cor.compiles::lang=ts', unit: 'src-a', kind: 'source', check: 'cor.compiles', agent: 'pr-review-cor-logic',
    domain: 'correctness', dims: { lang: 'ts' }, title: 'The file builds or type-checks with the project command and the output shows no error' });
  assert.equal(byId['concern-1::cor.group.coherent'].kind, 'group');
  assert.deepEqual(byId['concern-1::cor.group.coherent'].dims, {});
  assert.ok(byId['src-a::cor.data.contract'], 'when: callers holds on a non-empty field');
  assert.ok(!byId['test-a::sec.authz'] && !byId['src-a::mnt.naming'], 'kind and depth filters');

  const logic = JSON.parse(fs.readFileSync(path.join(r.run, 'missions', 'pr-review-cor-logic.json'), 'utf8'));
  assert.deepEqual({ ...logic, cells: logic.cells.length }, { agent: 'pr-review-cor-logic', domain: 'correctness', wave: 1, cells: 5 });
  // mnt-deps has no cell here: no mission file, and a stale one from an earlier run is removed
  const stale = path.join(r.run, 'missions', 'pr-review-mnt-deps.json');
  fs.writeFileSync(stale, '{}');
  assert.equal(runMatrix(dir, matrixGraph(), 'standard').code, 0);
  assert.ok(!fs.existsSync(stale));

  const out = lines(r.out);
  assert.match(out.find(l => l.startsWith('Correctness')), /^Correctness\s+6\s+pr-review-cor-logic=5 pr-review-cor-data=1$/);
  assert.match(out.at(-1), /^total 17 cells · wrote .*cells\.json/);
});

test('matrix: an empty field dimension uses its default, or yields no cell without one', () => {
  const dir = tmpDir('matrix-default');
  const g = matrixGraph(); delete g.units[1].lang;
  // lang is a required field in the fixture: drop it so the graph passes the schema check
  const env = { CREW_CATALOG: catalogWith(dir, c => { c.unit.required = ['path']; }) };
  const r = runMatrix(dir, g, 'standard', env);
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(idsOf(r.matrix).includes('test-a::cor.compiles::lang=unknown'));

  const noDefault = { CREW_CATALOG: catalogWith(dir, c => { c.unit.required = ['path']; delete c.dimensions.lang.default; }) };
  const r2 = runMatrix(dir, g, 'standard', noDefault);
  assert.equal(r2.code, 0, r2.out + r2.err);
  assert.equal(r2.err, '');
  const testA = idsOf(r2.matrix).filter(id => id.startsWith('test-a::'));
  // the two per-lang checks of test-a disappear; its other checks stay
  assert.deepEqual(testA, ['test-a::sec.secrets', 'test-a::tst.coverage.run']);
});

test('matrix quick: only critical units get the full set, the others only the baseline', () => {
  const dir = tmpDir('matrix-quick');
  const r = runMatrix(dir, matrixGraph(), 'quick');
  assert.equal(r.code, 0, r.out + r.err);
  // quick-depth checks: cor.compiles, sec.secrets, sec.authz; the non-critical group gets nothing
  assert.deepEqual(idsOf(r.matrix), ['src-a::cor.compiles::lang=ts', 'src-a::sec.authz', 'src-a::sec.secrets',
    'test-a::cor.compiles::lang=ts', 'test-a::sec.secrets']);

  // with a smaller baseline, test-a drops cor.compiles, unless it is a step of a critical group
  const env = { CREW_CATALOG: catalogWith(dir, c => { c.depths.quick.baseline = ['sec.secrets']; }) };
  assert.deepEqual(idsOf(runMatrix(dir, matrixGraph(), 'quick', env).matrix).filter(id => id.startsWith('test-a::')), ['test-a::sec.secrets']);
  const g = matrixGraph(); g.groups[0].critical = true;
  assert.deepEqual(idsOf(runMatrix(dir, g, 'quick', env).matrix).filter(id => id.startsWith('test-a::')),
    ['test-a::cor.compiles::lang=ts', 'test-a::sec.secrets']);
});

test('matrix quick: a baseline check of a deeper depth still gives cells', () => {
  const dir = tmpDir('matrix-baseline-deep');
  const env = { CREW_CATALOG: catalogWith(dir, c => { c.depths.quick.baseline = ['cor.logic.errors']; }) };
  const g = matrixGraph();
  g.units.push({ id: 'src-b', kind: 'source', title: 'src/b.ts', source: ['src/b.ts:1'], path: 'src/b.ts', lang: 'ts' });
  const r = runMatrix(dir, g, 'quick', env);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(idsOf(r.matrix).filter(id => id.includes('::cor.logic.errors')), ['src-a::cor.logic.errors', 'src-b::cor.logic.errors']);
});

test('matrix: depth extra and fixed dimensions filtered by depth and by the check', () => {
  const dir = tmpDir('matrix-fixed');
  const env = { CREW_CATALOG: catalogWith(dir, c => {
    c.depths.standard.extra = ['mnt.naming'];
    c.dimensions.platform = { from: 'fixed', values: { ios: {}, android: {} }, by_depth: { quick: ['ios'], standard: ['ios', 'android'] } };
    const check = id => c.checks.find(k => k.id === id);
    check('mnt.readability').per = ['platform'];
    Object.assign(check('cor.logic.edges'), { per: ['platform', 'lang'], platform: ['android'] });
  }) };
  const ids = idsOf(runMatrix(dir, matrixGraph(), 'standard', env).matrix);
  assert.ok(ids.includes('src-a::mnt.naming') && ids.includes('test-a::mnt.naming'), 'extra activates a deeper check');
  assert.deepEqual(ids.filter(id => id.includes('::mnt.readability')), ['src-a::mnt.readability::platform=android', 'src-a::mnt.readability::platform=ios']);
  // ids list dims in the catalog's dimensions order (lang, platform), whatever the check's per order
  assert.deepEqual(ids.filter(id => id.includes('::cor.logic.edges')), ['src-a::cor.logic.edges::lang=ts::platform=android']);
  const quick = idsOf(runMatrix(dir, matrixGraph(), 'quick', env).matrix);
  assert.ok(!quick.some(id => id.includes('platform=android')));
  // exhaustive is absent from by_depth: every value applies
  const exhaustive = idsOf(runMatrix(dir, matrixGraph(), 'exhaustive', env).matrix);
  assert.deepEqual(exhaustive.filter(id => id.includes('::mnt.readability')), ['src-a::mnt.readability::platform=android', 'src-a::mnt.readability::platform=ios']);
  // values given as a list, without by_depth
  const listEnv = { CREW_CATALOG: catalogWith(dir, c => {
    c.dimensions.platform = { from: 'fixed', values: ['ios', 'android'] };
    c.checks.find(k => k.id === 'mnt.readability').per = ['platform'];
  }) };
  assert.deepEqual(idsOf(runMatrix(dir, matrixGraph(), 'standard', listEnv).matrix).filter(id => id.includes('::mnt.readability')),
    ['src-a::mnt.readability::platform=android', 'src-a::mnt.readability::platform=ios']);
});

test('batches: small max-cells gives several batches and never splits a unit', () => {
  const dir = tmpDir('batches');
  const r = runMatrix(dir, matrixGraph(), 'standard');
  assert.equal(r.code, 0, r.err);
  writeGraph(r.run, matrixGraph());
  const outDir = path.join(r.run, 'missions', 'batches', 'w1');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'pr-review-cor-logic-b9.json'), '{}');

  const b = engine(['batches', '--run', r.run, '--domain', 'correctness', '--wave', '1', '--max-cells', '2']);
  assert.equal(b.code, 0, b.out + b.err);
  assert.deepEqual(fs.readdirSync(outDir).sort(), ['pr-review-cor-data-b1.json', 'pr-review-cor-logic-b1.json', 'pr-review-cor-logic-b2.json']);
  assert.deepEqual(lines(b.out).map(l => l.replace(`${outDir}/`, '')),
    ['pr-review-cor-logic-b1.json  cells=3 units=1', 'pr-review-cor-logic-b2.json  cells=2 units=2', 'pr-review-cor-data-b1.json  cells=1 units=1']);

  const read = f => JSON.parse(fs.readFileSync(path.join(outDir, f), 'utf8'));
  const [b1, b2] = [read('pr-review-cor-logic-b1.json'), read('pr-review-cor-logic-b2.json')];
  const unitsOfCells = x => new Set(x.cells.map(c => c.unit));
  for (const u of unitsOfCells(b1)) assert.ok(!unitsOfCells(b2).has(u), `${u} split over two batches`);
  assert.deepEqual({ ...b2, cells: undefined, units: undefined }, { agent: 'pr-review-cor-logic', domain: 'correctness', wave: 1, batch: 'b2',
    notes: '', checks: { 'cor.compiles': 'The file builds or type-checks with the project command and the output shows no error',
      'cor.group.coherent': 'The files of the concern work together end to end: producers and consumers agree on names and shapes' },
    cells: undefined, units: undefined });
  // the group comes with its steps
  assert.deepEqual(b2.units.map(u => `${u.id}:${u.kind}`), ['test-a:test', 'concern-1:group', 'src-a:source']);

  const none = engine(['batches', '--run', r.run, '--domain', 'correctness', '--wave', '2']);
  assert.equal(none.code, 0, none.err);
  assert.deepEqual(lines(none.out), ['no cell for domain correctness in wave 2']);
});

// ---------------------------------------------------------------- reports, coverage, wave2, status

// a real run: init + graph + matrix standard + batches correctness, in a project with a 3-line src/a.ts
const reportRun = name => {
  const project = tmpDir(name);
  fs.mkdirSync(path.join(project, 'src'));
  fs.writeFileSync(path.join(project, 'src', 'a.ts'), 'export const a = 1;\nexport const b = 2;\n');
  const i = engine(['init', project, '--run-id', 'r1']);
  assert.equal(i.code, 0, i.err);
  const run = path.join(project, '.pr-review', 'runs', 'r1');
  const m = engine(['matrix', writeGraph(run, matrixGraph()), '--run', run, '--depth', 'standard']);
  assert.equal(m.code, 0, m.err);
  const b = engine(['batches', '--run', run, '--domain', 'correctness', '--wave', '1']);
  assert.equal(b.code, 0, b.err);
  const read = f => JSON.parse(fs.readFileSync(path.join(run, f), 'utf8'));
  const batch = agent => read(`missions/batches/w1/${agent}-b1.json`);
  const write = (agent, report, raw) => {
    const f = path.join(run, 'reports', `${agent}-w1-b1.json`);
    fs.writeFileSync(f, raw ?? JSON.stringify({ agent, batch: 'b1', findings: [], ...report }));
    return f;
  };
  return { project, run, read, batch, write };
};
const PROOF = [{ kind: 'code', ref: 'src/a.ts:1' }, { kind: 'command', ref: 'npx tsc --noEmit', excerpt: 'Found 0 errors.' }];
const passAll = cells => cells.map(c => ({ id: c.id, status: 'pass', evidence: PROOF }));
const LOGIC = 'pr-review-cor-logic';
const DATA = 'pr-review-cor-data';

test('reports: a complete valid report passes', () => {
  const t = reportRun('rep-ok');
  const f = t.write(LOGIC, { cells: passAll(t.batch(LOGIC).cells) });
  const r = engine(['reports', '--project', t.project, f]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(lines(r.out), [`✓ ${LOGIC}-w1-b1.json agent=${LOGIC} cells=5/5 pass=5 fail=0 na=0 blocked=0 extra=0 findings=0 P0=0 P1=0 P2=0 P3=0`]);
});

test('reports: a missing cell and a cell not in the batch are invalid', () => {
  const t = reportRun('rep-missing');
  const cells = passAll(t.batch(LOGIC).cells);
  const dropped = cells.pop();
  cells.push({ id: 'src-a::cor.logic.edgez::lang=ts', status: 'na', reason: 'typo in the cell id on purpose' });
  const r = engine(['reports', '--project', t.project, t.write(LOGIC, { cells })]);
  assert.equal(r.code, 1);
  assert.match(r.out, /^✗ /);
  assert.ok(r.out.includes(`    invalid: missing cell ${dropped.id}\n`), r.out);
  assert.match(r.out, /invalid: cell src-a::cor\.logic\.edgez::lang=ts is not in the batch/);
});

test('reports: a pass on a check with proof needs evidence of a proof kind', () => {
  const t = reportRun('rep-proof');
  const cells = passAll(t.batch(LOGIC).cells);
  const compiles = cells.find(c => c.id === 'src-a::cor.compiles::lang=ts');
  compiles.evidence = 'read the code';
  // a check without proof still accepts free text
  cells.find(c => c.id === 'src-a::cor.logic.errors').evidence = 'read src/a.ts, no error path';
  const f = t.write(LOGIC, { cells });
  const r = engine(['reports', '--project', t.project, f]);
  assert.equal(r.code, 1);
  assert.match(r.out, /^✗ /);
  assert.deepEqual(lines(r.out).slice(1), ['    invalid: src-a::cor.compiles::lang=ts: proof requires evidence of kind command']);

  // command evidence without its output, and a kind outside evidence_kinds
  compiles.evidence = { kind: 'command', ref: 'npx tsc --noEmit' };
  cells.find(c => c.id === 'src-a::cor.logic.edges::lang=ts').evidence = [{ kind: 'code', ref: 'src/a.ts:1' }, { kind: 'console', ref: 'x' }];
  const r2 = engine(['reports', '--project', t.project, t.write(LOGIC, { cells })]);
  assert.equal(r2.code, 1);
  assert.deepEqual(lines(r2.out).slice(1), [
    '    invalid: src-a::cor.compiles::lang=ts: command evidence needs a non-empty "excerpt" (its output)',
    '    invalid: src-a::cor.logic.edges::lang=ts: evidence kind "console" not in code, command, snapshot']);
});

test('reports: a code ref beyond the end of the file is dangling evidence', () => {
  const t = reportRun('rep-dangling');
  const cells = passAll(t.batch(LOGIC).cells);
  cells.find(c => c.id === 'src-a::cor.logic.edges::lang=ts').evidence = { kind: 'code', ref: 'src/a.ts:999' };
  const r = engine(['reports', '--project', t.project, t.write(LOGIC, { cells })]);
  // dangling evidence is reported for the lead to fix, it does not make the report invalid (qa.mjs semantics)
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(lines(r.out).slice(1), ['    dangling evidence: src-a::cor.logic.edges::lang=ts: line 999 beyond end of src/a.ts (3 lines)']);
});

test('reports: a fail needs a finding of the report; findings and observations are checked', () => {
  const t = reportRun('rep-fail');
  const cells = passAll(t.batch(LOGIC).cells);
  cells[0] = { id: cells[0].id, status: 'fail', finding: 'LOG-001' };
  const finding = { id: 'LOG-001', title: 'Off by one', severity: 'P2', confidence: 'high', category: 'boundary', units: ['src-a'],
    expected: 'a = 0', actual: 'a = 1', repro: ['read src/a.ts'], evidence: [{ kind: 'code', ref: 'src/a.ts:1-2' }] };
  const ok = engine(['reports', '--project', t.project, t.write(LOGIC, { cells, findings: [finding], observations: [{ for: DATA, note: 'see the contract' }] })]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /^✓ .* pass=4 fail=1 .* findings=1 P0=0 P1=0 P2=1 P3=0$/m);

  const r = engine(['reports', '--project', t.project, t.write(LOGIC, { cells,
    findings: [{ ...finding, id: 'LOG-002', severity: 'P9', category: '' }], observations: [{ for: 'cor-data', note: 'x' }] })]);
  assert.equal(r.code, 1);
  assert.match(r.out, /^✗ /);
  for (const msg of [`${cells[0].id}: fail must point to a finding of this report (got "LOG-001")`, 'LOG-002: missing "category"',
    'LOG-002: severity "P9" not in P0,P1,P2,P3', 'observation for "cor-data": not a pr-review specialist'])
    assert.ok(r.out.includes(`    invalid: ${msg}`), `${msg}\n---\n${r.out}`);
});

test('reports: invalid JSON is reported and exits 1', () => {
  const t = reportRun('rep-json');
  const r = engine(['reports', '--project', t.project, t.write(LOGIC, null, '{')]);
  assert.equal(r.code, 1);
  assert.match(r.out, /^✗ .*pr-review-cor-logic-w1-b1\.json: invalid JSON/);
});

test('coverage: empty cells exit 1 and land in gaps.json; complete reports exit 0; extra cells are added', () => {
  const t = reportRun('coverage');
  t.write(LOGIC, { cells: passAll(t.batch(LOGIC).cells) });
  const partial = engine(['coverage', '--run', t.run]);
  assert.equal(partial.code, 1, partial.err);
  assert.match(partial.out, /^12 empty cell\(s\) — see matrix\/gaps\.json$/m);
  const gaps = t.read('matrix/gaps.json');
  assert.deepEqual(Object.keys(gaps.empty).sort(), Object.keys(t.read('matrix/coverage.json').by_agent).filter(a => a !== LOGIC).sort());
  assert.deepEqual(gaps.empty[DATA], [{ id: 'src-a::cor.data.contract', unit: 'src-a', check: 'cor.data.contract' }]);

  // every agent reports on its whole mission; one adds an extra cell
  for (const f of fs.readdirSync(path.join(t.run, 'missions')).filter(f => f.endsWith('.json'))) {
    const agent = f.replace(/\.json$/, '');
    const extra = agent === LOGIC ? [{ id: 'X-a-overflow', unit: 'src-a', title: 'Large inputs', status: 'pass', evidence: PROOF }] : [];
    t.write(agent, { cells: passAll(t.read(`missions/${f}`).cells), extra_cells: extra });
  }
  const full = engine(['coverage', '--run', t.run]);
  assert.equal(full.code, 0, full.out + full.err);
  const cov = t.read('matrix/coverage.json');
  assert.deepEqual(Object.keys(cov), ['generated_at', 'totals', 'by_domain', 'by_agent', 'cells']);
  assert.deepEqual(cov.totals, { cells: 18, pass: 18, fail: 0, na: 0, blocked: 0, empty: 0 });
  assert.deepEqual(cov.cells.find(c => c.id === 'X-a-overflow').check, 'extra');
  assert.match(full.out, /^of which 1 extra cell\(s\) added by specialists/m);
  assert.match(full.out, /^TOTAL\s+18\s+18\s+0\s+0\s+0\s+0\s+100%$/m);
});

test('wave2: empty and blocked cells go to missions/wave2 with previous on the blocked ones', () => {
  const t = reportRun('wave2');
  const cells = passAll(t.batch(LOGIC).cells);
  cells[0] = { id: cells[0].id, status: 'blocked', reason: 'the build needs a private registry token' };
  t.write(LOGIC, { cells });
  assert.equal(engine(['coverage', '--run', t.run]).code, 1);
  const stale = { id: 'X-old', unit: 'src-a', check: 'extra', agent: LOGIC };
  fs.writeFileSync(path.join(t.run, 'missions', 'wave2', `${LOGIC}.json`), JSON.stringify({ cells: [stale] }));
  const r = engine(['wave2', '--run', t.run]);
  assert.equal(r.code, 0, r.err);
  const logic = t.read(`missions/wave2/${LOGIC}.json`);
  assert.equal(logic.wave, 2);
  assert.deepEqual(logic.cells.map(c => c.id), [cells[0].id, 'X-old']);
  assert.deepEqual(logic.cells[0].previous, { status: 'blocked', reason: 'the build needs a private registry token', source: `${LOGIC}-w1-b1.json` });
  assert.equal(logic.cells[0].unit, 'src-a');
  assert.deepEqual(t.read(`missions/wave2/${DATA}.json`).cells.map(c => [c.id, c.previous]), [['src-a::cor.data.contract', undefined]]);
  assert.match(r.out, new RegExp(`${LOGIC}\\.json  cells=2 \\(empty=0 blocked=1\\)`));
});

test('status: specialists running, to consolidate, consolidated, invalid lead file', () => {
  const t = reportRun('status');
  const status = () => { const r = engine(['status', '--run', t.run, '--wave', '1']); assert.equal(r.code, 0, r.err); return lines(r.out); };
  let out = status();
  assert.match(out[0], /^correctness\s+specialists running\s+reports 0\/2  missing: pr-review-cor-data-b1 pr-review-cor-logic-b1$/);
  assert.deepEqual(out.slice(1, 4).map(l => l.replace(/\s+/g, ' ')), ['security not started reports 0/0', 'tests not started reports 0/0', 'maintainability not started reports 0/0']);
  assert.equal(out.at(-1), 'waiting: correctness');

  t.write(LOGIC, { cells: passAll(t.batch(LOGIC).cells) });
  t.write(DATA, { cells: passAll(t.batch(DATA).cells) });
  assert.match(status()[0], /^correctness\s+to consolidate\s+reports 2\/2$/);

  const lead = path.join(t.run, 'leads', 'correctness.json');
  fs.writeFileSync(lead, '{}');
  out = status();
  assert.match(out[0], /^correctness\s+consolidated\s+reports 2\/2$/);
  assert.equal(out.at(-1), 'wave 1: every started domain is consolidated');

  fs.writeFileSync(lead, '{');
  out = status();
  assert.match(out[0], /^correctness\s+lead file is not valid JSON/);
  assert.equal(out.at(-1), 'waiting: correctness');
});
