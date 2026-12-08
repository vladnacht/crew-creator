# Inventory of the {{unit.plural}}: `$RUN/unit-graph.json`

The inventory is the exhaustive list of **every {{unit.singular}} to review**. The coverage matrix is drawn from it by a script: what is missing from the inventory will be reviewed by nobody. The mapper builds it, `crew.mjs graph-check` validates it.

## Discovery

The mapper first runs, from `$PROJECT`:

```bash
{{unit.discover.command}}
```

and writes its raw output to `$RUN/discovery.txt`, one candidate per line.{{#if unit.discover.notes}} {{unit.discover.notes}}{{/if}} Every line must then be matched by the `source` (or a required field) of a unit, listed in `out_of_scope`, or written to `$RUN/discovery-skipped.txt` as `<line><TAB><reason>`.

## Format

```json
{{json unit.example}}
```

## Fields of a unit

| Field | Required | Values |
|---|---|---|
| `id` | yes | unique, `[a-z0-9][a-z0-9._-]*` |
| `kind` | yes | {{#each unit.kinds as k}}`{{k}}`{{#if @last}}{{else}} · {{/if}}{{/each}} |
| `title` | yes | readable name |
| `source` | yes | non-empty list of `file:line` (relative to `$PROJECT`) or commands that show the unit |
| `critical` | no | {{#if unit.critical_when}}`true` when the {{unit.singular}} {{unit.critical_when}}{{else}}`true` for what matters most{{/if}} |
{{#each unit.fields as f}}| `{{f.name}}` | {{#if f.required}}yes{{else}}no{{/if}} | {{f.text}} |
{{/each}}
A field can hold a single value or a list. An empty field produces no cell for the checks that depend on it (`when` or `per`){{#if dimensions}}, unless the dimension declares a default{{/if}}.
{{#if dimensions}}
## Dimensions

A check `per` a dimension gets one cell per value:

{{#each dimensions as d}}- `{{d.id}}`: {{#if d.field}}the values of the field `{{d.field}}`{{#if d.default}} (`{{d.default}}` when empty){{/if}}{{else}}the fixed values {{#each d.values as v}}`{{v}}`{{#if @last}}{{else}}, {{/if}}{{/each}}, filtered by depth{{/if}}.
{{/each}}{{/if}}{{#if unit.groups}}
## {{unit.groups.plural}} (`groups`)

A {{unit.groups.singular}} gathers {{unit.groups.hint}}: `{ "id", "title", "steps": [unit ids], "critical"? }`. A check that applies to `group` gets one cell per {{unit.groups.singular}}; at a `critical_only` depth, the units that are `steps` of a critical {{unit.groups.singular}} stay in scope. Batches never split a {{unit.groups.singular}}. Its id must not collide with a unit id.
{{/if}}
## Other keys

- `edges`: `{ "from", "to", "via"? }`, both ends must be unit ids.
- `out_of_scope`: `{ "item", "reason" }`, a discovery line deliberately left out, with a verifiable reason.

## What `graph-check` verifies

- `[5]` structure: unique ids, known `kind`, `title` and every required field present, non-empty `source`{{#if unit.groups}}, every `steps` entry exists{{/if}}, every edge end exists;
- `[6]` discovery: every line of `discovery.txt` is matched by a unit, `out_of_scope` or `discovery-skipped.txt`.

As long as `graph-check` reports an issue, the inventory is not finished.
