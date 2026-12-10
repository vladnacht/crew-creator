import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'templates', 'scripts', 'github.mjs');
const FIX = path.join(ROOT, 'tests', 'fixtures');
const TMP = path.join(ROOT, 'tests', '.tmp', `github-${process.pid}`);
fs.rmSync(TMP, { recursive: true, force: true });

// a fake gh on PATH: answers pr view and pr diff, records the api call and its payload
const BIN = path.join(TMP, 'bin');
fs.mkdirSync(BIN, { recursive: true });
fs.writeFileSync(path.join(BIN, 'gh'), `#!/bin/sh
case "$1 $2" in
  "pr view") echo '{"number":7,"url":"https://github.com/acme/demo/pull/7","headRefOid":"abc123"}' ;;
  "pr diff") printf 'diff --git a/src/a.ts b/src/a.ts\\n--- a/src/a.ts\\n+++ b/src/a.ts\\n@@ -10,3 +%s,4 @@\\n' "\${GH_DIFF_START:-10}" ;;
  "auth status") exit 0 ;;
  "api "*) echo "$@" > "$GH_LOG"; echo '{"html_url":"https://github.com/acme/demo/pull/7#pullrequestreview-1"}' ;;
  *) echo "unexpected: $@" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
const catalog = { ...JSON.parse(fs.readFileSync(path.join(FIX, 'catalog.json'), 'utf8')), output: { format: 'md', dir: 'downloads', github: 'review' } };
const CATALOG = path.join(TMP, 'catalog.json');
fs.writeFileSync(CATALOG, JSON.stringify(catalog));

const fakeRun = name => {
  const project = path.join(TMP, name, 'project');
  const run = path.join(project, '.pr-review', 'runs', 'r1');
  fs.mkdirSync(path.join(run, 'matrix'), { recursive: true });
  fs.writeFileSync(path.join(run, 'run.json'), JSON.stringify({ run_id: 'r1', project }));
  fs.copyFileSync(path.join(FIX, 'coverage.json'), path.join(run, 'matrix', 'coverage.json'));
  fs.copyFileSync(path.join(FIX, 'consolidated.json'), path.join(run, 'consolidated.json'));
  return run;
};
const github = (run, args = [], extraEnv = {}) => {
  const log = path.join(path.dirname(run), 'gh.log');
  const env = { ...process.env, PATH: `${BIN}:${process.env.PATH}`, CREW_CATALOG: CATALOG, GH_LOG: log, ...extraEnv };
  const r = spawnSync(process.execPath, [SCRIPT, '--run', run, ...args], { encoding: 'utf8', env });
  return { code: r.status, out: r.stdout, err: r.stderr, api: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
};
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));

test('dry-run anchors the issue whose evidence is in the diff and keeps the other in the body', () => {
  const run = fakeRun('dry');
  const r = github(run, ['--dry-run']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^dry-run: 1 inline comment\(s\), 1 issue\(s\) in the body only, PR https:\/\/github.com\/acme\/demo\/pull\/7$/m);
  assert.equal(r.api, '', 'no api call on dry-run');
  const payload = readJson(path.join(run, 'github-review.payload.json'));
  assert.equal(payload.commit_id, 'abc123');
  assert.equal(payload.event, 'COMMENT');
  assert.deepEqual(payload.comments.map(c => [c.path, c.line, c.side]), [['src/a.ts', 12, 'RIGHT']]);
  assert.match(payload.comments[0].body, /^\*\*PR-001\*\* \[P0\] \(confirmed\) SQL built from &lt;user&gt; input/);
  assert.ok(payload.body.includes('PR-002') && payload.body.includes('Expected: no unused import'));
  assert.ok(payload.body.includes('| Domain | Cells |'));
  assert.ok(!readJson(path.join(run, 'github-review.json')).url);
});

test('a line outside the diff hunks goes to the body', () => {
  const r = github(fakeRun('outside'), ['--dry-run'], { GH_DIFF_START: '40' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /0 inline comment\(s\), 2 issue\(s\) in the body only/);
});

test('posting calls the reviews endpoint once and refuses a second post without --force', () => {
  const run = fakeRun('post');
  const r = github(run);
  assert.equal(r.code, 0, r.err);
  assert.match(r.api, /^api repos\/acme\/demo\/pulls\/7\/reviews --method POST --input .*github-review\.payload\.json$/m);
  assert.match(r.out, /^review: https:\/\/github.com\/acme\/demo\/pull\/7#pullrequestreview-1$/m);
  assert.equal(readJson(path.join(run, 'github-review.json')).url, 'https://github.com/acme/demo/pull/7#pullrequestreview-1');
  const again = github(run);
  assert.equal(again.code, 2);
  assert.match(again.err, /already posted/);
  assert.equal(github(run, ['--force', '--dry-run']).code, 0);
});

test('a crew without output.github refuses to post', () => {
  const plain = path.join(TMP, 'plain-catalog.json');
  fs.writeFileSync(plain, JSON.stringify({ ...catalog, output: { format: 'md', dir: 'downloads' } }));
  const r = github(fakeRun('plain'), ['--dry-run'], { CREW_CATALOG: plain });
  assert.equal(r.code, 2);
  assert.match(r.err, /does not publish to GitHub/);
});
