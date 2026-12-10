#!/usr/bin/env node
// Environment check of the crew. Only a Node.js older than 18 fails (exit 1);
// a missing browser just means the PDF is skipped (the HTML report is kept),
// a missing gh that the review will not be posted on the pull request.
//
//   node doctor.mjs [--no-install]

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { launchChromium, CREW_HOME } from './lib/browser.mjs';

const install = !process.argv.includes('--no-install');
const readIf = f => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
const catalog = readIf(process.env.CREW_CATALOG || path.join(CREW_HOME, 'references', 'checks.json'));
const pkg = readIf(path.join(CREW_HOME, 'package.json'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

// a plugin is installed without its node_modules: fetch them once
if (install && pkg?.dependencies?.['playwright-core'] && !fs.existsSync(path.join(CREW_HOME, 'node_modules'))) {
  console.log('… installing npm packages (first run)');
  spawnSync(npm, [fs.existsSync(path.join(CREW_HOME, 'package-lock.json')) ? 'ci' : 'install', '--no-audit', '--no-fund'],
    { cwd: CREW_HOME, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' });
}

const [major] = process.versions.node.split('.').map(Number);
console.log(major >= 18 ? `✓ node ${process.versions.node}` : `✗ node ${process.versions.node} (18 or later required)`);

if (catalog?.output?.format === 'pdf') {
  try {
    const { browser, name, channel } = await launchChromium({ quiet: true });
    console.log(`✓ browser: ${name}, channel=${channel}`);
    await browser.close();
  } catch (e) {
    console.log(`✗ no browser (PDF will be skipped; fix: cd ${CREW_HOME} && npm install && npx playwright install chromium)`);
  }
}

if (catalog?.output?.github === 'review') {
  const r = spawnSync('gh', ['auth', 'status'], { encoding: 'utf8' });
  console.log(r.status === 0 ? '✓ gh authenticated' : '✗ gh (the review will not be posted on the pull request; fix: install the GitHub CLI and run `gh auth login`)');
}

console.log(`CREW_HOME=${CREW_HOME}`);
if (major < 18) process.exit(1);
