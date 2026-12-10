# The `crew.json` format

`crew.json` is the only source of a crew: `generate.mjs` renders every agent, reference and script from it, and regenerating overwrites the generated files. Validate it with:

```bash
node "$CREW_CREATOR_HOME/scripts/generate.mjs" --check crew.json
```

It prints `spec OK: <n> domains, <n> specialists, <n> checks` (exit 0), or one `✗ <path>: <problem>` line per broken rule (exit 1). The reference example is `examples/pr-review/crew.json`.

`domains`, `specialists` and `checks` are non-empty lists of objects; every list of names (`kinds`, `required`, `applies`, `per`, `proof`, `when`, `baseline`, `extra`…) holds non-empty strings. A broken entry is reported by `--check` like any other rule.

All free texts (`description`, `lead_notes`, `body`, check titles, `controller_notes`…) are copied verbatim into the generated agents: write them in English if the crew may be published.

## Patterns

| What | Pattern | Examples |
|---|---|---|
| `name` | `^[a-z0-9][a-z0-9-]*$` (lowercase, digits, dashes) | `pr-review`, `api-audit` |
| every `id` (domains, specialists, checks) | `^[a-z0-9][a-z0-9._-]*$`, unique within its list | `security`, `sec-input`, `sec.input.injection` |
| specialist `code` | `^[A-Z]{2,5}$`, unique across specialists | `LOG`, `SEC`, `AUTHZ` |

## Top level

| Field | Required | Default | Notes |
|---|---|---|---|
| `name` | yes | | Folder name, orchestrator agent name and prefix of every other agent (`<name>-mapper`, `<name>-lead-<domain>`, `<name>-<specialist>`). |
| `title` | no | `name` | Human name, used in agent descriptions and the README. |
| `description` | **yes**, non-empty | | Frontmatter of the orchestrator: one sentence of promise, then `Use for:` and the trigger phrases. This is what makes Claude Code pick the crew. |
| `author` | no | `{}` | `{ "name": "…", "email": "…" }`, copied into `plugin.json`. |
| `run_dir` | no | `.<name>` | Folder created in the reviewed project for runs, e.g. `".api-audit"`. One folder name matching `^\.?[a-z0-9][a-z0-9._-]*$`: no `/`, no `..`. |
| `unit` | yes | | See below. |
| `dimensions` | no | `{}` | See below. |
| `depths` | no | quick, standard, exhaustive | See below. |
| `severity` | no | P0–P3 texts | Object `level → text`; your keys override or add to the defaults (P0 blocks the release, P1 major, P2 noticeable, P3 cosmetic). |
| `evidence_kinds` | no | `["code", "command", "snapshot"]` | Evidence types a report may use. See below. |
| `domains` | yes | | See below. |
| `specialists` | yes | | See below. |
| `checks` | yes | | See below. |
| `controller_notes` | no | `""` | How the controller replays findings (which file to re-read, which command to rerun). |
| `guardrails_extra` | no | `[]` | List of extra rules every agent obeys, e.g. `"Never call a write endpoint on a shared environment."` |
| `output` | no | `{ "format": "md", "dir": "downloads" }` | `format: "md"`: `report.md` and `report.html` stay in the run folder. `format: "pdf"`: also a PDF in the Downloads folder (`<NAME>_OUTPUT_DIR` overrides), and `playwright-core` becomes a dependency of the crew. `dir` only knows `downloads`. `github: "review"`: the orchestrator also posts the result as one review on the pull request with the GitHub CLI (`scripts/github.mjs`: summary body, one inline comment per issue whose `code` evidence is a `file:line` of the diff); only for crews whose unit comes from a pull request. |

## `unit`: what the crew inventories

Each unit is one thing the crew reviews (a changed file, an endpoint, a screen, a doc page, a table…). The mapper lists every unit in `unit-graph.json`; every check becomes one cell per matching unit.

| Field | Required | Notes |
|---|---|---|
| `singular`, `plural` | **yes**, non-empty | Used in every generated text ("every changed file…"). |
| `kinds` | **yes**, non-empty | List of kind ids. A check's `applies` may only name these kinds (or `group`). |
| `fields` | no | Object `field → short description`. Fields the mapper fills on each unit. |
| `required` | no | List of field names; each must be a key of `fields`. The engine refuses a unit missing one. |
| `critical_when` | no | Plain text completing "a unit is critical when it …". Drives `when: ["critical"]` and the `quick` depth. |
| `groups` | no | `{ "singular", "plural", "hint" }`: units that belong together (a concern, a flow, a resource). Only when `groups` is present may a check apply to `group`; such a check gives one cell per group. |
| `discover.command` | **yes**, non-empty | The independent discovery: a shell command run in the project whose output has one candidate per line. Every line must later be the `source` of a unit (or the value of a `required` field), or be skipped with a reason. Prefer output the mapper can cite verbatim: a path, or `path:line` (a leading `./` and the `:line` are ignored when matching). The mapper runs it verbatim in every project the crew reviews and stops if it fails: search from `.` rather than a folder that may not exist, exclude `node_modules` and `.git`, and end a `grep` with `|| true` (no match is exit 1). |
| `discover.notes` | no | What the command misses, and how to classify each line into a kind. |

## `dimensions`: what multiplies the cells

Object `name → definition`. A check lists the dimensions it runs per in `per`; the cells are the cartesian product of their values. Cell ids list dimensions in declaration order.

- **From a field**: `{ "from": "field", "field": "<a key of unit.fields>", "default": "<value>" }`. The values come from the unit's field (a scalar or a list). Empty field: no cell, unless `default` is set, then one cell with that value.
- **Fixed**: `{ "from": "fixed", "values": ["ios", "android"], "by_depth": { "quick": ["ios"] } }`. `values` is a non-empty list (or an object whose keys are the values). `by_depth` keys must be declared depths and their lists a subset of `values`; a depth missing from `by_depth` gets every value. A check may narrow a fixed dimension with `"<name>": [values]`; each value must be one of the dimension's `values`.

`from` must be `field` or `fixed`.

## `depths`: how much a run checks

Your object is merged over the defaults `quick`, `standard`, `exhaustive` (in that order; new depths come after). The merge is per depth, not per key: a depth you declare replaces its default entirely, so restate `"critical_only": true` when you declare `quick`. Order matters: a run at depth D runs every check whose `depth` is D or comes before D.

| Key | Meaning |
|---|---|
| `critical_only` | `true`: only critical units (and units of critical groups) get the checks; the other units get only the `baseline` checks. Default `quick` has it `true`; a declared depth without it is `false`. |
| `baseline` | Check ids run on every unit, whatever their `depth`, when `critical_only` is true; the non-critical units get only these. Each must be an existing check id. |
| `extra` | Check ids added at this depth even if their `depth` comes later. Each must be an existing check id. |

## `evidence_kinds`: what counts as proof

Known kinds keep a fixed rule in the engine: `code` must be a `file:line` that resolves from the project; `command` must carry `ref` (the command) and a non-empty `excerpt` (its output); `screenshot` and `snapshot` must be files that exist. Any other name is a custom kind: free text with a mandatory `ref`.

## `domains`

List of `{ "id", "title", "lead_notes" }`. Each domain gets a lead agent `<name>-lead-<id>`. Every domain must have at least one specialist. `lead_notes`: what matters in this domain and how to recalibrate severities.

## `specialists`

List of `{ "id", "domain", "code", "title", "body" }`.

- `domain` must be a declared domain id; `code` matches `^[A-Z]{2,5}$` and is unique.
- Every specialist must own at least one check.
- `body` is markdown copied into the specialist agent: what to look for, how to prove it, what a `pass` needs. One short intro line, then 4 to 6 `-` bullets (see the example).

## `checks`

List of objects. Each check gives one cell per matching unit (or group) and per dimension value.

| Field | Required | Rule |
|---|---|---|
| `id` | yes | Pattern above, unique. Convention: `<domain prefix>.<topic>[.<detail>]`. |
| `specialist` | yes | A declared specialist id. |
| `title` | yes | One verifiable statement a specialist can prove or disprove on one unit. |
| `applies` | **yes**, non-empty | Kinds from `unit.kinds`, plus `group` when `unit.groups` exists. |
| `depth` | yes | A declared depth (`quick`, `standard`, `exhaustive`, or one of yours). |
| `when` | no | Conditions, all must hold: `critical`, or any key of `unit.fields` (true when the unit's field is non-empty). |
| `per` | no | Declared dimension names. |
| `proof` | no | Kinds from `evidence_kinds`: a `pass` on this check must carry at least one evidence of one of these kinds, or the engine refuses the report. |

## Unit examples

A changed file of a diff (the pr-review example):

```json
"unit": {
  "singular": "changed file", "plural": "changed files",
  "kinds": ["source", "test", "config", "migration", "doc"],
  "required": ["path", "lang"],
  "fields": { "path": "repo-relative path", "lang": "language", "callers": "ids of units that import it" },
  "critical_when": "touches auth, payments, secrets or migrations, or is imported by more than 5 units",
  "groups": { "singular": "concern", "plural": "concerns", "hint": "files that change together for one reason" },
  "discover": { "command": "git diff --name-only $(git merge-base origin/main HEAD)...HEAD" }
}
```

A REST endpoint:

```json
"unit": {
  "singular": "endpoint", "plural": "endpoints",
  "kinds": ["read", "write", "delete", "auth"],
  "required": ["method", "route", "handler"],
  "fields": {
    "method": "HTTP method", "route": "route path with parameters",
    "handler": "file:line of the handler", "roles": "roles allowed to call it", "params": "path, query and body parameters"
  },
  "critical_when": "changes or deletes data, handles authentication, money or personal data, or is reachable without login",
  "groups": { "singular": "resource", "plural": "resources", "hint": "the endpoints that act on the same resource" },
  "discover": {
    "command": "{ grep -rnE \"\\.(get|post|put|patch|delete)\\(|@(Get|Post|Put|Patch|Delete)\\(|@app\\.route\\(\" . --include=*.ts --include=*.js --include=*.py --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist || true; } | cut -d: -f1,2",
    "notes": "One line per route registration (file:line) for Express-style, decorator-based and Flask routes. Skip client calls (an HTTP client's .get) in discovery-skipped.txt. Classify GET as read, POST/PUT/PATCH as write, DELETE as delete, login/logout/token routes as auth."
  }
}
```

A mobile screen:

```json
"unit": {
  "singular": "screen", "plural": "screens",
  "kinds": ["screen", "modal", "sheet"],
  "required": ["route", "file"],
  "fields": { "route": "navigation route name", "file": "component file", "states": "loading, empty, error and success states it can show" },
  "critical_when": "is part of sign-up, payment or account deletion",
  "groups": { "singular": "flow", "plural": "flows", "hint": "screens a user goes through for one task" },
  "discover": {
    "command": "grep -rlE \"createNativeStackNavigator|Stack.Screen|<Screen \" . --exclude-dir=node_modules --exclude-dir=.git || true",
    "notes": "Lists the navigator files; read each and add one unit per registered screen, with the file as source."
  }
}
```

With the mobile screen, `"states"` can feed a dimension (`{ "from": "field", "field": "states", "default": "default" }`) and a fixed `platform` dimension (`["ios", "android"]`, `by_depth.quick: ["ios"]`) doubles the cells only for the checks that list it in `per`.
