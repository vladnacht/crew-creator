#!/usr/bin/env node
// node scripts/generate.mjs <crew.json> --out <dir>   render a crew from its spec (overwrites only the same crew)
// node scripts/generate.mjs --check <crew.json>       validate the spec only
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSpec } from './lib/spec.mjs';
import { render } from './lib/render.mjs';
import { buildCatalog, buildContext, marketplaceJson, packageJson, pluginJson } from './lib/catalog.mjs';
import { writeFixture } from './lib/fixture.mjs';

const TEMPLATES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
const USAGE = 'usage: node scripts/generate.mjs <crew.json> --out <dir>\n       node scripts/generate.mjs --check <crew.json>';
const die = (msg, code = 1) => { console.error(msg); process.exit(code); };

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] ?? die(USAGE, 2) : undefined; };
const check = flag('--check');
const out = flag('--out');
const file = check ?? args[0];
if (!file || (!check && !out)) die(USAGE, 2);

let spec;
try { spec = loadSpec(file); } catch (e) { die(e.message.split('\n').map((m) => `✗ ${m}`).join('\n')); }
if (check) {
  console.log(`spec OK: ${spec.domains.length} domains, ${spec.specialists.length} specialists, ${spec.checks.length} checks`);
  process.exit(0);
}

// only a missing or empty folder, or one holding this same crew, is ever written to
const dir = path.resolve(out);
if (fs.existsSync(dir) && fs.readdirSync(dir).length) {
  let name;
  try { name = JSON.parse(fs.readFileSync(path.join(dir, 'crew.json'), 'utf8')).name; } catch {}
  if (name !== spec.name) die(`foreign crew: ${dir} is not empty and its crew.json is not ${spec.name} (found: ${name ?? 'no crew.json'})`);
  // fully generated folders: cleared so a renamed specialist or kind leaves no stale file
  for (const sub of ['agents', path.join('tests', 'fixture')]) fs.rmSync(path.join(dir, sub), { recursive: true, force: true });
}

const ctx = buildContext(spec);
const written = [];
const write = (rel, content) => {
  const f = path.join(dir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
  written.push(f);
  console.log(f);
};
const tpl = (rel, vars = ctx) => {
  try { return render(fs.readFileSync(path.join(TEMPLATES, rel), 'utf8'), vars); }
  catch (e) { return die(`template ${rel}: ${e.message}`); }
};
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;

write(`agents/${spec.name}.md`, tpl('agents/orchestrator.md'));
for (const role of ['mapper', 'gap-hunter', 'controller']) write(`agents/${spec.name}-${role}.md`, tpl(`agents/${role}.md`));
for (const domain of ctx.domains) {
  write(`agents/${domain.lead}.md`, tpl('agents/lead.md', { ...ctx, domain }));
  for (const specialist of domain.specialists) write(`agents/${specialist.agent}.md`, tpl('agents/specialist.md', { ...ctx, domain, specialist }));
}
for (const ref of ['unit-graph', 'lead-protocol', 'specialist-protocol', 'report-contract', 'run-layout', 'guardrails'])
  write(`references/${ref}.md`, tpl(`references/${ref}.md`));
const catalog = buildCatalog(spec);
write('references/checks.json', json(catalog));
// the SKILL.md template carries a .tpl suffix so skill marketplaces do not list it as a second skill
for (const f of ['SKILL.md', 'README.md', 'LICENSE']) write(f, tpl(f === 'SKILL.md' ? 'SKILL.md.tpl' : f));
write('package.json', json(packageJson(spec)));
write('.claude-plugin/plugin.json', json(pluginJson(spec)));
write('.claude-plugin/marketplace.json', json(marketplaceJson(spec)));
write('crew.json', fs.readFileSync(file, 'utf8'));
write('.gitignore', 'node_modules/\ntests/.tmp/\n');
write('tests/selftest.mjs', tpl('tests/selftest.mjs'));
for (const f of writeFixture(spec, catalog, dir)) { written.push(f); console.log(f); }

// the engine is copied verbatim
const copy = (rel) => {
  const src = path.join(TEMPLATES, rel);
  if (fs.statSync(src).isDirectory()) for (const e of fs.readdirSync(src)) copy(path.join(rel, e));
  else write(rel, fs.readFileSync(src));
};
copy('scripts');

console.log(`generated ${spec.name} in ${dir}: ${written.length} files`);
