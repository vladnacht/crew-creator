# crew-creator

crew-creator is a Claude Code plugin that builds review crews: multi-agent plugins that check every unit of a project (changed files, API endpoints, screens, doc pages…) with proof, cell by cell. You describe the crew in a short interview; crew-creator writes a `crew.json`, validates it, generates the crew and runs its selftest.

Why a crew rather than one long prompt:

- **Proof-based coverage.** A deterministic engine (`scripts/crew.mjs`) lists the units from an independent discovery command, turns every check into a cell of a matrix, and refuses reports that skip a cell or cite evidence that does not exist. A gap hunter runs a second wave on what is left, and a controller replays every finding before the report.
- **Standalone crews.** A generated crew is a plain plugin folder (agents, references, engine, selftest, `crew.json`) with no dependency on crew-creator. Install it, share it, or zip it for Agensi.

## Install

As a plugin, in Claude Code:

```text
/plugin marketplace add vladnacht/crew-creator
/plugin install crew-creator@crew-creator
```

Or with symbolic links from a clone:

```bash
git clone https://github.com/vladnacht/crew-creator ~/crew-creator
ln -s ~/crew-creator/agents/crew-creator.md ~/.claude/agents/
ln -s ~/crew-creator/commands/crew-creator.md ~/.claude/commands/
```

Requires Node.js 18 or later. No npm dependency.

## Usage

Open Claude Code in an empty folder and ask to "create a crew" (or run `/crew-creator`). Each question comes with a proposal; answering "ok" accepts it. A condensed run:

```text
> /crew-creator a crew that audits the REST API endpoints of a project
1. Purpose: api-audit, "API Audit Crew", triggers "audit the API", "review the REST endpoints"  → ok
2. Unit: endpoint; kinds read, write, delete, auth; required method, route, handler; groups = resources  → ok
3. Domains: security, correctness, contract, tests  → ok
4. Specialists and checks: 5 specialists, 12 checks (table per domain)  → ok
5. Dimensions: role (from the endpoint's roles, default "any"); depths quick / standard / exhaustive  → ok
6. Proof: code, command, snapshot  → ok
7. Output: Markdown report in the run folder  → ok
spec OK: 4 domains, 5 specialists, 12 checks · generated api-audit: 38 files · selftest: all checks passed
```

## What a generated crew contains

The tree of the crew generated from `examples/pr-review/crew.json`:

```text
pr-review/.claude-plugin/plugin.json
pr-review/.gitignore
pr-review/LICENSE
pr-review/README.md
pr-review/SKILL.md
pr-review/agents/pr-review-controller.md
pr-review/agents/pr-review-cor-data.md
pr-review/agents/pr-review-cor-logic.md
pr-review/agents/pr-review-gap-hunter.md
pr-review/agents/pr-review-lead-correctness.md
pr-review/agents/pr-review-lead-maintainability.md
pr-review/agents/pr-review-lead-security.md
pr-review/agents/pr-review-lead-tests.md
pr-review/agents/pr-review-mapper.md
pr-review/agents/pr-review-mnt-deps.md
pr-review/agents/pr-review-mnt-readability.md
pr-review/agents/pr-review-sec-input.md
pr-review/agents/pr-review-sec-vuln.md
pr-review/agents/pr-review-tst-coverage.md
pr-review/agents/pr-review-tst-quality.md
pr-review/agents/pr-review.md
pr-review/crew.json
pr-review/package.json
pr-review/references/checks.json
pr-review/references/guardrails.md
pr-review/references/lead-protocol.md
pr-review/references/report-contract.md
pr-review/references/run-layout.md
pr-review/references/specialist-protocol.md
pr-review/references/unit-graph.md
pr-review/scripts/crew.mjs
pr-review/scripts/doctor.mjs
pr-review/scripts/lib/browser.mjs
pr-review/scripts/report.mjs
pr-review/tests/fixture/discovery.txt
pr-review/tests/fixture/project/config-sample.txt
pr-review/tests/fixture/project/doc-sample.txt
pr-review/tests/fixture/project/migration-sample.txt
pr-review/tests/fixture/project/source-sample.txt
pr-review/tests/fixture/project/test-sample.txt
pr-review/tests/fixture/unit-graph.json
pr-review/tests/selftest.mjs
```

One orchestrator (`pr-review.md`), a mapper, one lead per domain, the specialists, a gap hunter and a controller; the engine in `scripts/`, the check catalog in `references/checks.json`, and a selftest that runs the engine on a fixture synthesized from the spec.

## Regenerate

After generation, the `crew.json` inside the crew folder is the only source. Edit it, then:

```bash
node <crew-creator>/scripts/generate.mjs --check <crew folder>/crew.json
node <crew-creator>/scripts/generate.mjs <crew folder>/crew.json --out <crew folder>
```

`agents/` and `tests/fixture/` are rebuilt from scratch (a renamed specialist leaves no stale agent), the other generated files are overwritten, nothing else is touched. `generate.mjs` only writes into a missing or empty folder, or one whose `crew.json` has the same `name`; anything else is refused as a `foreign crew`. The format and every validation rule are in `references/spec.md`; the interview guide is `references/interview.md`.

## Example

[`examples/pr-review/crew.json`](examples/pr-review/crew.json): a pull request review crew (unit = changed file; domains correctness, security, tests, maintainability; 8 specialists, 21 checks).

## Selftests

```bash
npm test
```

Runs the unit tests, then `tests/selftest.mjs`: it generates the example crew in `tests/.tmp`, runs its doctor and its own selftest, and checks that `generate.mjs --check` refuses broken specs.

## License

MIT, see [LICENSE](LICENSE).
