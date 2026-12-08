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
    'scripts/crew.mjs', 'scripts/report.mjs', 'scripts/lib/browser.mjs', 'scripts/doctor.mjs',
    'SKILL.md', 'README.md', 'LICENSE', 'package.json', '.claude-plugin/plugin.json', 'crew.json',
  ];
  for (const f of expected) assert.ok(fs.existsSync(path.join(OUT, f)), f);
  assert.equal(fs.readdirSync(path.join(OUT, 'agents')).length, 4 + DOMAINS.length + SPECIALISTS.length);
});

test('the engine is copied verbatim and crew.json is kept for regeneration', () => {
  for (const f of ['crew.mjs', 'report.mjs', 'doctor.mjs', 'lib/browser.mjs'])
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
  assert.deepEqual(output, { format: 'pdf', dir: 'downloads' });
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

test('package.json depends on playwright-core only for a pdf output; doctor finds the crew', () => {
  const pkg = JSON.parse(read(OUT, 'package.json'));
  assert.equal(pkg.dependencies['playwright-core'], '^1.49.0');
  assert.equal(JSON.parse(read(OUT, '.claude-plugin/plugin.json')).name, 'pr-review');

  const dir = tmpDir('md');
  const spec = JSON.parse(read(ROOT, 'examples/pr-review/crew.json'));
  spec.output.format = 'md';
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(spec));
  const out = path.join(dir, 'crew');
  const r = generate(path.join(dir, 'crew.json'), out);
  assert.equal(r.code, 0, r.err);
  assert.ok(!read(out, 'package.json').includes('playwright-core'));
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
  assert.match(r.err, /foreign crew: .*other-crew\.md/);
  assert.ok(!fs.existsSync(path.join(dir, 'agents', 'pr-review.md')));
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
