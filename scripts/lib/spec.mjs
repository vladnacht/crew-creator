import { readFileSync } from 'node:fs';

const ID = /^[a-z0-9][a-z0-9._-]*$/;
const NAME = /^[a-z0-9][a-z0-9-]*$/;
const CODE = /^[A-Z]{2,5}$/;
const SEVERITY = {
  P0: 'Blocks the release: data loss or exposure, broken core flow, security hole',
  P1: 'Major: a main feature fails or misleads, no workaround',
  P2: 'Noticeable: wrong but with a workaround, degraded quality',
  P3: 'Cosmetic or minor inconsistency',
};
const DEPTHS = () => ({
  quick: { critical_only: true, baseline: [] },
  standard: { critical_only: false },
  exhaustive: { critical_only: false, extra: [] },
});
const RUN_DIR = /^\.?[a-z0-9][a-z0-9._-]*$/;
const valuesOf = (d) => (Array.isArray(d.values) ? d.values : Object.keys(d.values ?? {}));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function normalizeSpec(input) {
  const s = structuredClone(input);
  s.run_dir ??= `.${s.name}`;
  s.severity = { ...SEVERITY, ...s.severity };
  s.evidence_kinds ??= ['code', 'command', 'snapshot'];
  s.output = { format: 'md', dir: 'downloads', ...s.output };
  s.depths = { ...DEPTHS(), ...s.depths };
  s.guardrails_extra ??= [];
  s.controller_notes ??= '';
  for (const d of Object.values(s.dimensions ?? {})) {
    if (d?.from === 'fixed' && !d.by_depth) d.by_depth = Object.fromEntries(Object.keys(s.depths).map((k) => [k, valuesOf(d)]));
  }
  return s;
}

export function validateSpec(input) {
  const s = normalizeSpec(input);
  const out = [];
  const err = (m) => out.push(m);
  const text = (what, v) => { if (typeof v !== 'string' || !v.trim()) err(`${what}: a non-empty string is required`); };
  // a list whose entries are all non-empty strings (required: also non-empty); returns the valid entries
  const strings = (what, list, required = false) => {
    if (list === undefined && !required) return [];
    if (!Array.isArray(list) || (required && !list.length)) { err(`${what}: a ${required ? 'non-empty ' : ''}list of strings is required`); return []; }
    return list.filter((v, i) => { const ok = typeof v === 'string' && v !== ''; if (!ok) err(`${what}[${i}]: must be a non-empty string`); return ok; });
  };
  // a required non-empty list of objects; returns the objects
  const objects = (what, list) => {
    if (!Array.isArray(list) || !list.length) { err(`${what}: a non-empty list is required`); return []; }
    return list.filter((v, i) => { if (!isObj(v)) err(`${what}[${i}]: must be an object`); return isObj(v); });
  };
  const subset = (what, list, allowed, required) => strings(what, list, required).forEach((v) => { if (!allowed.has(v)) err(`${what}: unknown "${v}" (allowed: ${[...allowed].join(', ') || 'none'})`); });
  const uniqueIds = (what, list) => {
    const seen = new Set();
    for (const { id } of list) {
      if (typeof id !== 'string' || !ID.test(id)) err(`${what}: invalid id "${id}" (pattern ${ID})`);
      else if (seen.has(id)) err(`${what}: duplicate id "${id}"`);
      seen.add(id);
    }
    return seen;
  };

  if (typeof s.name !== 'string' || !NAME.test(s.name)) err(`name: "${s.name}" must match ${NAME}`);
  text('description', s.description);
  if (typeof s.run_dir !== 'string' || !RUN_DIR.test(s.run_dir)) err(`run_dir: "${s.run_dir}" must match ${RUN_DIR} (one folder, no path separator)`);
  if (!isObj(s.unit)) err('unit: an object is required');
  const u = isObj(s.unit) ? s.unit : {};
  text('unit.singular', u.singular);
  text('unit.plural', u.plural);
  if (u.fields !== undefined && !isObj(u.fields)) err('unit.fields: an object "field → description" is required');
  const fields = new Set(Object.keys(isObj(u.fields) ? u.fields : {}));
  const kinds = new Set(strings('unit.kinds', u.kinds, true));
  if (typeof u.discover?.command !== 'string' || !u.discover.command.trim()) err('unit.discover.command: a non-empty command is required');
  subset('unit.required', u.required, fields);
  const evidence = new Set(strings('evidence_kinds', s.evidence_kinds));
  strings('guardrails_extra', s.guardrails_extra);
  if (s.output.github !== undefined && s.output.github !== 'review') err(`output.github: "${s.output.github}" is not supported (only "review": a pull request review posted with gh)`);

  const domainList = objects('domains', s.domains);
  const specialistList = objects('specialists', s.specialists);
  const checkList = objects('checks', s.checks);
  const domains = uniqueIds('domains', domainList);
  const specialists = uniqueIds('specialists', specialistList);
  const checks = uniqueIds('checks', checkList);
  const codes = new Set();
  for (const sp of specialistList) {
    if (!CODE.test(sp.code ?? '')) err(`specialists.${sp.id}: code "${sp.code}" must match ${CODE}`);
    else if (codes.has(sp.code)) err(`specialists.${sp.id}: duplicate code "${sp.code}"`);
    codes.add(sp.code);
    if (!domains.has(sp.domain)) err(`specialists.${sp.id}: unknown domain "${sp.domain}"`);
    if (!checkList.some((c) => c.specialist === sp.id)) err(`specialists.${sp.id}: has no check`);
  }
  for (const d of domains) if (!specialistList.some((sp) => sp.domain === d)) err(`domains.${d}: has no specialist`);

  const depths = new Set(Object.keys(s.depths));
  if (s.dimensions !== undefined && !isObj(s.dimensions)) err('dimensions: an object "name → definition" is required');
  const dimEntries = Object.entries(isObj(s.dimensions) ? s.dimensions : {}).filter(([name, d]) => { if (!isObj(d)) err(`dimensions.${name}: must be an object`); return isObj(d); });
  const dims = new Set(dimEntries.map(([name]) => name));
  for (const [name, d] of dimEntries) {
    if (d.from === 'field') { if (!fields.has(d.field)) err(`dimensions.${name}: unknown field "${d.field}"`); }
    else if (d.from === 'fixed') {
      if (Array.isArray(d.values)) strings(`dimensions.${name}.values`, d.values);
      else if (!isObj(d.values)) err(`dimensions.${name}.values: a list or an object is required`);
      if (!valuesOf(d).length) err(`dimensions.${name}: fixed needs non-empty values`);
      for (const [dp, vals] of Object.entries(d.by_depth ?? {})) {
        if (!depths.has(dp)) err(`dimensions.${name}.by_depth: unknown depth "${dp}"`);
        subset(`dimensions.${name}.by_depth.${dp}`, vals, new Set(valuesOf(d)));
      }
    } else err(`dimensions.${name}: from must be "field" or "fixed"`);
  }

  const applies = new Set([...kinds, ...(u.groups ? ['group'] : [])]);
  for (const c of checkList) {
    const w = `checks.${c.id}`;
    if (!specialists.has(c.specialist)) err(`${w}: unknown specialist "${c.specialist}"`);
    if (!depths.has(c.depth)) err(`${w}: unknown depth "${c.depth}"`);
    subset(`${w}.applies`, c.applies, applies, true);
    subset(`${w}.per`, c.per, dims);
    subset(`${w}.proof`, c.proof, evidence);
    subset(`${w}.when`, c.when, new Set(['critical', ...fields]));
    // a check may narrow a fixed dimension to some of its values
    for (const [name, d] of dimEntries) if (d.from === 'fixed' && c[name] !== undefined) subset(`${w}.${name}`, c[name], new Set(valuesOf(d)));
  }
  for (const [name, d] of Object.entries(s.depths)) {
    if (!isObj(d)) { err(`depths.${name}: must be an object`); continue; }
    subset(`depths.${name}.baseline`, d.baseline, checks);
    subset(`depths.${name}.extra`, d.extra, checks);
  }
  return out;
}

export function loadSpec(file) {
  const spec = normalizeSpec(JSON.parse(readFileSync(file, 'utf8')));
  const errors = validateSpec(spec);
  if (errors.length) throw new Error(errors.join('\n'));
  return spec;
}
