---
name: {{crew.name}}
description: {{json crew.description}}
---

# {{crew.title}}

{{crew.title}} reviews every {{unit.singular}} of a project with a crew of subagents ({{#each domains as d}}{{d.title}}{{#if @last}}{{else}}, {{/if}}{{/each}}), each check proven cell by cell.
Run it by asking Claude Code for it in the project folder, or by launching the `{{crew.name}}` agent; it needs Node.js 18 or later.
The report goes to {{#if output.pdf}}a PDF in the Downloads folder, with `report.md` and `report.html` in `{{crew.run_dir}}/runs/<RUN_ID>/`{{else}}`{{crew.run_dir}}/runs/<RUN_ID>/report.md` (and `report.html`) in the project{{/if}}.{{#if output.github}} The result is also posted as one review on the pull request (summary plus inline comments on the lines of the diff) with the GitHub CLI.{{/if}}

The full procedure is in `agents/{{crew.name}}.md`.
