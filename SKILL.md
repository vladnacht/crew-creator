---
name: crew-creator
description: "Creates a multi-agent crew plugin (orchestrator, domain leads, specialists, controller and a deterministic coverage engine) from a short interview, validated and selftested before handing it over. Use for: create a crew, I want a team of agents that reviews X, generate a crew from crew.json, /crew-creator; « crée une crew », « je veux une équipe d'agents qui audite X »."
---

# crew-creator

crew-creator builds a review crew for any kind of unit (changed files, API endpoints, screens, doc pages…): an orchestrator, one lead per domain, specialists that fill every cell of a coverage matrix with proof, a gap hunter, a controller that replays every finding, and a Node.js engine that makes skipped cells visible.

Ask Claude Code to "create a crew" (or run `/crew-creator`) and answer seven short questions; each comes with a proposal you can accept as is. crew-creator writes `crew.json`, validates it, generates the crew and runs its selftest. It needs Node.js 18 or later.

You get a standalone plugin folder with its agents, references, engine, selftest and `crew.json`, ready to install with symbolic links or as a plugin, and to zip for Agensi. To change it, edit the `crew.json` inside the crew folder and regenerate.

To run it, read `agents/crew-creator.md` (in this skill's folder) and follow it yourself in the current conversation, from Step 0. Do not launch it as a subagent: the interview has to ask the user questions, which a subagent cannot do.
