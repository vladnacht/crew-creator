import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../scripts/lib/render.mjs';

test('substitutes a path', () => {
  assert.equal(render('Hi {{a.b}}', { a: { b: 'x' } }), 'Hi x');
});
test('json helper', () => {
  assert.equal(render('{{json a}}', { a: { k: 1 } }), '{\n  "k": 1\n}');
});
test('each with @last and else', () => {
  assert.equal(render('{{#each l as x}}{{x}}{{#if @last}}{{else}},{{/if}}{{/each}}', { l: ['a', 'b'] }), 'a,b');
});
test('@index is 0-based', () => {
  assert.equal(render('{{#each l as x}}{{@index}}{{x}}{{/each}}', { l: ['a', 'b'] }), '0a1b');
});
test('if on empty array takes else', () => {
  assert.equal(render('{{#if l}}yes{{else}}no{{/if}}', { l: [] }), 'no');
});
test('unknown variable throws with line', () => {
  assert.throws(() => render('{{a.z}}', { a: {} }), /unknown variable a\.z at line 1/);
  assert.throws(() => render('x\n\n{{q}}', {}), /unknown variable q at line 3/);
});
test('nested each renders both levels', () => {
  const ctx = { domains: [{ id: 'd1', specs: [{ id: 's1' }, { id: 's2' }] }, { id: 'd2', specs: [{ id: 's3' }] }] };
  const t = '{{#each domains as d}}{{d.id}}:{{#each d.specs as s}}{{s.id}} {{/each}}|{{/each}}';
  assert.equal(render(t, ctx), 'd1:s1 s2 |d2:s3 |');
});
