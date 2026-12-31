#!/usr/bin/env node
// @ts-check
/**
 * check-legacy-keys — the 4.0.0 removal deadline for pre-3.0 storage keys.
 *
 * src/migrations.js declares the inventory (LEGACY_KEYS) and carries the
 * `@legacy-until 4.0.0` marker. This script reads that inventory and enforces:
 *   - while the version is below 4.0.0: migrations.js exists and the inventory
 *     is well-formed and non-empty;
 *   - at 4.0.0 and above: migrations.js is gone and no src file names a
 *     registered key.
 *
 * It also exports the scanner that scripts/lint-custom-rules.js uses, so the
 * lint rule and the deadline share one definition of "legacy key".
 *
 * Usage:
 *   node scripts/check-legacy-keys.js            -> enforce (exit 1 on failure)
 *   node scripts/check-legacy-keys.js --list     -> print the inventory
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const MIGRATIONS_PATH = path.join(SRC_DIR, 'migrations.js');
const DEADLINE_VERSION = '4.0.0';

/**
 * @typedef {object} LegacyKey
 * @property {string} name logical name (the LEGACY_KEYS property)
 * @property {string} pattern storage key, `{id}` marking a per-item suffix
 */

/**
 * Parse a semver triple into comparable numbers. Non-numeric parts degrade to 0.
 * @param {string} version
 * @returns {[number, number, number]}
 */
function parseVersion(version) {
  const parts = String(version)
    .replace(/^v/, '')
    .split(/[.\-+]/)
    .slice(0, 3)
    .map(p => {
      const n = Number.parseInt(p, 10);
      return Number.isFinite(n) ? n : 0;
    });
  while (parts.length < 3) parts.push(0);
  return /** @type {[number, number, number]} */ (parts);
}

/**
 * Compare two semver triples: -1, 0 or 1.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareVersions(a, b) {
  const [a1, a2, a3] = parseVersion(a);
  const [b1, b2, b3] = parseVersion(b);
  if (a1 !== b1) return a1 < b1 ? -1 : 1;
  if (a2 !== b2) return a2 < b2 ? -1 : 1;
  if (a3 !== b3) return a3 < b3 ? -1 : 1;
  return 0;
}

/**
 * Read the machine-readable LEGACY_KEYS block out of migrations.js.
 * @param {string} source
 * @returns {LegacyKey[]}
 */
function parseLegacyKeys(source) {
  const marker = source.indexOf('const LEGACY_KEYS =');
  if (marker === -1) return [];
  const lines = source.slice(marker).split('\n');
  const entry = /^\s*(\w+)\s*:\s*'([^']*)'\s*,?\s*$/;
  /** @type {LegacyKey[]} */
  const keys = [];
  let started = false;
  for (const line of lines) {
    if (!started) {
      if (!line.includes('{')) continue;
      started = true;
      continue;
    }
    // The block ends on the first line closing the object and the declaration.
    if (/^\s*\}\)?;/.test(line)) break;
    const match = entry.exec(line);
    if (match) keys.push({ name: match[1], pattern: match[2] });
  }
  return keys;
}

/**
 * @returns {LegacyKey[]} the inventory, or [] when migrations.js is absent
 */
function loadLegacyKeys() {
  if (!fs.existsSync(MIGRATIONS_PATH)) return [];
  return parseLegacyKeys(fs.readFileSync(MIGRATIONS_PATH, 'utf8'));
}

/**
 * Locate literal usages of a storage key in one source text.
 * A `{id}` pattern only matches a template literal that interpolates, so the
 * `ytp-random` URL query parameter never counts as the per-list storage key.
 * @param {string} source
 * @param {LegacyKey} key
 * @returns {Array<{ line: number, text: string }>}
 */
function findUsages(source, key) {
  const lines = source.split('\n');
  /** @type {Array<{ line: number, text: string }>} */
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const quote of ["'", '"', '`']) {
      if (key.pattern.includes('{id}')) {
        const prefix = key.pattern.slice(0, key.pattern.indexOf('{id}'));
        if (!line.includes(`${quote}${prefix}`)) continue;
        if (!line.includes('${')) continue;
        hits.push({ line: i + 1, text: line.trim() });
        break;
      }
      if (line.includes(`${quote}${key.pattern}${quote}`)) {
        hits.push({ line: i + 1, text: line.trim() });
        break;
      }
    }
  }
  return hits;
}

/**
 * Every src file naming a registered key.
 * @param {{ exclude?: string[] }} [options]
 * @returns {Array<{ file: string, name: string, line: number, text: string }>}
 */
function findLegacyKeyUsages(options = {}) {
  const exclude = new Set(options.exclude || []);
  const keys = loadLegacyKeys();
  /** @type {Array<{ file: string, name: string, line: number, text: string }>} */
  const found = [];
  if (!fs.existsSync(SRC_DIR)) return found;
  for (const entry of fs.readdirSync(SRC_DIR, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    const rel = `src/${entry.name}`;
    if (exclude.has(rel) || exclude.has(entry.name)) continue;
    const source = fs.readFileSync(path.join(SRC_DIR, entry.name), 'utf8');
    for (const key of keys) {
      for (const hit of findUsages(source, key)) {
        found.push({ file: rel, name: key.name, line: hit.line, text: hit.text });
      }
    }
  }
  return found;
}

/**
 * Evaluate the deadline. Returns human-readable violations.
 * @returns {string[]}
 */
function checkDeadline() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = String(pkg.version || '0.0.0');
  const keys = loadLegacyKeys();
  /** @type {string[]} */
  const errors = [];

  if (compareVersions(version, DEADLINE_VERSION) < 0) {
    if (!fs.existsSync(MIGRATIONS_PATH)) {
      errors.push(
        `src/migrations.js is missing: the pre-3.0 key inventory is required below ${DEADLINE_VERSION}.`
      );
      return errors;
    }
    if (keys.length === 0) {
      errors.push('src/migrations.js declares no LEGACY_KEYS entries.');
    }
    return errors;
  }

  if (fs.existsSync(MIGRATIONS_PATH)) {
    errors.push(
      `src/migrations.js still exists at ${version}: remove the legacy key layer at ${DEADLINE_VERSION}.`
    );
  }
  for (const usage of findLegacyKeyUsages()) {
    errors.push(`${usage.file}:${usage.line} still names the pre-3.0 key '${usage.name}'.`);
  }
  return errors;
}

function main() {
  if (process.argv.includes('--list')) {
    for (const key of loadLegacyKeys()) {
      console.log(`${key.name.padEnd(24)} ${key.pattern}`);
    }
    process.exit(0);
  }

  const errors = checkDeadline();
  if (errors.length) {
    console.error(`\n✗ Legacy key check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`  ${error}`);
    process.exit(1);
  }
  console.log(`✓ Legacy keys: inventory intact, deadline (${DEADLINE_VERSION}) not reached.`);
}

module.exports = {
  DEADLINE_VERSION,
  MIGRATIONS_PATH,
  compareVersions,
  parseVersion,
  parseLegacyKeys,
  loadLegacyKeys,
  findUsages,
  findLegacyKeyUsages,
  checkDeadline,
};

if (require.main === module) {
  main();
}
