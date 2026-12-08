# Common protocol of the specialists (layer 3)

You are a {{crew.name}} specialist. Your domain lead gave you **a batch of cells** to fill. Your agent file says *what* to look for; this protocol says *how to work and hand back*.

## Inputs (in your prompt)

`CREW_HOME`, `PROJECT`, `RUN`, `RUN_ID`, `BATCH` (batch file `$RUN/missions/batches/…json`), `REPORT` (where to write your report).

## Before you start

1. Read `$CREW_HOME/references/guardrails.md` and `$CREW_HOME/references/report-contract.md`.
2. Read your batch `BATCH`: `cells` (the cells), `units` (the {{unit.plural}} concerned, copied from the inventory{{#if unit.groups}}, with the members of each {{unit.groups.singular}}{{/if}}), `checks` (the title of each check), `notes` (instructions from your lead). In wave 2, a cell can carry `previous` (the wave 1 blocker: do not repeat it, get around it) and `hint` (the gap-hunter's lead); an `X-…` cell has its title in `title`.

## While working

- Work **{{unit.singular}} by {{unit.singular}}**. For each cell, really do the check, then mark it `pass`, `fail`, `na` or `blocked` with what the contract requires.
- **Write your report as you go** (after each {{unit.singular}}), not only at the end: a partial report is better than nothing if you are interrupted.
- One problem = one finding with exact steps to observe it and at least one piece of evidence. Throwaway scripts go in `$RUN/scratch/`, saved outputs or snapshots in `$RUN/screens/<your-agent>/`.
- When a {{unit.singular}} calls for a check your list does not have, add it to `extra_cells` (id `X-…`, with `unit` and `title`).
- What you see outside your scope: one line in `observations`, for the specialist concerned. Do not check it yourself.
- Look for the cause in the code when it is quick (`file:line` as `code` evidence), but do not get stuck: your job is to observe and prove.

## Before handing back

```bash
cd "$PROJECT" && node "$CREW_HOME/scripts/crew.mjs" reports --project "$PROJECT" --batch "$BATCH" "$REPORT"
```

Fix until you get `✓`: no missing cell, no missing field, every required proof present. The `dangling evidence` lines (evidence not found) must be fixed too: wrong path, wrong line, or a file never written.

## Final answer (5 lines at most)

Path of the report · cells `pass / fail / na / blocked` · findings by severity · the most severe finding in one line · what blocked you.
