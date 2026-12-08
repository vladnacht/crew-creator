// The fixture the generated selftest runs the engine on, synthesized from the spec alone:
// one sample file and one unit per kind, the discovery that lists them, a group when the spec has groups.
import fs from 'node:fs';
import path from 'node:path';

export function writeFixture(spec, catalog, outDir) {
  const u = catalog.unit;
  const dir = path.join(outDir, 'tests', 'fixture');
  const files = [];
  const write = (rel, content) => {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
    files.push(f);
  };
  // a field read by a dimension gets its default, so the matrix sees a value it would see in a real run
  const dimValue = Object.fromEntries(Object.values(catalog.dimensions).filter((d) => d.from === 'field')
    .map((d) => [d.field, 'default' in d ? d.default : 'sample']));
  const units = u.kinds.map((kind, i) => {
    const file = `${kind}-sample.txt`;
    const required = (u.required ?? []).map((k) => [k, k === 'path' ? file : dimValue[k] ?? 'sample']);
    return {
      id: `${kind}-1`, kind, title: `Sample ${kind}`, source: [`${file}:1`],
      ...dimValue, ...Object.fromEntries(required), ...(i === 0 ? { critical: true } : {}),
    };
  });
  for (const kind of u.kinds)
    write(`project/${kind}-sample.txt`, Array.from({ length: 10 }, (_, i) => `${i + 1} sample ${kind} line ${i + 1}`).join('\n') + '\n');
  write('discovery.txt', u.kinds.map((k) => `${k}-sample.txt\n`).join(''));
  const graph = {
    project: 'fixture', generated_at: '2026-01-01T00:00:00.000Z', context: `one sample ${u.singular} per kind of ${spec.name}`,
    units,
    ...(u.groups ? { groups: [{ id: 'group-1', title: 'Sample group', steps: units.slice(0, 2).map((x) => x.id) }] } : {}),
  };
  write('unit-graph.json', `${JSON.stringify(graph, null, 2)}\n`);
  return files;
}
