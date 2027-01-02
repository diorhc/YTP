/**
 * Static CSS delivery: the dictionary is read from `main` through the manager
 * transport, shape-checked, and cached in GM storage. A fresh cache is served
 * synchronously; before the first response `getStyle` returns a marker that the
 * design system resolves in every registered style, including composed keys.
 * @jest-environment jsdom
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BUNDLES = JSON.parse(fs.readFileSync(path.join(ROOT, 'styles', 'bundles.json'), 'utf8'));
const DOWNLOAD = 'download';
const TABVIEW = 'tabview';
const VERSION = '9.9.9';

/** Wait for the background delivery attempt to settle. */
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

function installDesignSystem() {
  require('../src/styles.js');
}

describe('static CSS delivery', () => {
  const savedEmbedded = globalThis.__YouTubePlusEmbeddedStyles__;
  const savedKnown = globalThis.__YouTubePlusKnownStyleIds__;
  const savedGm = globalThis.GM_xmlhttpRequest;
  /** @type {{ values: Map<string, unknown> }} */
  let store;

  beforeEach(() => {
    jest.resetModules();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    delete window.YouTubePlusDesignSystem;
    delete globalThis.__YouTubePlusEmbeddedStyles__;
    globalThis.__YouTubePlusKnownStyleIds__ = `|${Object.keys(BUNDLES).join('|')}|`;
    Object.defineProperty(window, 'YouTubePlusLogger', {
      configurable: true,
      writable: true,
      value: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
    });
    store = { values: new Map() };
    window.YouTubePlusSettingsStore = /** @type {any} */ ({
      readGmValue: key => store.values.get(key) ?? null,
      writeGmValue: (key, value) => {
        store.values.set(key, value);
        return true;
      },
    });
    window.YouTubeUtils = /** @type {any} */ ({
      logSuppressed: jest.fn(),
      getScriptVersion: () => VERSION,
    });
  });

  afterEach(() => {
    globalThis.__YouTubePlusEmbeddedStyles__ = savedEmbedded;
    globalThis.__YouTubePlusKnownStyleIds__ = savedKnown;
    globalThis.GM_xmlhttpRequest = savedGm;
    delete window.YouTubePlusSettingsStore;
    delete window.YouTubeUtils;
    window.YouTubePlusDesignSystem?.StyleManager?.clear?.();
  });

  test('a fresh cache is served synchronously without a request', () => {
    store.values.set('ytp_style_cache_v1', {
      version: VERSION,
      timestamp: Date.now(),
      bundles: BUNDLES,
    });
    globalThis.GM_xmlhttpRequest = jest.fn();
    installDesignSystem();

    expect(window.YouTubePlusDesignSystem.getStyle(DOWNLOAD)).toBe(BUNDLES[DOWNLOAD]);
    expect(globalThis.GM_xmlhttpRequest).not.toHaveBeenCalled();
  });

  test('every shipped bundle passes the shape check', () => {
    // A bundle the check refuses is dropped silently and its feature loses all
    // styles; `overscroll-behavior:` reads as the banned `behavior:`.
    store.values.set('ytp_style_cache_v1', {
      version: VERSION,
      timestamp: Date.now(),
      bundles: BUNDLES,
    });
    installDesignSystem();

    const refused = Object.keys(BUNDLES).filter(
      id => window.YouTubePlusDesignSystem.getStyle(id) !== BUNDLES[id]
    );
    expect(refused).toEqual([]);
  });

  test('a style registered before delivery is filled in place', async () => {
    globalThis.GM_xmlhttpRequest = jest.fn(options => {
      options.onload({ status: 200, responseText: JSON.stringify(BUNDLES) });
    });
    installDesignSystem();

    const sm = window.YouTubePlusDesignSystem.StyleManager;
    const pending = window.YouTubePlusDesignSystem.getStyle(TABVIEW);
    expect(pending).toContain('__ytp:');
    sm.add(TABVIEW, pending);
    expect(sm.get(TABVIEW)).toBe(pending);

    await settle();

    expect(sm.get(TABVIEW)).toBe(BUNDLES[TABVIEW]);
    expect(store.values.get('ytp_style_cache_v1')).toMatchObject({ bundles: BUNDLES });
  });

  test('a composed key is filled with every component bundle', async () => {
    globalThis.GM_xmlhttpRequest = jest.fn(options => {
      options.onload({ status: 200, responseText: JSON.stringify(BUNDLES) });
    });
    installDesignSystem();

    const ds = window.YouTubePlusDesignSystem;
    const combined = `${ds.getStyle(TABVIEW)}\n${ds.getStyle(DOWNLOAD)}`;
    ds.StyleManager.add('composed', combined);

    await settle();

    expect(ds.StyleManager.get('composed')).toBe(`${BUNDLES[TABVIEW]}\n${BUNDLES[DOWNLOAD]}`);
  });

  test('a cache written with the old bundle ids yields no CSS and still refreshes', async () => {
    // A profile upgraded from a release that shipped the old file names still
    // has them in `ytp_style_cache_v1`. The cache key is never renamed: unknown
    // ids are dropped, so the dictionary is fetched again instead of serving
    // nothing for the new ids.
    store.values.set('ytp_style_cache_v1', {
      timestamp: Date.now(),
      bundles: { 'yp-basic-critical-styles': '.old-shell{}', 'yp-zoom-styles': '.old-zoom{}' },
    });
    globalThis.GM_xmlhttpRequest = jest.fn(options => {
      options.onload({ status: 200, responseText: JSON.stringify(BUNDLES) });
    });

    installDesignSystem();

    const ds = window.YouTubePlusDesignSystem;
    expect(ds.getStyle('yp-basic-critical-styles')).toBe('');
    expect(ds.getStyle('base')).toContain('__ytp:');
    expect(globalThis.GM_xmlhttpRequest).toHaveBeenCalled();

    await settle();

    expect(ds.getStyle('base')).toBe(BUNDLES.base);
    expect(store.values.get('ytp_style_cache_v1')).toMatchObject({ bundles: BUNDLES });
  });

  test('a stale cache is served first and refreshed in the background', async () => {
    const stale = { ...BUNDLES, [DOWNLOAD]: '.stale{}' };
    const fresh = { ...BUNDLES, [DOWNLOAD]: '.fresh{}' };
    store.values.set('ytp_style_cache_v1', {
      version: VERSION,
      timestamp: Date.now() - 25 * 60 * 60 * 1000,
      bundles: stale,
    });
    globalThis.GM_xmlhttpRequest = jest.fn(options => {
      options.onload({ status: 200, responseText: JSON.stringify(fresh) });
    });
    installDesignSystem();

    expect(window.YouTubePlusDesignSystem.getStyle(DOWNLOAD)).toBe('.stale{}');
    await settle();

    expect(window.YouTubePlusDesignSystem.getStyle(DOWNLOAD)).toBe('.fresh{}');
    expect(globalThis.GM_xmlhttpRequest).toHaveBeenCalledTimes(1);
    expect(store.values.get('ytp_style_cache_v1')).toMatchObject({
      bundles: expect.objectContaining({ [DOWNLOAD]: '.fresh{}' }),
    });
  });

  test.each([
    ['an older version', { version: '9.9.8' }],
    ['a release that stored no version', {}],
  ])('a recent cache of %s is served first and refreshed once', async (_name, writer) => {
    store.values.set('ytp_style_cache_v1', {
      ...writer,
      timestamp: Date.now(),
      bundles: { ...BUNDLES, [DOWNLOAD]: '.previous{}' },
    });
    globalThis.GM_xmlhttpRequest = jest.fn(options => {
      options.onload({ status: 200, responseText: JSON.stringify(BUNDLES) });
    });
    installDesignSystem();

    expect(window.YouTubePlusDesignSystem.getStyle(DOWNLOAD)).toBe('.previous{}');
    await settle();
    expect(window.YouTubePlusDesignSystem.getStyle(DOWNLOAD)).toBe(BUNDLES[DOWNLOAD]);
    expect(store.values.get('ytp_style_cache_v1')).toMatchObject({ version: VERSION });

    jest.resetModules();
    installDesignSystem();
    await settle();
    expect(globalThis.GM_xmlhttpRequest).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['the network is down', options => options.onerror(new Error('offline'))],
    ['the server answers with an error', options => options.onload({ status: 503 })],
    [
      'the payload is unusable',
      options => options.onload({ status: 200, responseText: '{"unknown":"a{}"}' }),
    ],
    ['the manager has no transport', null],
  ])('a stale cache stays in use when %s', async (_name, transport) => {
    const cached = {
      version: VERSION,
      timestamp: Date.now() - 25 * 60 * 60 * 1000,
      bundles: BUNDLES,
    };
    store.values.set('ytp_style_cache_v1', cached);
    globalThis.GM_xmlhttpRequest = transport ? jest.fn(transport) : undefined;
    installDesignSystem();

    await settle();

    // A window opened after the failed refresh still gets its styles.
    expect(window.YouTubePlusDesignSystem.getStyle(DOWNLOAD)).toBe(BUNDLES[DOWNLOAD]);
    expect(store.values.get('ytp_style_cache_v1')).toBe(cached);
  });

  test('unsafe bundles and unknown ids are dropped', async () => {
    globalThis.GM_xmlhttpRequest = jest.fn(options => {
      options.onload({
        status: 200,
        responseText: JSON.stringify({
          [DOWNLOAD]: '.x{background:url(https://evil.example/a.png)}',
          [TABVIEW]: '@import url(https://evil.example/a.css);',
          zoom: '.safe{color:red}',
          'attacker-id': '.attacker{display:none}',
        }),
      });
    });
    installDesignSystem();
    await settle();

    expect(window.YouTubePlusDesignSystem.getStyle(DOWNLOAD)).toBe('');
    expect(window.YouTubePlusDesignSystem.getStyle(TABVIEW)).toBe('');
    expect(window.YouTubePlusDesignSystem.getStyle('zoom')).toBe('.safe{color:red}');
    expect(window.YouTubePlusDesignSystem.getStyle('attacker-id')).toBe('');
  });

  test('the embedded dev stylesheet wins and no request is made', () => {
    globalThis.__YouTubePlusEmbeddedStyles__ = {
      [DOWNLOAD]: '.embedded{}',
    };
    globalThis.GM_xmlhttpRequest = jest.fn();
    installDesignSystem();

    expect(window.YouTubePlusDesignSystem.getStyle(DOWNLOAD)).toBe('.embedded{}');
    expect(globalThis.GM_xmlhttpRequest).not.toHaveBeenCalled();
  });

  test('without cache or network the markers resolve to nothing', async () => {
    globalThis.GM_xmlhttpRequest = jest.fn(options => options.onerror(new Error('offline')));
    installDesignSystem();

    const ds = window.YouTubePlusDesignSystem;
    ds.StyleManager.add(TABVIEW, ds.getStyle(TABVIEW));

    await settle();

    expect(ds.getStyle(DOWNLOAD)).toBe('');
    expect(ds.StyleManager.get(TABVIEW)).toBe('');
  });
});
