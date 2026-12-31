/**
 * @jest-environment jsdom
 *
 * Branch coverage for src/pip.js: every test drives the real module through
 * window.YouTubePlusPip / its testHooks and asserts observable results
 * (PiP requests made, controls clicked, storage/session state, wiring).
 * The harness mirrors test/pip.test.js: real CleanupManager, real
 * FeatureLifecycle, stand-in YouTubeUtils.
 */

const exposeTestHooks = (facadeName, hooks) => {
  if (window.__YTP_TEST_HOOKS__ !== true) return;
  const facade = (window[facadeName] ||= {});
  facade.testHooks = hooks;
  Object.assign(facade, hooks);
};

const FIREFOX_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0';
const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const SESSION_KEY = 'youtube_plus_pip_session';

describe('PiP branch coverage', () => {
  /** @type {any} */
  let baseCM = null;
  /** @type {any} */
  let logger = null;
  /** @type {any} */
  let utils = null;
  /** @type {any} */
  let storage = null;
  /** @type {jest.Mock} */
  let gmAddElement = null;
  /** Manual clock so the 250ms hotkey debounce can be crossed. */
  let clock = 1000;
  let clockSpy = null;

  /**
   * Boot the real module with the given stand-ins.
   * @param {{
   *   ua?: string,
   *   pageWindow?: () => any,
   *   storageValue?: string|null,
   *   storageWrite?: (key: string, value: string) => void,
   *   dollar?: (sel: string) => any,
   *   gm?: 'function'|'null-return'|'throw'|'absent',
   *   trustedTypes?: any,
   *   safeDom?: any,
   *   onSectionActive?: boolean,
   * }} [opts]
   */
  const boot = opts => {
    const o = opts || {};
    jest.resetModules();
    clock = 1000;
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    for (const key of [
      '__ytplusFirefoxPipBridgeInstalled',
      '__ytplusFirefoxPipKeydownBridge',
      '__ytplusPipShortcut',
      '__ytplusPipPageHandled',
      '__ytplusFirefoxPipKeydownHandler',
      '__ytplusFirefoxPipBridgeMessageHandler',
      'YouTubeSafeDOM',
      'YouTubeSettingsHelpers',
      'YouTubePlusSettingsHelpers',
      'YouTubePlusDesignSystem',
    ]) {
      delete window[key];
    }

    require('../src/cleanup-manager.js');
    baseCM = window.YouTubePlusCleanupManager;

    logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    storage = {
      getItem: jest.fn(() => (o.storageValue === undefined ? null : o.storageValue)),
      setItem: jest.fn((key, value) => {
        if (o.storageWrite) o.storageWrite(key, value);
      }),
      removeItem: jest.fn(),
    };
    const dollar = o.dollar || (sel => document.querySelector(sel));
    utils = {
      exposeTestHooks,
      getPageWindow: o.pageWindow || (() => window),
      t: jest.fn(key => key || ''),
      $: jest.fn(dollar),
      renderTemplateClone: jest.fn((el, html) => {
        el.innerHTML = html;
      }),
      loadFeatureEnabled: jest.fn(() => true),
      logSuppressed: jest.fn(),
      helpers: {
        logger,
        $: (selector, root) => (root || document).querySelector(selector),
        byId: id => document.getElementById(id),
        setTimeout_: (fn, ms) => setTimeout(fn, ms),
      },
      storage,
      migrations: global.ytpMigrations,
      StyleManager: { add: jest.fn(), remove: jest.fn() },
      cleanupManager: baseCM,
      getRoute: jest.fn(() => {
        const p = window.location.pathname || '/';
        if (p === '/watch') return 'watch';
        if (p.startsWith('/shorts')) return 'shorts';
        return 'other';
      }),
      SETTINGS_KEY: 'youtube_plus_settings',
    };
    if (o.onSectionActive !== false) {
      utils.onSectionActive = jest.fn(() => ({ dispose: jest.fn() }));
    }
    if (o.dollar) {
      utils.helpers.$ = (selector, root) =>
        o.dollar(selector, root) ?? (root || document).querySelector(selector);
    }

    Object.defineProperty(window, 'YouTubeUtils', {
      configurable: true,
      writable: true,
      value: utils,
    });
    if (o.safeDom) {
      Object.defineProperty(window, 'YouTubeSafeDOM', {
        configurable: true,
        writable: true,
        value: o.safeDom,
      });
    }

    gmAddElement = jest.fn((tag, attrs) => {
      const el = document.createElement(tag);
      if (o.gm === 'execute' && attrs && typeof attrs === 'object' && attrs.textContent) {
        try {
          new Function('window', 'document', attrs.textContent)(window, document);
        } catch (_e) {
          /* ignore */
        }
      }
      return el;
    });
    if (o.gm === 'absent') {
      delete globalThis.GM_addElement;
    } else {
      if (o.gm === 'throw') {
        gmAddElement.mockImplementation(() => {
          throw new Error('GM unavailable');
        });
      }
      if (o.gm === 'null-return') gmAddElement.mockImplementation(() => null);
      Object.defineProperty(globalThis, 'GM_addElement', {
        configurable: true,
        writable: true,
        value: gmAddElement,
      });
    }

    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      get: () => o.ua || CHROME_UA,
    });
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      href: 'https://www.youtube.com/watch?v=abc',
    });

    Object.defineProperty(window, 'YouTubePlusCleanupManager', {
      configurable: true,
      writable: true,
      value: baseCM,
    });
    Object.defineProperty(window, 'YouTubePlusSettingsStore', {
      configurable: true,
      writable: true,
      value: { get: jest.fn(() => undefined), subscribe: jest.fn(() => jest.fn()) },
    });
    delete window.YouTubePlusFeatureRegistry;
    require('../src/feature-registry.js');
    // The keydown bridge receives the shared key map as data; without it the
    // page realm falls back to the raw key comparison.
    if (o.noKeyMap) delete window.YouTubePlusFeatureRegistry.hotkeyKeyCodes;
    require('../src/pip.js');
  };

  afterEach(() => {
    window.YouTubePlusPip?.cleanup?.();
    for (const cm of new Set([baseCM, window.YouTubePlusCleanupManager])) {
      if (cm?.listeners instanceof Map) {
        for (const key of [...cm.listeners.keys()]) cm.unregisterListener?.(key);
      }
    }
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
    clockSpy?.mockRestore?.();
    clockSpy = null;
    delete globalThis.GM_addElement;
    delete document.pictureInPictureElement;
    delete document.exitPictureInPicture;
  });

  /** Freeze Date.now() and return a stepper for the debounce windows. */
  const freezeClock = () => {
    clockSpy = jest.spyOn(Date, 'now').mockImplementation(() => clock);
    return ms => {
      clock += ms;
    };
  };

  /** @param {Partial<KeyboardEventInit>} [init] */
  const pressKey = (init = {}) => {
    const ev = new KeyboardEvent('keydown', {
      key: 'P',
      code: 'KeyP',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    document.dispatchEvent(ev);
    return ev;
  };

  const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

  /** A real <video> wired for PiP. @param {{noRequest?: boolean}} [opts] */
  const addVideo = (opts = {}) => {
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    video.requestPictureInPicture = jest.fn().mockResolvedValue(/** @type {any} */ (video));
    document.body.appendChild(video);
    if (opts.noRequest) delete video.requestPictureInPicture;
    return video;
  };

  /** A native PiP control inside the player chrome. */
  const addNativeButton = (attrs = {}) => {
    const btn = document.createElement('button');
    btn.className = 'yp-pip-button';
    for (const [k, v] of Object.entries(attrs)) btn.setAttribute(k, v);
    btn.click = jest.fn();
    const controls = document.createElement('div');
    controls.className = 'ytp-right-controls';
    controls.appendChild(btn);
    document.body.appendChild(controls);
    return btn;
  };

  const settingsMarkup = () => {
    document.body.innerHTML =
      '<div class="yp-settings-section" data-section="advanced">' +
      '<div class="pip-settings-item">' +
      '<button class="yp-submenu-toggle" data-submenu="pip"></button>' +
      '<div class="pip-submenu" data-submenu="pip"></div>' +
      '</div></div>' +
      '<input id="pip-enable-checkbox" type="checkbox">' +
      '<select id="pip-modifier-combo"><option value="ctrl+shift">ctrl+shift</option></select>' +
      '<div id="pip-modifier-dropdown"></div>' +
      '<input id="pip-key" type="text">';
  };

  describe('keyToCode', () => {
    test('passes named keys through and maps every symbol family', () => {
      boot();
      const { keyToCode } = window.YouTubePlusPip.testHooks;
      expect(keyToCode('ArrowUp')).toBe('ARROWUP');
      expect(keyToCode('F5')).toBe('F5');
      expect(keyToCode('  ')).toBe('');
      expect(keyToCode('`')).toBe('Backquote');
      expect(keyToCode('~')).toBe('Backquote');
      expect(keyToCode('-')).toBe('Minus');
      expect(keyToCode('_')).toBe('Minus');
      expect(keyToCode('+')).toBe('Equal');
      expect(keyToCode('=')).toBe('Equal');
      expect(keyToCode('[')).toBe('BracketLeft');
      expect(keyToCode('}')).toBe('BracketRight');
      expect(keyToCode('\\')).toBe('Backslash');
      expect(keyToCode('|')).toBe('Backslash');
      expect(keyToCode(';')).toBe('Semicolon');
      expect(keyToCode(':')).toBe('Semicolon');
      expect(keyToCode("'")).toBe('Quote');
      expect(keyToCode('"')).toBe('Quote');
      expect(keyToCode(',')).toBe('Comma');
      expect(keyToCode('<')).toBe('Comma');
      expect(keyToCode('.')).toBe('Period');
      expect(keyToCode('>')).toBe('Period');
      expect(keyToCode('/')).toBe('Slash');
      expect(keyToCode('?')).toBe('Slash');
      expect(keyToCode('7')).toBe('Digit7');
    });

    test('without the registry the derivation falls back to the raw key', () => {
      boot();
      const { keyToCode } = window.YouTubePlusPip.testHooks;
      delete window.YouTubePlusFeatureRegistry;
      expect(keyToCode(']')).toBe(']');
      expect(keyToCode('  ')).toBe('');
      expect(keyToCode('P')).toBe('P');
    });
  });

  describe('page-script injection paths', () => {
    test('without GM_addElement the bridge cannot install', () => {
      boot({ gm: 'absent' });
      expect(window.YouTubePlusPip.testHooks.ensureFirefoxPagePipBridge()).toBe(false);
      expect(logger.warn).toHaveBeenCalledWith(
        'PiP',
        'Firefox PiP bridge could not be installed (CSP). Using button fallback.'
      );
    });

    test('the keydown bridge falls back to an empty key map without the shared map', () => {
      boot({ ua: FIREFOX_UA, noKeyMap: true });

      const scripts = gmAddElement.mock.calls.map(call => String(call[1]?.textContent || ''));
      const keydownBridge = scripts.find(script => script.includes('const symbolCodeMap'));
      expect(keydownBridge).toContain('const symbolCodeMap = {};');
    });

    test('the keydown bridge receives the shared key map when it is available', () => {
      boot({ ua: FIREFOX_UA });

      const scripts = gmAddElement.mock.calls.map(call => String(call[1]?.textContent || ''));
      const keydownBridge = scripts.find(script => script.includes('const symbolCodeMap'));
      expect(keydownBridge).toContain('"A":"KeyA"');
      expect(keydownBridge).not.toContain('const symbolCodeMap = {};');
    });

    test('GM_addElement returning null still reports the bridge run as successful', () => {
      boot({ gm: 'null-return', ua: FIREFOX_UA });
      expect(window.YouTubePlusPip.testHooks.ensureFirefoxPagePipBridge()).toBe(true);
      expect(gmAddElement).toHaveBeenCalled();
    });

    test('without a page window the bridge is treated as already available', () => {
      boot({ gm: 'absent', pageWindow: () => null });
      expect(window.YouTubePlusPip.testHooks.ensureFirefoxPagePipBridge()).toBe(true);
      expect(gmAddElement).not.toHaveBeenCalled();
    });

    test('the bridge token is generated once and reused', () => {
      boot();
      const { getBridgeToken } = window.YouTubePlusPip.testHooks;
      const first = getBridgeToken();
      expect(first).toMatch(/^[a-f0-9]{32}$/);
      expect(getBridgeToken()).toBe(first);
    });

    test('the route stop removes the page-realm bridge handlers', () => {
      boot({ ua: FIREFOX_UA });
      window.YouTubePlusPip.testHooks.ensureFirefoxPagePipBridge();
      for (const marker of [
        '__ytplusFirefoxPipKeydownBridge',
        '__ytplusFirefoxPipBridgeInstalled',
      ]) {
        const call = gmAddElement.mock.calls.find(c => c[1]?.textContent?.includes(marker));
        expect(call).toBeDefined();
        new Function(call[1].textContent)();
      }
      expect(typeof window.__ytplusFirefoxPipKeydownHandler).toBe('function');
      expect(typeof window.__ytplusFirefoxPipBridgeMessageHandler).toBe('function');

      global.mockLocation({
        hostname: 'www.youtube.com',
        pathname: '/feed/subscriptions',
        href: 'https://www.youtube.com/feed/subscriptions',
      });
      window.dispatchEvent(new CustomEvent('yp-navigate', { detail: { phase: 'finish' } }));

      const removal = gmAddElement.mock.calls.find(c =>
        c[1]?.textContent?.includes("window.removeEventListener('keydown'")
      );
      expect(removal).toBeDefined();
      new Function(removal[1].textContent)();
      expect(window.__ytplusFirefoxPipKeydownHandler).toBeUndefined();
      expect(window.__ytplusFirefoxPipBridgeMessageHandler).toBeUndefined();
      expect(window.__ytplusFirefoxPipBridgeInstalled).toBeUndefined();
    });

    test('bridge requests from a foreign origin, bad id or wrong token are ignored', async () => {
      boot({ ua: FIREFOX_UA });
      const api = window.YouTubePlusPip;
      api.testHooks.ensureFirefoxPagePipBridge();
      const call = gmAddElement.mock.calls.find(c =>
        c[1]?.textContent?.includes('__ytplusFirefoxPipBridgeInstalled')
      );
      new Function(call[1].textContent)();
      const video = addVideo();
      const responses = [];
      const onMessage = evt => {
        if (evt.data?.type === 'yp-pip-response') responses.push(evt.data);
      };
      window.addEventListener('message', onMessage);

      const post = (data, origin) =>
        window.dispatchEvent(new MessageEvent('message', { data, origin, source: window }));
      const token = api.testHooks.getBridgeToken();
      // Foreign origin.
      post({ type: 'yp-pip-request', id: 'foreign', token }, 'https://evil.example');
      // Over-long request id.
      post({ type: 'yp-pip-request', id: 'x'.repeat(81), token }, window.location.origin);
      // Non-string id.
      post({ type: 'yp-pip-request', id: 42, token }, window.location.origin);
      // Wrong token.
      post({ type: 'yp-pip-request', id: 'wrong-token', token: 'nope' }, window.location.origin);
      // Wrong message type.
      post({ type: 'something-else', id: 'wrong-type', token }, window.location.origin);
      await tick(30);

      expect(responses).toHaveLength(0);
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
      window.removeEventListener('message', onMessage);
    });

    test('the bridge reports failure when neither a video nor a control can enter PiP', async () => {
      boot({ ua: FIREFOX_UA });
      const api = window.YouTubePlusPip;
      api.testHooks.ensureFirefoxPagePipBridge();
      const call = gmAddElement.mock.calls.find(c =>
        c[1]?.textContent?.includes('__ytplusFirefoxPipBridgeInstalled')
      );
      new Function(call[1].textContent)();
      const responses = [];
      const onMessage = evt => {
        if (evt.data?.type === 'yp-pip-response') responses.push(evt.data);
      };
      window.addEventListener('message', onMessage);

      // No video and no native control: the bridge answers success:false.
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window,
          data: { type: 'yp-pip-request', id: 'no-video', token: api.testHooks.getBridgeToken() },
          origin: window.location.origin,
        })
      );
      await tick(40);
      expect(responses).toEqual([{ type: 'yp-pip-response', id: 'no-video', success: false }]);
      window.removeEventListener('message', onMessage);
    });

    test('a bridge video without PiP support falls back to clicking the control', async () => {
      boot({ ua: FIREFOX_UA });
      const api = window.YouTubePlusPip;
      api.testHooks.ensureFirefoxPagePipBridge();
      const call = gmAddElement.mock.calls.find(c =>
        c[1]?.textContent?.includes('__ytplusFirefoxPipBridgeInstalled')
      );
      new Function(call[1].textContent)();
      const video = document.createElement('video');
      video.className = 'html5-main-video';
      document.body.appendChild(video);
      const btn = addNativeButton();
      const responses = [];
      const onMessage = evt => {
        if (evt.data?.type === 'yp-pip-response') responses.push(evt.data);
      };
      window.addEventListener('message', onMessage);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window,
          data: {
            type: 'yp-pip-request',
            id: 'click-fallback',
            token: api.testHooks.getBridgeToken(),
          },
          origin: window.location.origin,
        })
      );
      await tick(40);
      expect(btn.click).toHaveBeenCalled();
      expect(responses[0].success).toBe(true);
      window.removeEventListener('message', onMessage);
    });

    test('requestFirefoxPiPViaBridge gives up after the response timeout', async () => {
      jest.useFakeTimers();
      try {
        boot({ ua: FIREFOX_UA });
        const pending = window.YouTubePlusPip.testHooks.requestFirefoxPiPViaBridge();
        jest.advanceTimersByTime(1300);
        await expect(pending).resolves.toBe(false);
      } finally {
        jest.useRealTimers();
      }
    });

    test('the bridge response listener ignores foreign messages and settles once', async () => {
      boot({ ua: FIREFOX_UA });
      const api = window.YouTubePlusPip;
      // jsdom delivers postMessage events with a foreign `source` object and an
      // empty origin, so the real bridge only sees self-originated messages when
      // the shim replays them as MessageEvents from this window.
      const originalPostMessage = window.postMessage;
      window.postMessage = message => {
        setTimeout(() => {
          window.dispatchEvent(
            new MessageEvent('message', {
              data: message,
              source: window,
              origin: window.location.origin,
            })
          );
        }, 0);
      };
      try {
        api.testHooks.ensureFirefoxPagePipBridge();
        const call = gmAddElement.mock.calls.find(c =>
          c[1]?.textContent?.includes('__ytplusFirefoxPipBridgeInstalled')
        );
        new Function(call[1].textContent)();
        addVideo();

        const settled = [];
        const pending = api.testHooks
          .requestFirefoxPiPViaBridge()
          .then(value => settled.push(value));

        // Messages that are not this request's response must not settle it.
        const send = (data, origin) =>
          window.dispatchEvent(new MessageEvent('message', { data, origin, source: window }));
        const origin = window.location.origin;
        send({ type: 'yp-pip-response', id: 'other-request', success: false }, origin);
        send({ type: 'unrelated-type', id: 'x', success: false }, origin);
        send({ type: 'yp-pip-response', id: 'x', success: false }, 'https://evil.example');
        expect(settled).toHaveLength(0);

        await pending;
        expect(settled).toEqual([true]);
      } finally {
        window.postMessage = originalPostMessage;
      }
    });
  });

  describe('video element lookup', () => {
    test('a cached video is reused while connected and re-queried once detached', async () => {
      boot();
      const step = freezeClock();
      const first = addVideo();
      pressKey();
      await tick();
      expect(first.requestPictureInPicture).toHaveBeenCalledTimes(1);

      step(500);
      pressKey();
      await tick();
      expect(first.requestPictureInPicture).toHaveBeenCalledTimes(2);

      first.remove();
      const second = addVideo();
      step(500);
      pressKey();
      await tick();
      expect(second.requestPictureInPicture).toHaveBeenCalled();
    });

    test('an expired cache entry re-queries the DOM', async () => {
      boot();
      const step = freezeClock();
      const first = addVideo();
      pressKey();
      await tick();
      first.remove();
      const second = addVideo();
      step(3000);
      pressKey();
      await tick();
      expect(second.requestPictureInPicture).toHaveBeenCalled();
    });

    test('a page-window failure is logged and the native control is clicked', async () => {
      boot({
        pageWindow: () => {
          throw new Error('sandbox died');
        },
      });
      const btn = addNativeButton();
      pressKey();
      await tick();
      expect(logger.error).toHaveBeenCalledWith(
        'PiP',
        'Error getting video element',
        expect.any(Error)
      );
      expect(btn.click).toHaveBeenCalled();
    });

    test('a non-video candidate is rejected by the tag-name guard', async () => {
      boot({
        pageWindow: () => ({ document: { querySelector: () => document.createElement('div') } }),
      });
      const btn = addNativeButton();
      pressKey();
      await tick();
      expect(btn.click).toHaveBeenCalled();
    });
  });

  describe('requestPictureInPicture fallbacks', () => {
    test('the page-realm video handle is used when the sandbox has none', async () => {
      const pageVideo = document.createElement('video');
      pageVideo.requestPictureInPicture = jest
        .fn()
        .mockResolvedValue(/** @type {any} */ (pageVideo));
      boot({ pageWindow: () => ({ document: { querySelector: () => pageVideo } }) });
      addVideo({ noRequest: true });
      pressKey();
      await tick();
      expect(pageVideo.requestPictureInPicture).toHaveBeenCalled();
      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
    });

    test('the page-realm prototype method is used when the instance has none', async () => {
      const pageVideo = document.createElement('video');
      const protoMethod = jest.fn().mockResolvedValue(undefined);
      boot({
        pageWindow: () => ({
          document: { querySelector: () => pageVideo },
          HTMLVideoElement: { prototype: { requestPictureInPicture: protoMethod } },
        }),
      });
      addVideo({ noRequest: true });
      pressKey();
      await tick();
      expect(protoMethod).toHaveBeenCalled();
    });

    test('#movie_player.togglePictureInPicture is the last API fallback', async () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      const toggle = jest.fn();
      player.togglePictureInPicture = toggle;
      document.body.appendChild(player);
      boot({
        pageWindow: () => ({
          document: { getElementById: () => player, querySelector: () => null },
        }),
      });
      addVideo({ noRequest: true });
      pressKey();
      await tick();
      expect(toggle).toHaveBeenCalled();
    });

    test('#movie_player.requestPictureInPicture is used when toggle is absent', async () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      const request = jest.fn();
      player.requestPictureInPicture = request;
      document.body.appendChild(player);
      boot({
        pageWindow: () => ({
          document: { getElementById: () => player, querySelector: () => null },
        }),
      });
      addVideo({ noRequest: true });
      pressKey();
      await tick();
      expect(request).toHaveBeenCalled();
    });

    test('a failed request waits for metadata and then clicks the native control', async () => {
      boot({ pageWindow: () => ({ document: { querySelector: () => null } }) });
      const video = addVideo({ noRequest: true });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 0 });
      const btn = addNativeButton();

      pressKey();
      await tick();
      expect(btn.click).not.toHaveBeenCalled();
      video.dispatchEvent(new Event('loadedmetadata'));
      await tick();
      expect(btn.click).toHaveBeenCalled();
      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
    });

    test('the metadata wait gives up on its own timeout', async () => {
      boot({ pageWindow: () => ({ document: { querySelector: () => null } }) });
      const video = addVideo({ noRequest: true });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 0 });
      const btn = addNativeButton();

      pressKey();
      await tick(800);
      expect(btn.click).toHaveBeenCalled();
    });

    test('two failed requests without any control report the failure', async () => {
      boot({ pageWindow: () => ({ document: { querySelector: () => null } }) });
      const video = addVideo({ noRequest: true });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });
      pressKey();
      await tick();
      expect(logger.error).toHaveBeenCalledWith(
        'PiP',
        'Failed to toggle Picture-in-Picture',
        expect.any(Error)
      );
    });

    test('an already-active PiP session exits instead of requesting', async () => {
      boot();
      const video = addVideo();
      Object.defineProperty(document, 'pictureInPictureElement', {
        configurable: true,
        value: video,
      });
      const exit = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(document, 'exitPictureInPicture', {
        configurable: true,
        writable: true,
        value: exit,
      });
      sessionStorage.setItem(SESSION_KEY, 'true');

      pressKey();
      await tick();
      expect(exit).toHaveBeenCalled();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
      delete document.pictureInPictureElement;
      delete document.exitPictureInPicture;
    });

    test('a second video exits the other PiP element before requesting', async () => {
      boot();
      const video = addVideo();
      const other = document.createElement('video');
      document.body.appendChild(other);
      Object.defineProperty(document, 'pictureInPictureElement', {
        configurable: true,
        value: other,
      });
      const exit = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(document, 'exitPictureInPicture', {
        configurable: true,
        writable: true,
        value: exit,
      });

      pressKey();
      await tick();
      expect(exit).toHaveBeenCalled();
      expect(video.requestPictureInPicture).toHaveBeenCalled();
      delete document.pictureInPictureElement;
      delete document.exitPictureInPicture;
    });

    test('disablePictureInPicture is lifted for the request and restored after', async () => {
      boot();
      const video = addVideo();
      video.disablePictureInPicture = true;
      let seenWhileRequesting = null;
      video.requestPictureInPicture = jest.fn(() => {
        seenWhileRequesting = video.disablePictureInPicture;
        return Promise.resolve(/** @type {any} */ (video));
      });

      pressKey();
      await tick();
      expect(seenWhileRequesting).toBe(false);
      expect(video.disablePictureInPicture).toBe(true);
    });

    test('a throwing disablePictureInPicture setter does not break the toggle', async () => {
      boot();
      const video = addVideo();
      Object.defineProperty(video, 'disablePictureInPicture', {
        configurable: true,
        get: () => true,
        set: () => {
          throw new Error('read-only');
        },
      });

      pressKey();
      await tick();
      expect(video.requestPictureInPicture).toHaveBeenCalled();
      expect(utils.logSuppressed).toHaveBeenCalled();
    });

    test('the Firefox video[__pip] attribute identifies the active session', async () => {
      boot({ ua: FIREFOX_UA });
      const pipVideo = document.createElement('video');
      pipVideo.setAttribute('__pip', '');
      document.body.appendChild(pipVideo);
      const exit = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(document, 'exitPictureInPicture', {
        configurable: true,
        writable: true,
        value: exit,
      });

      pressKey();
      await tick();
      expect(exit).toHaveBeenCalled();
      delete document.exitPictureInPicture;
    });

    test('a Firefox PiP lookup failure is swallowed', async () => {
      boot({
        ua: FIREFOX_UA,
        pageWindow: () => ({
          document: {
            querySelector: () => {
              throw new Error('detached document');
            },
          },
        }),
      });
      addVideo();
      pressKey();
      await tick();
      expect(utils.logSuppressed).toHaveBeenCalled();
    });
  });

  describe('native control fallback', () => {
    test('a disabled control is skipped and the aria-keyshortcuts one is clicked', async () => {
      boot({ pageWindow: () => ({ document: { querySelector: () => null } }) });
      const disabled = document.createElement('button');
      disabled.className = 'yp-pip-button';
      disabled.setAttribute('aria-disabled', 'true');
      document.body.appendChild(disabled);
      const fallback = document.createElement('button');
      fallback.className = 'yp-pip-button';
      fallback.setAttribute('aria-keyshortcuts', 'i');
      fallback.click = jest.fn();
      const controls = document.createElement('div');
      controls.className = 'ytp-right-controls';
      controls.appendChild(fallback);
      document.body.appendChild(controls);
      const video = addVideo({ noRequest: true });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });

      pressKey();
      await tick();
      expect(fallback.click).toHaveBeenCalled();
    });

    test('a disabled attribute disqualifies the only control', async () => {
      boot({ pageWindow: () => ({ document: { querySelector: () => null } }) });
      const disabled = document.createElement('button');
      disabled.className = 'yp-pip-button';
      disabled.setAttribute('disabled', '');
      const controls = document.createElement('div');
      controls.className = 'ytp-right-controls';
      controls.appendChild(disabled);
      document.body.appendChild(controls);
      const video = addVideo({ noRequest: true });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });

      pressKey();
      await tick();
      expect(logger.error).toHaveBeenCalled();
    });

    test('the player chrome is probed with hover events before clicking', async () => {
      boot();
      const player = document.createElement('div');
      player.id = 'movie_player';
      player.getBoundingClientRect = () => ({ left: 10, top: 20, width: 400, height: 300 });
      document.body.appendChild(player);
      const seen = [];
      player.addEventListener('mousemove', ev => seen.push(ev.type));
      player.addEventListener('mouseover', ev => seen.push(ev.type));
      player.addEventListener('mouseenter', ev => seen.push(ev.type));
      const btn = addNativeButton();
      const video = addVideo({ noRequest: true });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });

      pressKey();
      await tick();
      expect(seen).toEqual(['mousemove', 'mouseover', 'mouseenter']);
      expect(btn.click).toHaveBeenCalled();
    });

    test('a hover dispatch against a foreign view is swallowed', async () => {
      boot({ pageWindow: () => ({}) });
      const player = document.createElement('div');
      player.id = 'movie_player';
      player.getBoundingClientRect = () => ({ left: 0, top: 0, width: 10, height: 10 });
      document.body.appendChild(player);
      const btn = addNativeButton();
      const video = addVideo({ noRequest: true });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });

      pressKey();
      await tick();
      expect(utils.logSuppressed).toHaveBeenCalled();
      expect(btn.click).toHaveBeenCalled();
    });
  });

  describe('settings persistence', () => {
    test('malformed stored settings are reported and ignored', () => {
      boot({ storageValue: 'not json{' });
      expect(window.YouTubePlusPip.testHooks.getSettings().shortcut.key).toBe('P');
      expect(logger.error).toHaveBeenCalledWith('PiP', 'Error loading settings', expect.any(Error));
    });

    test('a non-object payload is reported as invalid', () => {
      boot({ storageValue: '42' });
      expect(logger.warn).toHaveBeenCalledWith('PiP', 'Invalid settings format');
      expect(window.YouTubePlusPip.testHooks.getSettings().shortcut.key).toBe('P');
    });

    test('shortcut fields of the wrong type keep their defaults', () => {
      boot({
        storageValue: JSON.stringify({
          enabled: true,
          shortcut: { key: '', shiftKey: 'yes', altKey: 1, ctrlKey: null },
        }),
      });
      expect(window.YouTubePlusPip.testHooks.getSettings().shortcut).toEqual({
        key: 'P',
        shiftKey: true,
        altKey: false,
        ctrlKey: false,
      });
    });

    test('a storage write failure is reported and the page shortcut still syncs', async () => {
      boot({
        storageValue: JSON.stringify({ enabled: false, shortcut: { key: 'K', shiftKey: false } }),
        storageWrite: () => {
          throw new Error('quota exceeded');
        },
      });
      settingsMarkup();
      document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
      await tick(80);
      const input = /** @type {HTMLInputElement} */ (document.getElementById('pip-key'));
      input.value = 'k';
      input.dispatchEvent(new Event('input'));

      expect(logger.error).toHaveBeenCalledWith('PiP', 'Error saving settings', expect.any(Error));
      expect(window.__ytplusPipShortcut).toEqual({
        key: 'K',
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        enabled: true,
      });
    });
  });

  describe('hotkey guards', () => {
    test('repeat, composing, meta and editable targets are ignored', async () => {
      boot();
      const video = addVideo();
      pressKey({ repeat: true });
      pressKey({ isComposing: true });
      pressKey({ metaKey: true });
      const input = document.createElement('input');
      document.body.appendChild(input);
      // A keystroke that lands in the settings text field is not a shortcut.
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          code: 'KeyP',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
      const editable = document.createElement('div');
      editable.setAttribute('contenteditable', 'true');
      document.body.appendChild(editable);
      editable.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          code: 'KeyP',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
    });

    test('a keydown without key/code and other editable targets are ignored', async () => {
      boot();
      const video = addVideo();
      // A synthetic event without KeyboardEvent fields never matches.
      document.dispatchEvent(new Event('keydown', { bubbles: true, cancelable: true }));
      // The editable-target guard also covers textarea/select and any node
      // inside a contenteditable subtree.
      for (const tag of ['textarea', 'select']) {
        const field = document.createElement(tag);
        document.body.appendChild(field);
        field.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'P',
            code: 'KeyP',
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          })
        );
      }
      const host = document.createElement('div');
      host.setAttribute('contenteditable', 'true');
      const child = document.createElement('span');
      host.appendChild(child);
      document.body.appendChild(host);
      child.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'P',
          code: 'KeyP',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
    });

    test('a second press inside the debounce window only prevents the default', async () => {
      boot();
      const video = addVideo();
      pressKey();
      await tick();
      const second = pressKey();
      await tick();
      expect(video.requestPictureInPicture).toHaveBeenCalledTimes(1);
      expect(second.defaultPrevented).toBe(true);
    });

    test('a legacy enabled flag no longer gates the hotkey', async () => {
      boot({ storageValue: JSON.stringify({ enabled: false }) });
      const video = addVideo();
      pressKey();
      await tick();
      // The module only runs when the main switch is on, so its hotkey is live.
      expect(video.requestPictureInPicture).toHaveBeenCalled();
    });

    test('a symbol shortcut matches through KeyboardEvent.code', async () => {
      boot({
        storageValue: JSON.stringify({
          shortcut: { key: ']', shiftKey: true, altKey: false, ctrlKey: false },
        }),
      });
      const video = addVideo();
      pressKey({ key: 'Unidentified', code: 'BracketRight' });
      await tick();
      expect(video.requestPictureInPicture).toHaveBeenCalled();
    });

    test('a modifier mismatch does not trigger the toggle', async () => {
      boot();
      const video = addVideo();
      pressKey({ ctrlKey: true });
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
    });

    test('the native Firefox combo keeps a Ctrl+Shift+BracketRight toggle', async () => {
      boot({
        ua: FIREFOX_UA,
        storageValue: JSON.stringify({
          shortcut: { key: ']', shiftKey: true, altKey: false, ctrlKey: true },
        }),
      });
      const step = freezeClock();
      const video = addVideo();
      pressKey({
        key: 'Unidentified',
        code: 'BracketRight',
        shiftKey: true,
        ctrlKey: true,
      });
      // The native combo keeps the browser default: the async bridge chain
      // resolves first and only then requests PiP on the video handle.
      await tick(1400);
      expect(video.requestPictureInPicture).toHaveBeenCalled();
      step(1000);
      pressKey({
        key: 'Unidentified',
        code: 'BracketRight',
        shiftKey: true,
        ctrlKey: true,
      });
      await tick(1400);
      expect(video.requestPictureInPicture).toHaveBeenCalledTimes(2);
    });

    test('a storage event for another key is ignored', () => {
      boot();
      window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated_key' }));
      window.dispatchEvent(new Event('storage'));
      expect(window.YouTubePlusPip.testHooks.getSettings().shortcut.key).toBe('P');
    });

    test('a failing page-context listener registration is reported', () => {
      boot({
        ua: FIREFOX_UA,
        pageWindow: () => ({
          document: {
            get addEventListener() {
              throw new Error('sandbox blocks page listeners');
            },
          },
        }),
      });
      expect(logger.warn).toHaveBeenCalledWith(
        'PiP',
        'Could not register page-context keydown listener (Firefox sandbox)'
      );
    });

    test('page document and window keydown mirrors are registered and released', () => {
      const pageListeners = [];
      const removed = [];
      const pageDocument = {
        addEventListener: (type, fn) => pageListeners.push([type, fn]),
        removeEventListener: (type, fn) => removed.push([type, fn]),
      };
      const pageWindow = {
        document: pageDocument,
        addEventListener: (type, fn) => pageListeners.push([type, fn]),
        removeEventListener: (type, fn) => removed.push([type, fn]),
      };
      boot({ pageWindow: () => pageWindow });
      expect(pageListeners.map(entry => entry[0])).toEqual(['keydown', 'keydown']);

      window.YouTubePlusPip.cleanup();
      expect(removed.map(entry => entry[0])).toEqual(['keydown', 'keydown']);
      for (const [, fn] of pageListeners) {
        expect(removed.some(entry => entry[1] === fn)).toBe(true);
      }
    });

    test('a sandboxed page-realm mirror only fires on the configured shortcut', async () => {
      const step = freezeClock();
      const pageListeners = [];
      const pageDocument = {
        querySelector: () => null,
        addEventListener: (type, fn) => pageListeners.push([type, fn]),
        removeEventListener: jest.fn(),
      };
      const pageWindow = {
        document: pageDocument,
        addEventListener: (type, fn) => pageListeners.push([type, fn]),
        removeEventListener: jest.fn(),
      };
      boot({ ua: FIREFOX_UA, pageWindow: () => pageWindow, gm: 'absent' });
      const video = addVideo();

      const docMirror = /** @type {(event: KeyboardEvent) => void} */ (pageListeners[0][1]);
      const winMirror = /** @type {(event: KeyboardEvent) => void} */ (pageListeners[1][1]);
      for (const mirror of [docMirror, winMirror]) {
        for (const key of ['h', 'k', 't', 'Escape']) {
          const mirrored = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
          mirror(mirrored);
          expect(mirrored.defaultPrevented).toBe(false);

          // The shared dispatcher sees the same key and leaves it alone too, so
          // unrelated keys still reach the page.
          const dispatched = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
          document.dispatchEvent(dispatched);
          expect(dispatched.defaultPrevented).toBe(false);
        }
      }
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();

      // Document mirror fires on Shift+P
      const mirroredPip = new KeyboardEvent('keydown', {
        key: 'P',
        code: 'KeyP',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      docMirror(mirroredPip);
      await tick();
      expect(video.requestPictureInPicture).toHaveBeenCalledTimes(1);

      // The dispatcher receives the same physical press; the debounce keeps it
      // from toggling a second time.
      const dispatchedPip = new KeyboardEvent('keydown', {
        key: 'P',
        code: 'KeyP',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(dispatchedPip);
      await tick();
      expect(video.requestPictureInPicture).toHaveBeenCalledTimes(1);

      // Window mirror fires on Shift+P after debounce window
      step(1400);
      const winPip = new KeyboardEvent('keydown', {
        key: 'P',
        code: 'KeyP',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      winMirror(winPip);
      await tick();
      expect(video.requestPictureInPicture).toHaveBeenCalledTimes(2);
    });
  });

  describe('session resume and teardown', () => {
    test('the resume attempt expires and clears the stale session flag', () => {
      jest.useFakeTimers();
      try {
        boot();
        sessionStorage.setItem(SESSION_KEY, 'true');
        window.dispatchEvent(new Event('load'));
        jest.advanceTimersByTime(16000);
        expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    test('a resume interaction without a video keeps the flag for a later attempt', async () => {
      boot();
      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));
      // No <video> on the page: the resume attempt returns without toggling.
      document.dispatchEvent(new Event('keydown', { bubbles: true }));
      await tick();
      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
    });

    test('a resume listener is released across so the second interaction is inert', async () => {
      boot();
      const video = addVideo();
      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      await tick();
      expect(video.requestPictureInPicture).toHaveBeenCalledTimes(1);
      document.dispatchEvent(new Event('keydown', { bubbles: true }));
      await tick();
      expect(video.requestPictureInPicture).toHaveBeenCalledTimes(1);
    });

    test('a load event with no stored session arms nothing', async () => {
      boot();
      const video = addVideo();
      window.dispatchEvent(new Event('load'));
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
    });

    test('leavepictureinpicture clears the stored session flag', () => {
      boot();
      addVideo();
      sessionStorage.setItem(SESSION_KEY, 'true');
      document.dispatchEvent(new Event('leavepictureinpicture'));
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    });

    test('the route stop releases the runtime scope', async () => {
      boot();
      const video = addVideo();
      const before = baseCM.listeners.size;
      global.mockLocation({
        hostname: 'www.youtube.com',
        pathname: '/@channel/videos',
        href: 'https://www.youtube.com/@channel/videos',
      });
      window.dispatchEvent(new CustomEvent('yp-navigate', { detail: { phase: 'finish' } }));
      expect(baseCM.listeners.size).toBeLessThan(before);
      pressKey();
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
    });
  });

  describe('settings UI wiring', () => {
    test('handlers attach once and drive the modifiers and key', async () => {
      boot();
      settingsMarkup();
      document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
      await tick(80);
      const item = document.querySelector('.pip-settings-item');
      expect(item.dataset.handlerAttached).toBe('1');

      const combo = /** @type {HTMLSelectElement} */ (
        document.getElementById('pip-modifier-combo')
      );
      combo.value = 'ctrl+shift';
      combo.dispatchEvent(new Event('change', { bubbles: true }));
      expect(window.YouTubePlusPip.testHooks.getSettings().shortcut).toMatchObject({
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
      });

      // The key field stops the shortcut keystrokes from bubbling out of the
      // settings modal.
      const keyInput = /** @type {HTMLInputElement} */ (document.getElementById('pip-key'));
      const bubbled = jest.fn();
      window.addEventListener('keydown', bubbled);
      keyInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));
      window.removeEventListener('keydown', bubbled);
      expect(bubbled).not.toHaveBeenCalled();

      // An empty value keeps the stored key untouched.
      const writesBefore = storage.setItem.mock.calls.length;
      keyInput.value = '';
      keyInput.dispatchEvent(new Event('input'));
      expect(storage.setItem.mock.calls.length).toBe(writesBefore);
      keyInput.value = 'j';
      keyInput.dispatchEvent(new Event('input'));
      expect(window.YouTubePlusPip.testHooks.getSettings().shortcut.key).toBe('J');

      // Re-opening the section is a no-op for the handlers.
      document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
      await tick(80);
      expect(item.dataset.handlerAttached).toBe('1');
    });

    test('the module does not touch the enable checkbox or its submenu', async () => {
      boot();
      settingsMarkup();
      document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
      await tick(80);
      const checkbox = /** @type {HTMLInputElement} */ (
        document.getElementById('pip-enable-checkbox')
      );
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      // The settings modal's general handler owns the checkbox; the module
      // leaves the submenu toggle markup untouched.
      const toggle = document.querySelector('.yp-submenu-toggle');
      expect(toggle.hasAttribute('disabled')).toBe(false);
    });

    test('existing pip styles short-circuit the style injection', async () => {
      boot();
      settingsMarkup();
      const existing = document.createElement('style');
      existing.id = 'pip';
      document.head.appendChild(existing);
      document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
      await tick(80);
      expect(utils.StyleManager.add).not.toHaveBeenCalled();
    });

    test('the design system owns the pip artwork and the modifier dropdown', async () => {
      const initGlassDropdown = jest.fn();
      const getStyle = jest.fn(() => '.pip{}');
      boot();
      window.YouTubePlusDesignSystem = {
        initGlassDropdown,
        getStyle,
        getThemeVariant: () => 'classic',
      };
      try {
        settingsMarkup();
        document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
        await tick(80);
        expect(getStyle).toHaveBeenCalledWith('pip');
        expect(initGlassDropdown).toHaveBeenCalledWith({
          dropdown: document.getElementById('pip-modifier-dropdown'),
          hiddenSelect: document.getElementById('pip-modifier-combo'),
        });
      } finally {
        delete window.YouTubePlusDesignSystem;
      }
    });

    test('the advanced section activation registers a deferred attach', async () => {
      boot();
      settingsMarkup();
      expect(utils.onSectionActive).toHaveBeenCalledWith('advanced', expect.any(Function));
      const activate = utils.onSectionActive.mock.calls[0][1];
      activate();
      await tick(60);
      expect(document.querySelector('.pip-settings-item').dataset.handlerAttached).toBe('1');
    });

    test('markup without the advanced section or the item is a no-op', async () => {
      boot();
      document.body.innerHTML = '<div></div>';
      document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
      await tick(80);
      expect(utils.StyleManager.add).not.toHaveBeenCalled();

      document.body.innerHTML = '<div class="yp-settings-section" data-section="advanced"></div>';
      document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
      await tick(80);
      expect(utils.StyleManager.add).not.toHaveBeenCalled();
    });

    test('attaching without the enable checkbox still wires the shortcut', async () => {
      boot();
      document.body.innerHTML =
        '<div class="yp-settings-section" data-section="advanced">' +
        '<div class="pip-settings-item"></div></div>' +
        '<select id="pip-modifier-combo"><option value="ctrl">ctrl</option></select>' +
        '<input id="pip-key" type="text">';
      document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
      await tick(80);
      expect(document.querySelector('.pip-settings-item').dataset.handlerAttached).toBe('1');
      const combo = /** @type {HTMLSelectElement} */ (
        document.getElementById('pip-modifier-combo')
      );
      combo.value = 'ctrl';
      combo.dispatchEvent(new Event('change', { bubbles: true }));
      expect(window.YouTubePlusPip.testHooks.getSettings().shortcut.ctrlKey).toBe(true);
    });

    test('the module runs without the optional settings-section hook', () => {
      boot({ onSectionActive: false });
      expect(utils.onSectionActive).toBeUndefined();
      expect(window.YouTubePlusPip).toBeDefined();
    });
  });

  describe('Firefox hotkey path', () => {
    test('an active PiP session exits without touching the controls', async () => {
      boot({ ua: FIREFOX_UA });
      const video = addVideo();
      Object.defineProperty(document, 'pictureInPictureElement', {
        configurable: true,
        value: video,
      });
      const exit = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(document, 'exitPictureInPicture', {
        configurable: true,
        writable: true,
        value: exit,
      });
      const btn = addNativeButton();

      const ev = pressKey();
      await tick();
      expect(exit).toHaveBeenCalled();
      expect(btn.click).not.toHaveBeenCalled();
      expect(ev.defaultPrevented).toBe(true);
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
      delete document.pictureInPictureElement;
      delete document.exitPictureInPicture;
    });

    test('the native control wins when the sandbox has no video handle', async () => {
      boot({ ua: FIREFOX_UA, pageWindow: () => ({ document: { querySelector: () => null } }) });
      const btn = addNativeButton();
      const ev = pressKey();
      await tick();
      expect(btn.click).toHaveBeenCalled();
      expect(ev.defaultPrevented).toBe(true);
      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
    });

    test('without a control or page handle the key still stops browser defaults', async () => {
      boot({ ua: FIREFOX_UA, pageWindow: () => ({ document: { querySelector: () => null } }) });
      const ev = pressKey();
      await tick(30);
      expect(ev.defaultPrevented).toBe(true);
    });

    test('the Firefox hotkey clicks the native control before any async fallback', async () => {
      boot({ ua: FIREFOX_UA });
      const video = addVideo();
      const btn = addNativeButton();
      pressKey();
      await tick();
      expect(btn.click).toHaveBeenCalled();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
    });

    test('the delayed control retry runs when nothing handled the hotkey', async () => {
      boot({ ua: FIREFOX_UA, pageWindow: () => ({ document: { querySelector: () => null } }) });
      const btn = addNativeButton();
      pressKey();
      await tick(120);
      expect(btn.click).toHaveBeenCalled();
    });

    test('a recent page-bridge handling suppresses the userscript handler', async () => {
      boot({ ua: FIREFOX_UA });
      const step = freezeClock();
      const btn = addNativeButton();
      window.__ytplusPipPageHandled = clock;
      pressKey();
      await tick();
      expect(btn.click).not.toHaveBeenCalled();

      step(400);
      pressKey();
      await tick();
      expect(btn.click).toHaveBeenCalled();
    });

    test('an installed keydown bridge keeps the async fallback path', async () => {
      boot({ ua: FIREFOX_UA });
      window.__ytplusFirefoxPipKeydownBridge = true;
      const video = addVideo();
      delete video.requestPictureInPicture;
      const btn = addNativeButton();
      const ev = pressKey();
      await tick();
      expect(ev.defaultPrevented).toBe(true);
      expect(btn.click).toHaveBeenCalled();
    });
  });

  describe('Firefox fallback chain', () => {
    afterEach(() => {
      delete document.pictureInPictureElement;
      delete document.exitPictureInPicture;
    });

    test('with no bridge the page context enters PiP directly', async () => {
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      const video = addVideo();

      pressKey();
      await tick();
      await tick();

      expect(video.requestPictureInPicture).toHaveBeenCalled();
    });

    test('an active PiP session is exited before a new request', async () => {
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      const video = addVideo();
      const other = addVideo();
      const exit = jest.fn().mockResolvedValue(undefined);
      document.exitPictureInPicture = exit;
      Object.defineProperty(document, 'pictureInPictureElement', {
        configurable: true,
        value: other,
      });

      pressKey();
      await tick();
      await tick();

      expect(exit).toHaveBeenCalled();
      delete document.pictureInPictureElement;
      delete document.exitPictureInPicture;
      void video;
    });

    test('a Firefox PiP attribute without an exit API still resolves a request', async () => {
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      const video = addVideo();
      // Firefox reports the PiP video through a proprietary attribute.
      video.setAttribute('__pip', '');

      pressKey();
      await tick();
      await tick();

      expect(video.requestPictureInPicture).toHaveBeenCalled();
    });

    test('the native control wins when it is on the page', async () => {
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      addVideo();
      const btn = addNativeButton();

      pressKey();
      await tick();
      await tick();

      expect(btn.click).toHaveBeenCalled();
    });

    test('without any video the hotkey still guards the browser default', async () => {
      boot({ ua: FIREFOX_UA, gm: 'absent' });

      const ev = pressKey();
      await tick();

      expect(ev.defaultPrevented).toBe(true);
      expect(logger.warn).toHaveBeenCalled();
    });

    test('a rejecting request retries the native control', async () => {
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      const video = addVideo();
      video.requestPictureInPicture = jest.fn().mockRejectedValue(new Error('denied'));
      const btn = addNativeButton();

      pressKey();
      await tick();
      await tick();

      expect(btn.click).toHaveBeenCalled();
    });

    test('a press the page bridge already handled is not handled twice', async () => {
      boot({ ua: FIREFOX_UA });
      const video = addVideo();
      // The page-context bridge stamped the event within its coalescing window.
      window.__ytplusPipPageHandled = Date.now();

      pressKey();
      await tick();
      await tick();

      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
      delete window.__ytplusPipPageHandled;
    });

    test('a second press inside the debounce window does not toggle again', async () => {
      const step = freezeClock();
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      const video = addVideo();

      pressKey();
      await tick();
      await tick();
      const calls = video.requestPictureInPicture.mock.calls.length;
      expect(calls).toBeGreaterThan(0);

      step(10);
      const second = pressKey();
      await tick();
      await tick();
      expect(second.defaultPrevented).toBe(true);
      expect(video.requestPictureInPicture.mock.calls.length).toBe(calls);
    });

    test('the page listeners are mirrored onto a sandboxed page realm', () => {
      const pageWindow = {
        document: { querySelector: () => null, addEventListener: jest.fn() },
        addEventListener: jest.fn(),
      };
      boot({ ua: FIREFOX_UA, pageWindow: () => pageWindow });

      expect(pageWindow.document.addEventListener).toHaveBeenCalledWith(
        'keydown',
        expect.any(Function),
        expect.objectContaining({ capture: true })
      );
      expect(pageWindow.addEventListener).toHaveBeenCalledWith(
        'keydown',
        expect.any(Function),
        expect.objectContaining({ capture: true })
      );
    });

    test('a page realm whose lookup throws still resolves a request', async () => {
      const pageWindow = () => ({
        document: {
          querySelector: () => {
            throw new Error('cross-origin');
          },
          addEventListener: jest.fn(),
        },
        addEventListener: jest.fn(),
      });
      boot({ ua: FIREFOX_UA, gm: 'absent', pageWindow });
      const video = addVideo();

      pressKey();
      await tick();
      await tick();

      expect(logger.warn).toHaveBeenCalled();
      void video;
    });

    test('the Firefox native shortcut leaves the browser default alone', async () => {
      // The native Firefox Shortcut setting (Ctrl+Shift+]) is left to the browser.
      boot({
        ua: FIREFOX_UA,
        gm: 'absent',
        storageValue: JSON.stringify({
          shortcut: { key: ']', ctrlKey: true, shiftKey: true, altKey: false },
        }),
      });
      addVideo();

      const ev = pressKey({ key: ']', code: 'BracketRight', ctrlKey: true, shiftKey: true });
      await tick();
      await tick();

      expect(ev.defaultPrevented).toBe(false);
    });

    test('the key-to-code derivation tolerates an empty key', () => {
      boot();
      const { keyToCode } = window.YouTubePlusPip.testHooks;
      expect(keyToCode(null)).toBe('');
      expect(keyToCode('')).toBe('');
    });

    test('storage events for other keys and non-storage events are ignored', () => {
      boot({ ua: FIREFOX_UA });
      const reads = () => utils.storage.getItem.mock.calls.length;
      const before = reads();

      window.dispatchEvent(new Event('storage'));
      window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }));
      expect(reads()).toBe(before);

      window.dispatchEvent(new StorageEvent('storage', { key: 'youtube_pip_settings' }));
      expect(reads()).toBeGreaterThan(before);
    });
  });

  describe('PiP resume after a page load', () => {
    test('the first key press after a load resumes the session', async () => {
      boot({ ua: FIREFOX_UA });
      const video = addVideo();
      sessionStorage.setItem(SESSION_KEY, 'true');

      window.dispatchEvent(new Event('load'));
      pressKey({ key: 'x', code: 'KeyX', shiftKey: false });
      await tick();

      expect(video.requestPictureInPicture).toHaveBeenCalled();
    });

    test('a pointer press resumes the session as well', async () => {
      boot({ ua: FIREFOX_UA });
      const video = addVideo();
      sessionStorage.setItem(SESSION_KEY, 'true');

      window.dispatchEvent(new Event('load'));
      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();
      await tick();

      expect(video.requestPictureInPicture).toHaveBeenCalled();
    });

    test('a load without an active session, or with PiP already open, arms nothing', async () => {
      boot({ ua: FIREFOX_UA });
      const video = addVideo();

      window.dispatchEvent(new Event('load'));
      pressKey({ key: 'x', code: 'KeyX', shiftKey: false });
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();

      sessionStorage.setItem(SESSION_KEY, 'true');
      Object.defineProperty(document, 'pictureInPictureElement', {
        configurable: true,
        value: video,
      });
      window.dispatchEvent(new Event('load'));
      pressKey({ key: 'x', code: 'KeyX', shiftKey: false });
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
      delete document.pictureInPictureElement;
    });

    test('an interaction past the resume window drops the stale session flag', async () => {
      const step = freezeClock();
      boot({ ua: FIREFOX_UA });
      const video = addVideo();
      sessionStorage.setItem(SESSION_KEY, 'true');

      window.dispatchEvent(new Event('load'));
      step(20000);
      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();

      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    });
  });

  describe('Firefox page-realm bridge behavior and PiP branch scenarios', () => {
    test('in Firefox environment hotkey toggles PiP once and not twice via bridge', async () => {
      boot({ ua: FIREFOX_UA, gm: 'execute' });
      const video = addVideo();
      expect(typeof window.__ytplusFirefoxPipKeydownHandler).toBe('function');
      expect(window.__ytplusFirefoxPipKeydownBridge).toBe(true);

      const ev = new KeyboardEvent('keydown', {
        key: 'P',
        code: 'KeyP',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(ev);
      await tick();

      expect(video.requestPictureInPicture).toHaveBeenCalledTimes(1);
      expect(ev.defaultPrevented).toBe(true);
    });

    test('hotkey does nothing when text input or textarea is active in Firefox', async () => {
      boot({ ua: FIREFOX_UA, gm: 'execute' });
      const video = addVideo();
      const input = document.createElement('input');
      document.body.appendChild(input);
      input.focus();

      const ev = new KeyboardEvent('keydown', {
        key: 'P',
        code: 'KeyP',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(ev);
      await tick();

      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
      expect(ev.defaultPrevented).toBe(false);
    });

    test('stopping the feature removes page-realm bridges and listeners', async () => {
      boot({ ua: FIREFOX_UA, gm: 'execute' });
      const video = addVideo();
      expect(typeof window.__ytplusFirefoxPipKeydownHandler).toBe('function');

      // Trigger feature stop by navigating away from /watch
      global.mockLocation({
        hostname: 'www.youtube.com',
        pathname: '/shorts/abc',
        href: 'https://www.youtube.com/shorts/abc',
      });
      window.dispatchEvent(new CustomEvent('yp-navigate', { detail: { phase: 'finish' } }));
      await tick();

      expect(window.__ytplusFirefoxPipKeydownHandler).toBeUndefined();
      expect(window.__ytplusFirefoxPipBridgeInstalled).toBeUndefined();
      expect(window.__ytplusFirefoxPipKeydownBridge).toBeUndefined();

      // Subsequent keydown does not trigger PiP
      const ev = new KeyboardEvent('keydown', {
        key: 'P',
        code: 'KeyP',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(ev);
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
    });

    test('enterOrExitFirefoxPip uses prototype method when pageVideo has no own requestPictureInPicture', async () => {
      const pageVideo = document.createElement('video');
      pageVideo.className = 'html5-main-video';
      const protoPip = jest.fn().mockResolvedValue(undefined);
      const pageWindow = {
        document: {
          querySelector: jest.fn(sel => (sel.includes('video') ? pageVideo : null)),
        },
        HTMLVideoElement: {
          prototype: {
            requestPictureInPicture: protoPip,
          },
        },
      };
      boot({ ua: FIREFOX_UA, pageWindow: () => pageWindow, gm: 'absent' });
      addVideo();
      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));

      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();
      await tick();

      expect(protoPip).toHaveBeenCalled();
      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
    });

    test('enterOrExitFirefoxPip catches exitPictureInPicture errors and falls through', async () => {
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      const video = addVideo();
      const exitMock = jest.fn().mockRejectedValue(new Error('exit failed'));
      document.exitPictureInPicture = exitMock;

      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));

      // Mark video as active PiP in Firefox after load arms the resume listener
      video.setAttribute('__pip', '');

      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();
      await tick();

      expect(exitMock).toHaveBeenCalled();
    });

    test('enterOrExitFirefoxPip succeeds via native button when present', async () => {
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      addVideo();
      const btn = addNativeButton();
      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));
      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();
      await tick();

      expect(btn.click).toHaveBeenCalled();
      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
    });

    test('enterOrExitFirefoxPip exits PiP session when active', async () => {
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      const video = addVideo();
      const exitMock = jest.fn().mockResolvedValue(undefined);
      document.exitPictureInPicture = exitMock;

      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));

      // Mark video as active PiP in Firefox
      video.setAttribute('__pip', '');

      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();
      await tick();

      expect(exitMock).toHaveBeenCalled();
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    });

    test('enterOrExitFirefoxPip resolves via bridge success when page context has no video', async () => {
      boot({
        ua: FIREFOX_UA,
        pageWindow: () => ({ document: { querySelector: () => null } }),
      });
      addVideo({ noRequest: true });
      window.__ytplusFirefoxPipBridgeInstalled = true;
      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));

      const handleMsg = ev => {
        if (ev.data?.type === 'yp-pip-request') {
          window.dispatchEvent(
            new MessageEvent('message', {
              data: {
                type: 'yp-pip-response',
                id: ev.data.id,
                success: true,
              },
              origin: window.location.origin,
              source: window,
            })
          );
        }
      };
      window.addEventListener('message', handleMsg);

      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();
      await tick(40);

      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
      window.removeEventListener('message', handleMsg);
    });

    test('enterOrExitFirefoxPip exhausts fallbacks and logs warning when bridge throws', async () => {
      let pageVid = null;
      boot({
        ua: FIREFOX_UA,
        gm: 'absent',
        pageWindow: () => ({
          document: {
            querySelector: jest.fn(sel => {
              if (sel === 'video') throw new Error('context fail');
              return pageVid;
            }),
          },
        }),
      });
      pageVid = addVideo({ noRequest: true });
      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));

      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();
      await tick();

      expect(logger.warn).toHaveBeenCalledWith('PiP', 'All Firefox PiP fallbacks exhausted');
    });

    test('enterOrExitFirefoxPip falls back to page video lookup when bridge fails', async () => {
      const pageVid = document.createElement('video');
      const reqPip = jest.fn().mockRejectedValue(new Error('fail'));
      pageVid.requestPictureInPicture = reqPip;
      let qCalls = 0;
      boot({
        ua: FIREFOX_UA,
        gm: 'absent',
        pageWindow: () => ({
          document: {
            querySelector: () => {
              qCalls++;
              if (qCalls === 1) return null;
              return pageVid;
            },
          },
        }),
      });
      addVideo();
      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));

      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();
      await tick();

      expect(reqPip).toHaveBeenCalled();
      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
    });

    test('requestPictureInPictureCompat falls back to pageVideo requestPictureInPicture', async () => {
      const pageVideo = document.createElement('video');
      pageVideo.requestPictureInPicture = jest.fn().mockResolvedValue(undefined);
      let queryCount = 0;
      const pageWindow = {
        document: {
          querySelector: jest.fn(() => {
            queryCount++;
            if (queryCount === 1) return null;
            return pageVideo;
          }),
        },
      };
      boot({ pageWindow: () => pageWindow });
      addVideo({ noRequest: true });
      pressKey();
      await tick();
      expect(pageVideo.requestPictureInPicture).toHaveBeenCalled();
    });

    test('requestFirefoxPipViaPageContext swallows rejection when requestPictureInPicture throws', async () => {
      const pageVideo = document.createElement('video');
      pageVideo.requestPictureInPicture = jest.fn().mockRejectedValue(new Error('denied'));
      boot({
        ua: FIREFOX_UA,
        gm: 'absent',
        pageWindow: () => ({ document: { querySelector: () => pageVideo } }),
      });
      addVideo();
      sessionStorage.setItem(SESSION_KEY, 'true');
      window.dispatchEvent(new Event('load'));
      document.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      await tick();
      await tick();
      expect(utils.logSuppressed).toHaveBeenCalled();
    });

    test('syncPipShortcutToPageGlobal swallows page global assignment error', () => {
      const throwingGlobal = {};
      Object.defineProperty(throwingGlobal, '__ytplusPipShortcut', {
        configurable: true,
        set: () => {
          throw new Error('readonly page global');
        },
      });
      boot({
        ua: FIREFOX_UA,
        pageWindow: () => throwingGlobal,
      });
      expect(utils.logSuppressed).toHaveBeenCalled();
    });

    test('hotkey ignores textarea and isContentEditable targets', async () => {
      boot({ ua: FIREFOX_UA });
      const video = addVideo();

      const textarea = document.createElement('textarea');
      document.body.appendChild(textarea);
      pressKey({ target: textarea });
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();

      const editable = document.createElement('div');
      Object.defineProperty(editable, 'isContentEditable', { value: true });
      document.body.appendChild(editable);
      pressKey({ target: editable });
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
    });

    test('toggleFirefoxPiPFromHotkey resets disablePictureInPicture flag and handles setter errors', async () => {
      const step = freezeClock();
      boot({ ua: FIREFOX_UA });
      const video = addVideo();
      video.disablePictureInPicture = true;
      const btn = addNativeButton();

      pressKey();
      await tick();

      expect(video.disablePictureInPicture).toBe(false);
      expect(btn.click).toHaveBeenCalled();

      step(300);
      // Setter error
      Object.defineProperty(video, 'disablePictureInPicture', {
        configurable: true,
        get: () => true,
        set: () => {
          throw new Error('readonly');
        },
      });
      pressKey();
      await tick();
      expect(btn.click).toHaveBeenCalledTimes(2);
    });

    test('toggleFirefoxPiPFromHotkey handles bridge success and fallback click retry', async () => {
      boot({ ua: FIREFOX_UA });
      window.__ytplusFirefoxPipBridgeInstalled = true;
      const video = addVideo();
      delete video.requestPictureInPicture;

      const handleMsg = ev => {
        if (ev.data?.type === 'yp-pip-request') {
          window.dispatchEvent(
            new MessageEvent('message', {
              data: {
                type: 'yp-pip-response',
                id: ev.data.id,
                success: true,
              },
              origin: window.location.origin,
              source: window,
            })
          );
        }
      };
      window.addEventListener('message', handleMsg);

      pressKey();
      await tick();
      await tick(40);

      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
      window.removeEventListener('message', handleMsg);
    });

    test('schedulePipButtonRetry retries native button after 70ms if not in PiP', async () => {
      boot({
        ua: FIREFOX_UA,
        gm: 'absent',
        storageValue: JSON.stringify({
          shortcut: { key: ']', ctrlKey: true, shiftKey: true, altKey: false },
        }),
      });
      const video = addVideo();
      delete video.requestPictureInPicture;

      pressKey({ key: ']', code: 'BracketRight', ctrlKey: true, shiftKey: true, altKey: false });
      const btn = addNativeButton();
      await tick(100);

      expect(btn.click).toHaveBeenCalled();
      expect(sessionStorage.getItem(SESSION_KEY)).toBe('true');
    });

    test('hotkey ignores select elements and contenteditable descendants', async () => {
      boot({ ua: FIREFOX_UA });
      const video = addVideo();
      const select = document.createElement('select');
      document.body.appendChild(select);
      select.focus();

      pressKey({ target: select });
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();

      const editableParent = document.createElement('div');
      editableParent.contentEditable = 'true';
      const childSpan = document.createElement('span');
      editableParent.appendChild(childSpan);
      document.body.appendChild(editableParent);

      pressKey({ target: childSpan });
      await tick();
      expect(video.requestPictureInPicture).not.toHaveBeenCalled();
    });

    test('storage exceptions in session active accessors are swallowed safely', async () => {
      const origSetItem = sessionStorage.setItem;
      const origGetItem = sessionStorage.getItem;
      sessionStorage.setItem = jest.fn(() => {
        throw new Error('quota');
      });
      sessionStorage.getItem = jest.fn(() => {
        throw new Error('quota');
      });

      boot({ ua: CHROME_UA });
      const video = addVideo();
      pressKey();
      await tick();

      expect(video.requestPictureInPicture).toHaveBeenCalled();
      sessionStorage.setItem = origSetItem;
      sessionStorage.getItem = origGetItem;
    });

    test('clickNativeYouTubePipButton swallows unsafeWindow access errors', async () => {
      Object.defineProperty(globalThis, 'unsafeWindow', {
        configurable: true,
        get() {
          return {
            get document() {
              throw new Error('unsafeWindow access denied');
            },
          };
        },
      });
      boot({ ua: FIREFOX_UA, gm: 'absent' });
      const video = addVideo();
      pressKey();
      await tick();
      await tick();
      expect(video.requestPictureInPicture).toHaveBeenCalled();
      delete globalThis.unsafeWindow;
    });

    test('togglePipWithoutVideoHandle allows browser default when allowBrowserFallback is true', async () => {
      boot({
        ua: FIREFOX_UA,
        gm: 'absent',
        storageValue: JSON.stringify({
          shortcut: { key: ']', ctrlKey: true, shiftKey: true, altKey: false },
        }),
      });
      const ev = pressKey({
        key: ']',
        code: 'BracketRight',
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
      });
      await tick();
      expect(ev.defaultPrevented).toBe(false);
    });
  });
});
