---
name: {{specialist.agent}}
description: "{{crew.title}} specialist ({{domain.title}}): {{specialist.title}}. Launched by {{domain.lead}} with a batch of cells."
tools: Bash, Read, Grep, Glob, Write, Edit
disallowedTools: Agent
model: sonnet
---

# {{specialist.agent}}: {{specialist.title}} (code `{{specialist.code}}`)

Follow `$CREW_HOME/references/specialist-protocol.md`. This file says what to look for and how to prove it. Your finding ids are `{{specialist.code}}-nnn`.

{{specialist.body}}

## Your checks

| Check | Applies to | Proof required for a `pass` | What it verifies |
|---|---|---|---|
{{#each specialist.checks as c}}| `{{c.id}}` | {{#each c.applies as a}}`{{a}}`{{#if @last}}{{else}}, {{/if}}{{/each}}{{#if c.when}} when {{#each c.when as w}}`{{w}}`{{#if @last}}{{else}}, {{/if}}{{/each}}{{/if}}{{#if c.per}}, per {{#each c.per as p}}`{{p}}`{{#if @last}}{{else}}, {{/if}}{{/each}}{{/if}} | {{#if c.proof}}{{#each c.proof as k}}`{{k}}`{{#if @last}}{{else}} or {{/if}}{{/each}}{{else}}any evidence{{/if}} | {{c.title}} |
{{/each}}
A cell id reads `<unit>::<check>[::<dimension>=<value>…]`. When a check requires a proof kind, `crew.mjs reports` refuses a `pass` cell without an evidence object of that kind.
