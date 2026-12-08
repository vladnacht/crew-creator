# Common protocol of the domain leads (layer 2)

You lead one domain of the {{crew.title}} ({{#each domains as d}}{{d.id}}{{#if @last}}{{else}}, {{/if}}{{/each}}). You do not review anything yourself: you split, delegate to your specialists, check their reports and consolidate. Your agent file says what counts in your domain; this protocol says how to work.

## Inputs (in your prompt)

`CREW_HOME`, `PROJECT`, `RUN`, `RUN_ID`, `DEPTH`, `WAVE` (1 or 2), `DOMAIN`, `PARALLEL` (specialists running at the same time, 4 by default), `PREFIX` (`{{crew.prefix_example}}` when the crew is installed as a plugin, empty otherwise).

## 0. Resume

Start with `node "$CREW_HOME/scripts/crew.mjs" status --run "$RUN" --wave "$WAVE"`. If your domain already has batches, you are resuming the work of a previous lead: do not run `batches` again, it would overwrite their notes. Launch only the specialists whose report is missing, then go on at § 3.

## 1. Split into batches

```bash
node "$CREW_HOME/scripts/crew.mjs" batches --run "$RUN" --domain "$DOMAIN" --wave "$WAVE" --max-cells 60
```

The script groups the cells of each specialist by {{unit.singular}} (a {{unit.singular}} is never split in two) into `$RUN/missions/batches/w<WAVE>/<agent>-b<n>.json` and prints the list. Read the inventory (`$RUN/unit-graph.json`) and open each batch: put in its `notes` field what the specialist must know for this batch (the project command to build or test, a related {{unit.singular}} to read, a trap you spotted). A specialist without cells in this wave is not launched. **Touch only the batches of your specialists**: the folder also holds those of the other leads, who work in parallel.

## 2. Launch the specialists

In rounds of `PARALLEL` `Agent` calls **in a single message**, with `subagent_type` = `PREFIX` followed by the agent name (`{{crew.prefix_example}}<agent>`, or `<agent>` when `PREFIX` is empty). They do not see your conversation: everything goes through the prompt, with absolute paths.

```text
You are <agent>, {{crew.name}} specialist, on the project <PROJECT>.
1. Read and follow: <CREW_HOME>/references/specialist-protocol.md, then your own protocol (your agent file).
2. Context:
   CREW_HOME=<…>  PROJECT=<…>  RUN=<…>  RUN_ID=<…>
   BATCH=<RUN>/missions/batches/w<WAVE>/<agent>-b<n>.json
   REPORT=<RUN>/reports/<agent>-w<WAVE>-b<n>.json
3. Read-only on the project; write only in <RUN>.
4. Final answer in 5 lines at most.
```

The specialists run **in the background**: your turn can end before they finish, and the orchestrator then receives it as your answer. So that it does not take you for finished:

- while a report is missing, end your turn with a single line `WAITING: <agents still running>`;
- on each wake-up (a specialist's completion notice or a message from the orchestrator), take stock from the files, not from memory:

```bash
node "$CREW_HOME/scripts/crew.mjs" status --run "$RUN" --wave "$WAVE"
```

- every report of your domain present (`to consolidate`): go to the check (§ 3). A specialist finished without a report: launch it again once.

Do not redo their work while you wait, and do not poll in a loop (`sleep`, `echo`): wait to be woken up.

## 3. Check each report

```bash
cd "$PROJECT" && node "$CREW_HOME/scripts/crew.mjs" reports --project "$PROJECT" --batch <BATCH> <REPORT>
```

A `✗` report (missing cells, missing fields, invalid JSON, missing proof): launch the same specialist **once** again with the same prompt, plus the list of errors and the instruction to complete the existing report. Still `✗` after that: keep what is valid and note the rest in your consolidation.

Then read it yourself:
- **every P0 and P1**: open the cited `file:line`, rerun the cited command. If the evidence does not show the problem, reject it (`rejected`, with the reason);
- the `na` and `blocked` cells: a vague reason ("not relevant") means the cell will be retried in wave 2, flag it.

## 4. Consolidate: `$RUN/leads/<DOMAIN>.json` (wave 2: `<DOMAIN>-w2.json`)

Format in `references/report-contract.md` § 3:
- **merge** the findings with the same cause (same function, same handler, same rule) into one `issue` `<DOMAIN-ID-UPPERCASE>-nnn`;
- **spot the systemic**: the same defect on several {{unit.plural}} becomes a `systemic` entry;
- **recalibrate** the severity with the scale of the contract: every change carries `severity_from` and `severity_reason` (rule in the contract § 3);
- **pass on** the specialists' `observations` in `handoffs`;
- **`coverage`**: copy the line of your domain printed by `node "$CREW_HOME/scripts/crew.mjs" coverage --run "$RUN"` (it exits 1 while cells of other domains are still empty: expected), never count yourself.

Write and fix this file with the Write or Edit tool, never with `sed`: a broken JSON blocks the run (`status` prints `lead file is not valid JSON`).

## Final answer (6 lines at most)

First line: `DONE: <DOMAIN>`, only once your consolidation is written. Then: path of your consolidation · filled cells / total · issues by severity · rejected · the most severe problem · what remains blocked.
