import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSpec, normalizeSpec, loadSpec } from '../scripts/lib/spec.mjs';

const EXAMPLE = new URL('../examples/pr-review/crew.json', import.meta.url);
const load = () => JSON.parse(readFileSync(EXAMPLE, 'utf8'));
const errs = (mutate) => { const s = load(); mutate(s); return validateSpec(normalizeSpec(s)); };
const has = (list, text) => list.some((m) => m.includes(text));

test('the pr-review example is valid', () => {
  assert.deepEqual(validateSpec(load()), []);
  assert.deepEqual(validateSpec(normalizeSpec(load())), []);
  assert.equal(loadSpec(EXAMPLE.pathname).name, 'pr-review');
});

test('invalid name is reported', () => {
  assert.ok(has(errs((s) => { s.name = 'PR Review'; }), 'name'));
});

test('unknown specialist in a check is reported', () => {
  assert.ok(has(errs((s) => { s.checks[0].specialist = 'nope'; }), 'nope'));
});

test('applies group without unit.groups is reported', () => {
  const e = errs((s) => { delete s.unit.groups; });
  assert.ok(has(e, 'group'));
});

test('undeclared dimension in per is reported', () => {
  assert.ok(has(errs((s) => { s.checks[0].per = ['viewport']; }), 'viewport'));
});

test('proof outside evidence_kinds is reported', () => {
  assert.ok(has(errs((s) => { s.checks[0].proof = ['screenshot']; }), 'screenshot'));
});

test('output.github accepts only review', () => {
  assert.ok(has(errs((s) => { s.output.github = 'comment'; }), 'output.github'));
  assert.deepEqual(errs((s) => { delete s.output.github; }), []);
});

test('domain without specialist is reported', () => {
  assert.ok(has(errs((s) => { s.domains.push({ id: 'empty', title: 'Empty' }); }), 'empty'));
});

test('duplicate ids, unknown depth, bad baseline and discover are reported', () => {
  assert.ok(has(errs((s) => { s.checks[1].id = s.checks[0].id; }), 'duplicate'));
  assert.ok(has(errs((s) => { s.checks[0].depth = 'deep'; }), 'deep'));
  assert.ok(has(errs((s) => { s.depths.quick.baseline = ['ghost']; }), 'ghost'));
  assert.ok(has(errs((s) => { s.unit.discover.command = ''; }), 'discover'));
  assert.ok(has(errs((s) => { s.specialists[1].code = s.specialists[0].code; }), 'code'));
});

test('fixed dimension rules are checked', () => {
  const e = errs((s) => { s.dimensions.vp = { from: 'fixed', values: ['a'], by_depth: { quick: ['b'], nope: ['a'] } }; });
  assert.ok(has(e, 'vp'));
});

test('normalizeSpec fills defaults', () => {
  const n = normalizeSpec({ name: 'x', unit: { kinds: [], fields: {} }, domains: [], specialists: [], checks: [] });
  assert.ok(n.severity.P0);
  assert.deepEqual(n.evidence_kinds, ['code', 'command', 'snapshot']);
  assert.deepEqual(n.output, { format: 'md', dir: 'downloads' });
  assert.deepEqual(Object.keys(n.depths), ['quick', 'standard', 'exhaustive']);
  assert.deepEqual(n.guardrails_extra, []);
  assert.equal(n.controller_notes, '');
  assert.equal(n.run_dir, '.x');
});

test('run_dir defaults to .<name> and must be one folder', () => {
  assert.deepEqual(errs((s) => { delete s.run_dir; }), []);
  for (const bad of ['../out', 'a/b', '/tmp/x', '..', 'Runs'])
    assert.ok(has(errs((s) => { s.run_dir = bad; }), 'run_dir'), bad);
  assert.deepEqual(errs((s) => { s.run_dir = 'reviews'; }), []);
});

test('a check without applies, or with an empty applies, is reported', () => {
  assert.ok(has(errs((s) => { delete s.checks[0].applies; }), `checks.${load().checks[0].id}.applies`));
  assert.ok(has(errs((s) => { s.checks[0].applies = []; }), 'non-empty list'));
});

test('a check filtering a fixed dimension on an unknown value is reported', () => {
  const e = errs((s) => {
    s.dimensions.platform = { from: 'fixed', values: ['ios', 'android'] };
    Object.assign(s.checks[0], { per: ['platform'], platform: ['andriod'] });
  });
  assert.ok(has(e, `checks.${load().checks[0].id}.platform: unknown "andriod"`));
  assert.deepEqual(errs((s) => {
    s.dimensions.platform = { from: 'fixed', values: ['ios', 'android'] };
    Object.assign(s.checks[0], { per: ['platform'], platform: ['android'] });
  }), []);
});

test('description, unit.singular, unit.plural and a non-empty unit.kinds are required', () => {
  assert.ok(has(errs((s) => { delete s.description; }), 'description'));
  assert.ok(has(errs((s) => { s.unit.singular = ''; }), 'unit.singular'));
  assert.ok(has(errs((s) => { delete s.unit.plural; }), 'unit.plural'));
  assert.ok(has(errs((s) => { s.unit.kinds = []; }), 'unit.kinds'));
});

test('null or mistyped list entries give a clear message, not a TypeError', () => {
  assert.ok(has(errs((s) => { s.domains.push(null); }), 'domains[4]: must be an object'));
  assert.ok(has(errs((s) => { s.specialists[0] = 'cor-logic'; }), 'specialists[0]: must be an object'));
  assert.ok(has(errs((s) => { s.checks.push(null); }), `checks[${load().checks.length}]: must be an object`));
  assert.ok(has(errs((s) => { s.checks = {}; }), 'checks: a non-empty list is required'));
  assert.ok(has(errs((s) => { s.dimensions.lang = null; }), 'dimensions.lang: must be an object'));
  assert.ok(has(errs((s) => { s.unit.kinds.push(null); }), 'unit.kinds[5]: must be a non-empty string'));
  assert.ok(has(errs((s) => { s.unit.fields = ['path']; }), 'unit.fields'));
  assert.ok(has(errs((s) => { s.checks[0].when = 'critical'; }), 'when: a list of strings is required'));
  assert.ok(has(errs((s) => { s.depths.quick = null; }), 'depths.quick: must be an object'));
  assert.ok(has(errs((s) => { s.unit = null; }), 'unit: an object is required'));
});
