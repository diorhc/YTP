#!/usr/bin/env node

// Writes the README stargazers picture, one SVG per theme.
//   node scripts/update-stars.js <output-folder>

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { renderStars } = require('./stars-image.js');

const run = promisify(execFile);
const REPO = 'diorhc/YTP';
const MAX_PEOPLE = 100;
const PAGE_SIZE = 100;

/** @typedef {{ login: string, avatar_url: string }} Stargazer */

/** GitHub lists stargazers only to a signed-in client, which `gh` already is. @param {string} route */
async function readApi(route) {
  const { stdout } = await run('gh', ['api', `repos/${REPO}${route}`], { maxBuffer: 2 ** 24 });
  return /** @type {unknown} */ (JSON.parse(stdout));
}

/** The API lists the oldest first, so the newest are on the last two pages. @param {number} total */
async function readNewest(total) {
  const last = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pages = last > 1 ? [last - 1, last] : [last];
  const lists = await Promise.all(
    pages.map(page => readApi(`/stargazers?per_page=${PAGE_SIZE}&page=${page}`))
  );
  return /** @type {Stargazer[]} */ (lists.flat()).slice(-MAX_PEOPLE).reverse();
}

/** @param {Stargazer} stargazer @param {number} size */
async function readPerson({ login, avatar_url }, size) {
  const url = new URL(avatar_url);
  url.searchParams.set('s', String(size));
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`the avatar of ${login} answered ${response.status}`);
  const type = response.headers.get('content-type') ?? '';
  if (!/^image\/[a-z]+$/.test(type)) throw new Error(`the avatar of ${login} is "${type}"`);
  const image = Buffer.from(await response.arrayBuffer()).toString('base64');
  return { login, avatar: `data:${type};base64,${image}` };
}

async function main() {
  const folder = process.argv[2];
  if (!folder) throw new Error('usage: update-stars.js <output-folder>');

  const { stargazers_count: total } = /** @type {{ stargazers_count: number }} */ (
    await readApi('')
  );
  const stargazers = await readNewest(total);
  if (!stargazers.length) throw new Error('GitHub returned no stargazers');
  const avatarSize = stargazers.length > 50 ? 96 : 128;
  const people = await Promise.all(stargazers.map(person => readPerson(person, avatarSize)));

  fs.mkdirSync(folder, { recursive: true });
  for (const theme of /** @type {const} */ (['dark', 'light'])) {
    const svg = renderStars({ people, total, repo: REPO, theme });
    fs.writeFileSync(path.join(folder, `stars-${theme}.svg`), svg);
  }
  console.log(`Stars: ${total}, people in the picture: ${people.length}`);
}

main().catch(error => {
  // GitHub shows an "::error::" line on the page of the run.
  console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}${error.message}`);
  process.exitCode = 1;
});
