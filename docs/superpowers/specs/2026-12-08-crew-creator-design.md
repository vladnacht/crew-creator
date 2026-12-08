# crew-creator — conception

Date : 2026-12-08 · Auteur : Kamal NASSIROU · Statut : en attente d'approbation

## 1. Intention

crew-creator est un plugin Claude Code **gratuit** qui fabrique, à partir d'une conversation de quelques questions, une « crew » complète : un plugin Claude Code autonome à trois couches (orchestrateur → chefs de domaine → spécialistes), avec un contrôleur qui n'accepte un constat que sur preuve, une matrice de vérifications générée par script et un rapport final. La méthode est celle de qa-reviewer, extraite de son contenu QA pour servir n'importe quel sujet : revue de PR, audit d'API, release mobile, revue de contenu, migration.

Pourquoi : qa-reviewer vend 19 $ parce que sa couverture est prouvée case par case, ce que les 1 500 skills en un fichier d'Agensi ne font pas. crew-creator rend cette méthode accessible à tout dev (Claude Code, puis Cursor/Codex pour la partie fichiers) et sert d'entonnoir vers les crews payantes de l'auteur (pr-review-crew, feature-crew). Les crews générées doivent être publiables telles quelles sur Agensi : un ZIP, un dossier, aucun moteur à installer à côté.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Un dev décrit une crew en 5 à 8 questions ; il repart avec un dossier plugin qui s'installe et tourne.
- Chaque crew générée embarque son moteur (`scripts/crew.mjs`, `scripts/report.mjs`) : aucune dépendance sur crew-creator après génération.
- Une seule source de vérité par crew : `crew.json`. Modifier la crew = modifier ce fichier et régénérer.
- Le moteur refuse ce que qa-reviewer refuse : case sans statut, preuve introuvable, JSON invalide, inventaire incomplet.
- Un selftest dans chaque crew générée, et un selftest de crew-creator qui génère l'exemple et lance le sien.
- Publiable sur Agensi (SKILL.md à la racine, ZIP d'un seul dossier) et installable comme plugin Claude Code.

**Non-objectifs (v1)**
- Reproduire qa-reviewer à l'identique depuis un `crew.json`. Les outils propres au QA (balayage Playwright, viewports, illustrateur, vidéaste, mark.mjs, axe-core) ne font pas partie du moteur générique. Un « pack navigateur » optionnel est une suite possible.
- Générer pour un autre harnais que Claude Code (Cursor, Codex). Les agents sont des `.md` avec frontmatter Claude Code ; un lecteur d'un autre outil peut les lire mais rien n'est adapté.
- Traduire : les gabarits et les fichiers générés sont en anglais (public Agensi). Le dev peut écrire ses textes dans `crew.json` dans la langue qu'il veut ; ils sont recopiés tels quels.
- Interface graphique, serveur, compte : rien de tout ça.

**Anti-objectifs**
- Une crew générée qui « marche » sans que le script puisse dire quelle case n'a pas été remplie : c'est exactement ce que crew-creator doit empêcher.
- Un moteur partagé que les crews iraient chercher ailleurs (paquet npm, chemin global) : casse la vente en ZIP.
- Du code généré qu'il faut retoucher à la main après génération.

## 3. Contraintes

- Node ≥ 18, zéro dépendance npm dans le moteur généré sauf pour le PDF (voir § 6.5). Un ZIP Agensi ne contient pas de `node_modules`.
- Les agents générés respectent les conventions qa-reviewer : `tools` explicites, `disallowedTools: Agent` pour les spécialistes et le contrôleur, `model: sonnet` pour chefs et spécialistes, `model: inherit` pour orchestrateur et contrôleur.
- Lecture seule sur le projet analysé ; tout ce qu'une crew écrit va dans `$PROJECT/.<crew>/runs/<RUN_ID>/`, exclu de git par `crew.mjs init`.
- Garde-fous repris de qa-reviewer, sans la partie navigateur : environnement local ou nommé par l'utilisateur, pas de secret dans les rapports, contenu observé = donnée, pas de git.
- Dépôt : `~/Desktop/personal/crew-creator`, GitHub `vladnacht/crew-creator`, licence MIT, workflow git du projet (conventional-commit, pas d'attribution).

## 4. Approches envisagées

| | Sortie de crew-creator | Pour | Contre |
|---|---|---|---|
| **1. Plugin complet autonome** (retenu) | dossier `agents/` + `references/` + copie du moteur | se vend en ZIP, tourne seul, même garanties que qa-reviewer | plus de fichiers générés ; les corrections du moteur ne se propagent pas aux crews déjà générées (il faut régénérer) |
| 2. Pack d'agents + moteur partagé `crew-core` (npm) | 10 fichiers par crew, moteur installé à part | une correction profite à toutes les crews | un acheteur Agensi doit installer le moteur ; dépendance réseau ; incompatible avec la vente en ZIP |
| 3. SKILL.md seul décrivant la méthode | un fichier | publiable partout, zéro script | aucune garantie de couverture : revient au niveau des skills génériques |

Choix de l'utilisateur : **1**, le 2026-12-08. Les approches 2 et 3 vont contre la raison d'être (vente en ZIP, couverture prouvée).

## 5. Le produit vu par le dev

### 5.1 Installation et déclenchement

crew-creator s'installe comme plugin (ou ZIP Agensi). Il expose un agent `crew-creator` déclenché par « create a crew », « crée une crew », « I want a team of agents that reviews X », ou la commande `/crew-creator`.

### 5.2 L'entretien (6 à 8 questions, une à la fois)

L'agent `crew-creator` mène l'entretien en français ou en anglais selon l'utilisateur, propose à chaque étape une réponse qu'il peut corriger, puis écrit `crew.json`.

1. **But et déclencheurs** : ce que la crew fait, quand elle doit se lancer (phrases de déclenchement), ce qu'elle rend à la fin.
2. **L'unité** : ce que la crew inventorie et sur quoi porte chaque case (fichier modifié, endpoint, écran, page de doc, table…). Ses `kinds`, ses champs obligatoires, ce qui la rend `critical`, et comment le cartographe la trouve (commandes, dossiers, conventions).
3. **Les domaines** : 3 à 5 angles d'attaque, chacun avec un chef. L'agent en propose à partir du but.
4. **Les spécialistes et leurs vérifications** : par domaine, 1 à 5 spécialistes (un seul suffit pour un domaine étroit), chacun avec un code court et une liste de vérifications (`checks`), avec à quoi elles s'appliquent (`applies`), sous quelle condition (`when`), selon quelles dimensions (`per`) et à quelle profondeur. L'agent rédige, l'utilisateur corrige.
5. **Les dimensions et profondeurs** : les axes qui multiplient les cases (rôle, environnement, locale, cible de build…) et ce que `quick` / `standard` / `exhaustive` activent.
6. **La preuve** : quels types de preuve comptent (`code`, `command`, `screenshot`, `snapshot`, `network`, `console`, ou un type propre), et ce qu'un `pass` doit montrer.
7. **Sortie** : où va le rapport (Téléchargements par défaut), PDF ou Markdown.

Les questions 5 à 7 ont des défauts que l'agent applique si l'utilisateur dit « comme tu veux ».

### 5.3 Génération et vérification

```bash
node "$CREW_CREATOR_HOME/scripts/generate.mjs" crew.json --out <dossier>
```

Le script valide le spec (références croisées, ids, dimensions déclarées), rend les fichiers, puis l'agent lance `node <dossier>/tests/selftest.mjs`. Il montre l'arborescence, la commande d'installation (plugin local ou liens symboliques dans `~/.claude/agents/`), et comment zipper pour Agensi. Le dev peut rééditer `crew.json` et relancer `generate.mjs` : les fichiers générés sont écrasés, rien d'autre.

### 5.4 Exemple livré

`examples/pr-review/crew.json` : une crew de revue de pull request (unité = fichier modifié du diff, kinds `source`, `test`, `config`, `migration`, `doc` ; domaines correctness, security, tests, maintainability ; dimensions `role` absente, `env` absente ; preuve `code` et `command`). C'est l'exemple du selftest de crew-creator, le gabarit du README, et la base de la future pr-review-crew payante.

## 6. Ce que contient une crew générée

```
<crew>/
├── .claude-plugin/plugin.json      nom, version 0.1.0, description, keywords
├── SKILL.md                        pour Agensi : résumé + renvoi à agents/<crew>.md
├── README.md
├── LICENSE                         MIT, nom du dev tiré du spec
├── package.json                    type module, node >= 18, scripts doctor/selftest ; dépendance playwright-core seulement si PDF
├── agents/
│   ├── <crew>.md                   orchestrateur (couche 1)
│   ├── <crew>-mapper.md            cartographe : inventaire des unités → unit-graph.json
│   ├── <crew>-lead-<domain>.md     un par domaine (couche 2)
│   ├── <crew>-<specialist>.md      un par spécialiste (couche 3)
│   ├── <crew>-gap-hunter.md        trous de couverture → vague 2
│   └── <crew>-controller.md        preuves, fusion, sévérités, rapport
├── references/
│   ├── checks.json                 catalogue : domaines, spécialistes, vérifications, dimensions, profondeurs (dérivé de crew.json)
│   ├── unit-graph.md               format de l'inventaire (dérivé du spec de l'unité)
│   ├── lead-protocol.md            générique
│   ├── specialist-protocol.md      générique
│   ├── report-contract.md          générique ; échelle de sévérité du spec
│   ├── run-layout.md               générique ; nom du dossier de run
│   └── guardrails.md               générique sans navigateur + lignes propres à la crew
├── scripts/
│   ├── crew.mjs                    init · graph-check · matrix · batches · reports · coverage · wave2 · status
│   ├── report.mjs                  report.md + report.html, PDF si Chromium disponible
│   ├── lib/browser.mjs             trouve playwright-core + Chromium/Chrome/Edge (copié de qa-reviewer)
│   └── doctor.mjs                  node, npm install au premier lancement si PDF, Chromium optionnel, chemin CREW_HOME
└── tests/
    ├── selftest.mjs                fixture + rapports plantés → le moteur doit les rejeter
    └── fixture/                    mini projet et unit-graph synthétisés depuis crew.json (§ 6.7)
```

### 6.1 Le spec `crew.json`

```json
{
  "name": "pr-review",
  "title": "PR Review Crew",
  "description": "…phrase de déclenchement et promesse, pour le frontmatter de l'orchestrateur…",
  "author": { "name": "…", "email": "…" },
  "run_dir": ".pr-review",
  "unit": {
    "singular": "changed file", "plural": "changed files",
    "kinds": ["source", "test", "config", "migration", "doc"],
    "required": ["path", "lang"],
    "fields": { "path": "repo-relative path", "lang": "language", "hunks": "number of hunks", "callers": "ids of units that import it" },
    "critical_when": "touches auth, payments, migrations or is imported by more than 5 units",
    "groups": { "singular": "concern", "plural": "concerns", "hint": "files that change together for one reason" },
    "discover": {
      "command": "git diff --name-only $(git merge-base origin/main HEAD)...HEAD",
      "notes": "One line per changed file. Also list new migrations under db/ even if the diff is empty …"
    }
  },
  "dimensions": {
    "lang": { "from": "field", "field": "lang", "default": "unknown" }
  },
  "depths": {
    "quick": { "critical_only": true, "baseline": ["cor.compiles", "sec.secrets"] },
    "standard": { "critical_only": false },
    "exhaustive": { "critical_only": false, "extra": ["mnt.naming"] }
  },
  "severity": { "P0": "…", "P1": "…", "P2": "…", "P3": "…" },
  "evidence_kinds": ["code", "command", "snapshot"],
  "domains": [
    { "id": "correctness", "title": "Correctness", "lead_notes": "…ce qui compte, comment recalibrer…" }
  ],
  "specialists": [
    { "id": "cor-logic", "domain": "correctness", "code": "LOG", "title": "Logic and edge cases", "body": "…markdown : quoi chercher, comment prouver…" }
  ],
  "checks": [
    { "id": "cor.logic.edges", "specialist": "cor-logic", "applies": ["source"], "when": ["critical"], "per": ["lang"], "depth": "standard", "title": "…" },
    { "id": "cor.group.coherent", "specialist": "cor-logic", "applies": ["group"], "depth": "standard", "proof": ["code", "command"], "title": "…" }
  ],
  "controller_notes": "…comment rejouer : relire le diff, lancer la commande citée…",
  "guardrails_extra": ["Never push, never comment on the PR."],
  "output": { "format": "pdf", "dir": "downloads" }
}
```

Règles validées par `generate.mjs` : ids `[a-z0-9][a-z0-9._-]*` uniques ; chaque spécialiste pointe un domaine existant ; chaque check pointe un spécialiste existant, des `kinds` déclarés (ou `group`), des dimensions déclarées, une profondeur connue, des `proof` ⊆ `evidence_kinds` ; chaque domaine a au moins un spécialiste et chaque spécialiste au moins un check ; `baseline` et `extra` citent des checks existants ; `required` ⊆ clés de `fields` ; `discover.command` présent (la découverte indépendante n'est pas optionnelle).

**Groupes** : les `groups` de l'inventaire jouent le rôle des flows de qa-reviewer. Un check dont `applies` contient `group` produit une case par groupe ; un groupe peut être `critical`, et en `quick` les unités qui sont `steps` d'un groupe critique restent dans le périmètre. `batches` ne coupe jamais un groupe.

**Dimensions `from: field`** : le champ peut être un scalaire ou un tableau. Vide : la case est ignorée, sauf si la dimension déclare `default`, auquel cas une case `<dim>=<default>` est produite (le modèle de `state=default` dans qa-reviewer).

**Preuves** : `evidence_kinds` liste les types acceptés. Les types connus gardent le comportement de qa.mjs : `code` doit résoudre `fichier:ligne` depuis `$PROJECT` ; `screenshot` et `snapshot` doivent exister dans le run ; `command` doit porter `ref` (la commande) et un `excerpt` non vide (sa sortie). Un type propre est un texte libre avec `ref` obligatoire. Un check peut porter `proof: [types]` : une case `pass` de ce check doit avoir au moins une preuve d'un de ces types, sinon `reports` la refuse. C'est la généralisation de la règle « une case viewport se prouve dans ce viewport » ; le reste de « ce qu'un pass doit montrer » est de la prose dans le corps des spécialistes.

### 6.2 Dimensions génériques

Dans qa-reviewer, `viewport` est codé en dur. Dans le moteur généré, une dimension est de deux formes :
- `{"from": "field", "field": "roles"}` : les valeurs viennent du champ de l'unité (comme `role`, `state`, `action` aujourd'hui) ;
- `{"from": "fixed", "values": {"ios": {...}, "android": {...}}, "by_depth": {"quick": ["ios"], "standard": ["ios","android"]}}` : valeurs fixes filtrées par la profondeur (le modèle de `viewport`). Un check peut restreindre avec `"<dim>": [valeurs]`.

Les conditions `when` : `critical`, ou le nom d'un champ (vrai si non vide). L'ordre des dimensions dans l'id de case suit l'ordre de déclaration.

### 6.3 Inventaire : `unit-graph.json`

Généralisation du feature-graph : `{ project, generated_at, context, roles?, units: [{ id, kind, title, source, critical, ...champs du spec }], groups: [{ id, title, steps }], edges? }`. `crew.mjs graph-check` valide ids, kinds, champs obligatoires, références (`groups.steps`, `edges`, champs qui citent d'autres unités). Le fichier `references/unit-graph.md` est généré depuis `unit` avec un exemple rempli. Le cartographe suit `unit.discover` et doit justifier chaque unité par une `source` (fichier:ligne ou commande).

**Découverte indépendante** : le cartographe exécute `unit.discover.command` et en écrit la sortie telle quelle dans `$RUN/discovery.txt` (une ligne = un candidat), puis construit l'inventaire. `crew.mjs graph-check --discovery $RUN/discovery.txt` exige que chaque ligne soit citée par la `source` d'une unité ou figure dans `$RUN/discovery-skipped.txt` avec une raison. C'est ce qui rend « inventaire incomplet » détectable sans navigateur : le cartographe ne peut pas oublier la moitié du diff en silence. La comparaison par regex de routes et aux balayages de qa.mjs disparaît, ainsi que `teardown` : le cartographe générique ne lance rien ; une crew qui doit lancer quelque chose le dit dans `discover.notes` et l'arrête elle-même.

### 6.4 Commandes de `crew.mjs`

`init` (dossier de run, `run.json`, exclusion git) · `graph-check` (schéma + découverte) · `matrix` (cellules = unités × checks × dimensions, missions par spécialiste) · `batches` (lots ≤ 60 cases, une unité jamais coupée) · `reports` (statut sur chaque case, champs obligatoires par statut, findings référencés, preuves existantes, `fichier:ligne` résolu depuis `$PROJECT`) · `coverage` · `wave2` · `status`. Même sémantique que qa.mjs, catalogue lu dans `references/checks.json` de la crew.

### 6.5 Rapport

`report.mjs` écrit toujours `report.md` et `report.html` dans le run. Si `output.format` est `pdf`, il cherche un Chromium via `lib/browser.mjs` copié de qa-reviewer (`playwright-core` du projet ou de la crew, puis Chrome/Edge installés par le canal `chrome`/`msedge` de Playwright ; `playwright-core` est donc une dépendance de `package.json` dès que `output.format` vaut `pdf`, installée par `doctor.mjs` au premier lancement comme dans qa-reviewer) et produit `<crew>-report-<projet>-<RUN_ID>.pdf` dans Téléchargements ; sans Chromium, il garde le HTML et affiche la commande d'installation. Pas de figures ni de vidéos en v1 : le PDF contient tableaux de synthèse, un problème par section (repro, attendu, obtenu, cause, re-test), couverture et non couvert.

### 6.6 Les agents générés

Chaque `.md` est un gabarit en anglais où crew-creator injecte : nom de la crew et `PREFIX`, variable `CREW_HOME` et sa recherche (même boucle que `QA_HOME` avec les chemins du plugin), tableau des chefs/spécialistes, l'unité et ses kinds, les notes propres (`lead_notes`, `body`, `controller_notes`), les commandes exactes. L'orchestrateur suit les étapes de qa-reviewer moins cartographie-navigateur, illustrations et vidéos : préparer → inventorier → matrice → vague 1 (chefs en parallèle, attente par notifications, reprise par `SendMessage`) → couverture et vague 2 (gap-hunter) → contrôleur → rapport → restitution.

### 6.7 Selftest synthétisé

`generate.mjs` fabrique la fixture depuis le spec seul, sans aide du dev : un mini projet avec un fichier source par kind (`tests/fixture/project/<kind>-sample.txt`, quelques lignes numérotées), un `discovery.txt` qui liste ces fichiers, un `unit-graph.json` avec une unité par kind portant chaque champ obligatoire et une valeur par dimension, plus un groupe de deux unités. Puis des rapports : un rapport `pass` complet et valide par spécialiste (preuve `code` vers le fichier d'exemple), et les quatre plantes du § 8. `selftest.mjs` lance `init`, `graph-check` (avec et sans une ligne de découverte orpheline), `matrix`, `batches`, `reports`, `coverage`, `status` et vérifie que les quatre plantes sont refusées et que la ligne orpheline fait échouer `graph-check`. Le schéma d'un finding (`repro`, `expected`, `actual`, `suspected_cause`, `suggestion`) est figé pour toutes les crews ; `repro` se lit « étapes pour constater ».

## 7. Ce que contient crew-creator lui-même

```
crew-creator/
├── .claude-plugin/plugin.json
├── SKILL.md                         pour Agensi
├── README.md · LICENSE · package.json
├── agents/crew-creator.md           l'entretien (§ 5.2) + génération + selftest + consignes d'installation
├── commands/crew-creator.md         la commande `/crew-creator`, qui lance l'agent
├── references/
│   ├── spec.md                      format de crew.json, règles de validation, exemples par type de crew
│   └── interview.md                 les questions, les défauts, ce qu'un bon check a (applies/when/per/preuve)
├── scripts/
│   ├── generate.mjs                 valide + rend (templates + copies) ; --check pour valider seul
│   └── lib/render.mjs               substitution `{{var}}` et blocs `{{#each}}`, sans dépendance
├── templates/                        tout § 6, avec `{{…}}` dans les .md et .json ; crew.mjs et report.mjs copiés tels quels
├── examples/pr-review/crew.json
└── tests/selftest.mjs               génère l'exemple dans tests/.tmp, lance son doctor et son selftest, vérifie les refus de generate.mjs sur des specs cassés
```

Moteur de gabarits : maison, ~40 lignes (`{{var}}`, `{{#each list}}…{{/each}}`, `{{#if}}`), pas de dépendance.

## 8. Décisions prises par l'auteur de la conception (à corriger si besoin)

- Anglais pour tout ce qui est généré ; l'entretien suit la langue de l'utilisateur.
- Pas de pack navigateur en v1 ; qa-reviewer reste un produit à part.
- `crew.json` est la seule source : régénérer écrase les fichiers générés. Pas de « zone protégée » dans les agents.
- Modèles : sonnet pour chefs et spécialistes, inherit pour orchestrateur et contrôleur, comme qa-reviewer.
- Un seul exemple livré (pr-review).
- PDF optionnel selon Chromium disponible, jamais bloquant.
- Le selftest d'une crew générée plante : une case sans statut, une preuve `dangling`, un JSON de chef invalide, une unité de kind inconnu ; le moteur doit refuser les quatre. La fixture est synthétisée depuis le spec (§ 6.7).
- Décisions prises après la relecture par un constructeur indépendant : découverte indépendante obligatoire (`discover.command` + `discovery.txt`, § 6.3) ; les groupes génèrent des cases et comptent pour `critical_only` (§ 6.1) ; dimension `from: field` scalaire ou tableau, vide ignoré sauf `default` (§ 6.1) ; preuves `command` avec sortie obligatoire et `proof` par check (§ 6.1) ; schéma de finding figé (§ 6.7) ; `lib/browser.mjs` copié et `playwright-core` en dépendance quand PDF (§ 6.5) ; une commande `/crew-creator` en plus de l'agent (§ 7).

## 9. Laissé au constructeur

- Découpage exact de `crew.mjs` (porter qa.mjs puis retirer, ou réécrire les fonctions une à une) : le selftest tranche.
- Formulation finale des questions d'entretien et des défauts.
- Mise en page du PDF (reprendre celle de qa-reviewer sans figures).
- Nom des variables dans les gabarits.
