/**
 * The stylesheet minifier may only drop layout whitespace. It is allowed to
 * remove comments, collapse whitespace runs, and remove spaces around `{`, `}`
 * and `;` plus spaces next to `,`. Everything else — a descendant combinator, a
 * `calc()` operand separator, a value list — changes meaning when it disappears.
 *
 * Both checks compare the meaning of the CSS before and after `minifyCssText`:
 * `css-tree` parses each side and re-serializes it with only the insignificant
 * whitespace normalized. Whitespace that separates tokens survives in the
 * serialized text, so a minifier that removes it fails here. Quoted strings are
 * compared separately, because the comma and brace rules run on raw text.
 */

const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const csstree = require('css-tree');
const { looksLikeCss, minifyCssText, walk } = require('../scripts/minify-css-templates');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const STYLES_DIR = path.join(ROOT, 'styles');

/** CSS with only insignificant formatting differences removed. */
function meaning(css) {
  return csstree
    .generate(csstree.parse(css))
    .replace(/,\s+/g, ',')
    .replace(/\s*([{};])\s*/g, '$1')
    .replace(/\s+/g, ' ');
}

/** Quoted values in document order. */
function stringValues(css) {
  const values = [];
  csstree.walk(csstree.parse(css), node => {
    if (node.type === 'String') values.push(node.value);
  });
  return values;
}

/**
 * `undefined` when minification preserves meaning, otherwise a description of
 * the first difference found.
 * @param {string} source
 * @returns {string | undefined}
 */
function compare(source) {
  const minified = minifyCssText(source);
  const before = meaning(source);
  const after = meaning(minified);
  if (before !== after) {
    let i = 0;
    while (i < Math.min(before.length, after.length) && before[i] === after[i]) i++;
    return `meaning changes at ${JSON.stringify(before.slice(Math.max(0, i - 40), i + 60))} → ${JSON.stringify(after.slice(Math.max(0, i - 40), i + 60))}`;
  }
  const stringsBefore = JSON.stringify(stringValues(source));
  const stringsAfter = JSON.stringify(stringValues(minified));
  if (stringsBefore !== stringsAfter) {
    return `quoted values change: ${stringsBefore} → ${stringsAfter}`;
  }
  return undefined;
}

/**
 * Every quasi of every template literal the build would treat as CSS. The
 * slicing matches `minifyCssTemplates`, so these are exactly the strings the
 * minifier rewrites.
 * @returns {Array<{ file: string; text: string }>}
 */
function cssTemplateQuasis() {
  /** @type {Array<{ file: string; text: string }>} */
  const quasis = [];
  for (const file of fs.readdirSync(SRC_DIR).sort()) {
    if (!file.endsWith('.js')) continue;
    const code = fs.readFileSync(path.join(SRC_DIR, file), 'utf8');
    const ast = acorn.parse(code, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowHashBang: true,
    });
    walk(ast, node => {
      if (node.type !== 'TemplateLiteral') return;
      const texts = node.quasis.map(quasi => code.slice(quasi.start, quasi.end));
      if (!looksLikeCss(texts.join(''))) return;
      for (const text of texts) quasis.push({ file, text });
    });
  }
  return quasis;
}

/** @param {string} css */
function parses(css) {
  try {
    csstree.parse(css);
    return true;
  } catch (_e) {
    return false;
  }
}

describe('stylesheet minifier', () => {
  test('every style bundle keeps its meaning', () => {
    const files = fs
      .readdirSync(STYLES_DIR)
      .filter(file => file.endsWith('.css'))
      .sort();
    expect(files.length).toBeGreaterThan(0);

    const failures = [];
    for (const file of files) {
      const source = fs.readFileSync(path.join(STYLES_DIR, file), 'utf8');
      const problem = compare(source);
      if (problem) failures.push(`${file}: ${problem}`);
    }
    expect(failures).toEqual([]);
  });

  test('every CSS template literal keeps its meaning', () => {
    const quasis = cssTemplateQuasis();
    // A quasi can be the half of a rule split by a `${…}` expression; those are
    // not standalone stylesheets, so only parseable chunks are compared.
    const compareable = quasis.filter(quasi => parses(quasi.text));
    expect(compareable.length).toBeGreaterThanOrEqual(2);

    const failures = [];
    for (const { file, text } of compareable) {
      const problem = compare(text);
      if (problem) failures.push(`${file}: ${problem}`);
    }
    expect(failures).toEqual([]);
  });

  test('a descendant selector keeps the space that makes it a descendant', () => {
    expect(minifyCssText('#right-tabs :is(.a,.b){color:red}')).toBe(
      '#right-tabs :is(.a,.b){color:red}'
    );
    // The double `:root` is a specificity boost, not a descendant selector.
    expect(minifyCssText(':root:root ytd-app .x{color:red}')).toBe(
      ':root:root ytd-app .x{color:red}'
    );
    // `+` and `-` in `calc()` are operators only when whitespace surrounds them.
    expect(minifyCssText('.a{width:calc(100% - 10px)}')).toBe('.a{width:calc(100% - 10px)}');
  });
});

describe('stylesheet minifier — what it still removes', () => {
  test('comments, whitespace runs and layout spaces around structure', () => {
    const source = `
      /* note */
      .a  {
        color : red ;
        margin : 0 auto
      }
      .b , .c { gap : 4px }
    `;
    expect(minifyCssText(source).trim()).toBe('.a{color : red;margin : 0 auto}.b,.c{gap : 4px}');
  });
});
