// From a normalized spec (loadSpec) to what a generated crew needs:
// buildCatalog → references/checks.json read by the engine, buildContext → template variables.
const valuesOf = (d) => (Array.isArray(d.values) ? d.values : Object.keys(d.values ?? {}));
const upper = (s) => s.toUpperCase().replace(/-/g, '_');

const agentNames = (spec) => ({
  orchestrator: spec.name,
  lead: (domainId) => `${spec.name}-lead-${domainId}`,
  specialist: (id) => `${spec.name}-${id}`,
});

export function buildCatalog(spec) {
  const n = agentNames(spec);
  return {
    name: spec.name,
    title: spec.title,
    run_dir: spec.run_dir,
    unit: spec.unit,
    dimensions: spec.dimensions ?? {},
    depths: spec.depths,
    severity: spec.severity,
    evidence_kinds: spec.evidence_kinds,
    output: spec.output,
    domains: Object.fromEntries(spec.domains.map((d) => [d.id, { title: d.title, lead: n.lead(d.id) }])),
    specialists: Object.fromEntries(spec.specialists.map((s) => [n.specialist(s.id), { domain: s.domain, code: s.code, title: s.title }])),
    checks: spec.checks.map((c) => ({ ...c, specialist: n.specialist(c.specialist) })),
  };
}

// an example unit-graph.json for references/unit-graph.md, built from the first kind
function unitExample(spec) {
  const u = spec.unit;
  const fields = Object.fromEntries(Object.entries(u.fields ?? {}).map(([k, text]) => [k, `<${text}>`]));
  const unit = (i) => ({ id: `${u.kinds[0]}-${i}`, kind: u.kinds[0], title: `<short name of ${u.singular} ${i}>`, source: [`<file:line or command that shows it>`], critical: i === 1, ...fields });
  return {
    project: '<project folder name>',
    generated_at: '<ISO date>',
    context: `<one line: what the ${u.plural} belong to>`,
    units: [unit(1), unit(2)],
    ...(u.groups ? { groups: [{ id: 'g1', title: `<${u.groups.singular}: ${u.groups.hint}>`, critical: false, steps: [`${u.kinds[0]}-1`, `${u.kinds[0]}-2`] }] } : {}),
    edges: [{ from: `${u.kinds[0]}-2`, to: `${u.kinds[0]}-1`, via: '<why they are linked>' }],
    out_of_scope: [{ item: '<discovery line left out>', reason: '<verifiable reason>' }],
  };
}

export function buildContext(spec) {
  const n = agentNames(spec);
  const u = spec.unit;
  const required = new Set(u.required ?? []);
  const checksOf = (id) => spec.checks.filter((c) => c.specialist === id)
    .map((c) => ({ id: c.id, title: c.title, depth: c.depth, applies: c.applies ?? [], per: c.per ?? [], when: c.when ?? [], proof: c.proof ?? [] }));
  // frontmatter descriptions are emitted with {{json …}}: free spec text may hold quotes or backslashes
  const title = spec.title ?? spec.name;
  const byOrch = `Launched by the ${spec.name} orchestrator.`;
  return {
    descriptions: {
      mapper: `${title} mapper: inventories every ${u.singular} of the project from an independent discovery command and writes the unit graph, validated by script. ${byOrch}`,
      gap_hunter: `${title} gap hunter: reads the coverage after wave 1, drops the final blockers, finds what the matrix cannot see (missed ${u.plural}, unchecked combinations, unhandled reports) and prepares wave 2. ${byOrch}`,
      controller: `${title} controller: checks every problem raised by the domain leads itself, rejects what is not proven, merges by cause across domains, recalibrates severities and writes the final result with the coverage. ${byOrch}`,
    },
    crew: {
      name: spec.name,
      title,
      description: spec.description ?? '',
      author: spec.author?.name ?? '',
      run_dir: spec.run_dir,
      home_var: `${upper(spec.name)}_HOME`,
      output_var: `${upper(spec.name)}_OUTPUT_DIR`,
      prefix_example: `${spec.name}:`,
    },
    unit: {
      singular: u.singular,
      plural: u.plural,
      kinds: u.kinds ?? [],
      required: u.required ?? [],
      fields: Object.entries(u.fields ?? {}).map(([name, text]) => ({ name, text, required: required.has(name) })),
      critical_when: u.critical_when ?? '',
      groups: u.groups ?? null,
      discover: { command: u.discover.command, notes: u.discover.notes ?? '' },
      example: unitExample(spec),
    },
    dimensions: Object.entries(spec.dimensions ?? {}).map(([id, d]) => ({
      id, from: d.from, field: d.field ?? '', default: 'default' in d ? String(d.default) : '', values: d.from === 'fixed' ? valuesOf(d) : [],
    })),
    depths: Object.entries(spec.depths).map(([id, d]) => ({ id, critical_only: !!d.critical_only, baseline: d.baseline ?? [], extra: d.extra ?? [] })),
    severity: Object.entries(spec.severity).map(([id, text]) => ({ id, text })),
    evidence_kinds: spec.evidence_kinds,
    domains: spec.domains.map((d) => ({
      id: d.id,
      title: d.title,
      upper: d.id.toUpperCase(),
      lead_notes: d.lead_notes ?? '',
      lead: n.lead(d.id),
      description: `${title} domain lead for ${d.title}: splits the cells into batches, launches its specialists, checks and consolidates their reports. ${byOrch}`,
      specialists: spec.specialists.filter((s) => s.domain === d.id).map((s) => ({
        id: s.id, agent: n.specialist(s.id), code: s.code, title: s.title, body: s.body ?? '', checks: checksOf(s.id),
        description: `${title} specialist (${d.title}): ${s.title}. Launched by ${n.lead(d.id)} with a batch of cells.`,
      })),
    })),
    controller_notes: spec.controller_notes,
    guardrails_extra: spec.guardrails_extra,
    output: { ...spec.output, pdf: spec.output.format === 'pdf', github: spec.output.github ?? '' },
    year: new Date().getFullYear(),
  };
}

export function packageJson(spec) {
  return {
    name: spec.name, version: '0.1.0', private: true, type: 'module', engines: { node: '>=18' },
    scripts: { doctor: 'node scripts/doctor.mjs', selftest: 'node tests/selftest.mjs' }, license: 'MIT',
    ...(spec.output.format === 'pdf' ? { dependencies: { 'playwright-core': '^1.49.0' } } : {}),
  };
}

// lets a pushed crew install with `/plugin marketplace add <owner>/<repo>` then `/plugin install <name>@<name>`
export function marketplaceJson(spec) {
  return {
    name: spec.name, owner: spec.author ?? {}, metadata: { description: `Marketplace for the ${spec.name} plugin`, version: '0.1.0' },
    plugins: [{ name: spec.name, source: './', description: spec.description ?? '', version: '0.1.0' }],
  };
}

export function pluginJson(spec) {
  return {
    name: spec.name, version: '0.1.0', description: spec.description ?? '', author: spec.author ?? {}, license: 'MIT',
    keywords: ['crew', 'subagents', spec.name],
  };
}
