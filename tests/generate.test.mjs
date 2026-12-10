import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSpec } from '../scripts/lib/spec.mjs';
import { buildCatalog } from '../scripts/lib/catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GENERATE = path.join(ROOT, 'scripts', 'generate.mjs');
const EXAMPLE = path.join(ROOT, 'examples', 'pr-review', 'crew.json');
const TMP = path.join(ROOT, 'tests', '.tmp');

const tmpDir = name => { const d = path.join(TMP, `generate-${name}-${process.pid}`); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); return d; };
const generate = (spec, out) => {
  const r = spawnSync(process.execPath, [GENERATE, spec, '--out', out], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const walk = dir => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');

// one generation of the example, shared by the read-only tests below
const OUT = tmpDir('example');
const RUN = generate(EXAMPLE, OUT);
const SPECIALISTS = ['cor-logic', 'cor-data', 'sec-vuln', 'sec-input', 'tst-coverage', 'tst-quality', 'mnt-readability', 'mnt-deps'].map(s => `pr-review-${s}`);
const DOMAINS = ['correctness', 'security', 'tests', 'maintainability'];
const KINDS = ['source', 'test', 'config', 'migration', 'doc'];
const selftest = dir => spawnSync(process.execPath, [path.join(dir, 'tests', 'selftest.mjs')], { encoding: 'utf8' });

test('generate writes every file and prints them with a summary line', () => {
  assert.equal(RUN.code, 0, RUN.err);
  const printed = RUN.out.trim().split('\n');
  const last = printed.pop();
  assert.equal(last, `generated pr-review in ${OUT}: ${printed.length} files`);
  assert.deepEqual(new Set(printed), new Set(walk(OUT)));
  const expected = [
    'agents/pr-review.md', 'agents/pr-review-mapper.md', 'agents/pr-review-gap-hunter.md', 'agents/pr-review-controller.md',
    ...DOMAINS.map(d => `agents/pr-review-lead-${d}.md`), ...SPECIALISTS.map(s => `agents/${s}.md`),
    ...['checks.json', 'unit-graph.md', 'lead-protocol.md', 'specialist-protocol.md', 'report-contract.md', 'run-layout.md', 'guardrails.md'].map(f => `references/${f}`),
    'scripts/crew.mjs', 'scripts/report.mjs', 'scripts/github.mjs', 'scripts/lib/browser.mjs', 'scripts/doctor.mjs',
    'SKILL.md', 'README.md', 'LICENSE', 'package.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', 'crew.json', '.gitignore',
    'tests/selftest.mjs', 'tests/fixture/unit-graph.json', 'tests/fixture/discovery.txt',
    ...KINDS.map(k => `tests/fixture/project/${k}-sample.txt`),
  ];
  for (const f of expected) assert.ok(fs.existsSync(path.join(OUT, f)), f);
  assert.equal(fs.readdirSync(path.join(OUT, 'agents')).length, 4 + DOMAINS.length + SPECIALISTS.length);
});

test('the engine is copied verbatim and crew.json is kept for regeneration', () => {
  for (const f of ['crew.mjs', 'report.mjs', 'github.mjs', 'doctor.mjs', 'lib/browser.mjs'])
    assert.equal(read(OUT, `scripts/${f}`), read(ROOT, `templates/scripts/${f}`), f);
  assert.equal(read(OUT, 'crew.json'), read(ROOT, 'examples/pr-review/crew.json'));
});

test('references/checks.json lists the full specialist names', () => {
  const cat = JSON.parse(read(OUT, 'references/checks.json'));
  assert.deepEqual(Object.keys(cat.specialists), SPECIALISTS);
  assert.equal(cat.domains.security.lead, 'pr-review-lead-security');
});

test('buildCatalog matches the engine fixture, plus title and output', () => {
  const spec = loadSpec(EXAMPLE);
  const { title, output, ...rest } = buildCatalog(spec);
  assert.deepEqual(rest, JSON.parse(read(ROOT, 'tests/fixtures/catalog.json')));
  assert.equal(title, 'PR Review Crew');
  assert.deepEqual(output, { format: 'md', dir: 'downloads', github: 'review' });
});

test('buildCatalog fills by_depth of a fixed dimension', () => {
  const spec = JSON.parse(read(ROOT, 'examples/pr-review/crew.json'));
  spec.dimensions.os = { from: 'fixed', values: ['linux', 'mac'] };
  const f = path.join(tmpDir('fixed'), 'crew.json');
  fs.writeFileSync(f, JSON.stringify(spec));
  assert.deepEqual(buildCatalog(loadSpec(f)).dimensions.os.by_depth,
    { quick: ['linux', 'mac'], standard: ['linux', 'mac'], exhaustive: ['linux', 'mac'] });
});

test('every agent has a frontmatter name equal to its file and the right tools and model', () => {
  for (const f of fs.readdirSync(path.join(OUT, 'agents')))
    assert.match(read(OUT, `agents/${f}`), new RegExp(`^---\\nname: ${f.replace(/\.md$/, '')}\\n`), f);
  const orch = read(OUT, 'agents/pr-review.md');
  assert.match(orch, /^model: inherit$/m);
  assert.match(orch, /^tools: .*Agent, SendMessage/m);
  const spec = read(OUT, 'agents/pr-review-sec-vuln.md');
  assert.match(spec, /^disallowedTools: Agent$/m);
  assert.match(spec, /^model: sonnet$/m);
  assert.match(read(OUT, 'agents/pr-review-lead-tests.md'), /^tools: Agent, Bash/m);
  assert.match(read(OUT, 'agents/pr-review-controller.md'), /^model: inherit$/m);
  assert.match(read(OUT, 'agents/pr-review-mapper.md'), /^model: sonnet$/m);
});

test('no generated file keeps a template tag or a qa-reviewer leftover', () => {
  for (const f of walk(OUT)) {
    const text = fs.readFileSync(f, 'utf8');
    for (const bad of ['{{', 'qa-reviewer', 'QA_HOME', 'viewport', 'sweep']) assert.ok(!text.includes(bad), `${f} contains ${bad}`);
  }
});

test('the orchestrator runs graph-check with discovery and report.mjs, and every quoted engine command exists', () => {
  const orch = read(OUT, 'agents/pr-review.md');
  assert.match(orch, /crew\.mjs" graph-check "\$RUN\/unit-graph\.json" --discovery "\$RUN\/discovery\.txt"/);
  assert.match(orch, /report\.mjs" --run "\$RUN"/);
  assert.match(orch, /PR_REVIEW_HOME/);
  const commands = new Set(['init', 'graph-check', 'matrix', 'batches', 'reports', 'coverage', 'wave2', 'status']);
  const md = walk(OUT).filter(f => f.endsWith('.md'));
  let seen = 0;
  for (const f of md) for (const [, cmd] of fs.readFileSync(f, 'utf8').matchAll(/crew\.mjs"? ([a-z0-9-]+)/g)) {
    assert.ok(commands.has(cmd), `${path.basename(f)} quotes unknown command ${cmd}`);
    seen++;
  }
  assert.ok(seen >= 10);
});

test('a lead renders its specialists table and its notes', () => {
  const lead = read(OUT, 'agents/pr-review-lead-correctness.md');
  assert.match(lead, /\| `pr-review-cor-logic` \| `LOG` \| Logic and edge cases \|/);
  assert.match(lead, /\| `pr-review-cor-data` \| `DAT` \|/);
  assert.ok(!lead.includes('pr-review-sec-vuln'));
  assert.ok(lead.includes('A finding counts only if you can name the input or state that breaks it.'));
});

test('a specialist carries its body and each of its checks', () => {
  const spec = loadSpec(EXAMPLE);
  for (const sp of spec.specialists) {
    const text = read(OUT, `agents/pr-review-${sp.id}.md`);
    assert.ok(text.includes(sp.body), sp.id);
    for (const c of spec.checks.filter(c => c.specialist === sp.id)) assert.ok(text.includes(`\`${c.id}\``), `${sp.id} ${c.id}`);
  }
});

test('the orchestrator posts the review only when output.github is set', () => {
  const orch = read(OUT, 'agents/pr-review.md');
  assert.ok(orch.includes('## Step 6b: post the review on the pull request') && orch.includes('| `PR` |'));
  assert.ok(read(OUT, 'SKILL.md').includes('posted as one review on the pull request'));
  const dir = tmpDir('nogithub');
  const spec = JSON.parse(read(ROOT, 'examples/pr-review/crew.json'));
  delete spec.output.github;
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(spec));
  const out = path.join(dir, 'crew');
  assert.equal(generate(path.join(dir, 'crew.json'), out).code, 0);
  const plain = read(out, 'agents/pr-review.md');
  assert.ok(!plain.includes('Step 6b') && !plain.includes('github.mjs') && !plain.includes('| `PR` |'));
  assert.deepEqual(JSON.parse(read(out, 'references/checks.json')).output, { format: 'md', dir: 'downloads' });
});

test('package.json depends on playwright-core only for a pdf output; doctor finds the crew', () => {
  assert.ok(!read(OUT, 'package.json').includes('playwright-core'));
  assert.equal(JSON.parse(read(OUT, '.claude-plugin/plugin.json')).name, 'pr-review');
  assert.deepEqual(JSON.parse(read(OUT, '.claude-plugin/marketplace.json')).plugins.map(p => [p.name, p.source]), [['pr-review', './']]);

  const dir = tmpDir('pdf');
  const spec = JSON.parse(read(ROOT, 'examples/pr-review/crew.json'));
  spec.output.format = 'pdf';
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(spec));
  const out = path.join(dir, 'crew');
  const r = generate(path.join(dir, 'crew.json'), out);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(read(out, 'package.json')).dependencies['playwright-core'], '^1.49.0');
  const doctor = spawnSync(process.execPath, [path.join(out, 'scripts', 'doctor.mjs'), '--no-install'], { encoding: 'utf8' });
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.match(doctor.stdout, new RegExp(`^CREW_HOME=${out}$`, 'm'));
  assert.equal(generate(path.join(dir, 'crew.json'), out).code, 0, 'regenerating over the same crew overwrites');
});

test('generate refuses a folder holding another crew', () => {
  const dir = tmpDir('foreign');
  fs.mkdirSync(path.join(dir, 'agents'));
  fs.writeFileSync(path.join(dir, 'agents', 'other-crew.md'), '---\nname: other-crew\n---\n');
  const r = generate(EXAMPLE, dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /foreign crew: /);
  assert.ok(!fs.existsSync(path.join(dir, 'agents', 'pr-review.md')));
});

test('generate refuses a non-empty folder without crew.json, or with the crew.json of another crew', () => {
  const dir = tmpDir('project');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"my-app"}');
  let r = generate(EXAMPLE, dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /foreign crew: .*no crew\.json/);
  assert.equal(read(dir, 'package.json'), '{"name":"my-app"}');
  fs.writeFileSync(path.join(dir, 'crew.json'), '{"name":"pr"}');
  r = generate(EXAMPLE, dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /foreign crew: .*found: pr\)/);
  assert.equal(read(dir, 'package.json'), '{"name":"my-app"}');
});

test('regenerating the same crew is allowed and removes the agent of a renamed specialist', () => {
  const dir = tmpDir('rename');
  const out = path.join(dir, 'crew');
  assert.equal(generate(EXAMPLE, out).code, 0);
  const spec = JSON.parse(read(out, 'crew.json'));
  spec.specialists.find(s => s.id === 'mnt-deps').id = 'mnt-packages';
  for (const c of spec.checks) if (c.specialist === 'mnt-deps') c.specialist = 'mnt-packages';
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(spec));
  const r = generate(path.join(dir, 'crew.json'), out);
  assert.equal(r.code, 0, r.err);
  assert.ok(fs.existsSync(path.join(out, 'agents', 'pr-review-mnt-packages.md')));
  assert.ok(!fs.existsSync(path.join(out, 'agents', 'pr-review-mnt-deps.md')));
});

test('generate reports spec errors and exits 1', () => {
  const dir = tmpDir('invalid');
  const spec = JSON.parse(read(ROOT, 'examples/pr-review/crew.json'));
  spec.checks[0].specialist = 'nope';
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(spec));
  const r = generate(path.join(dir, 'crew.json'), path.join(dir, 'out'));
  assert.equal(r.code, 1);
  assert.match(r.err, /✗ .*nope/);
});

test('every agent description is a JSON string, even with quotes and backslashes in the spec', () => {
  const dir = tmpDir('quotes');
  const spec = JSON.parse(read(ROOT, 'examples/pr-review/crew.json'));
  spec.title = 'PR "Review" \\ Crew';
  spec.domains[0].title = 'Correct "ness" \\ x';
  spec.specialists[0].title = 'Logic "edge" \\ cases';
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(spec));
  const out = path.join(dir, 'crew');
  assert.equal(generate(path.join(dir, 'crew.json'), out).code, 0);
  const description = f => JSON.parse(/^description: (.*)$/m.exec(read(out, `agents/${f}`))[1]);
  for (const f of fs.readdirSync(path.join(out, 'agents'))) assert.equal(typeof description(f), 'string', f);
  assert.equal(description('pr-review-cor-logic.md'),
    'PR "Review" \\ Crew specialist (Correct "ness" \\ x): Logic "edge" \\ cases. Launched by pr-review-lead-correctness with a batch of cells.');
  assert.match(description('pr-review-lead-correctness.md'), /^PR "Review" \\ Crew domain lead for Correct "ness" \\ x: /);
  assert.match(description('pr-review-mapper.md'), /^PR "Review" \\ Crew mapper: /);
});

test('the fixture has one unit per kind, a group, and a discovery without orphan', () => {
  const g = JSON.parse(read(OUT, 'tests/fixture/unit-graph.json'));
  assert.deepEqual(g.units.map(u => u.id), KINDS.map(k => `${k}-1`));
  assert.deepEqual(g.units[0], { id: 'source-1', kind: 'source', title: 'Sample source', source: ['source-sample.txt:1'], path: 'source-sample.txt', lang: 'unknown', critical: true });
  assert.deepEqual(g.groups, [{ id: 'group-1', title: 'Sample group', steps: ['source-1', 'test-1'] }]);
  assert.equal(read(OUT, 'tests/fixture/discovery.txt'), KINDS.map(k => `${k}-sample.txt`).join('\n') + '\n');
  assert.equal(read(OUT, 'tests/fixture/project/doc-sample.txt').trim().split('\n').length, 10);
});

test('the generated selftest passes on the example crew', () => {
  const dir = tmpDir('selftest');
  assert.equal(generate(EXAMPLE, dir).code, 0);
  const r = selftest(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!r.stdout.includes('✗'), r.stdout);
  assert.match(r.stdout, /✓ .*dangling evidence/);
  assert.ok(!fs.existsSync(path.join(dir, 'tests', '.tmp')), 'a passing selftest removes its scratch folder');
  assert.equal(read(dir, '.gitignore'), 'node_modules/\ntests/.tmp/\n');
});

test('a crew without groups, dimensions or run_dir gets a fixture and a passing selftest', () => {
  const dir = tmpDir('mini');
  const spec = {
    name: 'mini', description: 'Mini crew for tests.',
    unit: { singular: 'page', plural: 'pages', kinds: ['page', 'api'], required: ['path', 'route'], fields: { path: 'file', route: 'url' }, discover: { command: 'ls' } },
    domains: [{ id: 'ui', title: 'UI' }],
    specialists: [{ id: 'ui-look', domain: 'ui', code: 'LOK', title: 'Look' }],
    checks: [
      { id: 'ui.shot', specialist: 'ui-look', applies: ['page'], depth: 'standard', proof: ['snapshot'], title: 'Looks right' },
      { id: 'ui.cmd', specialist: 'ui-look', applies: ['api'], depth: 'quick', proof: ['command'], title: 'Responds' },
      { id: 'ui.free', specialist: 'ui-look', applies: ['page', 'api'], depth: 'standard', title: 'Reads well' },
    ],
  };
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(spec));
  const out = path.join(dir, 'crew');
  const gen = generate(path.join(dir, 'crew.json'), out);
  assert.equal(gen.code, 0, gen.err);
  assert.equal(JSON.parse(read(out, 'references/checks.json')).run_dir, '.mini');
  const g = JSON.parse(read(out, 'tests/fixture/unit-graph.json'));
  assert.ok(!('groups' in g));
  assert.deepEqual(g.units[1], { id: 'api-1', kind: 'api', title: 'Sample api', source: ['api-sample.txt:1'], path: 'api-sample.txt', route: 'sample' });
  const r = selftest(out);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!r.stdout.includes('✗'), r.stdout);
});
