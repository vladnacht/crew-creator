# Report contract

Three levels of output: the **specialist report** (layer 3), the **domain lead consolidation** (layer 2), the **controller output** (layer 1). Evidence paths are **relative to `$PROJECT`**.

## 1. Specialist report: `$RUN/reports/<agent>-w<WAVE>-b<n>.json`

```json
{
  "agent": "{{crew.name}}-<specialist>",
  "batch": "b1",
  "run_id": "20261208-1000",
  "generated_at": "2026-12-08T10:42:00Z",
  "cells": [
    { "id": "<unit>::<check>", "status": "fail", "finding": "<CODE>-001" },
    { "id": "<unit>::<check>", "status": "pass",
      "evidence": [{ "kind": "code", "ref": "src/orders.ts:31-40", "excerpt": "if (!items.length) return emptyCart()" }] },
    { "id": "<unit>::<check>", "status": "na",
      "reason": "the file declares no entry point (src/util/format.ts read in full)" },
    { "id": "<unit>::<check>", "status": "blocked",
      "reason": "the test command needs a database the run cannot start (see package.json:12)" }
  ],
  "extra_cells": [
    { "id": "X-<unit>-<slug>", "unit": "<unit>", "title": "<the check you added, as a sentence>",
      "status": "fail", "finding": "<CODE>-002" }
  ],
  "findings": [
    {
      "id": "<CODE>-001",
      "title": "<one line: what is wrong and where>",
      "severity": "P1",
      "confidence": "high",
      "category": "<free word: logic, security, data, test…>",
      "units": ["<unit>"],
      "cells": ["<unit>::<check>"],
      "evidence": [
        { "kind": "code", "ref": "src/orders.ts:31-33", "excerpt": "const total = items.reduce((s, i) => s + i.price) / items.length" },
        { "kind": "command", "ref": "node -e \"require('./src/orders').total([])\"", "excerpt": "TypeError: Reduce of empty array with no initial value" }
      ],
      "repro": ["<step to observe it>", "<next step>"],
      "expected": "<what should happen>",
      "actual": "<what happens>",
      "suspected_cause": "<optional>",
      "suggestion": "<optional>"
    }
  ],
  "observations": [
    { "for": "{{crew.name}}-<other specialist>", "note": "<what you saw outside your scope>" }
  ]
}
```

### The cells (`cells`)

Your batch gives you a list of cells. **Each one must come back with a status**, without exception:

| Status | Means | Required field |
|---|---|---|
| `pass` | checked, compliant | `evidence`: what shows it (an evidence object, or a list of them) |
| `fail` | checked, not compliant | `finding`: id of a finding of this report |
| `na` | the cell does not apply to this {{unit.singular}} | `reason`: why, with what you read to know it (15 characters at least) |
| `blocked` | impossible to check | `reason`: what blocks and what it would take to unblock (15 characters at least) |

`na` and `blocked` are not escape hatches: a vague reason ("no time", "not relevant") is sent back to wave 2.

**Proof rule**: when a check declares `proof` in `references/checks.json` (your agent file shows it in its checks table), a `pass` cell of that check must carry at least one evidence object `{kind, ref, excerpt?}` whose `kind` is one of those listed; `crew.mjs reports` refuses it otherwise.

`extra_cells`: the checks you added yourself because the {{unit.singular}} called for them (id starting with `X-`, with `unit` and `title`). They count in the coverage.

### The findings

| Field | Values |
|---|---|
| `id` | `<CODE>-nnn`, where `CODE` is the specialist's code in `checks.json` |
| `severity` | {{#each severity as s}}`{{s.id}}`{{#if @last}}{{else}} · {{/if}}{{/each}} (scale below) |
| `confidence` | `high` = reproduced and proven · `medium` = seen once or read in the code without a repro · `low` = suspicion to confirm |
| `category` | a short free word that groups findings (`logic`, `security`, `data`, `test`, `docs`…) |
| `units`, `cells` | ids of the inventory and of the cells concerned |
| `evidence[].kind` | one of {{#each evidence_kinds as k}}`{{k}}`{{#if @last}}{{else}}, {{/if}}{{/each}}: `code` (`ref` = `path:line` or `path:start-end`, resolved from `$PROJECT`) · `command` (`ref` = the exact command, `excerpt` = its output, both required) · `snapshot` or `screenshot` (`ref` = a file that exists, relative to `$PROJECT`) · any other kind (`ref` required) |
| `repro` | exact steps to observe the problem, replayable by someone else |
| `expected` / `actual` | what should happen / what happens |
| `suspected_cause`, `suggestion` | optional |

Rules:
- **At least one piece of evidence per finding.** It must show the problem, not only the place.
- `excerpt`: exact copy, 3 lines at most. Never a real secret.
- The same problem seen on several cells = **one** finding listing all its cells.
- What you notice outside your scope goes in `observations`, with the specialist concerned in `for`: an exact name from `references/checks.json`, otherwise `crew.mjs reports` refuses the report. Do not check it yourself.
- **A deliberate, documented gap** (README, comment, ticket): still a finding if it harms users or exposes data. Keep the severity of the real impact, and cite the documentation as `code` evidence so the team decides.

## 2. Severity scale

| Priority | Meaning |
|---|---|
{{#each severity as s}}| **{{s.id}}** | {{s.text}} |
{{/each}}
## 3. Domain lead consolidation: `$RUN/leads/<domain>.json` (wave 2: `<domain>-w2.json`)

```json
{
  "domain": "<domain>",
  "lead": "{{crew.name}}-lead-<domain>",
  "wave": 1,
  "reports": ["{{crew.run_dir}}/runs/20261208-1000/reports/{{crew.name}}-<specialist>-w1-b1.json"],
  "issues": [
    { "id": "<DOMAIN>-001", "title": "<one line>", "severity": "P2",
      "units": ["<unit>", "<unit>"], "merged_from": ["<CODE>-001", "<CODE>-004"],
      "summary": "Same cause in two {{unit.plural}}: …",
      "severity_from": "P3", "severity_reason": "<CODE>-004: <why the impact is higher>" }
  ],
  "systemic": [
    { "title": "<the same defect everywhere>", "merged_from": ["<CODE>-003", "<CODE>-005"] }
  ],
  "handoffs": [
    { "to": "{{crew.name}}-<specialist>", "note": "<observation passed on>" }
  ],
  "rejected": [{ "finding": "<CODE>-006", "reason": "the cited line does not show the problem" }],
  "coverage": "<domain>  42 cells · pass 30 · fail 6 · na 3 · blocked 3 · empty 0"
}
```

`coverage` copies the domain line printed by `crew.mjs coverage`, never a count made by hand.

`severity_from` and `severity_reason` are required as soon as the severity of an issue differs from that of its findings. Raising a severity needs no new evidence if the existing evidence shows the impact; otherwise, have it replayed or keep the original severity.

Coverage vocabulary: a **filled** cell has a status (`pass`, `fail`, `na` or `blocked`); a **covered** cell is filled without being `blocked`. The report gives both.

## 4. Controller output: `$RUN/consolidated.json`

```json
{
  "run_id": "20261208-1000",
  "summary": "<n> problems (P0 <a> · P1 <b> · P2 <c> · P3 <d>) · <x> % of cells filled · <r> rejected · depth <DEPTH>",
  "issues": [
    {
      "id": "ISSUE-001",
      "severity": "P0",
      "status": "confirmed",
      "title": "…",
      "domains": ["<domain>", "<domain>"],
      "units": ["<unit>"],
      "cells": 3,
      "merged_from": ["<DOMAIN>-001", "<DOMAIN>-002"],
      "evidence": [{ "kind": "code", "ref": "src/orders.ts:31" }],
      "repro": ["…"],
      "expected": "…",
      "actual": "…",
      "cause": "src/orders.ts:31 (reduce without an initial value)",
      "verification": "Re-read src/orders.ts:31-33 and reran the cited command: same TypeError",
      "retest": "the steps or command that fail today and will pass once fixed",
      "suggestion": "<optional>"
    }
  ],
  "systemic": [{ "title": "<defect found across the project>", "merged_from": ["ISSUE-004", "ISSUE-011"] }],
  "not_covered": [{ "area": "<cell or area>", "reason": "<why>", "todo": "<what it would take>" }],
  "rejected": [{ "finding": "<CODE>-006", "reason": "…" }],
  "coverage": { "cells": 42, "pass": 30, "fail": 6, "na": 3, "blocked": 3, "empty": 0 }
}
```

`scripts/report.mjs` reads `summary`, `issues`, `systemic` and `not_covered` from this file, and the coverage from `matrix/coverage.json`.

`status`: `confirmed` (the controller saw it) or `plausible` (consistent, not reproduced, kept only if argued).
