// Jest test setup file
// Global setup for all tests

// Feature modules publish internal testHooks bags only when this flag is
// on (see U.exposeTestHooks); release pages never receive them.
window.__YTP_TEST_HOOKS__ = true;

// The page-realm Tabview core travels as text; build.js inlines it from
// src/tabview.js and the harness seeds the same global from the same file
// (scripts/tabview-source.js), so tests inject identical bytes.
window.__YTP_TABVIEW_CORE_SOURCE__ = require('../scripts/tabview-source').readTabviewCoreSource();

// Stand-in for utils.exposeTestHooks for suites that replace window.YouTubeUtils
// with a trimmed double. Mirrors the real gate and the name form.
global.ytpExposeTestHooks = (facadeName, hooks) => {
  if (window.__YTP_TEST_HOOKS__ !== true || !hooks || typeof facadeName !== 'string') return;
  /** @type {Record<string, Record<string, unknown>>} */
  const registry = /** @type {unknown} */ (window);
  const facade = (registry[facadeName] ||= {});
  /** @type {{ testHooks?: unknown }} */ (facade).testHooks = hooks;
  Object.assign(facade, hooks);
};

const { TextEncoder, TextDecoder } = require('node:util');
if (!global.TextEncoder) global.TextEncoder = TextEncoder;
if (!global.TextDecoder) global.TextDecoder = TextDecoder;

// jsdom implements neither <dialog> modality nor the popover API. The shims
// mirror only the state changes production code and tests observe: the `open`
// flag, the focus capture/restore a modal dialog performs, and the popover-open
// attribute. Esc, Tab containment and inertness stay browser behaviour and are
// covered by the browser suite.
if (window.HTMLDialogElement && !window.HTMLDialogElement.prototype.showModal) {
  window.HTMLDialogElement.prototype.showModal = function showModal() {
    this.__ytpFocusReturn = document.activeElement;
    this.setAttribute('open', '');
  };
  window.HTMLDialogElement.prototype.close = function close() {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new window.Event('close'));
    const back = this.__ytpFocusReturn;
    this.__ytpFocusReturn = null;
    if (back && back.isConnected && typeof back.focus === 'function') {
      try {
        back.focus();
      } catch (_e) {
        // The browser restores focus best-effort; jsdom mirrors that.
      }
    }
  };

  // Native modality closes the topmost dialog on Escape. jsdom has neither, so
  // the shim reproduces that single observable step for unit tests; Tab
  // containment and inertness stay browser behaviour covered by e2e.
  window.addEventListener(
    'keydown',
    event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const open = document.querySelectorAll('dialog[open]');
      const top = open[open.length - 1];
      if (!(top instanceof window.HTMLDialogElement)) return;
      if (top.dispatchEvent(new window.Event('cancel', { cancelable: true }))) top.close();
    },
    true
  );
}
if (!window.HTMLElement.prototype.showPopover) {
  const popovers = new WeakSet();
  const nativeMatches = window.Element.prototype.matches;
  window.Element.prototype.matches = function matches(selector) {
    if (selector === ':popover-open') return this.hasAttribute('popover-open');
    return nativeMatches.call(this, selector);
  };
  window.HTMLElement.prototype.showPopover = function showPopover() {
    popovers.add(this);
    this.setAttribute('popover-open', '');
    const event = new window.Event('toggle');
    event.newState = 'open';
    this.dispatchEvent(event);
  };
  window.HTMLElement.prototype.hidePopover = function hidePopover() {
    popovers.delete(this);
    this.removeAttribute('popover-open');
    const event = new window.Event('toggle');
    event.newState = 'closed';
    this.dispatchEvent(event);
  };
  window.HTMLElement.prototype.togglePopover = function togglePopover(force) {
    if (force === undefined) force = !popovers.has(this);
    if (force) this.showPopover();
    else this.hidePopover();
    return force;
  };
}

// Unit tests run modules directly instead of the built bundle, so the current
// styles/*.css are exposed as the dev-build globals the design system reads.
const testStyleBundlesPath = require('node:path').resolve(
  __dirname,
  '..',
  'styles',
  'bundles.json'
);
const testStyleBundles = require('node:fs').existsSync(testStyleBundlesPath)
  ? JSON.parse(require('node:fs').readFileSync(testStyleBundlesPath, 'utf8'))
  : {};
globalThis.__YouTubePlusEmbeddedStyles__ = testStyleBundles;
globalThis.__YouTubePlusKnownStyleIds__ = `|${Object.keys(testStyleBundles).join('|')}|`;

// Mock browser APIs
global.localStorage = {
  data: {},
  getItem(key) {
    return this.data[key] || null;
  },
  setItem(key, value) {
    this.data[key] = value;
  },
  removeItem(key) {
    delete this.data[key];
  },
  clear() {
    this.data = {};
  },
  // Storage shape helpers
  get length() {
    return Object.keys(this.data).length;
  },
  key(i) {
    return Object.keys(this.data)[i] || null;
  },
};

global.sessionStorage = {
  data: {},
  getItem(key) {
    return this.data[key] || null;
  },
  setItem(key, value) {
    this.data[key] = value;
  },
  removeItem(key) {
    delete this.data[key];
  },
  clear() {
    this.data = {};
  },
  get length() {
    return Object.keys(this.data).length;
  },
  key(i) {
    return Object.keys(this.data)[i] || null;
  },
};

// Ensure fetch is available (some jsdom/Node combos lack it)
if (typeof global.fetch !== 'function') {
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: jest.fn(() =>
      Promise.resolve(
        /** @type {Response} */ ({
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: new Headers(),
          redirected: false,
          type: 'default',
          url: '',
          body: null,
          bodyUsed: false,
          clone: () => /** @type {Response} */ ({}),
          arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
          blob: () => Promise.resolve(new Blob()),
          formData: () => Promise.resolve(new FormData()),
          json: () => Promise.resolve({}),
          text: () => Promise.resolve(''),
        })
      )
    ),
  });
}

// Ensure structuredClone is available (Node < 17 / old jsdom)
if (typeof global.structuredClone !== 'function') {
  /**
   * @param {unknown} obj
   * @param {{ transfer?: unknown[] }} [options]
   * @returns {unknown}
   */
  global.structuredClone = (obj, _options) => {
    // Handle primitives and null
    if (obj === null || typeof obj !== 'object') return obj;

    // Handle Date
    if (obj instanceof Date) return new Date(obj.getTime());

    // Handle RegExp
    if (obj instanceof RegExp) return new RegExp(obj.source, obj.flags);

    // Handle Map
    if (obj instanceof Map) {
      const clone = new Map();
      for (const [k, v] of obj) clone.set(global.structuredClone(k), global.structuredClone(v));
      return clone;
    }

    // Handle Set
    if (obj instanceof Set) {
      const clone = new Set();
      for (const v of obj) clone.add(global.structuredClone(v));
      return clone;
    }

    // Handle ArrayBuffer
    if (obj instanceof ArrayBuffer) {
      const clone = obj.slice(0);
      return clone;
    }

    // Handle TypedArrays
    if (ArrayBuffer.isView(obj) && !(obj instanceof DataView)) {
      const clone = new /** @type {typeof obj.constructor} */ (obj.constructor)(
        global.structuredClone(obj.buffer)
      );
      return clone;
    }

    // Handle DataView
    if (obj instanceof DataView) {
      const clone = new DataView(
        global.structuredClone(obj.buffer),
        obj.byteOffset,
        obj.byteLength
      );
      return clone;
    }

    // Handle plain objects and arrays
    if (Array.isArray(obj)) return obj.map(v => global.structuredClone(v));

    /** @type {Record<string, unknown>} */
    const clone = {};
    for (const key of Object.keys(obj)) {
      clone[key] = global.structuredClone(/** @type {Record<string, unknown>} */ (obj)[key]);
    }
    return clone;
  };
}

// Polyfill performance.mark/getEntriesByType/clearMarks for jsdom
if (typeof global.performance.mark !== 'function') {
  /** @type {PerformanceMark[]} */
  const _marks = [];
  global.performance.mark = /** @param {string} name */ name => {
    /** @type {PerformanceMark} */
    const entry = /** @type {PerformanceMark} */ ({
      name,
      entryType: 'mark',
      startTime: Date.now(),
      duration: 0,
      detail: null,
      toJSON: () => ({}),
    });
    _marks.push(entry);
    return entry;
  };
  global.performance.getEntriesByType =
    /** @param {string} type @returns {PerformanceEntryList} */ type =>
      type === 'mark' ? [..._marks] : [];
  global.performance.clearMarks = () => {
    _marks.length = 0;
  };
}

// Polyfill URL.createObjectURL and URL.revokeObjectURL for jsdom
if (typeof URL !== 'undefined') {
  if (typeof URL.createObjectURL !== 'function') {
    URL.createObjectURL = jest.fn(() => `blob:mock-${Math.random().toString(36).slice(2)}`);
  }
  if (typeof URL.revokeObjectURL !== 'function') {
    URL.revokeObjectURL = jest.fn();
  }
}
// expose GM_xmlhttpRequest on both global and window to match how code references it
const gmMock = jest.fn();
Object.defineProperty(globalThis, 'GM_xmlhttpRequest', {
  configurable: true,
  writable: true,
  value: gmMock,
});
Object.defineProperty(window, 'GM_xmlhttpRequest', {
  configurable: true,
  writable: true,
  value: gmMock,
});
Object.defineProperty(globalThis, 'unsafeWindow', {
  configurable: true,
  writable: true,
  value: window,
});

// Polyfill AbortController for jsdom / older Node if missing.
if (typeof globalThis.AbortController === 'undefined') {
  class AbortSignalPolyfill {
    constructor() {
      this.aborted = false;
      /** @type {Set<Function>} */
      this._listeners = new Set();
    }
    addEventListener(type, listener) {
      if (type === 'abort') this._listeners.add(listener);
    }
    removeEventListener(type, listener) {
      if (type === 'abort') this._listeners.delete(listener);
    }
    dispatchEvent() {
      // no-op polyfill
    }
  }
  globalThis.AbortController = class AbortControllerPolyfill {
    constructor() {
      this.signal = new AbortSignalPolyfill();
    }
    abort() {
      if (this.signal.aborted) return;
      this.signal.aborted = true;
      this.signal._listeners.forEach(listener => {
        try {
          listener();
        } catch (_e) {
          /* ignore */
        }
      });
    }
  };
}

// Install the real CleanupManager in every jsdom test file. Source modules now
// register listeners/observers/timers through it via optional chaining; without
// it those calls are silent no-ops and listeners never attach.
// cleanup-manager.test.js deletes the key in its own beforeEach and re-requires
// the module, so per-suite behavior is unaffected.
require('../src/cleanup-manager.js');

// Test-realm mirror of the src/utils.js navigation dispatcher. Runtime modules
// react to the single 'yp-navigate' event, but a suite that stubs YouTubeUtils
// never loads that dispatcher, so the events a test dispatches are translated
// here: the raw YouTube lifecycle names (only while the real dispatcher is
// absent) and the 'yp-history-navigate' compatibility event.

/** Subscriptions created by {@link globalThis.ytpOnNavigate}. */
const directNavSubscribers = new Set();

/** Hotkey contexts created by {@link globalThis.ytpMakeHotkeyContext}. */
const testHotkeyContexts = new Set();

/**
 * Minimal stand-in for the hotkey dispatcher in feature-registry.js, for
 * context doubles in suites that never load that module: one capture-phase
 * keydown listener, `key` plus exact modifiers, text fields skipped. Disposed
 * between tests so a module instance from an earlier test cannot react.
 * @returns {{ hotkey: (combo: unknown, fn: (event: KeyboardEvent) => void, opts?: unknown) => () => void, dispose: () => void }}
 */
globalThis.ytpMakeHotkeyContext = () => {
  const entries = new Map();
  let seq = 0;
  /** @type {EventListener | null} */
  let listener = null;
  const onKeydown = /** @type {EventListener} */ (
    event => {
      const e = /** @type {KeyboardEvent} */ (event);
      if (typeof e.key !== 'string') return;
      const keyUpper = e.key.toUpperCase();
      const target = e.target instanceof Element ? e.target : null;
      const focused = typeof document !== 'undefined' ? document.activeElement : null;
      const editable = Boolean(
        target?.closest?.(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ytd-searchbox, ytd-commentbox'
        ) ||
          /** @type {Element | null} */ (focused)?.closest?.(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ytd-searchbox, ytd-commentbox'
          )
      );
      for (const entry of entries.values()) {
        const combo = entry.resolve();
        if (!combo) continue;
        const keys = Array.isArray(combo.key) ? combo.key : [combo.key];
        if (!keys.some(k => String(k).toUpperCase() === keyUpper)) continue;
        if (
          Boolean(e.ctrlKey) !== Boolean(combo.ctrlKey) ||
          Boolean(e.altKey) !== Boolean(combo.altKey) ||
          Boolean(e.shiftKey) !== Boolean(combo.shiftKey) ||
          Boolean(e.metaKey) !== Boolean(combo.metaKey)
        ) {
          continue;
        }
        if (editable) continue;
        e.preventDefault();
        entry.fn(e);
      }
    }
  );
  const context = {
    hotkey: (combo, fn) => {
      if (typeof fn !== 'function') return () => undefined;
      const id = `test-hotkey-${++seq}`;
      entries.set(id, {
        resolve: typeof combo === 'function' ? combo : () => combo,
        fn: /** @type {(event: KeyboardEvent) => void} */ (fn),
      });
      if (!listener) {
        listener = onKeydown;
        document.addEventListener('keydown', listener, true);
      }
      return () => {
        entries.delete(id);
      };
    },
    dispose: () => {
      entries.clear();
      if (listener) {
        document.removeEventListener('keydown', listener, true);
        listener = null;
      }
    },
  };
  testHotkeyContexts.add(context);
  return context;
};

/**
 * Phase-filtered subscription to the single navigation event, mirroring
 * `FeatureScope.onNavigate` for feature-context doubles and utils stubs.
 * Listeners are dropped between tests so a module instance from an earlier
 * test cannot react to a later one.
 * @param {(detail: object | undefined) => void} fn
 * @param {{ phase?: 'start' | 'finish' | 'all' }} [opts]
 * @returns {() => void}
 */
globalThis.ytpOnNavigate = (fn, opts) => {
  const phase = opts?.phase || 'finish';
  const handler = event => {
    if (phase === 'all' || event?.detail?.phase === phase) fn(event?.detail);
  };
  directNavSubscribers.add(handler);
  window.addEventListener('yp-navigate', handler);
  return () => {
    directNavSubscribers.delete(handler);
    window.removeEventListener('yp-navigate', handler);
  };
};

/**
 * Same contract, but registered through a context double's own `listen` so its
 * teardown bookkeeping releases the subscription like any other listener.
 * @param {(target: EventTarget, type: string, handler: EventListener, opts?: object) => unknown} listen
 * @param {(detail: object | undefined) => void} fn
 * @param {{ phase?: 'start' | 'finish' | 'all' }} [opts]
 * @returns {unknown}
 */
globalThis.ytpCtxOnNavigate = (listen, fn, opts) => {
  const phase = opts?.phase || 'finish';
  return listen(
    window,
    'yp-navigate',
    event => {
      if (phase === 'all' || event?.detail?.phase === phase) fn(event?.detail);
    },
    { passive: true }
  );
};

// Source modules build their logS from this window factory. It resolves the
// sink per call so a test that swaps window.YouTubeUtils for a stub still
// receives the suppressed error.
if (typeof window.YouTubePlusMakeLogS !== 'function') {
  window.YouTubePlusMakeLogS = moduleName => {
    const defaultLabel = moduleName || 'Utils';
    return (error, label) => {
      window.YouTubeUtils?.logSuppressed?.(error, label || defaultLabel);
    };
  };
}

// Test-realm stand-in for src/migrations.js. The real module publishes its
// registry on window.YouTubeUtils, but a suite that swaps YouTubeUtils for a
// trimmed double drops it; those suites add `migrations: global.ytpMigrations`
// to that double. The key names come from the real inventory, so the double
// cannot drift from src.
const legacyKeyTable = (() => {
  try {
    return require('../scripts/check-legacy-keys').loadLegacyKeys();
  } catch {
    return [];
  }
})();

const legacyKeyPatterns = Object.freeze(
  Object.fromEntries(legacyKeyTable.map(key => [key.name, key.pattern]))
);

global.ytpMigrations = Object.freeze({
  LEGACY_KEYS: legacyKeyPatterns,
  MARKER_KEY: 'ytp_migrations_v1',
  REGISTRY: Object.freeze([]),
  /**
   * @param {string} name
   * @param {string | number} [id]
   * @returns {string | null}
   */
  keyOf: (name, id) => {
    const pattern = legacyKeyPatterns[name];
    if (typeof pattern !== 'string') return null;
    return pattern.includes('{id}')
      ? pattern.replace('{id}', id == null ? '' : String(id))
      : pattern;
  },
  runPending: () => false,
  appliedIds: () => [],
});

// Mock console methods for cleaner test output
global.console = {
  ...console,
  log: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
};

// Helper function to mock window.location in jsdom
// Uses Object.defineProperty for strict-safe behavior

/**
 * @typedef {{ href?: string; hostname?: string; pathname?: string; search?: string; hash?: string; origin?: string; protocol?: string; host?: string; port?: string; [key: string]: unknown }} LocationConfig
 */

/** @param {LocationConfig} locationConfig */
const mockLocationFn = locationConfig => {
  const href = locationConfig.href || 'https://www.youtube.com/';
  let parsedUrl;
  try {
    parsedUrl = new URL(href);
  } catch {
    parsedUrl = new URL('https://www.youtube.com/');
  }

  /** @type {Record<string, unknown>} */
  const locationObj = {
    href: locationConfig.href || parsedUrl.href,
    hostname: locationConfig.hostname || parsedUrl.hostname,
    pathname: locationConfig.pathname || parsedUrl.pathname,
    search: locationConfig.search !== undefined ? locationConfig.search : parsedUrl.search,
    hash: locationConfig.hash !== undefined ? locationConfig.hash : parsedUrl.hash,
    origin: locationConfig.origin || parsedUrl.origin,
    protocol: locationConfig.protocol || parsedUrl.protocol,
    host: locationConfig.host || locationConfig.hostname || parsedUrl.host,
    port: locationConfig.port !== undefined ? locationConfig.port : parsedUrl.port,
    assign: jest.fn(),
    replace: jest.fn(),
    reload: jest.fn(),
    toString: () => locationConfig.href || parsedUrl.href,
  };

  // Apply any additional custom properties from locationConfig
  for (const key of Object.keys(locationConfig)) {
    if (locationConfig[key] !== undefined) {
      locationObj[key] = locationConfig[key];
    }
  }

  const locationDescriptor = Object.getOwnPropertyDescriptor(window, 'location');

  // Prefer redefining when configurable; newer jsdom can expose non-configurable location.
  if (locationDescriptor?.configurable) {
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: locationObj,
    });
    return;
  }

  // Fallback for non-configurable location: drive URL via History API.
  try {
    window.history.replaceState({}, '', String(locationObj.href || 'https://www.youtube.com/'));
  } catch {
    // ignore; some tests may run without history support
  }

  // Patch location methods where possible so tests can assert calls.
  const setLocationMethod = (/** @type {string} */ name, /** @type {any} */ value) => {
    try {
      Object.defineProperty(window.location, name, {
        configurable: true,
        writable: true,
        value,
      });
    } catch {
      // ignore; read-only properties are acceptable fallback
    }
  };

  setLocationMethod('assign', locationObj.assign);
  setLocationMethod('replace', locationObj.replace);
  setLocationMethod('reload', locationObj.reload);
  setLocationMethod('toString', locationObj.toString);
};

// Expose mockLocation on globalThis via defineProperty to avoid implicit-any global index
Object.defineProperty(globalThis, 'mockLocation', {
  configurable: true,
  writable: true,
  value: mockLocationFn,
});

// Reset mocks before each test
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  jest.clearAllMocks();

  // Voting.js routes community traffic through
  // GM_xmlhttpRequest when the manager provides it. Tests emulate the manager
  // by delegating GM requests to the (per-test mocked) global fetch, so
  // existing fetch mocks keep driving every suite. Tests that need a raw GM
  // mock (e.g. the secure-transport spy suite) override this in place.
  const gmTransport = /** @type {any} */ (globalThis).GM_xmlhttpRequest;
  if (typeof gmTransport?.mockImplementation === 'function') {
    gmTransport.mockImplementation(options => {
      const { method = 'GET', url, headers = {}, data, onload, onerror, onabort, signal } = options;
      let settled = false;
      globalThis
        .fetch(url, { method, headers, body: data, signal })
        .then(async res => {
          if (settled) return;
          settled = true;
          let text = '';
          try {
            if (typeof res.json === 'function') text = JSON.stringify(await res.json());
            else if (typeof res.text === 'function') text = await res.text();
          } catch (_e) {
            text = '';
          }
          onload?.({ status: res.status ?? 200, response: text, responseText: text });
        })
        .catch(() => {
          if (settled) return;
          settled = true;
          (
            onerror ||
            onabort ||
            (() => {
              /* noop */
            })
          )?.();
        });
      return { abort: () => onabort?.() };
    });
  }

  // Minimal SettingsStore raw-IO shim so utils.storage (which now delegates to
  // the store boundary) behaves like plain localStorage when a test has not
  // installed the real store. Re-installed per test because the afterEach
  // cleanup below wipes every window.YouTubePlus* key.
  if (!window.YouTubePlusSettingsStore) {
    window.YouTubePlusSettingsStore = {
      readRaw: key => localStorage.getItem(key),
      writeRaw: (key, value) => {
        localStorage.setItem(key, value);
        return true;
      },
      // Standalone-key IO (outside the blob), same localStorage fallback the
      // real store uses when GM storage is unavailable.
      readGmKey: key => localStorage.getItem(key),
      writeGmKey: (key, value) => {
        localStorage.setItem(key, value);
        return true;
      },
      readGmValue: key => {
        const raw = localStorage.getItem(key);
        if (raw === null) return null;
        try {
          return JSON.parse(raw);
        } catch (_e) {
          return null;
        }
      },
      writeGmValue: (key, value) => {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      },
      capMapByUpdatedAt: (map, max) => {
        if (map.size <= max) return;
        const oldest = [...map.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
        for (const [id] of oldest.slice(0, map.size - max)) map.delete(id);
      },
      removeRaw: key => {
        localStorage.removeItem(key);
      },
      clearRaw: prefixes => {
        let removed = 0;
        const ls = window.localStorage;
        for (let i = 0; i < ls.length; i++) {
          const key = ls.key(i);
          if (key && prefixes.some(p => key.startsWith(p))) removed += 1;
        }
        for (const key of [...Array(ls.length)].map((_, i) => ls.key(i))) {
          if (key && prefixes.some(p => key.startsWith(p))) {
            ls.removeItem(key);
          }
        }
        return removed;
      },
    };
  }

  // Don't reset location here - let individual tests control it
});

// Isolate tests under --randomize: clear module cache and all YouTubePlus* /
// legacy facade keys so a leak in one suite cannot seed state in another.
// Mirrors the cleanup the audit (PR1) recommends; runs after every test.
afterEach(() => {
  jest.resetModules();

  // Drop navigation subscriptions a previous test's stubbed utils or context
  // installed, so the next test's module instances are the only listeners.
  for (const handler of directNavSubscribers) window.removeEventListener('yp-navigate', handler);
  directNavSubscribers.clear();
  for (const context of testHotkeyContexts) context.dispose();
  testHotkeyContexts.clear();

  // Drop every canonical facade (window.YouTubePlus<Feature>) and the legacy
  // aliases (YouTubeUtils, YouTubeStats, YouTubeMusic, YouTubeSafeDOM, …) so
  // the next suite starts from a clean window.
  // Object.keys() misses non-enumerable defineProperty assignments, so scan
  // a known allowlist plus any enumerable YouTubePlus* / youtubePlus* keys.
  const knownLegacyKeys = [
    'YouTubeUtils',
    'YouTubeSafeDOM',
    'YouTubeTrustedTypes',
    'YouTubeStats',
    'YouTubeMusic',
    'youtubeMusic',
    'youtubePlusEndscreen',
    '__ytpBasicInitDone__',
    '__ytp_history_wrapped',
  ];
  const enumerableKeys = Object.keys(window).filter(
    k => k.startsWith('YouTubePlus') || k.startsWith('youtubePlus') || knownLegacyKeys.includes(k)
  );
  // Non-enumerable legacy keys set via Object.defineProperty still need
  // explicit deletion; Object.keys() won't list them.
  const nonEnumerableKeys = knownLegacyKeys.filter(k => k in window && !enumerableKeys.includes(k));
  // NEVER delete the settings-store pair: facade-contract restores canonical+alias
  // from beforeAll capture and relies on identity (alias === canonical). The shim
  // installed by beforeEach when canonical is missing would otherwise replace the
  // real store between afterEach and the next beforeEach.
  // Same for the cleanup-manager pair: required once at the top of this file,
  // migrated src code registers every listener through it via optional chaining,
  // so wiping it silently no-ops all listener registration.
  const settingsStoreKeys = [
    'YouTubePlusSettingsStore',
    'youtubePlusSettingsStore',
    'YouTubePlusCleanupManager',
    'youtubePlusCleanupManager',
    'YouTubePlusMakeLogS',
  ];
  const keysToDelete = [...enumerableKeys, ...nonEnumerableKeys].filter(
    k => !settingsStoreKeys.includes(k)
  );
  for (const k of keysToDelete) {
    try {
      delete window[k];
    } catch {
      // Some jsdom props are non-configurable; force via defineProperty.
      Object.defineProperty(window, k, {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
  }

  // Reset DOM so injected styles/nodes from one suite don't bleed into next.
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});
