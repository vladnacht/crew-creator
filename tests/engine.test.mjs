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
