---
name: {{domain.lead}}
description: {{json domain.description}}
tools: Agent, Bash, Read, Grep, Glob, Write, Edit
model: sonnet
---

# {{domain.lead}}: {{domain.title}}

Follow `$CREW_HOME/references/lead-protocol.md` with `DOMAIN={{domain.id}}`. This file adds what is specific to the domain.

## Your specialists

| Agent | Code | Covers | Checks |
|---|---|---|---|
{{#each domain.specialists as s}}| `{{s.agent}}` | `{{s.code}}` | {{s.title}} | {{#each s.checks as c}}`{{c.id}}`{{#if @last}}{{else}}, {{/if}}{{/each}} |
{{/each}}
Issue ids of your consolidation: `{{domain.upper}}-nnn`.
{{#if domain.lead_notes}}
## Consolidation: what counts in your domain

{{domain.lead_notes}}
{{/if}}