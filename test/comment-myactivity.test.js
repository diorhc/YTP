/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://myactivity.google.com/page?page=youtube_comments"}
 *
 * Tests the Comment Manager bulk-delete runtime on Google MyActivity.
 * Exercises genuine host/route detection, navigation observer subscription,
 * and lazy style injection on the actual MyActivity origin.
 */

describe('Comment Manager on MyActivity origin', () => {
  beforeEach(() => {
    jest.resetModules();
    delete window.YouTubePlusComment;
    document.body.innerHTML = '';
    document.head.innerHTML = '';

    const utils = {
      $: jest.fn(sel => document.querySelector(sel)),
      $$: jest.fn(sel => Array.from(document.querySelectorAll(sel))),
      byId: jest.fn(id => document.getElementById(id)),
      t: jest.fn(k => k || ''),
      helpers: {
        t: jest.fn(k => k || ''),
        logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      },
      debounce: jest.fn(fn => fn),
      StyleManager: { add: jest.fn(), remove: jest.fn(), clear: jest.fn() },
      cleanupManager: {
        registerListener: (target, type, handler, opts) => {
          target?.addEventListener?.(type, handler, opts);
          return Symbol('cm-key');
        },
      },
      registerListenerSafe: (target, type, handler, opts) => {
        target?.addEventListener?.(type, handler, opts);
        return Symbol('listener-key');
      },
      onDomReady: jest.fn(cb => cb()),
      exposeTestHooks: (facadeName, hooks) => {
        const facade = (window[facadeName] ||= {});
        facade.testHooks = hooks;
      },
      logSuppressed: jest.fn(),
      createWithErrorBoundary: jest.fn(() => fn => fn),
      getLanguage: jest.fn(() => 'en'),
      getRoute: () => 'other',
      storage: {
        getItem: jest.fn(() => null),
        setItem: jest.fn(),
      },
      migrations: global.ytpMigrations,
    };

    Object.defineProperty(window, 'YouTubeUtils', {
      configurable: true,
      writable: true,
      value: utils,
    });

    Object.defineProperty(window, 'YouTubePlusCleanupManager', {
      configurable: true,
      writable: true,
      value: {
        registerListener: (target, type, handler, opts) => {
          target?.addEventListener?.(type, handler, opts);
          return Symbol('cm-key');
        },
      },
    });

    Object.defineProperty(window, 'YouTubePlusDesignSystem', {
      configurable: true,
      writable: true,
      value: {
        getStyle: jest.fn(() => '/* comment delete styles */'),
      },
    });

    window.requestIdleCallback = jest.fn(cb => cb());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('activates comment manager runtime and injects delete styles on MyActivity comments route', () => {
    let navCallback;
    const subscribeRootMock = jest.fn((name, cb) => {
      if (name === 'comment-manager-navigation') {
        navCallback = cb;
        return 'sub-nav-1';
      }
      return 'sub-runtime-1';
    });
    const unsubscribeMock = jest.fn();

    Object.defineProperty(window, 'YouTubePlusMutationCoordinator', {
      configurable: true,
      writable: true,
      value: {
        subscribeRoot: subscribeRootMock,
        unsubscribe: unsubscribeMock,
      },
    });

    let whenRelevantOpts;
    window.YouTubeUtils.whenRelevant = jest.fn(opts => {
      whenRelevantOpts = opts;
      if (opts?.isRelevant?.()) opts.onEnter?.();
    });

    require('../src/comment.js');

    expect(window.YouTubePlusComment).toBeDefined();
    expect(window.YouTubePlusComment.testHooks.isTrustedMyActivityHost()).toBe(true);
    expect(window.YouTubePlusComment.testHooks.isMyActivityHost()).toBe(true);
    expect(window.YouTubePlusComment.testHooks.isMyActivityCommentsPage()).toBe(true);

    expect(subscribeRootMock).toHaveBeenCalledWith(
      'comment-manager-navigation',
      expect.any(Function),
      { selector: 'body' }
    );
    expect(whenRelevantOpts).toBeDefined();
    expect(whenRelevantOpts.isRelevant()).toBe(true);

    // Initial onEnter or navigation callback calls scheduleInit -> init -> addStyles -> addStyleBlock
    expect(window.YouTubeUtils.StyleManager.add).toHaveBeenCalledWith(
      'comment-delete',
      '/* comment delete styles */'
    );

    // Subsequent navigation callback when initialized unsubscribes the navigation coordinator
    if (navCallback) {
      navCallback();
      expect(unsubscribeMock).toHaveBeenCalledWith('sub-nav-1');
    }
  });

  test('the enabled flag migrates from the legacy key into the shared GM key', () => {
    const gm = new Map();
    window.YouTubeUtils.storage.get = jest.fn(key =>
      key === 'youtube_comment_manager_settings' ? { enabled: false } : null
    );
    Object.defineProperty(window, 'YouTubePlusSettingsStore', {
      configurable: true,
      writable: true,
      value: {
        moduleBridge: () => null,
        readGmValue: key => (gm.has(key) ? gm.get(key) : null),
        writeGmValue: (key, value) => {
          gm.set(key, value);
          return true;
        },
      },
    });

    require('../src/comment.js');
    const hooks = window.YouTubePlusComment.testHooks;

    hooks.settings.load();
    expect(hooks.CONFIG.enabled).toBe(false);
    expect(gm.get('ytp_comment_v1')).toEqual({ v: 1, enabled: false });

    hooks.CONFIG.enabled = true;
    hooks.settings.save();
    expect(gm.get('ytp_comment_v1')).toEqual({ v: 1, enabled: true });
  });

  test('with the shared blob the flag lives in modules.comment', () => {
    /** @type {Record<string, Record<string, unknown>>} */
    const modules = {};
    Object.defineProperty(window, 'YouTubePlusSettingsStore', {
      configurable: true,
      writable: true,
      value: {
        moduleBridge: () => window.YouTubePlusSettingsStore,
        getModuleSettings: name => modules[name] || {},
        updateModuleSettings: (name, patch) => {
          modules[name] = { ...(modules[name] || {}), ...patch };
          return true;
        },
      },
    });

    require('../src/comment.js');
    const hooks = window.YouTubePlusComment.testHooks;

    hooks.CONFIG.enabled = false;
    hooks.settings.save();
    expect(modules.comment).toEqual({ enabled: false });

    hooks.CONFIG.enabled = true;
    hooks.settings.load();
    expect(hooks.CONFIG.enabled).toBe(false);
  });
});
