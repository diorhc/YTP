/**
 * Regression tests for the custom-lint timer ownership rule.
 *
 * The `no-direct-listener` rule must accept a RAW timer registration whose
 * handle is handed to the CleanupManager within a bounded lookahead
 * (ownership-by-transfer — dom-cache pollUntil, enhanced fallback,
 * playlist-search fallback, stats visibility fallback), and must still flag
 * a stray timer with no managed transfer (negative fixture).
 */

const {
  analyzeLines,
  analyzeComments,
  findGlyphIcons,
  glyphViolationsInJs,
  glyphViolationsInCss,
  glyphViolationsInLocale,
} = require('../scripts/lint-custom-rules');

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'lint-custom-rules.js');

describe('custom-lint timer ownership analysis', () => {
  test('ownership-by-transfer: raw setInterval with registerInterval lookahead passes', () => {
    const violations = analyzeLines('fixtures/positive.js', [
      'function pollUntil() {',
      '  const id = setInterval(() => {',
      '    if (check()) clearInterval(id);',
      '  }, 500);',
      "  window.YouTubePlusCleanupManager?.registerInterval?.(id, { scope: 'session' });",
      '}',
    ]);
    expect(violations.filter(v => v.rule === 'no-direct-listener')).toHaveLength(0);
  });

  test('stray unregistered setInterval is flagged (negative fixture)', () => {
    const violations = analyzeLines('fixtures/negative.js', [
      'function setup() {',
      '  const id = setInterval(() => tick(), 500);',
      '  // no registerInterval anywhere',
      '}',
    ]);
    const flagged = violations.filter(v => v.rule === 'no-direct-listener');
    expect(flagged).toHaveLength(1);
    expect(flagged[0].line).toBe(2);
  });

  test('optional-chaining transfer (registerInterval?.()) is recognized', () => {
    const violations = analyzeLines('fixtures/positive-optional.js', [
      'function setup() {',
      '  state.fallbackTimerId = setInterval(() => rescan(), 800);',
      '  window.YouTubePlusCleanupManager?.registerInterval?.(state.fallbackTimerId);',
      '}',
    ]);
    expect(violations.filter(v => v.rule === 'no-direct-listener')).toHaveLength(0);
  });

  test('a different timer without transfer within the lookahead is still flagged', () => {
    const violations = analyzeLines('fixtures/negative-far.js', [
      'function setup() {',
      '  const id = setInterval(() => tick(), 500);',
      '  unrelatedCode();',
      '  window.YouTubePlusCleanupManager?.registerInterval?.(otherId);',
      '}',
    ]);
    expect(violations.filter(v => v.rule === 'no-direct-listener')).toHaveLength(1);
  });

  test('the four production timer sites are ownership-clean (no violations)', () => {
    // Mirrors the four timer registrations: each raw
    // setInterval transfers its handle to the CleanupManager.
    const cases = [
      [
        'src/dom-cache.js',
        "      const id = setInterval(() => {\n        clearInterval(id);\n      }, interval);\n      window.YouTubePlusCleanupManager?.registerInterval?.(id, {\n        scope: 'session',\n      });",
      ],
      [
        'src/enhanced.js',
        '      const rawInterval = setInterval(async () => {\n        checkButton();\n      }, 5000);\n      dislikeFallbackIntervalId = rawInterval;\n      window.YouTubePlusCleanupManager?.registerInterval?.(rawInterval);',
      ],
      [
        'src/playlist-search.js',
        '    state.observerFallbackTimerId = setInterval(() => {\n      rescan();\n    }, config.observerThrottleMs);\n    window.YouTubePlusCleanupManager?.registerInterval?.(state.observerFallbackTimerId);',
      ],
      [
        'src/utils.js',
        '      const id = setInterval(() => {\n        if (!document.hidden) callback();\n      }, delay);\n      window.YouTubePlusCleanupManager?.registerInterval?.(id);',
      ],
    ];
    for (const [file, snippet] of cases) {
      const violations = analyzeLines(file, snippet.split('\n'));
      expect(violations.filter(v => v.rule === 'no-direct-listener')).toHaveLength(0);
    }
  });
});

describe('comment slop word check', () => {
  test('flags banned words in line and block comments', () => {
    const findings = analyzeComments([
      '// The canonical source of truth.',
      ' * previously this lived elsewhere',
      'const ok = 1;',
    ]);
    expect(findings.map(f => f.word)).toEqual(['canonical', 'previously']);
    expect(findings[0].line).toBe(1);
    expect(findings[1].line).toBe(2);
  });

  test('ignores banned words outside comments (identifiers, strings, URLs)', () => {
    const findings = analyzeComments([
      'const canonical = store.load();',
      "const url = 'https://example.com/canonical';",
      'notAComment("previously");',
    ]);
    expect(findings).toHaveLength(0);
  });

  test('flags a trailing comment after code', () => {
    const findings = analyzeComments(['doThing(); // the old path']);
    expect(findings.map(f => f.word)).toEqual(['the old']);
  });

  test('flags "previous" and "previously" as distinct words', () => {
    const findings = analyzeComments([
      '// the previous wiring',
      '// previously this lived elsewhere',
    ]);
    expect(findings.map(f => f.word)).toEqual(['previous', 'previously']);
  });

  test('flags task IDs in comments and test names outside src', () => {
    const findings = analyzeComments(
      [
        '/' + '/ The fix for issue ' + 'R4-01',
        "test('" + 'T04' + " - basic navigation test', () => {});",
        "describe('Feature suite (" + 'F13' + ")', () => {});",
      ],
      'test/sample.test.js'
    );
    expect(findings).toHaveLength(3);
    expect(findings.map(f => f.word)).toEqual(['task id', 'task id', 'task id']);
  });
});

describe('the slop check is blocking', () => {
  test('exits 0 on the clean repository', () => {
    const out = execFileSync(process.execPath, [SCRIPT, '--report'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(out).toContain('Comment slop: 0 match(es)');
  });

  test('exits 1 when a source comment contains a banned word', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yp-slop-'));
    try {
      fs.mkdirSync(path.join(dir, 'src'));
      fs.writeFileSync(path.join(dir, 'src', 'x.js'), '// the old path\n');
      let code = 0;
      try {
        execFileSync(process.execPath, [SCRIPT, '--report'], { cwd: dir, stdio: 'pipe' });
      } catch (error) {
        code = error.status;
      }
      expect(code).toBe(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('duplicate helper declarations ratchet check', () => {
  test('declaration in canonical owner file is permitted', () => {
    const violations = analyzeLines('src/utils.js', [
      'const logS = (err, label) => { /* canonical */ };',
    ]);
    expect(violations.filter(v => v.rule === 'duplicate-helper-declaration')).toHaveLength(0);
  });

  test('declaration outside canonical owner file is flagged when defining own implementation', () => {
    const violations = analyzeLines('src/sample-other.js', [
      'const logS = (err, label) => { /* duplicate */ };',
    ]);
    const dups = violations.filter(v => v.rule === 'duplicate-helper-declaration');
    expect(dups).toHaveLength(1);
    expect(dups[0].message).toContain('Duplicate declaration of');
    expect(dups[0].message).toContain('src/utils.js');
  });

  test('single-line delegation to owner without own body is permitted outside owner', () => {
    const violations = analyzeLines('src/sample-other.js', [
      "const logS = U.makeLogS('Sample');",
      'const escapeHTML = window.YouTubeSafeDOM.escapeHTML;',
      'const getVideoId = U.getVideoIdFromUrl;',
    ]);
    expect(violations.filter(v => v.rule === 'duplicate-helper-declaration')).toHaveLength(0);
  });

  test('arrow wrapper or function body outside owner is flagged', () => {
    const violations = analyzeLines('src/sample-other.js', [
      "const logS = (e, l) => U.logSuppressed(e, l || 'X');",
      'function escapeHTML(str) { return str; }',
    ]);
    const dups = violations.filter(v => v.rule === 'duplicate-helper-declaration');
    expect(dups).toHaveLength(2);
  });

  test('delegation proxy to YouTubeSafeDOM with fallback escaping passes in the owner module', () => {
    const violations = analyzeLines('src/utils.js', [
      'const sanitizeHTML = html => {',
      "  if (typeof html !== 'string') return '';",
      "  return window.YouTubeSafeDOM?.sanitizeHTML?.(html) ?? '';",
      '};',
      'const escapeHTML = input => {',
      "  if (typeof input !== 'string') return '';",
      '  const dom = window.YouTubeSafeDOM;',
      '  if (dom?.escapeHTML) return dom.escapeHTML(input);',
      '  return input',
      "    .replace(/&/g, '&amp;')",
      "    .replace(/</g, '&lt;')",
      "    .replace(/>/g, '&gt;')",
      "    .replace(/\"/g, '&quot;')",
      "    .replace(/'/g, '&#39;');",
      '};',
    ]);
    expect(violations.filter(v => v.rule === 'duplicate-helper-declaration')).toHaveLength(0);
  });

  test('the same delegation proxy outside the owner module is flagged', () => {
    const cases = ['src/basic.js', 'src/modal-handlers.js'];
    for (const rel of cases) {
      const violations = analyzeLines(rel, [
        'const sanitizeHTML = html => {',
        "  if (typeof html !== 'string') return '';",
        "  return window.YouTubeSafeDOM?.sanitizeHTML?.(html) ?? '';",
        '};',
      ]);
      const dups = violations.filter(v => v.rule === 'duplicate-helper-declaration');
      expect(dups).toHaveLength(1);
      expect(dups[0].message).toContain('Duplicate declaration of');
    }
  });

  test('copy with own logic in any module is flagged', () => {
    const violations = analyzeLines('src/sample-other.js', [
      "const escapeHTML = str => str.replace(/&/g, '&amp;');",
      'const sanitizeHTML = html => {',
      "  const div = document.createElement('div');",
      '  div.innerHTML = html;',
      '  return div.textContent;',
      '};',
    ]);
    const dups = violations.filter(v => v.rule === 'duplicate-helper-declaration');
    expect(dups).toHaveLength(2);
  });

  test('escapeHtml in any case is caught outside owner when defining own implementation', () => {
    const cases = [
      'const escapeHtml = str => str;',
      'function escapeHtml(str) { return str; }',
      'const ESCAPEHTML = str => str;',
      'function EscapeHTML(str) { return str; }',
    ];
    for (const snippet of cases) {
      const violations = analyzeLines('src/sample-other.js', [snippet]);
      const dups = violations.filter(v => v.rule === 'duplicate-helper-declaration');
      expect(dups).toHaveLength(1);
    }
  });

  test('duplicate-ratchet.json baseline matches the lowered 0 total ceiling', () => {
    const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'duplicate-ratchet.json'), 'utf8'));
    expect(baseline.total).toBe(0);
    expect(baseline.byFunction.logS).toBe(0);
    expect(baseline.byFunction.escapeHTML).toBe(0);
    expect(baseline.byFunction.sanitizeHTML).toBe(0);
    expect(baseline.byFunction.getVideoId).toBe(0);
    expect(baseline.byFunction.getCurrentVideoId).toBe(0);
    expect(baseline.byFunction.registerListenerSafe).toBe(0);
    expect(baseline.byFunction.positionDropdown).toBe(0);
  });

  test('lint-custom-rules CLI --report-duplicates prints 0 duplicates', () => {
    const out = execFileSync(process.execPath, [SCRIPT, '--report-duplicates'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(out).toContain('Duplicate helper declarations: 0');
  });

  describe('navigation event ownership rule', () => {
    test('the navigation source and the Tabview core may name the lifecycle events', () => {
      for (const rel of ['src/utils.js', 'src/basic.js']) {
        const violations = analyzeLines(rel, [
          "window.addEventListener('yt-navigate-finish', onFinish);",
          "document.dispatchEvent(new Event('popstate'));",
        ]);
        expect(violations.filter(v => v.rule === 'no-direct-navigation-event')).toHaveLength(0);
      }
    });

    test('any other module subscribing to a lifecycle event is flagged', () => {
      const cases = [
        "ctx.listen(document, 'yt-navigate-finish', handle, { passive: true });",
        "ctx.listen(document, 'yt-navigate-start', sweep);",
        "ctx.listen(document, 'yt-page-data-updated', refresh);",
        "ctx.listen(document, 'yt-page-data-fetched', refresh);",
        "window.addEventListener('popstate', checkUrlChange);",
      ];
      for (const snippet of cases) {
        const flagged = analyzeLines('src/sample-other.js', [snippet]).filter(
          v => v.rule === 'no-direct-navigation-event'
        );
        expect(flagged).toHaveLength(1);
      }
    });

    test('the single navigation event and its phases are not flagged', () => {
      const violations = analyzeLines('src/sample-other.js', [
        "ctx.onNavigate(() => scheduleProcess(), { phase: 'finish' });",
        "U.onNavigate(syncPageScopedFeatures, { phase: 'start', scope: 'session' });",
        "ctx.listen(window, 'yp-navigate', handler, { passive: true });",
      ]).filter(v => v.rule === 'no-direct-navigation-event');
      expect(violations).toHaveLength(0);
    });

    test('comments naming a lifecycle event are not flagged', () => {
      const violations = analyzeLines('src/sample-other.js', [
        '// The yt-navigate-finish event fires for every SPA transition.',
        ' * popstate is mapped onto the finish phase.',
      ]).filter(v => v.rule === 'no-direct-navigation-event');
      expect(violations).toHaveLength(0);
    });
  });

  describe('glyph-icon rule', () => {
    test('emoji and text glyph icons in source strings are flagged', () => {
      const cases = [
        "const icon = '\u{1F4AC}';",
        "el.textContent = '\u270E';",
        "const close = '&times;';",
        "const arrow = '\u2192';",
      ];
      for (const snippet of cases) {
        const flagged = glyphViolationsInJs('src/sample.js', [snippet]);
        expect(flagged).toHaveLength(1);
        expect(flagged[0].rule).toBe('no-glyph-icon');
      }
    });

    test('comments and the measurement sign are not flagged', () => {
      const flagged = glyphViolationsInJs('src/sample.js', [
        '// flips false\u2192true',
        '/* \u270E pencil in prose */',
        'const dim = w + " \u00D7 " + h + " px";',
      ]);
      expect(flagged).toHaveLength(0);
    });

    test('CSS content glyphs are flagged, comments and empty content are not', () => {
      expect(glyphViolationsInCss('styles/x.css', ['  content: "\u270E";'])).toHaveLength(1);
      expect(
        glyphViolationsInCss('styles/x.css', ['  content: "";', '  /* \u270E */'])
      ).toHaveLength(0);
    });

    test('the A \u2192 B loop phrase is allowed in locales, other glyphs are not', () => {
      expect(
        glyphViolationsInLocale('locales/en.json', ['  "loopSegmentTitle": "Loop A \u2192 B",'])
      ).toHaveLength(0);
      expect(
        glyphViolationsInLocale('locales/en.json', ['  "noComments": "No comments \u{1F4AC}",'])
      ).toHaveLength(1);
    });

    test('the repository has no glyph icons', () => {
      expect(findGlyphIcons()).toEqual([]);
    });
  });

  describe('pre-3.0 key ownership rule', () => {
    test('a module naming a registered key is flagged', () => {
      // Built from a char code so the fixture is not itself a template literal.
      const dollar = String.fromCharCode(36);
      const cases = [
        "const key = 'youtube_pip_settings';",
        'const key = "youtube_adblocker_settings";',
        'const key = `youtube_playback_speed`;',
        `const key = \`yt_tc_${dollar}{videoId}\`;`,
      ];
      for (const snippet of cases) {
        const flagged = analyzeLines('src/sample-other.js', [snippet]).filter(
          v => v.rule === 'no-legacy-key-name'
        );
        expect(flagged).toHaveLength(1);
        expect(flagged[0].message).toContain('U.migrations');
      }
    });

    test('the two owner files may name the keys', () => {
      for (const rel of ['src/migrations.js', 'src/settings-store.js']) {
        const violations = analyzeLines(rel, [
          "const key = 'youtube_pip_settings';",
          "const other = 'youtube_adblocker_settings';",
        ]).filter(v => v.rule === 'no-legacy-key-name');
        expect(violations).toHaveLength(0);
      }
    });

    test('a comment, a URL parameter and a longer key are not flagged', () => {
      const violations = analyzeLines('src/sample-other.js', [
        '// the youtube_pip_settings key moved into the blob',
        "params.set('ytp-random', mode);",
        "params.set('ytp-random-initial', '1');",
        "const longer = 'youtube_pip_settings_extra';",
      ]).filter(v => v.rule === 'no-legacy-key-name');
      expect(violations).toHaveLength(0);
    });
  });
});
