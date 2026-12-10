# The interview

Seven questions, asked one at a time, in the user's language. Each question comes with a concrete proposal derived from the earlier answers, so the user can answer "ok" (or "comme tu veux") and move on. Show the proposal as a short list or a small table, never as raw JSON, except at question 4 where a table of checks is the clearest form.

If the user says "just generate it" (or "génère directement"), stop asking: fill every remaining answer with your current proposal and the defaults below, then write `crew.json`.

Everything the user writes in names, titles and notes is copied verbatim into the generated agents. If they intend to publish the crew (Agensi listings are public), write those texts in English and keep secrets, client names and internal URLs out of them.

## 1. Purpose and triggers

Ask: what the crew reviews, when it should start, and what it hands back.

Propose, from the first request:
- `name`: two or three lowercase words with dashes, naming the object and the action (`api-audit`, `docs-audit`, `pr-review`). It becomes the folder and every agent name, so check that `<cwd>/<name>` does not already hold another crew.
- `title`: the name in words, ending in "Crew" (`API Audit Crew`).
- `run_dir`: `.<name>`.
- `author`: `{ "name": "<git config user.name>" }`, only if the user wants their name in the published plugin.
- `description`: one sentence of promise (what is reviewed, by a crew of subagents, every unit covered cell by cell with proof), then `Use for:` and three or four trigger phrases in English plus one or two in the user's language between « ». Model: the `description` of `examples/pr-review/crew.json`.

## 2. The unit

Ask: what one cell is about, what kinds of it exist, what the mapper must record about each one, what makes one critical, and how to list them all.

Propose:
- `singular` / `plural`: the noun the user used for what is reviewed.
- `kinds`: 3 to 5 kinds that change which checks make sense (a read endpoint and a delete endpoint do not get the same checks). Kinds are not tags: if no check would differ between two kinds, merge them.
- `fields` and `required`: what a specialist needs to find the unit without searching (a path, a route, a handler `file:line`) is `required`; what only some checks use (roles, callers, parameters) is a plain field. A field that a dimension or a `when` will read must be in `fields`.
- `critical_when`: the units whose failure would block a release (data loss, security, money, personal data, many dependants).
- `groups`, only if some checks are about several units together (a flow of screens, the endpoints of one resource, the files of one concern).
- `discover.command`: one shell command whose output has one candidate per line, ideally a path or `path:line` the mapper will cite as `source`. Prefer `git`, `find`, `grep -rl` or `grep -rn … | cut -d: -f1,2` over a script. Put in `discover.notes` what the command misses and how to classify each line into a kind.
  The command runs verbatim in every project the crew will review, and the mapper stops if it fails: make it work across the stacks the crew targets (one `grep -E` with an alternative per framework, searched from `.`, excluding `node_modules`, `.git` and build folders, ending with `|| true`). Broad is fine: the mapper skips false positives with a reason; a missed line is not. If a target project is at hand, run the command there once and show the first lines.

The three unit examples at the end of `references/spec.md` (changed file, REST endpoint, mobile screen) are starting points.

## 3. The domains

Ask: which 3 to 5 angles the review needs.

Propose domains from the purpose: the questions a senior reviewer of this unit would ask, grouped into angles that need different skills (correctness, security, tests, docs, performance, accessibility…). For each, write `lead_notes` in two sentences: what makes a finding in this domain real, and what decides its severity (which P0, which P3).

## 4. The specialists and their checks

Ask: confirm or correct the specialists and their checks, domain by domain.

Propose 1 to 5 specialists per domain, one per skill the domain needs (two or more where the critical checks are, one is enough for a narrow domain), each with a `code` of 2 to 5 capitals, a `title`, a `body` and 2 to 4 checks. Show one table per domain: check id, title, applies, when, per, depth, proof. The `body` follows the example: one intro line, then 4 to 6 bullets on what to look for and how to prove it, the last one on what a `pass` needs.

### What a good check has

- **A verifiable title**: a statement about one unit that a specialist can prove or disprove with evidence ("Every write endpoint checks the caller's permission on the object before acting"), not an area ("Authorization") or a wish ("Good error handling").
- **`applies`** to the kinds where the statement makes sense, and only those: a check on request bodies does not apply to `read` endpoints without a body.
- **`when`** only for conditional checks: `critical` for costly checks reserved to critical units, or a field name when the check needs that field to exist (`callers` for a contract check).
- **`per`** only when a dimension really multiplies the work: a permission check per role is three different proofs; a naming check per role is the same proof three times.
- **`depth`** by cost: `quick` for cheap checks that catch release blockers (secrets, compiles, authentication), `standard` for the bulk, `exhaustive` for slow or low-value ones (flakiness, naming, dead code).
- **`proof`** when a `pass` must be backed by a specific evidence kind: `command` when only running something proves it (tests pass, the endpoint answers 401), `code` when a `file:line` does. Leave it out when any evidence will do.
- **Every specialist owns at least one check, every domain at least one specialist**: `--check` refuses the spec otherwise.

## 5. Dimensions and depths

Ask: which axes multiply the cells, and what each depth runs.

Propose a dimension only if a check from question 4 would give a different answer for each value: a role, an environment, a platform, a locale, a language. From a unit field (`from: field`, with a `default` so that units without the field still get one cell; the default names the unrestricted case, e.g. `any` for roles, `default` for states) or a fixed list (`from: fixed`, with `by_depth` to keep `quick` small). No dimension is a fine answer.

Defaults:
- `quick`: `critical_only: true`, `baseline`: the one or two cheapest `quick` checks that protect every unit (secrets, compiles).
- `standard`: `critical_only: false`.
- `exhaustive`: `critical_only: false`, `extra`: the checks you set to `exhaustive` that are worth listing.

## 6. The proof

Ask: what counts as proof, and what a `pass` must show.

Default `evidence_kinds`: `code`, `command`, `snapshot`. Add `screenshot` only for crews that look at a running UI; add a custom kind (free text with a mandatory `ref`) only if the user names one. Then check that every `proof` written at question 4 is in the list. What a `pass` must show beyond the kind goes into the last bullet of each specialist `body`.

## 7. The output

Ask: Markdown or PDF, and, when the crew reviews a pull request, whether the result is also posted on it.

Default `{ "format": "md", "dir": "downloads" }`: `report.md` and `report.html` in the run folder of the reviewed project. `pdf` adds a PDF in the Downloads folder (`<NAME>_OUTPUT_DIR` overrides it) and needs a Chromium, Chrome or Edge at run time; without one the HTML report is kept. `"github": "review"` (only when the unit comes from a pull request, like the changed files of pr-review) makes the orchestrator post the result as one review on the pull request with `gh`: summary body plus one inline comment per issue anchored on a line of the diff.

Default `severity`: keep the four standard texts (P0 blocks the release, P1 major with no workaround, P2 noticeable with a workaround, P3 cosmetic); rewrite them only if the user's domain has its own scale. Default `controller_notes`: how to replay a finding with the crew's evidence kinds (re-read the cited `file:line`, rerun the cited command and compare its output). Default `guardrails_extra`: one line saying what the crew must never do to the reviewed project (it only reads and reports).

## Worked micro-example: docs-audit

Request: "a crew that checks the documentation of my project".

1. `name: docs-audit`, `title: Docs Audit Crew`, `run_dir: .docs-audit`, description "Full audit of a project's documentation (accuracy, completeness, readability) by a crew of subagents, every page covered cell by cell with proof. Use for: audit the docs, check the documentation, « vérifie la doc »."
2. Unit = markdown page. `kinds`: `guide`, `reference`, `tutorial`, `readme` (a tutorial gets a "steps run" check a reference does not). `fields`: `path` (required), `commands` (shell commands the page shows), `links`. `critical_when`: "is the README, the install guide, or is linked from the README". `discover.command`: `find . -name '*.md' -not -path './node_modules/*' -not -path './.git/*'`.
3. Domains: `accuracy` (the page matches the code), `completeness` (nothing a user needs is missing), `readability`.
4. Specialist `acc-commands` (code `CMD`), check `acc.commands.run`: "Every command the page shows runs in the project and gives the output the page describes", `applies: [guide, tutorial, readme]`, `when: [commands]` (only pages that show commands), `depth: standard`, `proof: [command]` (only running it proves it). Specialist `rdb-links` (code `LNK`), check `rdb.links.resolve`: "Every link in the page resolves to an existing file or a reachable URL", `applies` all kinds, `when: [links]`, `depth: quick`, `proof: [command]`.
5. No dimension (a page reads the same for everyone). `quick` baseline: `rdb.links.resolve`.
6. `code`, `command`, `snapshot`: the defaults fit.
7. Markdown.
