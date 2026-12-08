#!/usr/bin/env node
import { loadSpec } from './lib/spec.mjs';

const [flag, file] = process.argv.slice(2);
if (flag !== '--check' || !file) {
  console.error('usage: node scripts/generate.mjs --check <crew.json>');
  process.exit(2);
}
try {
  const s = loadSpec(file);
  console.log(`spec OK: ${s.domains.length} domains, ${s.specialists.length} specialists, ${s.checks.length} checks`);
} catch (e) {
  console.error(e.message.split('\n').map((m) => `✗ ${m}`).join('\n'));
  process.exit(1);
}
