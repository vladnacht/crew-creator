#!/usr/bin/env node
// Posts the result of a run as one review on the pull request: a summary body
// and one inline comment per issue whose `code` evidence points at a line of
// the diff (the others stay in the body). Built only from consolidated.json;
// needs the gh CLI, authenticated. Posts once per run unless --force.
//
//   node github.mjs --run RUN [--pr N] [--repo OWNER/NAME] [--dry-run] [--force]

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CREW_HOME } from './lib/browser.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const has = name => args.includes(`--${name}`);
const fail = (msg, code = 2) => { console.error(msg); process.exit(code); };
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const readIf = f => (fs.existsSync(f) ? readJson(f) : null);
// GitHub renders the body as markdown: a title like "SQL built from <user> input" would lose its tag
const md = s => String(s ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const CATALOG_FILE = process.env.CREW_CATALOG || path.join(CREW_HOME, 'references', 'checks.json');
if (!fs.existsSync(CATALOG_FILE)) fail(`catalog not found: ${CATALOG_FILE}`);
const CATALOG = readJson(CATALOG_FILE);
if (CATALOG.output?.github !== 'review') fail(`this crew does not publish to GitHub (output.github is not "review" in ${CATALOG_FILE})`);
const SEVERITIES = Object.keys(CATALOG.severity || {});

const run = path.resolve(opt('run') || fail('usage: github.mjs --run RUN [--pr N] [--repo OWNER/NAME] [--dry-run] [--force]'));
const cons = readIf(path.join(run, 'consolidated.json')) || fail(`no consolidated.json in ${run}`);
const meta = readIf(path.join(run, 'run.json')) || {};
const runId = meta.run_id || cons.run_id || path.basename(run);
// RUN is <project>/<run_dir>/runs/<RUN_ID>; run.json says so explicitly when it can
const project = meta.project && fs.existsSync(meta.project) ? meta.project : path.resolve(run, '..', '..', '..');
const stateFile = path.join(run, 'github-review.json');
const state = readIf(stateFile);
if (state?.url && !has('force')) fail(`already posted: ${state.url} (use --force to post again)`);

// reads are retried on a network hiccup; the POST is not, since GitHub may have received it
function gh(argv) {
  const tries = argv[0] === 'api' ? 1 : 3;
  let r;
  for (let i = 0; i < tries; i++) {
    r = spawnSync('gh', argv, { cwd: project, encoding: 'utf8' });
    if (r.error?.code === 'ENOENT') fail('gh not found: install the GitHub CLI (https://cli.github.com) and run `gh auth login`');
    if (r.status === 0) return r.stdout;
  }
  return fail(`gh ${argv.slice(0, 2).join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
}
const repoArgs = opt('repo') ? ['--repo', opt('repo')] : [];
const prArgs = opt('pr') ? [opt('pr')] : [];
const pr = JSON.parse(gh(['pr', 'view', ...prArgs, ...repoArgs, '--json', 'number,url,headRefOid']));
const [, owner, repo] = pr.url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\//) || fail(`cannot read owner/repo from ${pr.url}`);

// lines of the new side of the diff, per file: the only places GitHub accepts an inline comment
function diffLines(diff) {
  const files = new Map();
  let ranges;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) { ranges = []; files.set(line.slice(4).replace(/^b\//, '').trim(), ranges); continue; }
    const h = ranges && line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (h) { const start = Number(h[1]); const count = h[2] === undefined ? 1 : Number(h[2]); if (count) ranges.push([start, start + count - 1]); }
  }
  return (file, n) => (files.get(file) || []).some(([a, b]) => n >= a && n <= b);
}
const inDiff = diffLines(gh(['pr', 'diff', ...prArgs, ...repoArgs]));

// first `code` evidence "path:line" (or "path:line-line") of an issue that sits in the diff
function anchor(issue) {
  for (const e of issue.evidence || []) {
    const m = e.kind === 'code' && String(e.ref).match(/^(?:\.\/)?(.+?):(\d+)(?:-\d+)?$/);
    if (m && inDiff(m[1], Number(m[2]))) return { path: m[1], line: Number(m[2]) };
  }
  return null;
}
const field = (label, v) => (v ? `${label}: ${md(v)}\n` : '');
const details = i => field('Expected', i.expected) + field('Actual', i.actual) + field('Cause', i.cause) + field('Suggestion', i.suggestion);

const issues = [...(cons.issues || [])].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || String(a.id).localeCompare(String(b.id)));
const comments = [];
const lines = [];
for (const i of issues) {
  const at = anchor(i);
  const head = `**${md(i.id)}** [${md(i.severity)}] (${md(i.status)}) ${md(i.title)}`;
  if (at) {
    comments.push({ path: at.path, line: at.line, side: 'RIGHT', body: `${head}\n\n${details(i)}`.trim() });
    lines.push(`- ${head} — \`${at.path}:${at.line}\` (inline)`);
  } else {
    const where = (i.evidence || []).map(e => `\`${md(e.ref)}\``).join(', ');
    lines.push(`- ${head}${where ? ` — ${where}` : ''}\n${details(i).replace(/^(.)/gm, '  - $1')}`.trimEnd());
  }
}
const cov = readIf(path.join(run, 'matrix', 'coverage.json'));
const pct = r => (r?.cells ? `${Math.round((100 * (r.cells - r.empty - r.blocked)) / r.cells)} %` : '—');
const table = (head, rows) => `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.map(r => `| ${r.join(' | ')} |`).join('\n')}\n`;
const body = [
  `## ${md(CATALOG.title || CATALOG.name)} — run ${md(runId)}`,
  cons.summary ? md(cons.summary) : '',
  table(['Severity', 'Issues'], SEVERITIES.map(s => [s, issues.filter(i => i.severity === s).length])),
  cov?.by_domain ? table(['Domain', 'Cells', 'Pass', 'Fail', 'Blocked', 'Empty', 'Filled'], Object.entries(cov.by_domain).map(([d, r]) => [d, r.cells, r.pass, r.fail, r.blocked, r.empty, pct(r)])) : '',
  issues.length ? `### Issues\n${lines.join('\n')}` : '### Issues\nNone.',
  cons.systemic?.length ? `### Systemic\n${cons.systemic.map(s => `- ${md(s.title)}`).join('\n')}` : '',
  cons.not_covered?.length ? `### Not covered\n${cons.not_covered.map(n => `- ${md(n.area)}: ${md(n.reason)} — ${md(n.todo)}`).join('\n')}` : '',
  `_${md(CATALOG.name)} review: every issue above was replayed by the controller; the full report is in \`${md(path.relative(project, run) || run)}/report.md\`._`,
].filter(Boolean).join('\n\n');

const payload = { commit_id: pr.headRefOid, event: 'COMMENT', body, ...(comments.length ? { comments } : {}) };
const payloadFile = path.join(run, 'github-review.payload.json');
fs.writeFileSync(payloadFile, `${JSON.stringify(payload, null, 2)}\n`);
const summary = { pr: pr.url, inline: comments.length, in_body: issues.length - comments.length, payload: path.basename(payloadFile) };
fs.writeFileSync(stateFile, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`${has('dry-run') ? 'dry-run: ' : ''}${summary.inline} inline comment(s), ${summary.in_body} issue(s) in the body only, PR ${pr.url}`);
if (has('dry-run')) process.exit(0);

const res = JSON.parse(gh(['api', `repos/${owner}/${repo}/pulls/${pr.number}/reviews`, '--method', 'POST', '--input', payloadFile]));
fs.writeFileSync(stateFile, `${JSON.stringify({ ...summary, url: res.html_url, posted_at: new Date().toISOString() }, null, 2)}\n`);
console.log(`review: ${res.html_url}`);
