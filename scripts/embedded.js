/**
 * Dev build with every dictionary and stylesheet embedded.
 *
 * Rebuilds youtube.user.js from src/ and writes all locales/*.json and
 * styles/*.css into it, so the working copy runs without fetching anything
 * from main. The result is for local testing only: `npm run build:release`
 * overwrites it, and `npm run release:verify` rejects an embedded build.
 *
 * Usage: npm run dev:embed (node scripts/embedded.js)
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { minifyCssText } = require('./minify-css-templates');

const projectRoot = path.resolve(__dirname, '..');
const localesDir = path.join(projectRoot, 'locales');
const stylesDir = path.join(projectRoot, 'styles');
const bundlePath = path.join(projectRoot, 'youtube.user.js');

// Always start from a fresh build so the payload is embedded exactly once.
console.log('Building youtube.user.js...');
execFileSync(process.execPath, ['build.js', '--readable-release'], {
  cwd: projectRoot,
  stdio: 'inherit',
});

// Read all locale files from locales/
const localeFiles = fs
  .readdirSync(localesDir)
  .filter(f => f.endsWith('.json'))
  .sort();

console.log('Embedding translations and styles...\n');

/** @type {Record<string, Record<string, string>>} */
const translations = {};

for (const file of localeFiles) {
  const lang = path.basename(file, '.json');
  try {
    const content = fs.readFileSync(path.join(localesDir, file), 'utf8');
    translations[lang] = JSON.parse(content);
    console.log(`✓ Loaded ${file} (${Object.keys(translations[lang]).length} keys)`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`✗ Failed to load ${file}:`, message);
  }
}

let bundleContent = fs.readFileSync(bundlePath, 'utf8');

// Build the embedded dictionaries dictionary code
const dictEntries = Object.entries(translations)
  .map(
    ([lang, dict]) => `  ${JSON.stringify(lang)}: Object.freeze({ data: ${JSON.stringify(dict)} })`
  )
  .join(',\n');

const fullDictionaries = `Object.freeze({\n${dictEntries}\n})`;

/**
 * Index just past the call that opens at `openIdx` (a "("), skipping string
 * and template literals so braces inside translations do not count.
 * @param {string} text
 * @param {number} openIdx
 * @returns {number}
 */
function findCallEnd(text, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      for (i++; i < text.length && text[i] !== ch; i++) {
        if (text[i] === '\\') i++;
      }
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i + 1;
  }
  return -1;
}

// The build embeds English only. Swap that payload for every locale, so
// i18n.js finds each language without fetching it.
const dictAssign = 'globalThis.__YouTubePlusEmbeddedDictionaries__ = ';
const assignIdx = bundleContent.indexOf(dictAssign);
const callOpen = assignIdx === -1 ? -1 : bundleContent.indexOf('(', assignIdx + dictAssign.length);
const callEnd = callOpen === -1 ? -1 : findCallEnd(bundleContent, callOpen);
if (callEnd === -1) {
  console.error('✗ The built bundle carries no embedded dictionary to replace');
  process.exit(1);
}
bundleContent = `${bundleContent.slice(0, assignIdx)}${dictAssign}${fullDictionaries}${bundleContent.slice(callEnd)}`;

// Working-copy stylesheets, minified by the same step the release build uses.
const styleFiles = fs
  .readdirSync(stylesDir)
  .filter(file => file.endsWith('.css'))
  .sort();
const styleEntries = styleFiles
  .map(file => {
    const id = path.basename(file, '.css');
    const css = minifyCssText(fs.readFileSync(path.join(stylesDir, file), 'utf8')).trim();
    return `  ${JSON.stringify(id)}: ${JSON.stringify(css)}`;
  })
  .join(',\n');

const embeddedStylesCode = `// --- EMBEDDED STYLES (dev build) ---\nglobalThis.__YouTubePlusEmbeddedStyles__ = Object.freeze({\n${styleEntries}\n});\n`;

// styles.js reads the stylesheet dictionary during its own init. Put it right
// after the metadata block, which must stay at the top of the userscript.
const headerEnd = bundleContent.indexOf('// ==/UserScript==');
if (headerEnd === -1) {
  console.error('✗ The built bundle has no userscript metadata block');
  process.exit(1);
}
const styleInsertAt = bundleContent.indexOf('\n', headerEnd) + 1;
bundleContent = `${bundleContent.slice(0, styleInsertAt)}${embeddedStylesCode}\n${bundleContent.slice(styleInsertAt)}`;

fs.writeFileSync(bundlePath, bundleContent, 'utf8');
console.log(
  `\n✓ Successfully generated ${path.basename(bundlePath)} with ${Object.keys(translations).length} embedded languages and ${styleFiles.length} embedded style bundles.`
);
