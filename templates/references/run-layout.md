# Run folder and shared variables

Every agent uses the same names. Shell variables do not survive from one Bash call to the next: write them again at the top of each command, and always pass **absolute paths** to subagents.

| Name | Value |
|---|---|
| `CREW_HOME` | root of the {{crew.name}} crew (holds `scripts/crew.mjs`), printed by `node $CREW_HOME/scripts/doctor.mjs` |
| `PROJECT` | root of the reviewed project (absolute path) |
| `RUN_ID` | `YYYYMMDD-HHMM` (with a `-2`, `-3`… suffix when the folder exists) |
| `RUN` | `$PROJECT/{{crew.run_dir}}/runs/$RUN_ID` |
| `DEPTH` | {{#each depths as d}}`{{d.id}}`{{#if @last}}{{else}} · {{/if}}{{/each}} |
| `WAVE` | `1` or `2` |
| `PREFIX` | `{{crew.prefix_example}}` when the crew is installed as a plugin, empty otherwise |

## Tree

```
$RUN/
├── run.json                 written by `crew.mjs init`: run id, project, crew, date
├── discovery.txt            raw output of the discovery command (one line = one candidate)
├── discovery-skipped.txt    optional: `<line><TAB><reason>` for each candidate left out
├── unit-graph.json          inventory of the {{unit.plural}} (references/unit-graph.md)
├── graph-check.txt          output of `crew.mjs graph-check` (must end with "graph OK")
├── matrix/cells.json        every cell to fill (generated, never written by hand)
├── matrix/coverage.json     state of each cell after merging the reports
├── matrix/gaps.json         empty or blocked cells, by specialist
├── missions/<specialist>.json                 cells of wave 1
├── missions/wave2/<specialist>.json           cells of wave 2
├── missions/batches/w<WAVE>/<specialist>-b<n>.json   one batch = one specialist launch
├── reports/<specialist>-w<WAVE>-b<n>.json     report of a specialist (references/report-contract.md)
├── reports-check.txt        output of `crew.mjs reports` run by the controller
├── leads/<domain>.json      consolidation of a domain lead (wave 2: <domain>-w2.json)
├── gap-report.md            written by the gap-hunter before wave 2
├── screens/<specialist>/    saved outputs and snapshots used as evidence
├── scratch/                 throwaway proof scripts
├── consolidated.json        output of the controller
├── report.md                final readable report (`scripts/report.mjs`)
└── report.html              {{#if output.pdf}}source of the PDF; the PDF itself goes to the Downloads folder{{else}}the same report as HTML{{/if}}
```

The `{{crew.run_dir}}/` folder is added to `.git/info/exclude` by `crew.mjs init`: nothing is committed in the reviewed project.

## Paths in evidence

Always **relative to `$PROJECT`** (`{{crew.run_dir}}/runs/<id>/screens/<specialist>/output.txt`, `src/app.ts:42`). `crew.mjs reports` resolves them from there and reports those that do not exist.
