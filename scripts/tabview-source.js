#!/usr/bin/env node
// @ts-check
/**
 * The page-realm Tabview core as injectable text.
 *
 * src/tabview.js is a plain source file (linted and type-checked with the
 * rest of src/) that is NOT part of build.order.json. build.js inlines it into
 * the bundle as a string literal, and the test harness seeds the same global
 * from this reader, so the release bundle and the tests inject identical bytes.
 *
 * The core text is always injected through `(_ytpTabviewCore)(key, opts)`,
 * which needs a parenthesizable function expression: the file text is exactly
 * that.
 *
 * Usage:
 *   node scripts/tabview-source.js --check   -> verify the invariants
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CORE_PATH = path.join(ROOT, 'src', 'tabview.js');
const STYLES_PATH = path.join(ROOT, 'src', 'styles.js');
const ORDER_PATH = path.join(ROOT, 'build.order.json');
/** Global the bundle and the test harness publish the core text on. */
const CORE_GLOBAL = '__YTP_TABVIEW_CORE_SOURCE__';
/** The engine text travels between these markers in src/styles.js. */
const MOTION_START = '// @motion-core:start';
const MOTION_END = '// @motion-core:end';

/**
 * Marker positions in src/styles.js, split into lines once per call.
 * @returns {{ lines: string[], starts: number[], ends: number[] }}
 */
function motionMarkerLines() {
  const lines = fs.readFileSync(STYLES_PATH, 'utf8').split('\n');
  const starts = lines.flatMap((line, index) => (line.trim() === MOTION_START ? [index] : []));
  const ends = lines.flatMap((line, index) => (line.trim() === MOTION_END ? [index] : []));
  return { lines, starts, ends };
}

/**
 * The motion engine text as the page realm needs it: everything between the
 * `@motion-core` markers in src/styles.js, marker lines excluded. The factory
 * and the lazy `window.YouTubePlusMotion` getter travel together.
 * @returns {string}
 */
function readMotionCoreSource() {
  const { lines, starts, ends } = motionMarkerLines();
  if (starts.length !== 1 || ends.length !== 1 || starts[0] >= ends[0]) return '';
  return lines
    .slice(starts[0] + 1, ends[0])
    .join('\n')
    .trim();
}

/**
 * The page-realm assets, ready to be injected as one script: the motion engine
 * first, then the tabview core that calls it. src/styles.js is the only copy of
 * `createMotion` in the repository.
 * @returns {string}
 */
function readTabviewCoreSource() {
  const motion = readMotionCoreSource();
  return `${motion}\n${fs.readFileSync(CORE_PATH, 'utf8').trim()}`;
}

/**
 * A string literal the core always carries, used to assert the bundle inlines
 * the core exactly once (as text) and never compiles it as code.
 * @returns {string}
 */
function coreSentinel() {
  return 'error 0xF491';
}

/**
 * @returns {string[]} human-readable violations, empty when the invariants hold
 */
function checkTabviewCoreSource() {
  const errors = [];
  if (!fs.existsSync(CORE_PATH)) {
    errors.push('src/tabview.js is missing.');
    return errors;
  }
  const { starts, ends } = motionMarkerLines();
  if (starts.length !== 1) {
    errors.push(`src/styles.js must carry exactly one "${MOTION_START}" marker.`);
  }
  if (ends.length !== 1) {
    errors.push(`src/styles.js must carry exactly one "${MOTION_END}" marker.`);
  }
  if (starts.length === 1 && ends.length === 1 && starts[0] >= ends[0]) {
    errors.push(`src/styles.js must place "${MOTION_START}" before "${MOTION_END}".`);
  }
  const motion = readMotionCoreSource();
  if (!/(?:^|\n)\/\*\*[\s\S]*?\*\/\s*function\s+createMotion\s*\(/.test(motion)) {
    errors.push('src/styles.js must declare `function createMotion(...)` after its doc block.');
  }
  const core = fs.readFileSync(CORE_PATH, 'utf8');
  // The leading underscore is the project lint's marker for an intentionally
  // unreferenced declaration: the file is an asset, injected as text.
  if (!/^\/\*\*[\s\S]*?\*\/\s*function\s+_ytpTabviewCore\s*\(/.test(core)) {
    errors.push('src/tabview.js must declare `function _ytpTabviewCore(...)` after its doc block.');
  }
  if (!core.trimEnd().endsWith('}')) {
    errors.push(
      'src/tabview.js must end at the function body closing brace, with no trailing statement.'
    );
  }
  const source = readTabviewCoreSource();
  if ((source.match(/function\s+createMotion\s*\(/g) || []).length !== 1) {
    errors.push('the injected core text must carry `createMotion` exactly once.');
  }
  if (!source.includes(coreSentinel())) {
    errors.push(`src/tabview.js no longer carries the sentinel "${coreSentinel()}".`);
  }
  const order = JSON.parse(fs.readFileSync(ORDER_PATH, 'utf8'));
  const listed = order.map(entry => (typeof entry === 'string' ? entry : entry.name));
  if (listed.includes('tabview.js')) {
    errors.push('tabview.js must not be a build.order.json module; it is inlined as text.');
  }
  const main = fs.readFileSync(path.join(ROOT, 'src', 'basic.js'), 'utf8');
  if (/\bexecutionScript\b/.test(main)) {
    errors.push('src/basic.js must not carry the core as code; inject the inlined text instead.');
  }
  return errors;
}

function main() {
  if (process.argv.includes('--check')) {
    const errors = checkTabviewCoreSource();
    if (errors.length) {
      console.error(`✗ Tabview core source check failed (${errors.length}):\n`);
      for (const error of errors) console.error(`  ${error}`);
      process.exit(1);
    }
    console.log('✓ Tabview core source: inlined as text, not a build module.');
    return;
  }
  console.log(`${CORE_GLOBAL} bytes: ${readTabviewCoreSource().length}`);
}

module.exports = {
  CORE_PATH,
  CORE_GLOBAL,
  MOTION_START,
  MOTION_END,
  readMotionCoreSource,
  readTabviewCoreSource,
  coreSentinel,
  checkTabviewCoreSource,
};

if (require.main === module) main();
