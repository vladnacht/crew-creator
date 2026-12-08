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
