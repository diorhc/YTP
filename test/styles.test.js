/**
 * @jest-environment jsdom
 */

/** Wait for the animation frame that renders styles. */
const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));

const NativeSheet = window.CSSStyleSheet;

/**
 * A constructed sheet stand-in: jsdom's `CSSStyleSheet` has no `replaceSync`,
 * so the adopted path is exercised through this fake.
 */
class FakeSheet {
  constructor() {
    this.cssText = '';
    this.replaceCalls = 0;
  }

  replaceSync(css) {
    this.cssText = css;
    this.replaceCalls += 1;
  }
}

/**
 * Make this sandbox able to adopt constructed sheets. The page's list is a
 * plain array, exactly as `document.adoptedStyleSheets` behaves when read.
 */
function installAdoptedMode(SheetClass = FakeSheet) {
  const adopted = [];
  Object.defineProperty(window, 'CSSStyleSheet', {
    configurable: true,
    writable: true,
    value: SheetClass,
  });
  Object.defineProperty(document, 'adoptedStyleSheets', {
    configurable: true,
    get: () => adopted.slice(),
    set: value => {
      adopted.length = 0;
      adopted.push(...value);
    },
  });
  return adopted;
}

/** @param {string} id @returns {HTMLElement|null} */
const bundleSheet = id => document.querySelector(`[data-yp-style-bundle="${id}"]`);

describe('Design system StyleManager', () => {
  beforeEach(() => {
    jest.resetModules();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.getElementById('youtube-plus-styles')?.remove();
    delete window.YouTubePlusDesignSystem;
    delete window.YouTubePlusLogger;
    delete window.YouTubeUtils;
    delete window.unsafeWindow;
    delete window.__ytplusThemeSync;

    Object.defineProperty(window, 'YouTubePlusLogger', {
      configurable: true,
      writable: true,
      value: {
        error: jest.fn(),
        warn: jest.fn(),
        info: jest.fn(),
        debug: jest.fn(),
        createLogger: jest.fn(() => ({
          error: jest.fn(),
          warn: jest.fn(),
          info: jest.fn(),
          debug: jest.fn(),
        })),
      },
    });
  });

  afterEach(() => {
    delete window.__ytplusThemeSync;
    const sm = window.YouTubePlusDesignSystem?.StyleManager;
    if (sm && typeof sm.clear === 'function') {
      sm.clear();
    }
    delete document.adoptedStyleSheets;
    Object.defineProperty(window, 'CSSStyleSheet', {
      configurable: true,
      writable: true,
      value: NativeSheet,
    });
  });

  test('element mode writes one <style> per bundle at the end of the root', () => {
    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    expect(sm.mode).toBe('element');

    sm.add('test-style', '.demo-style-manager { color: red; }');

    const host = document.getElementById('youtube-plus-styles');
    expect(host).toBeTruthy();
    expect(host.parentElement).toBe(document.documentElement);
    expect(bundleSheet('test-style').textContent).toBe('.demo-style-manager { color: red; }');
    expect(sm.has('test-style')).toBe(true);
  });

  test('does not duplicate css when the same id and content are added twice', () => {
    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    const css = '.stats-dup { color: purple; }';

    sm.add('stats', css);
    sm.add('stats', css);

    expect(document.querySelectorAll('#youtube-plus-styles').length).toBe(1);
    expect(
      (document.getElementById('youtube-plus-styles').textContent.match(/stats-dup/g) || []).length
    ).toBe(1);
  });

  test('get retrieves css or empty string when absent or invalid', () => {
    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    sm.add('key1', '.k1 { color: red; }');
    expect(sm.get('key1')).toBe('.k1 { color: red; }');
    expect(sm.get('unknown')).toBe('');
    expect(sm.get(null)).toBe('');
  });

  test('remove deletes registered style and ignores unknown or invalid ids', () => {
    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    const initialSize = sm.size();
    sm.add('to-del', '.del { display: none; }');
    expect(sm.has('to-del')).toBe(true);
    expect(sm.size()).toBe(initialSize + 1);
    expect(sm.ids()).toContain('to-del');

    sm.remove('to-del');
    expect(sm.has('to-del')).toBe(false);
    expect(sm.size()).toBe(initialSize);
    expect(sm.ids()).not.toContain('to-del');
    expect(bundleSheet('to-del')).toBeNull();

    expect(() => sm.remove('non-existent')).not.toThrow();
    expect(() => sm.remove(null)).not.toThrow();
    expect(() => sm.remove('')).not.toThrow();
  });

  test('add handles empty css as remove and ignores invalid inputs', () => {
    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    sm.add('clr', '.clr { font-size: 10px; }');
    expect(sm.has('clr')).toBe(true);

    sm.add('clr', '');
    expect(sm.has('clr')).toBe(false);

    expect(() => sm.add('', 'valid-css')).not.toThrow();
    expect(() => sm.add(null, 'valid-css')).not.toThrow();
    expect(() => sm.add('valid-id', null)).not.toThrow();
    expect(() => sm.add('valid-id', 123)).not.toThrow();
  });

  test('element mode keeps registration order in the host', () => {
    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    const host = document.getElementById('youtube-plus-styles');
    const order = () =>
      Array.from(host.children).map(child => child.getAttribute('data-yp-style-bundle'));

    sm.add('order-a', '.order-a {}');
    sm.add('order-b', '.order-b {}');
    expect(order()).toEqual([...sm.ids()]);

    // A bundle added later lands last; replacing one in place does not move it.
    sm.add('order-c', '.order-c {}');
    expect(order()).toEqual([...sm.ids()]);
    sm.add('order-b', '.order-b { color: red; }');
    expect(order()).toEqual([...sm.ids()]);
    expect(order().indexOf('order-b')).toBeLessThan(order().indexOf('order-c'));
  });

  test('clear empties the registry and detaches the host', () => {
    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    sm.add('c1', '.c1 {}');
    sm.add('c2', '.c2 {}');
    expect(sm.size()).toBeGreaterThan(1);

    sm.clear();
    expect(sm.size()).toBe(0);
    expect(document.getElementById('youtube-plus-styles')).toBeNull();

    // The manager stays usable after clear().
    sm.add('c3', '.c3 {}');
    expect(sm.has('c3')).toBe(true);
  });

  test('adopted mode updates one constructed sheet in place', () => {
    installAdoptedMode();
    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    expect(sm.mode).toBe('adopted');

    sm.add('a', '.a-v1 {}');
    const sheet = document.adoptedStyleSheets.find(candidate => candidate.cssText === '.a-v1 {}');
    expect(sheet).toBeDefined();
    expect(sheet.replaceCalls).toBe(1);

    // The same text is a true no-op: the sheet is not rewritten.
    sm.add('a', '.a-v1 {}');
    expect(sheet.replaceCalls).toBe(1);

    sm.add('a', '.a-v2 {}');
    expect(sheet.replaceCalls).toBe(2);
    expect(sheet.cssText).toBe('.a-v2 {}');
    expect(document.adoptedStyleSheets.filter(candidate => candidate === sheet)).toHaveLength(1);
  });

  test('adopted mode appends after foreign sheets, in registration order', () => {
    installAdoptedMode();
    const foreign = new FakeSheet();
    document.adoptedStyleSheets = [foreign];

    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    sm.clear();
    expect(document.adoptedStyleSheets).toEqual([foreign]);

    sm.add('order-a', '.a {}');
    sm.add('order-b', '.b {}');
    expect(document.adoptedStyleSheets[0]).toBe(foreign);
    expect(document.adoptedStyleSheets.slice(1).map(sheet => sheet.cssText)).toEqual([
      '.a {}',
      '.b {}',
    ]);

    // Replacing a bundle keeps its slot in the cascade.
    const slot = document.adoptedStyleSheets[1];
    sm.add('order-a', '.a2 {}');
    expect(document.adoptedStyleSheets[1]).toBe(slot);
    expect(slot.cssText).toBe('.a2 {}');
  });

  test('adopted mode removes and clears only its own sheets', () => {
    installAdoptedMode();
    const foreign = new FakeSheet();
    document.adoptedStyleSheets = [foreign];

    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    sm.clear();
    sm.add('keep', '.keep {}');
    sm.add('drop', '.drop {}');

    sm.remove('drop');
    expect(document.adoptedStyleSheets).toHaveLength(2);
    expect(document.adoptedStyleSheets[0]).toBe(foreign);
    expect(document.adoptedStyleSheets[1].cssText).toBe('.keep {}');
    expect(sm.has('drop')).toBe(false);

    sm.clear();
    expect(document.adoptedStyleSheets).toEqual([foreign]);
    expect(sm.size()).toBe(0);
  });

  test('falls back to elements when the page forbids adoption', () => {
    Object.defineProperty(window, 'CSSStyleSheet', {
      configurable: true,
      writable: true,
      value: FakeSheet,
    });
    Object.defineProperty(document, 'adoptedStyleSheets', {
      configurable: true,
      get: () => [],
      set: () => {
        throw new Error('adoption disabled');
      },
    });

    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    expect(sm.mode).toBe('element');

    sm.add('el', '.el {}');
    const host = document.getElementById('youtube-plus-styles');
    expect(host).toBeTruthy();
    expect(host.textContent).toContain('.el {}');
  });

  test('uses the page realm when the sandbox document refuses adoption', () => {
    const foreign = new FakeSheet();
    const pageDocument = { adoptedStyleSheets: [foreign] };
    Object.defineProperty(window, 'CSSStyleSheet', {
      configurable: true,
      writable: true,
      value: FakeSheet,
    });
    Object.defineProperty(document, 'adoptedStyleSheets', {
      configurable: true,
      get: () => [],
      set: () => {
        throw new Error('sandbox document is read-only');
      },
    });
    window.unsafeWindow = { CSSStyleSheet: FakeSheet, document: pageDocument };

    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    expect(sm.mode).toBe('adopted');

    sm.add('page', '.page {}');
    expect(pageDocument.adoptedStyleSheets[0]).toBe(foreign);
    expect(pageDocument.adoptedStyleSheets.at(-1).cssText).toBe('.page {}');
  });

  test('a rejected stylesheet is logged and keeps the rules it had', () => {
    class StrictSheet extends FakeSheet {
      replaceSync(css) {
        if (css.includes('boom')) throw new Error('rejected');
        super.replaceSync(css);
      }
    }
    window.YouTubeUtils = { logSuppressed: jest.fn() };
    installAdoptedMode(StrictSheet);

    require('../src/styles.js');
    const sm = window.YouTubePlusDesignSystem.StyleManager;
    sm.add('strict', '.ok {}');
    const sheet = document.adoptedStyleSheets.find(candidate => candidate.cssText === '.ok {}');

    sm.add('strict', '.boom {}');

    expect(sheet.cssText).toBe('.ok {}');
    expect(sm.get('strict')).toBe('.boom {}');
    expect(window.YouTubeUtils.logSuppressed).toHaveBeenCalledWith(
      expect.any(Error),
      'StyleManager'
    );
  });

  test('adopted mode ignores the DOMContentLoaded placement pass', () => {
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' });
    installAdoptedMode();
    try {
      require('../src/styles.js');
      expect(window.YouTubePlusDesignSystem.StyleManager.mode).toBe('adopted');
      document.dispatchEvent(new Event('DOMContentLoaded'));
      expect(document.getElementById('youtube-plus-styles')).toBeNull();
    } finally {
      Object.defineProperty(document, 'readyState', {
        configurable: true,
        get: () => 'complete',
      });
    }
  });

  test('the removed introspection surface stays removed', () => {
    require('../src/styles.js');
    const ds = window.YouTubePlusDesignSystem;
    expect(ds.StyleManager.sheet).toBeUndefined();
    expect(ds.StyleManager.host).toBeUndefined();
    expect(ds.StyleManager.hostId).toBeUndefined();
    expect(ds.repairStyles).toBeUndefined();
    expect(ds.inspectStyles).toBeUndefined();
  });

  describe('variant bundles', () => {
    const DICT = {
      'demo-bundle': '.demo-base{}',
      'demo-bundle--vision': '.demo-vision{}',
      'demo-bundle--classic': '.demo-classic{}',
    };
    let savedEmbedded;
    let savedKnown;

    beforeEach(() => {
      savedEmbedded = globalThis.__YouTubePlusEmbeddedStyles__;
      savedKnown = globalThis.__YouTubePlusKnownStyleIds__;
      globalThis.__YouTubePlusEmbeddedStyles__ = DICT;
      globalThis.__YouTubePlusKnownStyleIds__ = `|${Object.keys(DICT).join('|')}|`;
    });

    afterEach(() => {
      globalThis.__YouTubePlusEmbeddedStyles__ = savedEmbedded;
      globalThis.__YouTubePlusKnownStyleIds__ = savedKnown;
    });

    test('the active variant bundle is registered right after its base', () => {
      require('../src/styles.js');
      const ds = window.YouTubePlusDesignSystem;
      const sm = ds.StyleManager;
      sm.add('demo-bundle', ds.getStyle('demo-bundle'));

      expect(sm.get('demo-bundle')).toBe('.demo-base{}');
      expect(sm.get('demo-bundle--vision')).toBe('.demo-vision{}');
      expect(sm.has('demo-bundle--classic')).toBe(false);
      const ids = sm.ids();
      expect(ids.indexOf('demo-bundle--vision')).toBe(ids.indexOf('demo-bundle') + 1);
    });

    test('a bundle with no variant file registers nothing extra', () => {
      require('../src/styles.js');
      const ds = window.YouTubePlusDesignSystem;
      ds.StyleManager.add('plain', '.plain{}');
      expect(ds.StyleManager.has('plain')).toBe(true);
      expect(ds.StyleManager.has('plain--vision')).toBe(false);
    });

    test('a live variant switch swaps the bundle and keeps the order', () => {
      require('../src/styles.js');
      const ds = window.YouTubePlusDesignSystem;
      const sm = ds.StyleManager;
      sm.add('demo-bundle', ds.getStyle('demo-bundle'));
      sm.add('later-bundle', '.later{}');
      const host = document.getElementById('youtube-plus-styles');
      const order = () =>
        Array.from(host.children, child => child.getAttribute('data-yp-style-bundle'));

      ds.applyThemeVariant('classic');

      expect(sm.has('demo-bundle--vision')).toBe(false);
      expect(sm.get('demo-bundle--classic')).toBe('.demo-classic{}');
      const after = order();
      expect(after.indexOf('demo-bundle--classic')).toBe(after.indexOf('demo-bundle') + 1);
      expect(bundleSheet('demo-bundle--classic').textContent).toBe('.demo-classic{}');
    });

    test('removing the base bundle removes its variant too', () => {
      require('../src/styles.js');
      const ds = window.YouTubePlusDesignSystem;
      const sm = ds.StyleManager;
      sm.add('demo-bundle', ds.getStyle('demo-bundle'));
      expect(sm.has('demo-bundle--vision')).toBe(true);

      sm.remove('demo-bundle');

      expect(sm.has('demo-bundle')).toBe(false);
      expect(sm.has('demo-bundle--vision')).toBe(false);
    });

    test('adopted mode puts the variant sheet before foreign ones', () => {
      const foreign = { foreign: true };
      const adopted = installAdoptedMode();
      adopted.push(foreign);
      require('../src/styles.js');
      const ds = window.YouTubePlusDesignSystem;
      ds.StyleManager.add('demo-bundle', ds.getStyle('demo-bundle'));

      const sheets = document.adoptedStyleSheets;
      expect(sheets[0]).toBe(foreign);
      const css = sheets.map(sheet => sheet.cssText).filter(Boolean);
      expect(css.indexOf('.demo-base{}')).toBeGreaterThan(-1);
      expect(css.indexOf('.demo-base{}')).toBeLessThan(css.indexOf('.demo-vision{}'));
    });
  });

  test('a bundle registered before the document root exists lands on DOMContentLoaded', () => {
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' });
    Object.defineProperty(document, 'documentElement', { configurable: true, value: null });
    try {
      require('../src/styles.js');
      const sm = window.YouTubePlusDesignSystem.StyleManager;
      sm.add('early', '.early {}');
      expect(sm.has('early')).toBe(true);
      expect(document.getElementById('youtube-plus-styles')).toBeNull();
    } finally {
      delete document.documentElement;
      Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'complete' });
    }

    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(document.getElementById('youtube-plus-styles')?.textContent).toContain('.early {}');
    // The variant is stamped late here, so its watch action column comes late too.
    expect(document.documentElement.getAttribute('data-yp-variant')).toBe('vision');
    expect(document.documentElement.hasAttribute('data-yp-actions-column')).toBe(true);
    document.documentElement.removeAttribute('data-yp-actions-column');
  });

  test('Solid turns every material blur off without touching YouTube elements', () => {
    require('../src/styles.js');
    const ds = window.YouTubePlusDesignSystem;
    const css = ds.StyleManager.get('yp-design-system');
    for (const sel of ['html[data-yp-style="solid"]{', 'html[dark][data-yp-style="solid"]{']) {
      expect(css).toContain(sel);
    }
    const light = css.slice(
      css.indexOf('html[data-yp-style="solid"]{'),
      css.indexOf('}', css.indexOf('html[data-yp-style="solid"]{'))
    );
    for (const level of ['--yp-mat-thin-blur', '--yp-mat-blur', '--yp-mat-thick-blur']) {
      expect(light).toContain(`${level}:none`);
    }
    // Solid is token values only: no rule anywhere selects it outside the block.
    const ids = ds.StyleManager.ids();
    const componentCss = ids
      .filter(id => id !== 'yp-design-system')
      .map(id => ds.StyleManager.get(id))
      .join('\n');
    expect(componentCss).not.toMatch(/data-yp-style="solid"/);
  });

  test('Vision has one glass: its windows take the material of the YouTube menus', () => {
    require('../src/styles.js');
    const fs = require('node:fs');
    const read = (/** @type {string} */ name) => fs.readFileSync(`styles/${name}.css`, 'utf8');
    const tokens = window.YouTubePlusDesignSystem.StyleManager.get('yp-design-system');
    for (const theme of [
      ':root:where([data-yp-variant="vision"]:not([dark])){',
      'html[dark]:where([data-yp-variant="vision"]){',
    ]) {
      const from = tokens.indexOf(theme);
      expect(from).toBeGreaterThan(-1);
      const block = tokens.slice(from, tokens.indexOf('}', from));
      const blurs = [...block.matchAll(/--yp-mat(?:-thin|-thick)?-blur:([^;]+)/g)].map(m => m[1]);
      expect(blurs).toHaveLength(3);
      expect(new Set(blurs).size).toBe(1);
    }
    expect(read('base--vision')).toMatch(
      /--yp-glass: var\(--yp-mat-bg\);\s*--yp-glass-blur: var\(--yp-mat-blur\);\s*--yp-glass-line: var\(--yp-mat-line\)/
    );
    // The tabs column lies on light that is blurred already: same colour, no second blur.
    expect(read('tabview--vision')).not.toMatch(/--yp-glass:/);
  });

  test('the token block declares roles only, never a --yt-* name', () => {
    require('../src/styles.js');
    const css = window.YouTubePlusDesignSystem.StyleManager.get('yp-design-system');
    const definitions = [...css.matchAll(/(--[a-z][a-z0-9-]*)\s*:/g)].map(match => match[1]);
    expect(definitions.length).toBeGreaterThan(40);
    for (const name of definitions) expect(name.startsWith('--yp-')).toBe(true);
  });

  test('motion in the design system is token-only and off at 0s', () => {
    require('../src/styles.js');
    const css = window.YouTubePlusDesignSystem.StyleManager.get('yp-design-system');
    // Every duration and curve comes from a token, so the Animations switch
    // (which only sets the tokens) is the single control.
    for (const match of css.matchAll(/transition\s*:\s*([^;}]+)/g)) {
      expect(match[1]).toContain('var(--yp-dur-');
    }
    expect(css).not.toMatch(/transition[^;}]*\b\d+(?:\.\d+)?m?s\b/);
    expect(css).not.toMatch(/transition[^;}]*cubic-bezier/);
    const keyframes = [...css.matchAll(/@keyframes\s+([-\w]+)/g)].map(match => match[1]).sort();
    // Loading indicators are state, not movement, and keep turning.
    expect(keyframes).toEqual(['dash', 'spin']);
    // The whole motion layer is one opt-in bundle, disabled by the media query.
    const motion = window.YouTubePlusDesignSystem.getStyle('motion');
    expect(motion).toContain('@media (prefers-reduced-motion:no-preference)');
  });

  test('a legacy settings blob still provides the theme preference', () => {
    window.YouTubePlusSettingsStore = {
      get: () => undefined,
      readRaw: key =>
        key === 'youtube_plus_settings'
          ? JSON.stringify({ styles: { themePreference: 'light' } })
          : undefined,
    };

    require('../src/styles.js');
    expect(window.YouTubePlusDesignSystem.getThemePreference()).toBe('light');
    delete window.YouTubePlusSettingsStore;
  });

  test('a corrupt legacy settings blob degrades to the default theme', () => {
    window.YouTubePlusSettingsStore = {
      get: () => undefined,
      readRaw: key => (key === 'youtube_plus_settings' ? '{not json' : undefined),
    };

    expect(() => require('../src/styles.js')).not.toThrow();
    expect(window.YouTubePlusDesignSystem.getThemePreference()).toBe('device');
    delete window.YouTubePlusSettingsStore;
  });

  test('the variant falls back to the stored settings object', () => {
    window.YouTubeUtils = {
      storage: { get: () => ({ styles: { themeVariant: 'classic', themeStyle: 'solid' } }) },
    };

    require('../src/styles.js');
    expect(window.YouTubePlusDesignSystem.getThemeVariant()).toBe('classic');
    expect(document.documentElement.getAttribute('data-yp-style')).toBe('solid');
  });

  test('theme preference and variant APIs', async () => {
    require('../src/styles.js');
    const ds = window.YouTubePlusDesignSystem;
    expect(typeof ds.getThemePreference).toBe('function');
    expect(typeof ds.applyThemePreference).toBe('function');
    expect(typeof ds.getThemeVariant).toBe('function');
    expect(typeof ds.applyThemeVariant).toBe('function');

    // biome-ignore lint/suspicious/noDocumentCookie: test sets cookie directly
    document.cookie = 'PREF=f6=400';
    ds.applyThemePreference('dark');
    expect(ds.getThemePreference()).toBe('dark');
    expect(document.documentElement.hasAttribute('dark')).toBe(true);

    ds.applyThemePreference('light');
    expect(ds.getThemePreference()).toBe('light');
    expect(document.documentElement.hasAttribute('dark')).toBe(false);

    ds.applyThemePreference('device');
    expect(ds.getThemePreference()).toBe('device');

    ds.applyThemeVariant('classic', 'solid');
    expect(ds.getThemeVariant()).toBe('classic');
    expect(document.documentElement.getAttribute('data-yp-variant')).toBe('classic');
    expect(document.documentElement.getAttribute('data-yp-style')).toBe('solid');

    ds.applyThemeVariant('vision', 'glass');
    expect(ds.getThemeVariant()).toBe('vision');
    expect(document.documentElement.getAttribute('data-yp-variant')).toBe('vision');
    expect(document.documentElement.getAttribute('data-yp-style')).toBe('glass');

    window.dispatchEvent(new Event('youtube-plus-settings-updated'));
    window.dispatchEvent(new Event('yt-navigate-finish'));

    // Trigger theme observer dark attribute mutation
    document.documentElement.setAttribute('dark', '');
    await nextFrame();
  });

  test('the watch action column follows the interface styles', () => {
    let actionsColumn = true;
    window.YouTubePlusSettingsStore = {
      readGmValue: () => null,
      get: key => {
        if (key === 'enableStyles') return actionsColumn;
        return undefined;
      },
    };
    window.YouTubePlusCleanupManager = {
      registerListener: (target, type, handler) => target.addEventListener(type, handler),
    };
    globalThis.__YouTubePlusEmbeddedStyles__ = {
      'watch-actions': '.yp-watch-actions { color: red; }',
    };
    globalThis.__YouTubePlusKnownStyleIds__ = '|watch-actions|';
    try {
      require('../src/styles.js');
      const sm = window.YouTubePlusDesignSystem.StyleManager;
      expect(document.documentElement.hasAttribute('data-yp-actions-column')).toBe(true);
      expect(sm.has('watch-actions')).toBe(true);

      actionsColumn = false;
      window.dispatchEvent(
        new CustomEvent('youtube-plus-settings-updated', { detail: { changedKeys: [] } })
      );
      expect(document.documentElement.hasAttribute('data-yp-actions-column')).toBe(false);
      expect(sm.has('watch-actions')).toBe(false);
    } finally {
      delete window.YouTubePlusSettingsStore;
      delete window.YouTubePlusCleanupManager;
      delete globalThis.__YouTubePlusEmbeddedStyles__;
      delete globalThis.__YouTubePlusKnownStyleIds__;
      document.documentElement.removeAttribute('data-yp-actions-column');
    }
  });

  test('the watch action column flips through the motion engine and carries hints', () => {
    document.body.innerHTML = `
      <div id="owner">
        <ytd-video-owner-renderer>
          <a href="#channel"><yt-img-shadow id="avatar"></yt-img-shadow></a>
        </ytd-video-owner-renderer>
        <div id="subscribe-button">
          <yt-button-shape><button aria-label="Subscribe">Subscribe</button></yt-button-shape>
        </div>
        <div id="notification-preference-toggle-button" aria-label="Notification preferences" hidden></div>
        <div id="notification-preference-button" hidden><button aria-label="Notifications">Bell</button></div>
      </div>
      <div id="actions">
        <button id="share-button" aria-label="Share">Share</button>
        <segmented-like-dislike-button-view-model>
          <button id="like-button" aria-label="Like">Like</button>
        </segmented-like-dislike-button-view-model>
      </div>`;
    let actionsColumn = true;
    window.YouTubePlusSettingsStore = {
      readGmValue: () => null,
      get: key => {
        if (key === 'enableStyles') return actionsColumn;
        return undefined;
      },
    };
    window.YouTubePlusCleanupManager = {
      registerListener: (target, type, handler) => target.addEventListener(type, handler),
    };
    const motionDescriptor = Object.getOwnPropertyDescriptor(window, 'YouTubePlusMotion');
    /** @type {number[]} */
    const flips = [];
    let motionLive = true;
    try {
      require('../src/styles.js');
      const ds = window.YouTubePlusDesignSystem;
      Object.defineProperty(window, 'YouTubePlusMotion', {
        configurable: true,
        value: {
          live: () => motionLive,
          flip: (els, mutate) => {
            flips.push([...els].length);
            mutate();
          },
        },
      });

      // Same state as the root attribute: no flip, but the hints are applied.
      ds.applyActionsColumn();
      expect(flips).toEqual([]);
      expect(document.querySelector('#share-button').getAttribute('data-yp-tip')).toBe('Share');
      expect(document.querySelector('#subscribe-button').getAttribute('data-yp-tip')).toBe(
        'Subscribe'
      );
      // The like control carries its own label as the hint.
      expect(document.querySelector('#like-button').getAttribute('data-yp-tip')).toBe('Like');

      // A state change runs exactly one flip around the synchronous switch.
      actionsColumn = false;
      ds.applyActionsColumn();
      expect(flips).toEqual([5]);
      expect(document.documentElement.hasAttribute('data-yp-actions-column')).toBe(false);
      expect(document.querySelectorAll('[data-yp-tip]')).toHaveLength(0);

      // With motion off the same switch is instant.
      motionLive = false;
      actionsColumn = true;
      ds.applyActionsColumn();
      expect(flips).toEqual([5]);
      expect(document.documentElement.hasAttribute('data-yp-actions-column')).toBe(true);
    } finally {
      if (motionDescriptor) Object.defineProperty(window, 'YouTubePlusMotion', motionDescriptor);
      else delete window.YouTubePlusMotion;
      delete window.YouTubePlusSettingsStore;
      delete window.YouTubePlusCleanupManager;
      document.documentElement.removeAttribute('data-yp-actions-column');
      document.body.innerHTML = '';
    }
  });
  describe('theme change reactions', () => {
    beforeEach(() => {
      require('../src/cleanup-manager.js');
      require('../src/utils.js');
    });

    test('a live variant switch announces yp-theme-variant-changed', () => {
      require('../src/styles.js');
      const ds = window.YouTubePlusDesignSystem;
      const events = [];
      const onVariant = e => events.push(e.detail);
      document.addEventListener('yp-theme-variant-changed', onVariant);

      const before = ds.getThemeVariant();
      expect(before).toBe('vision');
      ds.applyThemeVariant('classic', 'solid');
      expect(events).toEqual([{ variant: 'classic', style: 'solid' }]);

      // Re-applying the same variant is not a switch: no second announce.
      ds.applyThemeVariant('classic', 'solid');
      expect(events).toHaveLength(1);

      document.removeEventListener('yp-theme-variant-changed', onVariant);
    });

    test('an appearance change writes the PREF cookie hint through the owner', () => {
      window.YouTubePlusSettingsStore = {
        readGmValue: () => null,
        get: key => (key === 'styles.themePreference' ? 'dark' : undefined),
      };
      require('../src/styles.js');

      window.dispatchEvent(
        new CustomEvent('youtube-plus-settings-updated', {
          detail: { changedKeys: ['styles.themePreference'] },
        })
      );

      expect(window.YouTubePlusDesignSystem.getThemePreference()).toBe('dark');
      expect(document.cookie).toContain('f6=400');
      delete window.YouTubePlusSettingsStore;
    });
  });
});

describe('style bundles and YouTube variables', () => {
  test('no bundle reads a --yt-spec-* variable', () => {
    // YouTube no longer defines --yt-spec-*; a read resolves to nothing and
    // the property falls back to inherit/initial (a black icon on a dark
    // panel, a transparent button). Use --yp-* or --yt-sys-* tokens.
    const bundles = require('../styles/bundles.json');
    const readers = Object.entries(bundles)
      .filter(([, css]) => /var\(\s*--yt-spec-/.test(css))
      .map(([id]) => id);
    expect(readers).toEqual([]);
  });

  test('no bundle positions the #video-preview slot', () => {
    // YouTube positions its inline-preview layer from ytd-app. Making the slot
    // positioned (it is 0px tall) turns it into the layer's containing block
    // and collapses the hover preview to a few pixels.
    const bundles = require('../styles/bundles.json');
    const offenders = [];
    for (const [id, css] of Object.entries(bundles)) {
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const slotRule = selector.split(',').some(part => /#video-preview\s*$/.test(part.trim()));
        if (slotRule && /(^|;)\s*position\s*:/.test(body))
          offenders.push(`${id}: ${selector.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('no bundle puts :has() on an ancestor of a broad subject', () => {
    // `X:not(:has(…)) … > *` makes Chrome restyle the whole page on every DOM
    // insertion: it delayed YouTube's hover preview by about half a second.
    /** Split on `sep` characters outside parentheses and brackets. */
    const splitTop = (/** @type {string} */ text, /** @type {RegExp} */ sep) => {
      const parts = [];
      let depth = 0;
      let start = 0;
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '(' || ch === '[') depth += 1;
        else if (ch === ')' || ch === ']') depth -= 1;
        else if (depth === 0 && sep.test(ch)) {
          parts.push(text.slice(start, i));
          start = i + 1;
        }
      }
      parts.push(text.slice(start));
      return parts.map(part => part.trim()).filter(Boolean);
    };
    /** True when a compound names no tag, id or class outside functional pseudos. */
    const broad = (/** @type {string} */ compound) => {
      let bare = compound;
      while (/:[\w-]+\([^()]*\)/.test(bare)) bare = bare.replace(/:[\w-]+\([^()]*\)/g, '');
      bare = bare.replace(/\[[^\]]*\]/g, '').replace(/::?[\w-]+/g, '');
      return !/^[a-z][\w-]*|[#.][\w-]/i.test(bare.replace(/^\*/, ''));
    };
    const bundles = require('../styles/bundles.json');
    const offenders = [];
    for (const [id, css] of Object.entries(bundles)) {
      for (const [, selectorList] of css.matchAll(/([^{}]+)\{/g)) {
        if (/^\s*@/.test(selectorList)) continue;
        for (const selector of splitTop(selectorList, /,/)) {
          const compounds = splitTop(selector, /[\s>+~]/);
          const subject = compounds[compounds.length - 1];
          const anchored = compounds.slice(0, -1).some(compound => compound.includes(':has('));
          if (anchored && broad(subject)) offenders.push(`${id}: ${selector}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
