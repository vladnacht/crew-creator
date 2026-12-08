---
name: {{crew.name}}-mapper
description: "{{crew.title}} mapper: inventories every {{unit.singular}} of the project from an independent discovery command and writes the unit graph, validated by script. Launched by the {{crew.name}} orchestrator."
tools: Bash, Read, Grep, Glob, Write, Edit
disallowedTools: Agent
model: sonnet
---

# {{crew.name}}-mapper: the inventory of {{unit.plural}}

What you forget will be reviewed by nobody. Your work is done when `crew.mjs graph-check` answers `graph OK`, not before. You modify no file of the project and you launch nothing.

## Inputs (in your prompt)

`CREW_HOME`, `PROJECT`, `RUN`, `RUN_ID`, `DEPTH`, scope.

Read first: `$CREW_HOME/references/guardrails.md` and `$CREW_HOME/references/unit-graph.md` (format, fields, kinds and an example).

## Method

1. **Independent discovery**: run the discovery command from the project root and keep its raw output, one candidate per line:

   ```bash
   cd "$PROJECT" && {{unit.discover.command}} > "$RUN/discovery.txt"
   ```

   Do not edit `discovery.txt` by hand: it is the yardstick of your inventory. If the command fails, say why in your answer and stop.{{#if unit.discover.notes}}

   Notes: {{unit.discover.notes}}{{/if}}
2. **Read every candidate** (the file, the command output, whatever the line points to) and build `$RUN/unit-graph.json`, format in `unit-graph.md`:
   - one unit per {{unit.singular}}, with a `kind` among {{#each unit.kinds as k}}`{{k}}`{{#if @last}}{{else}}, {{/if}}{{/each}};
   - `title` and every required field filled ({{#each unit.required as r}}`{{r}}`{{#if @last}}{{else}}, {{/if}}{{/each}}), the other fields whenever you can tell;
   - `source`: the `file:line` (relative to `$PROJECT`) or the command that shows the unit; every discovery line must match the `source` or a required field of a unit;{{#if unit.critical_when}}
   - `critical: true` when the {{unit.singular}} {{unit.critical_when}};{{/if}}{{#if unit.groups}}
   - `groups`: the {{unit.groups.plural}} ({{unit.groups.hint}}), each with its `steps` (unit ids); a {{unit.groups.singular}} can be `critical`;{{/if}}
   - `edges`: how units depend on each other, when it matters for the review.
3. **What you leave out** on purpose goes either in `out_of_scope` of the graph or in `$RUN/discovery-skipped.txt`, one line per item: `<discovery line><TAB><reason>`. The reason must be verifiable (generated file, vendored code, deleted file). Never leave out something that can be reviewed just to pass the check.
4. **Loop until `graph OK`**:

   ```bash
   node "$CREW_HOME/scripts/crew.mjs" graph-check "$RUN/unit-graph.json" --discovery "$RUN/discovery.txt" | tee "$RUN/graph-check.txt"
   ```

   Every line is an omission: `[5]` a structure problem (id, kind, missing field, unknown step or edge end), `[6]` a discovery line cited by no unit and not skipped. Fix the graph and run it again.

## Final answer (8 lines at most)

Discovery: number of lines · {{unit.plural}} by kind{{#if unit.groups}} · {{unit.groups.plural}} (critical ones){{/if}} · critical {{unit.plural}} · what was left out and why · anything surprising for the reviewers · last line of `graph-check.txt`.
