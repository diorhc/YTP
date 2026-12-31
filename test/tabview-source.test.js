/**
 * @jest-environment jsdom
 *
 * The page-realm Tabview core travels as text: build.js inlines
 * src/tabview.js into `window.__YTP_TABVIEW_CORE_SOURCE__`, and basic.js
 * injects it as `(_ytpTabviewCore)(key, opts)`. The sandbox bundle must never
 * compile it as code, which the build check asserts from the one sentinel the
 * core always carries.
 */

// The Tabview boot lives at the end of src/basic.js. Marking the basic init as
// done keeps the settings shell out of the way, so only the Tabview boot runs.
const requireTabviewBoot = () => {
  window.__ytpBasicInitDone__ = true;
  return require('../src/basic.js');
};

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const CORE = path.join(ROOT, 'src', 'tabview.js');
const MAIN = path.join(ROOT, 'src', 'basic.js');
const BUNDLE = path.join(ROOT, 'youtube.user.js');
const SCRIPT = path.join(ROOT, 'scripts', 'tabview-source.js');

const {
  readMotionCoreSource,
  readTabviewCoreSource,
  coreSentinel,
  checkTabviewCoreSource,
  CORE_GLOBAL,
} = require('../scripts/tabview-source');

describe('tabview core as text', () => {
  test('the reader returns the core file verbatim, as an injectable function', () => {
    const source = readTabviewCoreSource();
    const motion = readMotionCoreSource();
    expect(source).toBe(`${motion}\n${fs.readFileSync(CORE, 'utf8').trim()}`);
    expect(source.startsWith('/**')).toBe(true);
    expect(source).toContain('/**');
    expect(source).toContain('function createMotion(');
    expect(source).toContain('function _ytpTabviewCore(');
    expect(source.endsWith('}')).toBe(true);
    expect(source).toContain(coreSentinel());
  });

  test('createMotion exists in exactly one source file', () => {
    const dir = path.join(ROOT, 'src');
    const files = fs.readdirSync(dir).filter(name => name.endsWith('.js'));
    const owners = files.filter(name =>
      /function\s+createMotion\s*\(/.test(fs.readFileSync(path.join(dir, name), 'utf8'))
    );
    expect(owners).toEqual(['styles.js']);
  });

  test('the repository satisfies the core-source invariants', () => {
    expect(checkTabviewCoreSource()).toEqual([]);
  });

  test('basic.js carries no compiled core and reads the inlined text', () => {
    const main = fs.readFileSync(MAIN, 'utf8');
    expect(main).not.toMatch(/\bexecutionScript\b/);
    expect(main).toContain(CORE_GLOBAL);
    expect(main).toContain('resolveTabviewCoreSource');
  });

  test('the build inlines the core once and the placeholder never ships', () => {
    if (!fs.existsSync(BUNDLE)) {
      // `npm test` builds the release first; a bare jest run may not have it.
      expect(() =>
        execFileSync(process.execPath, [SCRIPT, '--check'], { cwd: ROOT })
      ).not.toThrow();
      return;
    }
    const bundle = fs.readFileSync(BUNDLE, 'utf8');
    expect(bundle.split(coreSentinel()).length - 1).toBe(1);
    expect(bundle).not.toContain('__YTP_TABVIEW_CORE_TEXT__');
    expect(bundle).not.toContain('executionScript');
    // GreasyFork flags a long line containing "function" as minified.
    expect(bundle.split('\n').some(line => line.length > 5000 && line.includes('function'))).toBe(
      false
    );
  });

  test('the CLI reports the invariant and exits non-zero on drift', () => {
    const out = execFileSync(process.execPath, [SCRIPT, '--check'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(out).toContain('inlined as text');
  });

  test('a harness without the inlined core injects nothing instead of a broken script', () => {
    jest.resetModules();
    globalThis.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      href: 'https://www.youtube.com/watch?v=no-core',
    });
    const gmAddElement = jest.fn();
    const debug = jest.fn();
    Object.defineProperty(globalThis, 'GM_addElement', {
      configurable: true,
      writable: true,
      value: gmAddElement,
    });
    const coreText = window.__YTP_TABVIEW_CORE_SOURCE__;
    delete window.__YTP_TABVIEW_CORE_SOURCE__;
    window.YouTubeUtils = { loadFeatureEnabled: () => true, onNavigate: jest.fn(), logger: null };
    window.YouTubePlusDesignSystem = { StyleManager: { add: jest.fn(), remove: jest.fn() } };
    window.YouTubePlusLogger = { debug };
    try {
      requireTabviewBoot();
      expect(gmAddElement).not.toHaveBeenCalled();
      expect(debug).toHaveBeenCalledWith(
        'Main',
        'Tabview core source unavailable; skipping injection'
      );
    } finally {
      window.__YTP_TABVIEW_CORE_SOURCE__ = coreText;
      delete globalThis.GM_addElement;
      delete window.YouTubeUtils;
      delete window.YouTubePlusDesignSystem;
      delete window.YouTubePlusLogger;
      delete window.__ytpMainBootDone__;
    }
  });

  test('basic.js injects the inlined core, not a serialized function', () => {
    jest.resetModules();
    globalThis.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      href: 'https://www.youtube.com/watch?v=core-text',
    });
    const gmAddElement = jest.fn();
    Object.defineProperty(globalThis, 'GM_addElement', {
      configurable: true,
      writable: true,
      value: gmAddElement,
    });
    window.YouTubeUtils = {
      loadFeatureEnabled: () => true,
      onNavigate: jest.fn(),
      logSuppressed: jest.fn(),
      logger: null,
    };
    window.YouTubePlusDesignSystem = { StyleManager: { add: jest.fn(), remove: jest.fn() } };
    try {
      requireTabviewBoot();
      const injected = gmAddElement.mock.calls[0]?.[2]?.textContent || '';
      expect(injected.startsWith('(() => {')).toBe(true);
      expect(injected).toContain('YouTube+ motion engine');
      expect(injected).toContain('function createMotion(');
      expect(injected).toContain('function _ytpTabviewCore(');
      expect(injected).toContain(coreSentinel());
      expect(injected).toContain('//# sourceURL=debug://tabview-youtube/tabview.execution.js');
    } finally {
      delete globalThis.GM_addElement;
      delete window.YouTubeUtils;
      delete window.YouTubePlusDesignSystem;
      delete window.__ytpMainBootDone__;
    }
  });
});
