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
const valuesOf = (d) => (Array.isArray(d.values) ? d.values : Object.keys(d.values ?? {}));

export function normalizeSpec(input) {
  const s = structuredClone(input);
  s.severity = { ...SEVERITY, ...s.severity };
  s.evidence_kinds ??= ['code', 'command', 'snapshot'];
  s.output = { format: 'md', dir: 'downloads', ...s.output };
  s.depths = { ...DEPTHS(), ...s.depths };
  s.guardrails_extra ??= [];
  s.controller_notes ??= '';
  for (const d of Object.values(s.dimensions ?? {})) {
    if (d.from === 'fixed' && !d.by_depth) d.by_depth = Object.fromEntries(Object.keys(s.depths).map((k) => [k, valuesOf(d)]));
  }
  return s;
}

export function validateSpec(input) {
  const s = normalizeSpec(input);
  const out = [];
  const err = (m) => out.push(m);
  const arr = (v) => (Array.isArray(v) ? v : []);
  const subset = (what, list, allowed) => arr(list).forEach((v) => { if (!allowed.has(v)) err(`${what}: unknown "${v}" (allowed: ${[...allowed].join(', ') || 'none'})`); });
  const uniqueIds = (what, list) => {
    const seen = new Set();
    for (const { id } of arr(list)) {
      if (typeof id !== 'string' || !ID.test(id)) err(`${what}: invalid id "${id}" (pattern ${ID})`);
      else if (seen.has(id)) err(`${what}: duplicate id "${id}"`);
      seen.add(id);
    }
    return seen;
  };

  if (typeof s.name !== 'string' || !NAME.test(s.name)) err(`name: "${s.name}" must match ${NAME}`);
  const u = s.unit ?? {};
  const fields = new Set(Object.keys(u.fields ?? {}));
  const kinds = new Set(arr(u.kinds));
  if (typeof u.discover?.command !== 'string' || !u.discover.command.trim()) err('unit.discover.command: a non-empty command is required');
  subset('unit.required', u.required, fields);

  const domains = uniqueIds('domains', s.domains);
  const specialists = uniqueIds('specialists', s.specialists);
  const checks = uniqueIds('checks', s.checks);
  const codes = new Set();
  for (const sp of arr(s.specialists)) {
    if (!CODE.test(sp.code ?? '')) err(`specialists.${sp.id}: code "${sp.code}" must match ${CODE}`);
    else if (codes.has(sp.code)) err(`specialists.${sp.id}: duplicate code "${sp.code}"`);
    codes.add(sp.code);
    if (!domains.has(sp.domain)) err(`specialists.${sp.id}: unknown domain "${sp.domain}"`);
    if (!arr(s.checks).some((c) => c.specialist === sp.id)) err(`specialists.${sp.id}: has no check`);
  }
  for (const d of domains) if (!arr(s.specialists).some((sp) => sp.domain === d)) err(`domains.${d}: has no specialist`);

  const depths = new Set(Object.keys(s.depths));
  const dims = new Set(Object.keys(s.dimensions ?? {}));
  for (const [name, d] of Object.entries(s.dimensions ?? {})) {
    if (d.from === 'field') { if (!fields.has(d.field)) err(`dimensions.${name}: unknown field "${d.field}"`); }
    else if (d.from === 'fixed') {
      if (!valuesOf(d).length) err(`dimensions.${name}: fixed needs non-empty values`);
      for (const [dp, vals] of Object.entries(d.by_depth ?? {})) {
        if (!depths.has(dp)) err(`dimensions.${name}.by_depth: unknown depth "${dp}"`);
        subset(`dimensions.${name}.by_depth.${dp}`, vals, new Set(valuesOf(d)));
      }
    } else err(`dimensions.${name}: from must be "field" or "fixed"`);
  }

  const applies = new Set([...kinds, ...(u.groups ? ['group'] : [])]);
  for (const c of arr(s.checks)) {
    const w = `checks.${c.id}`;
    if (!specialists.has(c.specialist)) err(`${w}: unknown specialist "${c.specialist}"`);
    if (!depths.has(c.depth)) err(`${w}: unknown depth "${c.depth}"`);
    subset(`${w}.applies`, c.applies, applies);
    subset(`${w}.per`, c.per, dims);
    subset(`${w}.proof`, c.proof, new Set(s.evidence_kinds));
    subset(`${w}.when`, c.when, new Set(['critical', ...fields]));
  }
  for (const [name, d] of Object.entries(s.depths)) {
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
