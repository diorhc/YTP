/**
 * @jest-environment jsdom
 *
 * Behaviour tests for the interface style bundle and the theater overlay runtime
 * fixes in src/enhanced.js: settings merge and migration, critical and
 * non-critical CSS scheduling, legacy cleanup, and the theater observers that
 * expand live chat and preload comments.
 */

const mockLocation = globalThis.mockLocation;

/** The manager test/setup.js installs, before any suite replaces it. */
const realCleanupManager = window.YouTubePlusCleanupManager;

/** Mutable handle on the mocked facades for the currently loaded module. */
let env = null;

/** Listener removers kept across module loads so stale instances stay silent. */
let detachFns = [];

/**
 * Feature scope stand-in mirroring the real FeatureScope contract.
 * @returns {object}
 */
function createScope() {
  const disposables = [];
  const scope = {
    active: true,
    listen: jest.fn((target, type, handler, opts) => {
      target?.addEventListener?.(type, handler, opts);
      disposables.push(() => target?.removeEventListener?.(type, handler, opts));
    }),
    timeout: jest.fn(fn => {
      fn();
      return disposables.length;
    }),
    observe: jest.fn(obs => {
      disposables.push(() => obs?.disconnect?.());
      return obs;
    }),
    own: jest.fn(el => {
      disposables.push(() => el?.remove?.());
      return el;
    }),
    onDispose: jest.fn(fn => disposables.push(fn)),
    dispose: jest.fn(() => {
      scope.active = false;
      while (disposables.length) {
        try {
          disposables.pop()();
        } catch {
          /* ignore */
        }
      }
    }),
    scope: jest.fn(() => createScope()),
  };
  return scope;
}

/**
 * Installs the facades src/enhanced.js resolves.
 * @param {{ location?: Record<string, string>, storedSettings?: string|null, storeSettings?: unknown, debounce?: boolean, cleanupHelper?: boolean, cleanStyles?: boolean, readyState?: string }} [opts]
 */
function installDeps(opts = {}) {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.clear();
  detachFns.forEach(fn => {
    fn();
  });
  detachFns = [];
  delete window._enhancedInitialized;
  delete window.YouTubePlusEnhanced;
  delete window.YouTubePlusSettingsStore;
  delete window.requestIdleCallback;
  delete window.cancelIdleCallback;
  delete window.__ytp_history_wrapped;
  require('../src/cleanup-manager.js');
  require('../src/utils.js');

  mockLocation({
    hostname: 'www.youtube.com',
    pathname: '/watch',
    search: '?v=vid123',
    href: 'https://www.youtube.com/watch?v=vid123',
    ...(opts.location || {}),
  });

  if (opts.readyState) {
    Object.defineProperty(document, 'readyState', { configurable: true, value: opts.readyState });
  } else {
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });
  }

  const storage = {
    getItem: jest.fn(() => opts.storedSettings ?? null),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  };

  const cleanupManager = {
    registerInterval: jest.fn(id => id),
    registerTimeout: jest.fn(id => id),
    registerObserver: jest.fn(obs => obs),
    unregisterObserver: jest.fn(),
    registerListener: jest.fn((target, type, handler, options) => {
      const capture = options === true || Boolean(options?.capture);
      target?.addEventListener?.(type, handler, capture);
      const off = () => target?.removeEventListener?.(type, handler, capture);
      detachFns.push(off);
      return off;
    }),
    register: jest.fn(fn => fn),
    cleanup: jest.fn(),
    registerAnimationFrame: jest.fn(id => id),
  };

  const coordinatorCbs = new Map();
  const coordinator = {
    subscribeRoot: jest.fn((id, cb) => {
      coordinatorCbs.set(id, cb);
      return id;
    }),
    unsubscribe: jest.fn(id => coordinatorCbs.delete(id)),
    watchTarget: jest.fn((id, target, cb) => {
      coordinatorCbs.set(id, cb);
      env.watched.push({ id, target });
    }),
    unwatch: jest.fn(id => coordinatorCbs.delete(id)),
    _trigger: (id, arg) => coordinatorCbs.get(id)?.(arg),
  };

  const ctx = { ...createScope(), style: jest.fn(), delegate: jest.fn() };

  env = { cleanupManager, coordinator, storage, ctx, watched: [] };
  /** Runs every function handed to the cleanup manager so far. */
  env.runCleanups = () => cleanupManager.register.mock.calls.map(call => call[0]);

  Object.defineProperty(window, 'YouTubeUtils', {
    configurable: true,
    writable: true,
    value: {
      $: jest.fn(sel => document.querySelector(sel)),
      byId: jest.fn(id => document.getElementById(id)),
      t: jest.fn(key => key || ''),
      createWithErrorBoundary: _name => fn => fn,
      setSafeHTML: jest.fn((el, html) => {
        el.innerHTML = html;
      }),
      getLanguage: jest.fn(() => 'en'),
      getHostname: jest.fn(() => window.location.hostname),
      loadFeatureEnabled: jest.fn((_name, def = true) => def),
      ...(opts.debounce === false
        ? {}
        : { debounce: jest.fn(fn => Object.assign(jest.fn(fn), { cancel: jest.fn() })) }),
      storage,
      StyleManager: { add: jest.fn(), remove: jest.fn(), clear: jest.fn() },
      logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      SETTINGS_KEY: 'youtube_plus_settings',
      logSuppressed: jest.fn(),
      isWatchPage: jest.fn(() => window.location.pathname === '/watch'),
      isShortsPage: jest.fn(() => window.location.pathname.startsWith('/shorts')),
      isMusicDomain: jest.fn(() => false),
      getVideoIdFromLocation: jest.fn(() => null),
      getVideoIdFromUrl: jest.fn(() => null),
      createRetryScheduler: jest.fn(() => ({ stop: jest.fn() })),
      onDomReady: jest.fn(cb => {
        if (typeof cb === 'function') cb();
      }),
      cleanupManager,
      onNavigate: globalThis.ytpOnNavigate,
    },
  });

  if (opts.cleanupHelper === false) {
    // The utils helper is missing while the global manager still works, which
    // is the fallback the theater IIFE has to cope with.
    window.YouTubeUtils.cleanupManager = {
      register: jest.fn(fn => fn),
      registerListener: undefined,
    };
  }

  Object.defineProperty(window, 'YouTubePlusCleanupManager', {
    configurable: true,
    writable: true,
    value: cleanupManager,
  });

  Object.defineProperty(window, 'YouTubePlusFeatureRegistry', {
    configurable: true,
    writable: true,
    value: {
      FeatureLifecycle: {
        define: jest.fn(def => ({ ...def, sync: jest.fn(() => def.start?.(ctx)) })),
      },
    },
  });

  Object.defineProperty(window, 'YouTubePlusSettingsHost', {
    configurable: true,
    writable: true,
    value: { onChange: jest.fn(() => () => undefined), isEnabled: jest.fn(() => true) },
  });

  Object.defineProperty(window, 'YouTubePlusDesignSystem', {
    configurable: true,
    writable: true,
    value: {
      StyleManager: window.YouTubeUtils.StyleManager,
      getStyle: jest.fn(key => (opts.cleanStyles ? '' : `.gen-${key}{}`)),
    },
  });

  Object.defineProperty(window, 'YouTubePlusMutationCoordinator', {
    configurable: true,
    writable: true,
    value: coordinator,
  });

  Object.defineProperty(window, 'YouTubePlusMain', {
    configurable: true,
    writable: true,
    value: { expandLiveChat: jest.fn(), preloadComments: jest.fn() },
  });

  if (opts.storeSettings !== undefined) {
    Object.defineProperty(window, 'YouTubePlusSettingsStore', {
      configurable: true,
      writable: true,
      value: {
        load: jest.fn(() =>
          typeof opts.storeSettings === 'function' ? opts.storeSettings() : opts.storeSettings
        ),
      },
    });
  }
}

/** Lets the microtask queue drain. */
async function flush() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

/**
 * Advances fake time in small steps so awaited work settles in browser order.
 * @param {number} [ms]
 */
async function settle(ms = 400) {
  for (let elapsed = 0; elapsed < ms; elapsed += 50) {
    jest.advanceTimersByTime(50);
    await flush();
  }
}

/**
 * @param {{ [key: string]: unknown }} detail
 */
function emitSettings(detail) {
  window.dispatchEvent(new CustomEvent('youtube-plus-settings-updated', { detail }));
}

/** Styles written under the critical StyleManager key by the latest apply. */
function criticalCss() {
  const calls = window.YouTubeUtils.StyleManager.add.mock.calls.filter(
    c => c[0] === 'style-features'
  );
  return calls.length ? calls[calls.length - 1][1] : '';
}

/** Styles written under the Hide-section StyleManager key by the latest apply. */
function declutterCss() {
  const calls = window.YouTubeUtils.StyleManager.add.mock.calls.filter(
    c => c[0] === 'style-declutter'
  );
  return calls.length ? calls[calls.length - 1][1] : '';
}

/** Styles written under the non-critical StyleManager key by the latest apply. */
function nonCriticalCss() {
  const calls = window.YouTubeUtils.StyleManager.add.mock.calls.filter(
    c => c[0] === 'style-features-noncritical'
  );
  return calls.length ? calls[calls.length - 1][1] : '';
}

/**
 * @param {string[]} attributes
 * @returns {HTMLElement}
 */
function buildTheaterFlexy(attributes) {
  const flexy = document.createElement('ytd-watch-flexy');
  for (const name of attributes) flexy.setAttribute(name, '');
  document.body.appendChild(flexy);
  const chat = document.createElement('ytd-live-chat-frame');
  chat.id = 'chat';
  document.body.appendChild(chat);
  return flexy;
}

describe('Enhanced interface style bundle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetModules();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('applies the critical and non-critical bundles for the enabled flags', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    emitSettings({
      enableStyles: true,
      styles: {
        themeVariant: 'vision',
        themeStyle: 'glass',
        hideSideGuide: true,
        fixFeedLayout: true,
        theaterEnhancements: true,
        thumbnailHover: true,
        playerBlur: true,
        compactFeed: true,
      },
    });
    await settle();

    expect(criticalCss()).toContain('.gen-cls{}');
    expect(declutterCss()).toContain('.gen-hide-side-guide{}');
    expect(criticalCss()).not.toContain('.gen-hide-side-guide{}');
    expect(criticalCss()).toContain('.gen-feed-fix{}');
    expect(criticalCss()).toContain('.gen-theater{}');
    expect(nonCriticalCss()).toContain('.gen-thumbnail-hover{}');
    expect(nonCriticalCss()).toContain('.gen-player-blur{}');
    expect(nonCriticalCss()).toContain('.gen-compact-feed{}');
  });

  test('the feed fix leaves other lists on the page alone', () => {
    const css = require('fs').readFileSync(
      require('path').join(__dirname, '../styles/feed-fix.css'),
      'utf8'
    );
    document.body.innerHTML = `
      <style>${css}</style>
      <ytd-rich-grid-renderer><div id="contents"></div></ytd-rich-grid-renderer>
      <div id="related"><ytd-item-section-renderer><div id="contents"></div></ytd-item-section-renderer></div>`;
    const rules = [...document.querySelector('style').sheet.cssRules].filter(rule =>
      rule.cssText.includes('padding-left')
    );
    const padded = selector =>
      rules.some(rule => document.querySelector(selector).matches(rule.selectorText));

    expect(padded('ytd-rich-grid-renderer > #contents')).toBe(true);
    expect(padded('#related #contents')).toBe(false);
  });

  test('does not add a separate solid theme stylesheet', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    emitSettings({ enableStyles: true, styles: { themeVariant: 'solid' } });
    await settle();

    // Solid lives in the token block; no bundle is appended for it.
    expect(criticalCss()).not.toContain('theme-solid');
  });

  test('keeps the captions block in solid: the material tokens remove the blur', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    emitSettings({
      enableStyles: true,
      styles: { themeStyle: 'solid', betterCaptions: true, playerBlur: true },
    });
    await settle();

    expect(nonCriticalCss()).toContain('.gen-captions{}');
    expect(nonCriticalCss()).toContain('.gen-player-blur{}');
  });

  test('the Hide section applies with Styles off and leaves with its last switch', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    emitSettings({
      enableStyles: false,
      styles: {
        hideVoiceSearch: true,
        hideTicketShelf: true,
        hideMerchShelf: true,
        hideShopButton: true,
        hideThanksButton: true,
        hidePlayerProducts: true,
        hideShorts: true,
        hideShortsShelves: true,
        hideShortsInFeeds: true,
        hideShortsGuide: true,
        hideShortsChannelTab: true,
      },
    });
    await settle();

    const css = declutterCss();
    for (const id of [
      'hide-voice-search',
      'hide-ticket-shelf',
      'hide-merch-shelf',
      'hide-shop-button',
      'hide-thanks-button',
      'hide-player-products',
      'hide-shorts-shelves',
      'hide-shorts-feeds',
      'hide-shorts-guide',
      'hide-shorts-channel-tab',
    ]) {
      expect(css).toContain(`.gen-${id}{}`);
    }
    expect(criticalCss()).toBe('');

    emitSettings({ enableStyles: false, styles: {} });
    await settle();
    expect(window.YouTubeUtils.StyleManager.remove).toHaveBeenCalledWith('style-declutter');
  });

  test('the Shorts parts need the Shorts switch; the Hide switch turns everything off', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);

    const styles = { hideVoiceSearch: true, hideShortsShelves: true, hideShortsGuide: true };
    emitSettings({ styles });
    await settle();
    expect(declutterCss()).toContain('.gen-hide-voice-search{}');
    expect(declutterCss()).not.toContain('hide-shorts');

    emitSettings({ styles: { ...styles, hideShorts: true } });
    await settle();
    expect(declutterCss()).toContain('.gen-hide-shorts-shelves{}');
    expect(declutterCss()).toContain('.gen-hide-shorts-guide{}');
    expect(declutterCss()).not.toContain('hide-shorts-feeds');

    window.YouTubeUtils.StyleManager.remove.mockClear();
    emitSettings({ enableHide: false, styles: { ...styles, hideShorts: true } });
    await settle();
    expect(window.YouTubeUtils.StyleManager.remove).toHaveBeenCalledWith('style-declutter');
  });

  test('the sidebar parts need the sidebar switch, and a heading goes with its last entry', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);

    const parts = { cleanGuidePremium: true, cleanGuideMusic: true, cleanGuideKids: false };
    emitSettings({ styles: { ...parts, hideVoiceSearch: true } });
    await settle();
    expect(declutterCss()).not.toContain('clean-guide');

    emitSettings({ styles: { ...parts, cleanSideGuide: true } });
    await settle();
    expect(declutterCss()).toContain('.gen-clean-guide-premium{}');
    expect(declutterCss()).not.toContain('clean-guide-kids');
    expect(declutterCss()).not.toContain('clean-guide-products');

    emitSettings({ styles: { ...parts, cleanSideGuide: true, cleanGuideKids: true } });
    await settle();
    expect(declutterCss()).toContain('.gen-clean-guide-products{}');
    expect(declutterCss()).not.toContain('clean-guide-more');

    const rest = ['Topics', 'Labs', 'Playables', 'Memberships'].map(k => [`cleanGuide${k}`, true]);
    emitSettings({
      styles: { ...parts, cleanSideGuide: true, cleanGuideKids: true, ...Object.fromEntries(rest) },
    });
    await settle();
    expect(declutterCss()).toContain('.gen-clean-guide-more{}');
  });

  test('removes both bundles when interface styles are switched off', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    emitSettings({ enableStyles: false });

    expect(window.YouTubeUtils.StyleManager.remove).toHaveBeenCalledWith('style-features');
    expect(window.YouTubeUtils.StyleManager.remove).toHaveBeenCalledWith(
      'style-features-noncritical'
    );
  });

  test('removes both bundles when no style flag produces any css', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    window.YouTubePlusDesignSystem.getStyle.mockReturnValue('');

    emitSettings({
      enableStyles: true,
      styles: {
        themeStyle: 'glass',
        thumbnailHover: false,
        immersiveSearch: false,
        hideVoiceSearch: false,
        hideSideGuide: false,
        cleanSideGuide: false,
        fixFeedLayout: false,
        betterCaptions: false,
        playerBlur: false,
        theaterEnhancements: false,
        compactFeed: false,
        sideVideosColumnsEnabled: false,
      },
    });

    expect(criticalCss()).toBe('');
    expect(window.YouTubeUtils.StyleManager.remove).toHaveBeenCalled();
  });

  test('drops the legacy style elements when styles are applied', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    const legacyCritical = document.createElement('style');
    legacyCritical.id = 'yp-features';
    document.head.appendChild(legacyCritical);
    const legacyNonCritical = document.createElement('style');
    legacyNonCritical.id = 'yp-features-noncritical';
    document.head.appendChild(legacyNonCritical);

    emitSettings({ enableStyles: true, styles: { thumbnailHover: true } });
    await settle();

    expect(document.getElementById('yp-features')).toBeNull();
    expect(document.getElementById('yp-features-noncritical')).toBeNull();
  });

  test('re-applies the styles from storage after an SPA navigation', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    await settle();

    // Navigation re-applies with the non-critical bundle in the same pass.
    expect(nonCriticalCss()).toContain('.gen-thumbnail-hover{}');
  });

  test('sets and clears the side-video grid variables', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    emitSettings({
      enableStyles: true,
      styles: { sideVideosColumnsEnabled: true, sideVideosColumns: 2 },
    });
    await settle();

    expect(document.documentElement.style.getPropertyValue('--yp-side-cols')).toBe('2');
    expect(nonCriticalCss()).toContain('.gen-side-grid{}');

    emitSettings({
      enableStyles: true,
      styles: { sideVideosColumnsEnabled: false, sideVideosColumns: 2 },
    });
    await settle();

    expect(document.documentElement.style.getPropertyValue('--yp-side-cols')).toBe('');
  });

  test('uses a single column width and ignores an invalid column count', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    emitSettings({
      enableStyles: true,
      styles: { sideVideosColumnsEnabled: true, sideVideosColumns: 1 },
    });
    await settle();
    expect(document.documentElement.style.getPropertyValue('--yp-side-cols')).toBe('1');

    emitSettings({
      enableStyles: true,
      styles: { sideVideosColumnsEnabled: true, sideVideosColumns: 'many' },
    });
    await settle();
    expect(document.documentElement.style.getPropertyValue('--yp-side-cols')).toBe('');
    expect(nonCriticalCss()).not.toContain('.gen-side-grid{}');
  });

  test('migrates the legacy hideSideGuide flag', async () => {
    installDeps({
      storeSettings: {
        enableStyles: true,
        hideSideGuide: true,
        styles: { hideSideGuide: false },
      },
    });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    // An event without a detail re-reads the stored settings, which is where
    // the legacy migration happens.
    window.dispatchEvent(new Event('youtube-plus-settings-updated'));
    await settle();

    expect(declutterCss()).toContain('.gen-hide-side-guide{}');
  });

  test('migrates a legacy two-column layout when no column count is stored', async () => {
    installDeps({
      storeSettings: {
        enableStyles: true,
        styles: { sideVideosColumns: '', sideVideosTwoColumns: true },
      },
    });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    window.dispatchEvent(new Event('youtube-plus-settings-updated'));
    await settle();

    expect(document.documentElement.style.getPropertyValue('--yp-side-cols')).toBe('2');
    expect(nonCriticalCss()).toContain('.gen-side-grid{}');
  });

  test('the legacy two-column flag keeps an explicitly stored column count', async () => {
    installDeps({
      storeSettings: {
        enableStyles: true,
        styles: { sideVideosColumns: 1, sideVideosTwoColumns: true },
      },
    });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    window.dispatchEvent(new Event('youtube-plus-settings-updated'));
    await settle();

    // The legacy flag enables the grid, but the stored count is not migrated.
    expect(document.documentElement.style.getPropertyValue('--yp-side-cols')).toBe('1');
  });

  test('keeps an unusable stored column count at zero', async () => {
    installDeps({
      storeSettings: {
        enableStyles: true,
        styles: { sideVideosColumns: 'many', sideVideosColumnsEnabled: true },
      },
    });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    window.dispatchEvent(new Event('youtube-plus-settings-updated'));
    await settle();

    expect(document.documentElement.style.getPropertyValue('--yp-side-cols')).toBe('');
    expect(nonCriticalCss()).not.toContain('.gen-side-grid{}');
  });

  test('derives the grid flag from the column count when it is not a boolean', async () => {
    installDeps({
      storeSettings: {
        enableStyles: true,
        styles: { sideVideosColumns: 2, sideVideosColumnsEnabled: 'yes' },
      },
    });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    window.dispatchEvent(new Event('youtube-plus-settings-updated'));
    await settle();

    expect(document.documentElement.style.getPropertyValue('--yp-side-cols')).toBe('2');
  });

  test('reads style settings from the settings store', async () => {
    installDeps({
      storeSettings: { enableStyles: true, styles: { compactFeed: true } },
    });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    window.dispatchEvent(new Event('youtube-plus-settings-updated'));
    await settle();

    expect(window.YouTubePlusSettingsStore.load).toHaveBeenCalled();
    expect(nonCriticalCss()).toContain('.gen-compact-feed{}');
  });

  test('falls back to storage when the settings store cannot load', async () => {
    installDeps({
      storedSettings: JSON.stringify({
        enableStyles: true,
        styles: { immersiveSearch: true },
      }),
    });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    await settle();

    expect(nonCriticalCss()).toContain('.gen-immersive-search{}');
  });

  test('survives stored settings that cannot be parsed', async () => {
    installDeps({ storedSettings: '{not json' });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    expect(window.YouTubeUtils.logSuppressed).toHaveBeenCalled();
    expect(window.YouTubeUtils.logger.warn).toHaveBeenCalledWith(
      'Enhanced',
      'Styles settings parse error',
      expect.any(Error)
    );

    // The defaults still produce the always-on CLS prevention bundle.
    window.dispatchEvent(new Event('youtube-plus-settings-updated'));
    await settle();
    expect(criticalCss()).toContain('.gen-cls{}');
  });

  test('ignores a settings payload that is not an object', async () => {
    installDeps({ storedSettings: '"a string"' });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    await settle();

    expect(criticalCss()).toContain('.gen-cls{}');
  });

  test('ignores a style block that is not an object', async () => {
    installDeps({ storeSettings: { enableStyles: true, styles: 'nope' } });
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    await settle();

    // The defaults are used instead of the malformed block.
    expect(nonCriticalCss()).toContain('.gen-thumbnail-hover{}');
  });

  test('the searchbox hint keeps working after moving to another page', async () => {
    installDeps();
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    const searchbox = document.createElement('yt-searchbox');
    const input = document.createElement('input');
    searchbox.appendChild(input);
    document.body.appendChild(searchbox);
    input.dispatchEvent(new Event('focusin', { bubbles: true }));
    expect(searchbox.style.willChange).toBe('transform');

    input.dispatchEvent(new Event('focusout', { bubbles: true }));
    expect(searchbox.style.willChange).toBe('');

    for (const [release, options] of env.cleanupManager.register.mock.calls) {
      if (options?.scope !== 'session') release();
    }
    input.dispatchEvent(new Event('focusin', { bubbles: true }));
    expect(searchbox.style.willChange).toBe('transform');
    input.dispatchEvent(new Event('focusout', { bubbles: true }));
    expect(searchbox.style.willChange).toBe('');

    // The manager owns both for the whole session and releases them itself.
    const kept = env.cleanupManager.registerListener.mock.calls.filter(
      ([target, type]) => target === document && /^focus(in|out)$/.test(type)
    );
    expect(kept.length).toBeGreaterThan(1);
    expect(kept.every(call => call[4])).toBe(true);
  });

  test('reports a style injection failure instead of breaking the page', async () => {
    installDeps();
    window.YouTubeUtils.StyleManager.add.mockImplementation(() => {
      throw new Error('style host unavailable');
    });

    expect(() => require('../src/enhanced.js')).not.toThrow();
    await settle(200);

    expect(window.YouTubeUtils.logSuppressed).toHaveBeenCalled();
    expect(window.YouTubeUtils.logger.error).toHaveBeenCalledWith(
      'Enhanced',
      'youtube-styles injection failed',
      expect.any(Error)
    );
  });
});

describe('Enhanced theater overlay runtime fixes', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetModules();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('expands live chat and preloads comments for a theater page', async () => {
    installDeps();
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);

    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
    expect(window.YouTubePlusMain.preloadComments).toHaveBeenCalled();
  });

  test('treats the full-bleed and requested theater layouts as theater', async () => {
    installDeps();
    buildTheaterFlexy(['full-bleed-player']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();

    window.YouTubePlusMain.expandLiveChat.mockClear();
    document.body.innerHTML = '';
    buildTheaterFlexy(['theater-requested_']);
    env.coordinator._trigger('enhanced::overlayFlexy');
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
  });

  test('a narrow window with a stretched player is not theater', async () => {
    installDeps();
    buildTheaterFlexy(['full-bleed-player', 'is-single-column']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();
  });

  test('does nothing in fullscreen, in the default layout or off the watch page', async () => {
    installDeps();
    buildTheaterFlexy(['theater', 'fullscreen']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();

    document.querySelector('ytd-watch-flexy').removeAttribute('fullscreen');
    env.coordinator._trigger('enhanced::overlayFlexy');
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();

    window.YouTubePlusMain.expandLiveChat.mockClear();
    document.querySelector('ytd-watch-flexy').removeAttribute('theater');
    env.coordinator._trigger('enhanced::overlayFlexy');
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();

    buildTheaterFlexy(['theater']);
    window.YouTubeUtils.isWatchPage.mockReturnValue(false);
    env.coordinator._trigger('enhanced::overlayFlexy');
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();
  });

  test('does nothing while the theater enhancement is disabled', async () => {
    installDeps({ storeSettings: { enableStyles: false } });
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();

    window.YouTubePlusMain.expandLiveChat.mockClear();
    env.coordinator._trigger('enhanced::overlayFlexy');
    window.YouTubePlusSettingsStore.load.mockReturnValue({
      enableStyles: true,
      styles: { theaterEnhancements: false },
    });
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();
  });

  describe('theater panel switch', () => {
    let saved;
    const bar = () => document.getElementById('yp-theater-switch');
    const button = panel => bar().querySelector(`[data-panel="${panel}"]`);
    const shown = () =>
      document.querySelector('ytd-watch-flexy').getAttribute('data-yp-theater-panel');

    /** Boot on a theater page with the tabview tabs and a working store. */
    const boot = async ({ realCleanup = false, chat = false, noComments = false } = {}) => {
      installDeps({ storeSettings: () => saved });
      if (realCleanup) {
        window.YouTubePlusCleanupManager = realCleanupManager;
      }
      const store = window.YouTubePlusSettingsStore;
      store.get = jest.fn((key, fallback) => saved[key] ?? fallback);
      store.set = jest.fn((key, value) => {
        saved = { ...saved, [key]: value };
        emitSettings(saved);
        return true;
      });
      buildTheaterFlexy(['theater']);
      if (!chat) document.getElementById('chat').remove();
      const tabs = document.createElement('div');
      tabs.id = 'right-tabs';
      tabs.innerHTML = '<div id="material-tabs"><a tyt-tab-content="#tab-comments"></a></div>';
      if (noComments) tabs.querySelector('a').classList.add('tab-btn-hidden');
      document.querySelector('ytd-watch-flexy').append(tabs);
      require('../src/enhanced.js');
      await settle(300);
    };

    beforeEach(() => {
      saved = { enableStyles: true, styles: { theaterEnhancements: true } };
    });

    test('shows comments first, switches on click and remembers the choice', async () => {
      await boot();
      expect(shown()).toBe('comments');
      expect(button('comments').getAttribute('aria-pressed')).toBe('true');

      button('videos').querySelector('span').click();
      await settle(300);
      expect(shown()).toBe('videos');
      expect(button('videos').getAttribute('aria-pressed')).toBe('true');
      expect(button('comments').getAttribute('aria-pressed')).toBe('false');
      expect(saved.theaterPanel).toBe('videos');
      expect(document.querySelector('ytd-watch-flexy').hasAttribute('tyt-tab')).toBe(false);
    });

    test('keyboard focus on the switch marks the column, a mouse focus does not', async () => {
      await boot();
      const column = document.createElement('div');
      column.id = 'secondary-inner';
      const tabs = document.getElementById('right-tabs');
      tabs.replaceWith(column);
      column.append(tabs);
      const marked = () => column.hasAttribute('data-yp-key-focus');
      const target = button('videos');
      let keyboard = true;
      target.matches = selector => selector === ':focus-visible' && keyboard;

      target.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(marked()).toBe(true);
      target.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      expect(marked()).toBe(false);
      keyboard = false;
      target.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(marked()).toBe(false);
    });

    const offered = () =>
      [...bar().querySelectorAll('button')].filter(b => !b.hidden).map(b => b.dataset.panel);

    test('offers only the panels chosen in the settings', async () => {
      saved.theaterPanels = { info: true, comments: false, videos: true, chat: true };
      await boot();
      expect(offered()).toEqual(['info', 'videos']);
      // The default panel is switched off, so the first offered one shows.
      expect(shown()).toBe('info');

      saved = { ...saved, theaterPanels: { info: false, comments: false, videos: true } };
      emitSettings(saved);
      await settle(300);
      expect(shown()).toBe('videos');
      expect(bar().hasAttribute('data-single')).toBe(true);
      const flexy = document.querySelector('ytd-watch-flexy');
      expect(flexy.hasAttribute('data-yp-theater-single')).toBe(true);

      saved = { ...saved, theaterPanels: { info: false, comments: false, videos: false } };
      emitSettings(saved);
      await settle(300);
      expect(shown()).toBe('none');
    });

    test('a video without comments does not offer them', async () => {
      await boot({ noComments: true });
      expect(offered()).toEqual(['info', 'videos']);
    });

    const addTab = (tab, label, hidden = false) => {
      const a = document.createElement('a');
      a.setAttribute('tyt-tab-content', tab);
      a.className = hidden ? 'tab-btn tab-btn-hidden' : 'tab-btn';
      a.innerHTML = `<svg data-of="${tab}"></svg><span>${label}</span>`;
      document.getElementById('material-tabs').append(a);
      return a;
    };
    const flexy = () => document.querySelector('ytd-watch-flexy');
    const changed = async () => {
      env.coordinator._trigger('enhanced::overlayFlexy');
      await settle(300);
    };

    test('a playlist opens first and keeps its own choice', async () => {
      saved.theaterPanel = 'videos';
      await boot();
      window.YouTubePlusMain.openSide = jest.fn();
      const tab = addTab('side:playlist', 'Playlist');
      await changed();
      expect(offered()).toEqual(['info', 'comments', 'videos', 'playlist']);
      expect(shown()).toBe('playlist');
      expect(window.YouTubePlusMain.openSide).toHaveBeenCalledWith('playlist');
      expect(button('playlist').querySelector('svg').dataset.of).toBe('side:playlist');

      button('info').click();
      await settle(300);
      expect(saved.theaterListPanel).toBe('info');
      expect(saved.theaterPanel).toBe('videos');

      tab.classList.add('tab-btn-hidden');
      await changed();
      expect(shown()).toBe('videos');
    });

    test('a transcript opened by YouTube is shown until it closes', async () => {
      await boot();
      window.YouTubePlusMain.openSide = jest.fn();
      const side = document.createElement('div');
      side.id = 'secondary-inner';
      flexy().append(side);
      const tab = addTab('side:panel', 'In this video', true);
      await changed();
      expect(offered()).not.toContain('panel');

      tab.classList.remove('tab-btn-hidden');
      flexy().setAttribute('tyt-egm-panel_', '');
      await changed();
      expect(shown()).toBe('panel');
      expect(button('panel').textContent).toBe('In this video');
      expect(flexy().hasAttribute('data-yp-theater-pinned')).toBe(true);
      // The pointer visits the panel and leaves it.
      side.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }));
      expect(flexy().hasAttribute('data-yp-theater-pinned')).toBe(false);

      // Another panel can be picked meanwhile, and the visit is never saved.
      button('videos').click();
      await changed();
      expect(shown()).toBe('videos');
      button('panel').click();
      await changed();
      expect(shown()).toBe('panel');
      expect(saved.theaterPanel).toBe('videos');

      tab.classList.add('tab-btn-hidden');
      flexy().removeAttribute('tyt-egm-panel_');
      await changed();
      expect(shown()).toBe('videos');
    });

    test("YouTube's ad panel neither opens nor is offered", async () => {
      await boot();
      addTab('side:panel', '');
      flexy().setAttribute('tyt-egm-panel_', '');
      flexy().insertAdjacentHTML(
        'beforeend',
        `<div id="panels"><div target-id="engagement-panel-ads"
          visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"></div></div>`
      );
      await changed();
      expect(offered()).not.toContain('panel');
      expect(shown()).toBe('comments');
      expect(flexy().hasAttribute('data-yp-theater-pinned')).toBe(false);
    });

    test('a long row of panels leaves the label to the shown one', async () => {
      await boot();
      addTab('side:playlist', 'Playlist');
      await changed();
      expect(bar().hasAttribute('data-crowded')).toBe(false);
      addTab('side:panel', 'Chapters');
      await changed();
      expect(bar().hasAttribute('data-crowded')).toBe(true);
      expect(button('panel').getAttribute('aria-label')).toBe('Chapters');
    });

    test('a live chat opens first and keeps its own choice', async () => {
      await boot({ chat: true });
      expect(offered()).toEqual(['info', 'comments', 'videos', 'chat']);
      expect(shown()).toBe('chat');
      expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();

      button('info').click();
      await settle(300);
      expect(shown()).toBe('info');
      expect(saved.theaterLivePanel).toBe('info');
      expect(saved.theaterPanel).toBeUndefined();

      document.getElementById('chat').remove();
      env.coordinator._trigger('enhanced::overlayFlexy');
      await settle(300);
      expect(shown()).toBe('comments');
    });

    test('the chat document turns to glass inside the theater panel and the rail', async () => {
      await boot({ chat: true });
      const flexy = document.querySelector('ytd-watch-flexy');
      const frame = document.createElement('iframe');
      frame.id = 'chatframe';
      flexy.append(frame);
      const glass = () => frame.contentDocument.documentElement.hasAttribute('yp-chat-glass');

      frame.dispatchEvent(new Event('load'));
      expect(glass()).toBe(true);
      expect(frame.contentDocument.querySelectorAll('style#yp-chat-glass')).toHaveLength(1);

      flexy.removeAttribute('theater');
      env.coordinator._trigger('enhanced::overlayFlexy');
      await settle(300);
      expect(glass()).toBe(false);

      flexy.setAttribute('theater', '');
      env.coordinator._trigger('enhanced::overlayFlexy');
      await settle(300);
      expect(glass()).toBe(true);
      expect(frame.contentDocument.querySelectorAll('style#yp-chat-glass')).toHaveLength(1);

      saved = { ...saved, styles: { theaterEnhancements: false } };
      emitSettings(saved);
      await settle(300);
      expect(glass()).toBe(false);

      // As a tab of the rail it shows the page behind it, like the other tabs.
      flexy.removeAttribute('theater');
      const rail = document.createElement('secondary-wrapper');
      flexy.append(rail);
      rail.append(frame);
      frame.dispatchEvent(new Event('load'));
      expect(glass()).toBe(true);
    });

    test('the chat document gets the material of the page for its own menus', async () => {
      await boot({ chat: true });
      const page = document.documentElement;
      const frame = document.createElement('iframe');
      frame.id = 'chatframe';
      document.querySelector('ytd-watch-flexy').append(frame);
      const chat = frame.contentDocument;
      const blur = () => chat.documentElement.style.getPropertyValue('--yp-mat-blur');

      page.setAttribute('data-yp-style', 'glass');
      page.style.setProperty('--yp-mat-blur', 'blur(18px)');
      frame.dispatchEvent(new Event('load'));
      expect(chat.documentElement.getAttribute('data-yp-style')).toBe('glass');
      expect(chat.querySelector('style#yp-chat-popups').textContent).toContain('.gen-popups{}');
      // The chat is transparent: without a backing, text shows through the blur.
      expect(blur()).toBe('blur(18px) url(#yp-chat-backing)');
      expect(chat.querySelectorAll('filter#yp-chat-backing')).toHaveLength(1);

      page.setAttribute('data-yp-style', 'solid');
      page.style.setProperty('--yp-mat-blur', 'none');
      document.dispatchEvent(new CustomEvent('yp-theme-variant-changed'));
      await settle(300);
      expect(chat.documentElement.getAttribute('data-yp-style')).toBe('solid');
      expect(blur()).toBe('none');
      expect(chat.querySelectorAll('filter#yp-chat-backing')).toHaveLength(1);

      page.removeAttribute('data-yp-style');
      page.style.removeProperty('--yp-mat-blur');
    });

    test('a switched off chat is neither offered nor expanded', async () => {
      saved.theaterPanels = { info: true, comments: true, videos: true, chat: false };
      await boot({ chat: true });
      expect(offered()).toEqual(['info', 'comments', 'videos']);
      expect(shown()).toBe('comments');
      expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();
    });

    test('opens on the remembered panel', async () => {
      saved.theaterPanel = 'videos';
      await boot();
      expect(shown()).toBe('videos');
    });

    test('still switches after a route change releases route listeners', async () => {
      await boot({ realCleanup: true });
      const routeOnly = jest.fn();
      window.YouTubePlusCleanupManager.registerListener(bar(), 'click', routeOnly);
      window.YouTubePlusCleanupManager.cleanup();

      button('videos').click();
      await settle(300);
      expect(routeOnly).not.toHaveBeenCalled();
      expect(shown()).toBe('videos');
    });

    test('appears with the tabs even when the DOM cache still misses them', async () => {
      await boot();
      const tabs = document.getElementById('right-tabs');
      bar().remove();
      const lookup = window.YouTubeUtils.$.getMockImplementation();
      window.YouTubeUtils.$.mockImplementation(sel => (sel === '#right-tabs' ? null : lookup(sel)));
      env.coordinator._trigger('enhanced::overlayFlexy');
      await settle(300);
      expect(bar()?.parentElement).toBe(tabs);
    });

    test('moves into rebuilt tabs and leaves with the feature', async () => {
      await boot();
      document.getElementById('right-tabs').remove();
      const tabs = document.createElement('div');
      tabs.id = 'right-tabs';
      document.querySelector('ytd-watch-flexy').append(tabs);
      env.coordinator._trigger('enhanced::overlayFlexy');
      await settle(300);
      expect(bar().parentElement).toBe(tabs);

      saved = { ...saved, styles: { theaterEnhancements: false } };
      emitSettings(saved);
      await settle(300);
      expect(bar()).toBeNull();
      expect(shown()).toBeNull();
    });
  });

  test('runs when no settings are stored at all', async () => {
    installDeps();
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);

    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
  });

  test('reads the theater setting from raw storage', async () => {
    installDeps({
      storedSettings: JSON.stringify({ styles: { theaterEnhancements: false } }),
    });
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);

    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();
  });

  test('survives stored settings that cannot be parsed', async () => {
    installDeps({ storedSettings: 'not json at all' });
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);

    // Unparsable settings fall back to "enabled".
    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
  });

  test('ignores a stored settings payload that is not an object', async () => {
    installDeps({ storedSettings: '42' });
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);

    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
  });

  test('re-attaches the overlay observers after navigation', async () => {
    installDeps();
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);

    document.body.innerHTML = '';
    const replacement = buildTheaterFlexy(['theater']);
    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    await settle(400);

    const watchedTargets = env.watched.filter(entry => entry.id === 'enhanced::overlayFlexy');
    expect(watchedTargets[watchedTargets.length - 1].target).toBe(replacement);
    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
  });

  test('still follows theater mode after moving to another video', async () => {
    installDeps();
    const flexy = buildTheaterFlexy([]);
    require('../src/enhanced.js');
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();

    // Leaving a page runs everything that was not registered for the session.
    for (const [release, options] of env.cleanupManager.register.mock.calls) {
      if (options?.scope !== 'session') release();
    }
    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    await settle(400);

    flexy.setAttribute('theater', '');
    env.coordinator._trigger('enhanced::overlayFlexy');
    await settle(200);
    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
  });

  test('unwatches the overlay observers through the cleanup registration', async () => {
    installDeps();
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);

    env.runCleanups().forEach(fn => {
      fn();
    });

    expect(window.YouTubePlusMutationCoordinator.unwatch).toHaveBeenCalledWith(
      'enhanced::overlayFlexy'
    );
    expect(window.YouTubePlusMutationCoordinator.unwatch).toHaveBeenCalledWith(
      'enhanced::overlayChat'
    );
  });

  test('registers the navigation handler without the utils cleanup helper', async () => {
    installDeps({ cleanupHelper: false });
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);

    document.body.innerHTML = '';
    buildTheaterFlexy(['theater']);
    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    await settle(400);

    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
  });

  test('defers the overlay observers until the document is ready', async () => {
    installDeps({ readyState: 'loading' });
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();
    await settle(200);

    expect(window.YouTubePlusMutationCoordinator.watchTarget).not.toHaveBeenCalled();
    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();

    Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });
    document.dispatchEvent(new CustomEvent('DOMContentLoaded'));
    await settle(400);

    expect(window.YouTubePlusMutationCoordinator.watchTarget).toHaveBeenCalled();
    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
  });

  test('falls back to a timer debounce when utils.debounce is unavailable', async () => {
    installDeps({ debounce: false });
    buildTheaterFlexy(['theater']);
    require('../src/enhanced.js');
    jest.advanceTimersByTime(0);
    window.YouTubeUtils.StyleManager.add.mockClear();

    expect(window.YouTubePlusMain.expandLiveChat).not.toHaveBeenCalled();
    jest.advanceTimersByTime(200);

    expect(window.YouTubePlusMain.expandLiveChat).toHaveBeenCalled();
  });
});
