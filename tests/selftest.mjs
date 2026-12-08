#!/usr/bin/env node
// crew-creator selftest: generate the example crew in tests/.tmp, run its doctor and its own selftest,
// and check that generate.mjs --check refuses broken specs. Exit 1 on any failure.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'tests', '.tmp');
const GENERATE = path.join(ROOT, 'scripts', 'generate.mjs');
const EXAMPLE = path.join(ROOT, 'examples', 'pr-review', 'crew.json');
const CREW = path.join(TMP, 'pr-review');
let failed = 0;

function step(label, args, expected, want) {
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
  const ok = r.status === expected && (!want || want.test(r.stderr));
  console.log(`${ok ? '✓' : '✗'} ${label} (exit ${r.status}, expected ${expected})`);
  if (!ok) { failed++; console.log(`${r.stdout}${r.stderr}`.trim().split('\n').slice(-15).map((l) => `    ${l}`).join('\n')); }
}

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

step('example spec is valid', [GENERATE, '--check', EXAMPLE], 0);
step('example crew is generated', [GENERATE, EXAMPLE, '--out', CREW], 0);
step('generated doctor passes', [path.join(CREW, 'scripts', 'doctor.mjs'), '--no-install'], 0);
step('generated selftest passes', [path.join(CREW, 'tests', 'selftest.mjs')], 0);

const broken = {
  'unknown-specialist': [(s) => { s.checks[0].specialist = 'nobody'; }, /unknown specialist "nobody"/],
  'invalid-name': [(s) => { s.name = 'PR Review'; }, /name: "PR Review" must match/],
  'proof-outside-evidence-kinds': [(s) => { s.checks[0].proof = ['video']; }, /proof: unknown "video"/],
};
for (const [label, [breakIt, want]] of Object.entries(broken)) {
  const spec = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));
  breakIt(spec);
  const file = path.join(TMP, `broken-${label}.json`);
  fs.writeFileSync(file, JSON.stringify(spec, null, 2));
  step(`--check refuses ${label}`, [GENERATE, '--check', file], 1, want);
}

if (failed) { console.log(`✗ ${failed} step(s) failed (kept ${path.relative(ROOT, TMP)} for inspection)`); process.exit(1); }
fs.rmSync(TMP, { recursive: true, force: true });
console.log('✓ crew-creator selftest passed');
