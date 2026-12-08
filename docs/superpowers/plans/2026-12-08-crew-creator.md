# crew-creator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un plugin Claude Code gratuit qui, depuis un `crew.json`, génère un plugin « crew » autonome à trois couches (orchestrateur → chefs → spécialistes → contrôleur) avec son moteur de matrice, de lots, de validation de rapports et de rapport final.

**Architecture:** `scripts/generate.mjs` valide le spec (`lib/spec.mjs`), rend des gabarits Markdown/JSON (`lib/render.mjs`, moteur `{{…}}` maison) et copie un moteur générique (`templates/scripts/crew.mjs`, port de `qa.mjs` de qa-reviewer où nœuds/flows/viewports deviennent unités/groupes/dimensions déclarées). L'agent `crew-creator` mène l'entretien, écrit `crew.json`, lance la génération et le selftest de la crew produite. L'exemple `examples/pr-review/crew.json` est à la fois la fixture des tests et le gabarit du README.

**Tech Stack:** Node ≥ 18, ESM, zéro dépendance npm dans crew-creator et dans le moteur généré (sauf `playwright-core` dans une crew qui demande le PDF). Tests avec `node --test`. Source de référence à porter : `~/.claude/plugins/marketplaces/qa-reviewer` (lecture seule).

**Spec:** `docs/superpowers/specs/2026-12-08-crew-creator-design.md`

## Global Constraints

- Node ≥ 18 ; aucune dépendance npm dans crew-creator ; dans une crew générée, `playwright-core` seulement si `output.format` vaut `pdf`.
- Fichiers générés en anglais ; les textes du spec (`title`, `body`, `lead_notes`, …) sont recopiés tels quels.
- Agents générés : spécialistes et contrôleur avec `disallowedTools: Agent` ; `model: sonnet` pour chefs et spécialistes, `model: inherit` pour orchestrateur et contrôleur ; `tools` explicites comme dans qa-reviewer.
- Ids : `[a-z0-9][a-z0-9._-]*`. Noms d'agents : `<name>`, `<name>-mapper`, `<name>-lead-<domain>`, `<name>-<specialist>`, `<name>-gap-hunter`, `<name>-controller`.
- Une crew écrit uniquement dans `$PROJECT/<run_dir>/runs/<RUN_ID>/` ; `crew.mjs init` ajoute `<run_dir>/` à `.git/info/exclude`.
- Id de case : `<unit>::<check>[::<dim>=<val>…]`, dimensions dans l'ordre de déclaration du spec. Cases extra : préfixe `X-`.
- Statuts de case : `pass`, `fail`, `na`, `blocked` (rang 3, 4, 2, 1 pour la fusion) ; `na`/`blocked` exigent `reason` ≥ 15 caractères ; `pass` exige `evidence` ; `fail` exige `finding` existant dans le rapport.
- Sévérités du spec (défaut `P0`–`P3`), `confidence` ∈ `high|medium|low`, schéma de finding figé : `id, title, severity, confidence, category, nodes→units, cells, evidence[], repro[], expected, actual, suspected_cause, suggestion`.
- Git : toujours via le skill `conventional-commit` (`~/.claude/skills/conventional-commit/SKILL.md`), jamais d'attribution Claude. Scope des commits : `crew-creator`. Le dépôt est neuf : les commits vont sur `develop` (branche par défaut, vide) jusqu'à la première publication.
- Chemins de preuve dans les rapports : relatifs à `$PROJECT`.

## Review Focus

1. Un `crew.json` avec un `name` contenant une majuscule ou un espace produit des noms d'agents invalides → `validateSpec` doit le refuser (test Task 2).
2. Un champ de dimension `from: field` absent sur une unité sans `default` → aucune case, pas d'exception (test Task 4).
3. `discovery.txt` avec lignes vides ou espaces finaux → ignorées, pas comptées comme orphelines (test Task 3).
4. Un rapport dont `cells` contient une case qui n'est pas dans le lot → refusé avec le message « not in the batch » (test Task 5).
5. Régénérer dans un dossier qui a déjà une crew d'un autre `name` → `generate.mjs` refuse (fichiers `agents/*.md` étrangers) au lieu de mélanger (test Task 6).

---

### Task 1 : Squelette du dépôt et moteur de gabarits

**Files:**
- Create: `package.json`, `LICENSE` (MIT, « Kamal NASSIROU », 2026), `.claude-plugin/plugin.json`, `.gitignore` (existe : `agensi/`, `node_modules/`, `tests/.tmp/`, `.DS_Store`)
- Create: `scripts/lib/render.mjs`
- Test: `tests/render.test.mjs`

**Interfaces:**
- Produces: `render(template: string, ctx: object): string`. Syntaxe : `{{a.b}}` (valeur brute, `''` si absente), `{{json a.b}}` (JSON.stringify, 2 espaces), `{{#each a.list as x}}…{{x.id}}…{{/each}}` (avec `{{@index}}` et `{{@last}}`), `{{#if a.b}}…{{else}}…{{/if}}` (vrai si non vide / non-zéro / tableau non vide). Blocs imbricables. Clé absente du contexte → `Error('unknown variable a.b at line N')` ; un optionnel s'écrit avec `{{#if}}`.
- `package.json` : `{ "name": "crew-creator", "version": "0.1.0", "type": "module", "engines": { "node": ">=18" }, "scripts": { "test": "node --test tests/ && node tests/selftest.mjs", "check": "node scripts/generate.mjs --check examples/pr-review/crew.json" }, "license": "MIT" }`.
- `plugin.json` : `name` `crew-creator`, `version` `0.1.0`, description en une phrase (génère une crew multi-agents avec couverture prouvée), auteur, `homepage`/`repository` `https://github.com/vladnacht/crew-creator`, keywords `subagents, orchestration, generator, qa, review, crew`.

- [ ] **Step 1 : écrire `tests/render.test.mjs`** (`node:test`, `node:assert/strict`) :
  - `render('Hi {{a.b}}', {a:{b:'x'}}) === 'Hi x'`
  - `render('{{json a}}', {a:{k:1}}) === '{\n  "k": 1\n}'`
  - each : `render('{{#each l as x}}{{x}}{{#if @last}}{{else}},{{/if}}{{/each}}', {l:['a','b']}) === 'a,b'`
  - if/else sur tableau vide → branche else
  - clé absente → `assert.throws(/unknown variable a\.z at line 1/)`
  - imbrication each dans each (domaines → spécialistes) rend les deux niveaux
- [ ] **Step 2 : lancer `node --test tests/`** → échec « Cannot find module render.mjs »
- [ ] **Step 3 : implémenter `render` dans `scripts/lib/render.mjs`** (≈ 60 lignes, parse récursif par regex des blocs ouverts/fermés ; pas de dépendance)
- [ ] **Step 4 : `node --test tests/`** → PASS
- [ ] **Step 5 : écrire `package.json`, `LICENSE`, `.claude-plugin/plugin.json`**
- [ ] **Step 6 : commit via le skill conventional-commit** : `feat(crew-creator): scaffold the plugin and the template renderer`. Inclure `docs/superpowers/specs/...` et `docs/superpowers/plans/...`.

---

### Task 2 : Spec `crew.json` : validation et exemple pr-review

**Files:**
- Create: `scripts/lib/spec.mjs`, `scripts/generate.mjs` (mode `--check` seulement pour l'instant)
- Create: `examples/pr-review/crew.json`
- Test: `tests/spec.test.mjs`

**Interfaces:**
- Produces: `validateSpec(spec: object): string[]` (liste de messages ; vide = valide). `loadSpec(file: string): object` (lit, valide, lève avec les messages joints). `normalizeSpec(spec)` : applique les défauts (`severity` P0–P3 du contrat qa-reviewer traduit, `evidence_kinds` `['code','command','snapshot']`, `output` `{format:'md', dir:'downloads'}`, `depths` quick/standard/exhaustive, `unit.groups` absent → pas de groupes, `guardrails_extra` `[]`, `controller_notes` `''`), et retourne l'objet complété. Toutes les tâches suivantes consomment un spec normalisé.
- CLI : `node scripts/generate.mjs --check <crew.json>` → affiche `spec OK: <n> domains, <m> specialists, <k> checks` et code 0, sinon une ligne `✗` par message et code 1.
- Règles (spec § 6.1) : `name` `^[a-z0-9][a-z0-9-]*$` ; ids uniques par collection et pattern `[a-z0-9][a-z0-9._-]*` ; `specialists[].domain` ∈ domains ; `checks[].specialist` ∈ specialists ; `checks[].applies` ⊆ `unit.kinds ∪ {'group'}` (`group` seulement si `unit.groups` déclaré) ; `checks[].per` ⊆ clés de `dimensions` ; `checks[].depth` ∈ clés de `depths` ; `checks[].proof` ⊆ `evidence_kinds` ; `checks[].when` ⊆ `{'critical'} ∪ clés de unit.fields` ; chaque domaine ≥ 1 spécialiste, chaque spécialiste ≥ 1 check ; `depths.*.baseline/extra` ⊆ ids de checks ; `unit.required` ⊆ clés de `unit.fields` ; `dimensions.*.from` ∈ `field|fixed`, `field` → `field` ∈ unit.fields, `fixed` → `values` non vide et `by_depth` ⊆ clés de depths avec valeurs ⊆ values ; `unit.discover.command` chaîne non vide ; `specialists[].code` `^[A-Z]{2,5}$` unique.
- `examples/pr-review/crew.json` : name `pr-review` ; unit `changed file`, kinds `source, test, config, migration, doc`, fields `path, lang, hunks, callers`, required `path, lang`, groups `concern`, discover.command `git diff --name-only $(git merge-base origin/main HEAD)...HEAD` ; dimension `lang` (`from: field`, default `unknown`) ; domaines `correctness, security, tests, maintainability` ; spécialistes (2 par domaine, codes `LOG, DAT, SEC, INP, COV, QLT, RDB, DEP`) ; 16 à 24 checks, dont `cor.compiles` et `sec.secrets` en `baseline` de quick, au moins un check `applies: ["group"]`, au moins un `when: ["critical"]`, au moins un `proof: ["command"]` ; evidence_kinds `code, command, snapshot` ; output `pdf`. Les `body` des spécialistes font 5 à 12 lignes de Markdown chacun (quoi chercher, comment prouver).

- [ ] **Step 1 : écrire `examples/pr-review/crew.json`** conforme à la description ci-dessus
- [ ] **Step 2 : écrire `tests/spec.test.mjs`** :
  - l'exemple est valide (`validateSpec(loadJson(example))` → `[]`)
  - `name: 'PR Review'` → message contenant `name`
  - un check pointant `specialist: 'nope'` → message contenant `nope`
  - `applies: ['group']` sans `unit.groups` → message
  - `per: ['viewport']` non déclaré → message
  - `proof: ['screenshot']` hors `evidence_kinds` → message
  - domaine sans spécialiste → message
  - `normalizeSpec({...minimal sans severity})` → `severity.P0` défini
- [ ] **Step 3 : `node --test tests/`** → échec
- [ ] **Step 4 : implémenter `spec.mjs` et le mode `--check` de `generate.mjs`**
- [ ] **Step 5 : `node --test tests/` et `npm run check`** → PASS, `spec OK: 4 domains, 8 specialists, N checks`
- [ ] **Step 6 : commit** : `feat(crew-creator): validate crew specs and add the pr-review example`

---

### Task 3 : Moteur généré, partie 1 : `init` et `graph-check`

**Files:**
- Create: `templates/scripts/crew.mjs` (fichier copié tel quel dans chaque crew ; lit `../references/checks.json` relatif à lui-même)
- Create: `tests/fixtures/catalog.json` (catalogue dérivé à la main de l'exemple pr-review, format ci-dessous) et `tests/engine.test.mjs`

**Interfaces:**
- Consumes: le catalogue `references/checks.json` d'une crew (produit par Task 6) : `{ name, run_dir, unit: {singular, plural, kinds[], required[], fields{}, critical_when, groups?, discover}, dimensions{}, depths{}, severity{}, evidence_kinds[], domains: { <id>: { title, lead: '<name>-lead-<id>' } }, specialists: { '<name>-<id>': { domain, code, title } }, checks: [ { id, specialist: '<name>-<id>', applies[], when?[], per?[], depth, title, proof?[] , <dim>?: [values] } ] }`. Les clés de `specialists` sont les noms d'agents complets.
- Produces: CLI `node crew.mjs init <project> [--run-id ID]` → imprime `RUN_ID=` et `RUN=`, crée `matrix/ missions/batches missions/wave2 reports leads screens scratch`, écrit `run.json`, exclusion git. `node crew.mjs graph-check <unit-graph.json> [--discovery FILE]` → `graph OK` code 0, ou lignes `[5] <msg>` (schéma) / `[6] <ligne de discovery> is not the source of any unit (add it, or list it in discovery-skipped.txt with a reason)` code 1.
- Format `unit-graph.json` (spec § 6.3) : `{ project, generated_at, context, roles?, units: [{ id, kind, title, source: [string], critical?: bool, ...fields }], groups?: [{ id, title, steps: [unitId], critical? }], edges?: [{from,to}], out_of_scope?: [{item, reason}] }`. Règles [5] : id pattern/unique, `kind` ∈ kinds, `title` et `source` non vides, chaque champ de `unit.required` présent et non vide, `groups.steps` existent, group id ≠ unit id, edges existent. Règle [6] : chaque ligne non vide (trim) de `--discovery` doit être préfixe ou égale d'un `source` d'une unité (comparaison sur le chemin avant `:`), ou figurer dans `<dir du graph>/discovery-skipped.txt` (`<item>\t<reason>`) ou dans `out_of_scope[].item`.

- [ ] **Step 1 : écrire `tests/fixtures/catalog.json`** à la main depuis l'exemple (4 domaines, 8 spécialistes, les checks, dimension `lang`)
- [ ] **Step 2 : écrire les tests `init`/`graph-check` dans `tests/engine.test.mjs`** (helper `engine(args, cwd)` qui lance `templates/scripts/crew.mjs` avec `CREW_CATALOG=tests/fixtures/catalog.json` dans l'env, variable lue par crew.mjs à la place de `../references/checks.json` quand elle est définie) :
  - `init` crée `RUN/reports` et ajoute `.pr-review/` à `.git/info/exclude` du projet temporaire
  - graph valide (2 unités `source`/`test`, 1 groupe) → `graph OK`
  - unité `kind: 'binary'` → `[5]` contenant `binary`
  - unité sans `lang` (required) → `[5]` contenant `lang`
  - discovery `src/a.ts\n\nsrc/zzz.ts  \n` avec unités source `src/a.ts:1` → `[6]` sur `src/zzz.ts` seulement ; avec `discovery-skipped.txt` `src/zzz.ts\tgenerated file` → `graph OK`
- [ ] **Step 3 : lancer** → échec
- [ ] **Step 4 : créer `templates/scripts/crew.mjs`** en portant `init`, `schemaIssues`, `graphCheck`, `parseArgs`, helpers de `qa.mjs` ; retirer profils de viewport, `preexisting`, regex de routes, sweeps ; `KINDS`/`required` lus dans le catalogue
- [ ] **Step 5 : lancer** → PASS
- [ ] **Step 6 : commit** : `feat(crew-creator): engine init and graph-check with independent discovery`

---

### Task 4 : Moteur généré, partie 2 : `matrix` et `batches`

**Files:**
- Modify: `templates/scripts/crew.mjs`
- Test: `tests/engine.test.mjs`

**Interfaces:**
- Produces: `node crew.mjs matrix <unit-graph.json> --run RUN --depth <depth>` → écrit `RUN/matrix/cells.json` `{ depth, generated_at, cells: [{ id, unit, kind, check, agent, domain, dims, title }] }` et `RUN/missions/<agent>.json` `{ agent, domain, wave: 1, cells }` ; imprime une ligne par domaine et `total N cells`. `node crew.mjs batches --run RUN --domain D --wave 1|2 [--max-cells 60]` → `RUN/missions/batches/w<W>/<agent>-b<n>.json` `{ agent, domain, wave, batch, notes: '', checks: {id: title}, cells, units: [unités et groupes concernés, plus les steps des groupes] }`.
- Règles de cases : cible = unités + groupes (`kind: 'group'`) ; `critical_only` garde unités `critical`, groupes `critical` et leurs `steps` ; les autres unités reçoivent seulement `depths[d].baseline` ; `depths[d].extra` ajoute des checks qui ne sont actifs qu'à cette profondeur ; check retenu si `depth` ≤ profondeur (ordre des clés de `depths`) ; `applies` doit contenir le kind ; `when` : `critical` → `unit.critical`, sinon champ non vide ; `per` : dimension `field` → valeur scalaire ou tableau du champ, vide → `default` si déclaré sinon aucune case ; dimension `fixed` → `by_depth[depth]` ∩ `check[dim]` si présent.

- [ ] **Step 1 : tests** :
  - `standard` sur le graph (2 unités dont 1 critique, 1 groupe) → nombre de cases égal au calcul à la main noté dans le test ; une case `::lang=ts` ; une case de groupe `concern-1::cor.group.coherent`
  - unité sans `lang` et dimension avec `default: 'unknown'` → case `::lang=unknown` ; sans `default` (catalogue modifié en mémoire) → aucune case pour ce check, code 0
  - `quick` → seules les unités critiques ont le jeu complet, l'autre n'a que `cor.compiles` et `sec.secrets`
  - `batches --domain correctness` avec `--max-cells 2` → plusieurs lots, aucune unité répartie sur deux lots
- [ ] **Step 2 : lancer** → échec
- [ ] **Step 3 : porter `targetsOf`, `conditionHolds`, `dimValues`, `cartesian`, `cellId`, `matrix`, `batches`** avec les règles ci-dessus (`DIM_ORDER` = ordre des clés de `dimensions`)
- [ ] **Step 4 : lancer** → PASS
- [ ] **Step 5 : commit** : `feat(crew-creator): engine matrix and batches over declared dimensions`

---

### Task 5 : Moteur généré, partie 3 : `reports`, `coverage`, `wave2`, `status`

**Files:**
- Modify: `templates/scripts/crew.mjs`
- Test: `tests/engine.test.mjs`

**Interfaces:**
- Produces: `node crew.mjs reports --project DIR [--batch B.json] <report.json>...` (même sortie que qa.mjs : `✓/✗ <file> … pass= fail= …`, `invalid:` / `dangling evidence:` lignes, code 1 si un rapport est invalide ; lot inféré depuis le nom `<agent>-w<W>-b<n>.json`). `coverage --run RUN` → `matrix/coverage.json` et `matrix/gaps.json`, code 1 s'il reste des cases `empty`. `wave2 --run RUN` → `missions/wave2/<agent>.json` avec `previous` pour les bloquées. `status --run RUN --wave W` → une ligne par domaine (`not started | specialists running | to consolidate | consolidated | lead file is not valid JSON`) et `waiting: …` ou `wave W: every started domain is consolidated`.
- Règles de preuve (spec § 6.1) : `evidence[].kind` ∈ `evidence_kinds` ; `code` → `checkCodeRef` depuis `$PROJECT` ; `screenshot`/`snapshot` → fichier existant ; `command` → `ref` et `excerpt` non vides ; autre → `ref` non vide. Case `pass` d'un check avec `proof` : `evidence` doit être un objet `{ kind, ref, excerpt? }` (ou tableau) dont `kind` ∈ `proof`, validé comme une preuve de finding ; pour les autres checks `evidence` reste une chaîne libre (chemins d'images cités vérifiés comme dans qa.mjs). Catégories de finding : libres (chaîne non vide), plus de liste figée. `observations[].for` ∈ spécialistes du catalogue.

- [ ] **Step 1 : tests** (rapports écrits dans le run de test après `matrix` + `batches`) :
  - rapport complet valide (toutes les cases du lot `pass` avec preuve `code` `src/a.ts:1` existant) → `✓`, code 0
  - case manquante → `✗` et `missing cell`
  - case hors lot → `not in the batch`
  - `pass` sur un check `proof: ['command']` avec `evidence: 'read the code'` → `✗` contenant `proof`
  - preuve `code` `src/a.ts:999` → `dangling evidence` et ligne `beyond end`
  - `fail` sans finding → `✗`
  - JSON invalide → `✗ … invalid JSON`, code 1
  - `coverage` après un rapport partiel → code 1, `gaps.json.empty` non vide ; après rapports complets → code 0
  - `wave2` → `missions/wave2/<agent>.json` avec `previous.reason` sur la bloquée
  - `status` : avant rapport `specialists running`, après rapport `to consolidate`, après `leads/correctness.json` valide `consolidated`, fichier `{` → `lead file is not valid JSON`
- [ ] **Step 2 : lancer** → échec
- [ ] **Step 3 : porter `checkCodeRef`, `inferBatch`, `validateReport`, `reports`, `coverage`, `wave2`, `status`** ; retirer la règle viewport et `CATEGORIES` ; ajouter `proof` et `command`
- [ ] **Step 4 : lancer** → PASS
- [ ] **Step 5 : commit** : `feat(crew-creator): engine report validation, coverage, wave 2 and status`

---

### Task 6 : Rapport final et doctor du moteur généré

**Files:**
- Create: `templates/scripts/report.mjs`, `templates/scripts/lib/browser.mjs` (copie de qa-reviewer, `QA_HOME` renommé `CREW_HOME`), `templates/scripts/doctor.mjs`
- Test: `tests/report.test.mjs`

**Interfaces:**
- Produces: `node report.mjs --run RUN [--out DIR] [--no-pdf]` lit `RUN/consolidated.json` (format § 4 du contrat qa-reviewer : `{ run_id, project, summary, issues: [{ id, title, severity, status: confirmed|plausible, units, cells, merged_from, evidence, repro, expected, actual, cause, verification, retest, suggestion }], systemic[], not_covered[], coverage }`) et `RUN/matrix/coverage.json` ; écrit toujours `RUN/report.md` et `RUN/report.html` ; si `--no-pdf` absent et `catalog.output.format === 'pdf'`, tente `launchChromium` et écrit `<DIR>/<name>-report-<project>-<RUN_ID>.pdf` ; sans navigateur imprime `no browser: HTML kept at … (fix: cd CREW_HOME && npm install && npx playwright install chromium)` et code 0. Contenu : tableau par domaine (coverage), tableau par sévérité, liste des problèmes, une section par problème (repro, attendu, obtenu, cause, re-test), systémique, non couvert. Pas de figures ni vidéos.
- `doctor.mjs` : vérifie node ≥ 18 ; si `package.json` déclare `playwright-core` et `node_modules` absent → `npm ci|install` ; tente le navigateur seulement si `output.format === 'pdf'` (informative, pas bloquante) ; imprime `CREW_HOME=…` ; code 1 seulement si node trop vieux.

- [ ] **Step 1 : tests** : avec un `consolidated.json` de 2 problèmes et un `coverage.json` fixtures, `report.mjs --no-pdf` écrit `report.md` contenant les deux ids et le tableau de couverture ; `report.html` contient `<h2` par problème ; `doctor.mjs` sort code 0 et imprime `CREW_HOME=`
- [ ] **Step 2 : lancer** → échec
- [ ] **Step 3 : porter `report.mjs` et `doctor.mjs`** depuis qa-reviewer, sans figures/vidéos/axe/playwright-cli ; `downloadsDir` conservé (`<NAME>_OUTPUT_DIR` où NAME = name en SCREAMING_SNAKE)
- [ ] **Step 4 : lancer** → PASS
- [ ] **Step 5 : commit** : `feat(crew-creator): engine report and doctor`

---

### Task 7 : Génération : gabarits des agents et références, `generate.mjs` complet

**Files:**
- Create: `templates/agents/{orchestrator,mapper,lead,specialist,gap-hunter,controller}.md`, `templates/references/{lead-protocol,specialist-protocol,report-contract,run-layout,guardrails,unit-graph}.md`, `templates/{SKILL.md,README.md,LICENSE,package.json,plugin.json}`
- Modify: `scripts/generate.mjs`, Create: `scripts/lib/catalog.mjs`
- Test: `tests/generate.test.mjs`

**Interfaces:**
- Consumes: `loadSpec` (Task 2), `render` (Task 1).
- Produces: `buildCatalog(spec) → object` (format de Task 3, noms d'agents complets, `by_depth` complété). `buildContext(spec) → object` : `{ crew: {name, title, description, author, run_dir, home_var: 'PR_REVIEW_HOME', prefix_example: 'pr-review:'}, unit, dimensions: [{id, ...}], depths: [{id, ...}], severity: [{id, text}], evidence_kinds, domains: [{id, title, lead_notes, lead: agentName, specialists: [{id, agent, code, title, body, checks: [...]}]}], controller_notes, guardrails_extra, output, year }`. CLI : `node generate.mjs <crew.json> --out <dir>` → écrit l'arborescence du spec § 6, imprime chaque fichier écrit puis `generated <name> in <dir>: N files`. Refuse (code 1) si `<dir>/agents/` contient un `.md` dont le frontmatter `name` ne commence pas par `<name>` (crew étrangère). Écrase sinon.
- Gabarits : ports en anglais des fichiers qa-reviewer correspondants (`qa-reviewer.md` → orchestrator ; `qa-cartographer.md` → mapper, sans lancement d'app ni balayage, avec `unit.discover` ; `qa-lead-ui.md` + `lead-protocol.md` → lead ; `qa-ui-states.md` + `specialist-protocol.md` → specialist ; `qa-gap-hunter.md`, `qa-controller.md` sans navigateur ; `report-contract.md` sans § 5 ; `run-layout.md` sans sweep/screens de viewport/figures/vidéos ; `guardrails.md` sans les deux lignes navigateur, plus `{{#each guardrails_extra}}`). Variables : voir `buildContext`. L'orchestrateur garde les étapes : préparer (trouver `CREW_HOME`, `doctor`, `PREFIX`, `DEPTH`, `init`) → mapper → `graph-check --discovery` → `matrix` → chefs par groupes de `PARALLEL_LEADS`, attente par notifications, `status`, reprise par `SendMessage` → `coverage`, `wave2`, gap-hunter, chefs vague 2 → contrôleur → `report.mjs` → restitution. Le `lead` rend `{{#each domain.specialists}}` en tableau et `lead_notes` ; le `specialist` rend `body` puis la liste de ses checks (`id`, `title`, `proof`).
- `SKILL.md` généré : frontmatter `name`, `description` = `crew.description`, corps : trois lignes (ce que fait la crew, comment la lancer, où va le rapport) et renvoi à `agents/<name>.md`.

- [ ] **Step 1 : tests** : générer l'exemple dans un tmp →
  - fichiers attendus présents : `agents/pr-review.md`, `agents/pr-review-mapper.md`, 4 `agents/pr-review-lead-*.md`, 8 spécialistes, `agents/pr-review-gap-hunter.md`, `agents/pr-review-controller.md`, 6 références, `scripts/crew.mjs`, `scripts/report.mjs`, `scripts/lib/browser.mjs`, `scripts/doctor.mjs`, `SKILL.md`, `README.md`, `LICENSE`, `package.json`, `.claude-plugin/plugin.json`
  - `references/checks.json` parse et `Object.keys(specialists)` = les 8 noms complets
  - un spécialiste a `disallowedTools: Agent` et `model: sonnet` ; l'orchestrateur `model: inherit` et `tools:` contenant `Agent, SendMessage`
  - aucun fichier généré ne contient `{{` ni `qa-reviewer` ni `QA_HOME`
  - `package.json` généré contient `playwright-core` (output pdf) ; avec `output.format: 'md'` → ne le contient pas
  - dossier contenant `agents/other-crew.md` → code 1, message `foreign crew`
- [ ] **Step 2 : lancer** → échec
- [ ] **Step 3 : écrire les gabarits et `catalog.mjs`, compléter `generate.mjs`**
- [ ] **Step 4 : lancer** → PASS ; relire deux agents générés à la main (orchestrateur, un spécialiste) et corriger ce qui sonne encore QA
- [ ] **Step 5 : commit** : `feat(crew-creator): generate the agents, references and engine of a crew`

---

### Task 8 : Fixture synthétisée et selftest de la crew générée

**Files:**
- Create: `scripts/lib/fixture.mjs`, `templates/tests/selftest.mjs`
- Modify: `scripts/generate.mjs` (appelle `writeFixture`)
- Test: `tests/generate.test.mjs`

**Interfaces:**
- Produces: `writeFixture(spec, catalog, outDir)` écrit `tests/fixture/project/<kind>-sample.txt` (10 lignes numérotées) par kind, `tests/fixture/discovery.txt` (ces chemins, plus une ligne `orphan.txt` **non** incluse par défaut : le selftest l'ajoute lui-même), `tests/fixture/unit-graph.json` (une unité par kind, id `<kind>-1`, `source: ['tests/fixture/project/<kind>-sample.txt:1']`, champs `required` remplis avec `sample`, dimension `field` remplie avec la première valeur plausible (`fixed` : première valeur), première unité `critical: true`, un groupe `group-1` de deux unités si `unit.groups`). Le selftest généré (spec § 6.7) : `init` (`--run-id selftest`), `graph-check` sans discovery → `graph OK` ; avec `discovery.txt` + `orphan.txt` → `[6]` ; `matrix --depth standard` → `total N cells` avec N > 0 ; `batches` pour chaque domaine ; pour chaque lot, écrit un rapport `pass` complet (preuve : objet `{kind: 'code', ref: '<sample>:1'}` quand le check a `proof`, sinon chaîne `'<sample>:1'`) → `reports` `✓` ; puis les quatre plantes (case sans statut, preuve `code` `:999`, `leads/<d>.json` = `{`, unité `kind: 'nope'`) → chacune refusée ; `coverage` → code 0 après rapports complets ; `status` → `consolidated` après un lead valide. Sort code 1 si un check échoue, affiche `✓/✗` par check comme qa-reviewer.

- [ ] **Step 1 : test** dans `tests/generate.test.mjs` : après génération de l'exemple, `node <out>/tests/selftest.mjs` → code 0 et sortie sans `✗`
- [ ] **Step 2 : lancer** → échec
- [ ] **Step 3 : implémenter `fixture.mjs` et le gabarit `templates/tests/selftest.mjs`** (rendu avec `render`, variables : `crew.name`, `unit.kinds`, domaines)
- [ ] **Step 4 : lancer** → PASS
- [ ] **Step 5 : commit** : `feat(crew-creator): synthesize a fixture and a selftest in every generated crew`

---

### Task 9 : L'agent `crew-creator`, la commande, les références et le selftest du plugin

**Files:**
- Create: `agents/crew-creator.md`, `commands/crew-creator.md`, `references/spec.md`, `references/interview.md`, `SKILL.md`, `README.md`
- Create: `tests/selftest.mjs`
- Modify: `package.json` (script `test` déjà prévu)

**Interfaces:**
- `agents/crew-creator.md` : frontmatter `name: crew-creator`, `description` avec déclencheurs (« create a crew », « crée une crew », « I want a team of agents that … », `/crew-creator`), `tools: Bash, Read, Write, Edit, Glob, Grep, AskUserQuestion`, `model: inherit`. Corps : trouver `CREW_CREATOR_HOME` (même boucle que `QA_HOME` : `CLAUDE_PLUGIN_ROOT`, `CREW_CREATOR_HOME`, lien de `~/.claude/agents/crew-creator.md`, cache plugins, `~/crew-creator`) ; lire `references/interview.md` ; mener les 7 questions une par une dans la langue de l'utilisateur, en proposant une réponse à chaque fois ; écrire `<cwd>/crew.json` ; `generate.mjs --check` et corriger jusqu'à `spec OK` ; `generate.mjs crew.json --out <cwd>/<name>` ; `node <out>/tests/selftest.mjs` ; montrer l'arborescence, la commande d'installation locale (`ln -s <out>/agents/*.md ~/.claude/agents/` ou `/plugin install` depuis un marketplace local) et la commande de ZIP pour Agensi (`cd <parent> && zip -r <name>.zip <name> -x '*/node_modules/*' '*/tests/.tmp/*'`). Garde-fous : ne jamais écraser un dossier qui refuse (`foreign crew`), ne pas lancer la crew générée.
- `references/interview.md` : les 7 questions du spec § 5.2 avec, pour chacune, la proposition type que l'agent fait, les défauts, et ce qu'un bon check a (`applies`, `when`, `per`, `proof`, titre vérifiable). `references/spec.md` : le format § 6.1 champ par champ avec les règles de validation et trois mini-exemples d'unité (fichier de diff, endpoint, écran mobile).
- `commands/crew-creator.md` : frontmatter `description`, corps : « Use the Agent tool with subagent_type `crew-creator` (or `crew-creator:crew-creator` when installed as a plugin) and pass the user's request: $ARGUMENTS ».
- `SKILL.md` (racine, pour Agensi) : frontmatter `name: crew-creator`, `description`, corps court renvoyant à `agents/crew-creator.md`. `README.md` : quoi, installation (plugin / symlink), un exemple d'entretien résumé, l'arbre d'une crew générée, lien vers `examples/pr-review`, licence.
- `tests/selftest.mjs` : `rm -rf tests/.tmp` ; `generate.mjs --check examples/pr-review/crew.json` → code 0 ; `generate.mjs examples/pr-review/crew.json --out tests/.tmp/pr-review` → code 0 ; `node tests/.tmp/pr-review/scripts/doctor.mjs --no-install` → code 0 ; `node tests/.tmp/pr-review/tests/selftest.mjs` → code 0 ; trois specs cassés écrits dans `tests/.tmp` (spécialiste inconnu, `name` invalide, `proof` hors evidence_kinds) → `--check` code 1 chacun. Affiche `✓/✗`, code 1 si un échec.

- [ ] **Step 1 : écrire `tests/selftest.mjs`** et le lancer : il ne dépend que de `generate.mjs`, donc attendu PASS dès maintenant ; sinon corriger la tâche fautive avant de continuer.
- [ ] **Step 2 : écrire `references/interview.md`, `references/spec.md`, `agents/crew-creator.md`, `commands/crew-creator.md`, `SKILL.md`, `README.md`**
- [ ] **Step 3 : vérification manuelle** : installer en local (`ln -s $PWD/agents/crew-creator.md ~/.claude/agents/`), ouvrir une session Claude Code dans un dossier vide, demander « crée une crew qui audite les endpoints d'une API REST », dérouler l'entretien en acceptant les propositions, vérifier que `crew.json` est valide, que la crew est générée et que son selftest passe. Noter ce qui a dû être reformulé et le reporter dans `interview.md`.
- [ ] **Step 4 : `npm test`** → PASS (tests unitaires + selftest)
- [ ] **Step 5 : commit** : `feat(crew-creator): interview agent, command, references and plugin selftest`

---

### Task 10 : Publication

**Files:**
- Modify: `README.md` (badge/lien GitHub), `.claude-plugin/plugin.json` (vérifier `repository`)

- [ ] **Step 1 : demander à l'utilisateur la confirmation** de créer le dépôt GitHub public `vladnacht/crew-creator` (action publique), puis `gh repo create vladnacht/crew-creator --public --source . --remote origin --push` via le skill conventional-commit (étape push)
- [ ] **Step 2 : vérifier `git log --branches --not --remotes --format=%B`** sans attribution avant le push
- [ ] **Step 3 : ZIP Agensi** : `zip -r crew-creator.zip crew-creator -x '*/.git/*' '*/node_modules/*' '*/tests/.tmp/*' '*/agensi/*' '*/docs/*'` depuis le dossier parent ; vérifier que `SKILL.md` est à la racine du dossier dans le ZIP
- [ ] **Step 4 : soumettre sur Agensi** avec la recette « upload frais sur /dashboard/submit » (prix : gratuit, catégorie agents-orchestration), puis vérifier « Pending Review »/« Live » dans Creator Studio
