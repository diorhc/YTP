#!/usr/bin/env node

// Writes the GreasyFork install count and the package version into the README badges.
//   node scripts/update-greasyfork-badges.js [readme-path]

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
// greasyfork.org only redirects JSON requests to the api host and may refuse CI runners.
const SOURCES = [
  'https://api.greasyfork.org/scripts/537017.json',
  'https://greasyfork.org/scripts/537017.json',
];

/** @param {string} text @param {string} name @param {string} value */
function setBadge(text, name, value) {
  const pattern = new RegExp(`(img\\.shields\\.io/badge/${name}-).+?(-blue\\?)`, 'g');
  if (!pattern.test(text)) throw new Error(`README has no "${name}" badge`);
  // A hyphen or an underscore inside a shields.io value is written twice.
  const safe = encodeURIComponent(value.replace(/[-_]/g, '$&$&'));
  return text.replace(pattern, (_match, start, end) => `${start}${safe}${end}`);
}

/** @param {string} source @returns {Promise<number>} */
async function fetchInstalls(source) {
  const response = await fetch(source, {
    headers: { accept: 'application/json', 'user-agent': 'YTP-badges' },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`answered ${response.status}`);
  const data = /** @type {{ total_installs?: number }} */ (await response.json());
  const installs = data.total_installs;
  if (!installs || !Number.isSafeInteger(installs) || installs < 0)
    throw new Error('no install count');
  return installs;
}

/** @returns {Promise<number>} */
async function readInstalls() {
  const problems = new Set();
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 5000 * attempt));
    for (const source of SOURCES) {
      try {
        return await fetchInstalls(source);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        problems.add(`${new URL(source).host}: ${reason}`);
      }
    }
  }
  throw new Error([...problems].join('; '));
}

async function main() {
  const readme = path.resolve(process.argv[2] || path.join(ROOT, 'README.md'));
  const installs = await readInstalls();
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  const before = fs.readFileSync(readme, 'utf8');
  const after = setBadge(setBadge(before, 'downloads', String(installs)), 'version', version);
  if (after !== before) fs.writeFileSync(readme, after);
  console.log(
    `Badges ${after === before ? 'already current' : 'updated'}: ${installs}, ${version}`
  );
}

main().catch(error => {
  // GitHub shows an "::error::" line on the page of the run.
  console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}${error.message}`);
  process.exitCode = 1;
});
