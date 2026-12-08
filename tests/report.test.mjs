import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = path.join(ROOT, 'templates', 'scripts');
const FIX = path.join(ROOT, 'tests', 'fixtures');
const env = { ...process.env, CREW_CATALOG: path.join(FIX, 'catalog.json') };
const run = (script, args) => { const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env }); return { code: r.status, out: r.stdout, err: r.stderr }; };

const fakeRun = (withConsolidated = true) => {
  const dir = path.join(ROOT, 'tests', '.tmp', `report-${process.pid}-${withConsolidated}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'matrix'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ run_id: 'r1', project: '/work/demo' }));
  fs.copyFileSync(path.join(FIX, 'coverage.json'), path.join(dir, 'matrix', 'coverage.json'));
  if (withConsolidated) fs.copyFileSync(path.join(FIX, 'consolidated.json'), path.join(dir, 'consolidated.json'));
  return dir;
};

test('report --no-pdf writes report.md and report.html', () => {
  const dir = fakeRun();
  const r = run('report.mjs', ['--run', dir, '--no-pdf']);
  assert.equal(r.code, 0, r.err);
  const md = fs.readFileSync(path.join(dir, 'report.md'), 'utf8');
  const html = fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
  assert.match(md, /^# pr-review report — demo — r1/);
  assert.ok(md.includes('PR-001') && md.includes('PR-002'));
  assert.ok(md.includes('| Domain | Cells | Pass | Fail | NA | Blocked | Empty | Filled |'));
  assert.ok(md.includes('Migrations') && md.includes('No input validation anywhere'));
  assert.equal((html.match(/<h2 id="PR-/g) || []).length, 2);
  assert.ok(html.includes('SQL built from &lt;user&gt; input'));
});

test('report run through a symlinked scripts folder still writes report.md', () => {
  const dir = fakeRun();
  const link = path.join(dir, 'linked-scripts');
  fs.symlinkSync(SCRIPTS, link, 'dir');
  const r = spawnSync(process.execPath, [path.join(link, 'report.mjs'), '--run', dir, '--no-pdf'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'report.md')));
});

test('report without consolidated.json exits 2', () => {
  const r = run('report.mjs', ['--run', fakeRun(false), '--no-pdf']);
  assert.equal(r.code, 2);
  assert.match(r.err, /consolidated\.json/);
});

test('doctor --no-install exits 0 and prints CREW_HOME', () => {
  const r = run('doctor.mjs', ['--no-install']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /CREW_HOME=/);
});
