/**
 * @jest-environment jsdom
 *
 * Motion-driven effects in src/enhanced.js: the card spotlight, the hover
 * preview zoom, the immersive-search dim and the chat scrollbar. The real
 * module and the real motion engine run; Web Animations are stubbed the way
 * test/motion.test.js does (jsdom has no WAAPI). Assertions are about what the
 * page ends up with — layers, classes, finished animations — never about how
 * many times `animate` was called.
 */

const mockLocation = globalThis.mockLocation;

/** Live stand-ins for `Animation` objects, one per `element.animate` call. */
let animations = [];
/** Detachers for the facades the current module instance registered. */
let detachFns = [];
let env = null;

/**
 * A controllable animation: `finished` settles when the test resolves or
 * cancels it, so code that chains `.finished.then(...)` runs in test order.
 * @param {Element} target
 */
function makeAnimation(target) {
  /** @type {(value?: unknown) => void} */
  let resolve;
  /** @type {(reason?: unknown) => void} */
  let reject;
  const finished = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // The engine cancels animations nobody awaits; keep that from surfacing as an
  // unhandled rejection while still rejecting for the callers that listen.
  finished.catch(() => undefined);
  const animation = {
    target,
    done: false,
    cancelled: false,
    finished,
    cancel() {
      animation.cancelled = true;
      reject?.(new Error('cancelled'));
    },
    resolve() {
      animation.done = true;
      resolve?.();
    },
  };
  return animation;
}

/** Animations that are running or held right now. */
const running = () => animations.filter(a => !a.done && !a.cancelled);

/** Finish every animation and let the chained handlers run. */
async function finishAll() {
  for (const animation of running()) animation.resolve();
  await flush();
}

/** Lets the microtask queue drain. */
async function flush() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

/** @param {{ storeSettings?: unknown }} [opts] */
function installDeps(opts = {}) {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  document.documentElement.style.cssText = '';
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
  delete window.YouTubePlusMotion;

  mockLocation({
    hostname: 'www.youtube.com',
    pathname: '/watch',
    search: '?v=vid123',
    href: 'https://www.youtube.com/watch?v=vid123',
  });
  Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });

  animations = [];
  Element.prototype.animate = function () {
    const animation = makeAnimation(this);
    animations.push(animation);
    return animation;
  };
  Element.prototype.getAnimations = function () {
    return animations.filter(a => a.target === this && !a.done && !a.cancelled);
  };
  Object.defineProperty(document, 'getAnimations', {
    configurable: true,
    value: () => running(),
  });
  // Live motion: the tokens are non-zero and `animate` exists.
  document.documentElement.style.setProperty('--yp-dur-3', '220ms');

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
    requestFrame: jest.fn(cb => {
      cb();
      return 1;
    }),
  };

  const ctx = {
    active: true,
    style: jest.fn(),
    delegate: jest.fn((target, type, selector, handler, options) => {
      const capture = Boolean(options?.capture);
      target.addEventListener(
        type,
        event => {
          const hit = event.target?.closest?.(selector);
          if (hit) handler(event);
        },
        capture
      );
    }),
    listen: jest.fn((target, type, handler, options) => {
      target?.addEventListener?.(type, handler, options);
      detachFns.push(() => target?.removeEventListener?.(type, handler, options));
    }),
    timeout: jest.fn(fn => {
      fn();
      return 1;
    }),
    onDispose: jest.fn(),
    onNavigate: jest.fn(),
    dispose: jest.fn(),
  };

  const navigations = [];
  env = { cleanupManager, ctx, navigations };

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
      debounce: jest.fn(fn => Object.assign(jest.fn(fn), { cancel: jest.fn() })),
      storage: {
        get: jest.fn(() => null),
        getItem: jest.fn(() => null),
        setItem: jest.fn(),
        removeItem: jest.fn(),
      },
      StyleManager: { styles: new Map(), add: jest.fn(), remove: jest.fn(), clear: jest.fn() },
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
      onNavigate: jest.fn((cb, _opts) => {
        navigations.push(cb);
      }),
      cleanupManager,
    },
  });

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
      getStyle: jest.fn(key => `.gen-${key}{}`),
    },
  });

  Object.defineProperty(window, 'YouTubePlusMutationCoordinator', {
    configurable: true,
    writable: true,
    value: {
      subscribeRoot: jest.fn(id => id),
      unsubscribe: jest.fn(),
      watchTarget: jest.fn(id => id),
      unwatch: jest.fn(),
    },
  });

  Object.defineProperty(window, 'YouTubePlusMain', {
    configurable: true,
    writable: true,
    value: { expandLiveChat: jest.fn(), preloadComments: jest.fn() },
  });

  Object.defineProperty(window, 'YouTubePlusSettingsStore', {
    configurable: true,
    writable: true,
    value: {
      load: jest.fn(() =>
        typeof opts.storeSettings === 'function' ? opts.storeSettings() : opts.storeSettings
      ),
      readGmValue: jest.fn(() => null),
      writeGmValue: jest.fn(),
    },
  });
}

/** Load the real engine, then the module under test. */
function loadEnhanced() {
  require('../src/styles.js');
  require('../src/enhanced.js');
  // `onDomReady` runs `scheduleInit`, which defers `init` to a zero timeout.
  jest.advanceTimersByTime(0);
}

/** @param {{ [key: string]: unknown }} detail */
function emitSettings(detail) {
  window.dispatchEvent(new CustomEvent('youtube-plus-settings-updated', { detail }));
}

/** Settings that turn on the hover preview and the card hover. */
const HOVER_STYLES = {
  enableStyles: true,
  styles: { thumbnailHover: true, immersiveSearch: true },
};

/** @param {Element} target @param {string} type */
function pointer(target, type, options = {}) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    screenX: options.x ?? 10,
    screenY: options.y ?? 10,
  });
  Object.defineProperty(event, 'pointerType', { value: options.pointerType ?? 'mouse' });
  target.dispatchEvent(event);
}

/** A card with a thumbnail whose image reports a loaded source. */
function buildCard(parent = document.body) {
  const card = document.createElement('ytd-video-renderer');
  const thumb = document.createElement('ytd-thumbnail');
  const img = document.createElement('img');
  Object.defineProperty(img, 'currentSrc', {
    configurable: true,
    value: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
  });
  thumb.appendChild(img);
  card.appendChild(thumb);
  parent.appendChild(card);
  return { card, thumb, img };
}

/** A shelf row, the only place where cards light up. */
function buildShelfRow(parent = document.body) {
  const shelf = document.createElement('ytd-rich-shelf-renderer');
  const row = document.createElement('div');
  shelf.appendChild(row);
  parent.appendChild(shelf);
  return row;
}

describe('card spotlight', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetModules();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    detachFns.forEach(fn => {
      fn();
    });
    detachFns = [];
    delete Element.prototype.animate;
    delete Element.prototype.getAnimations;
  });

  test('hover lights the card, adds the three layers and removing the pointer takes them away', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const browse = document.createElement('ytd-browse');
    document.body.appendChild(browse);
    const { card, thumb, img } = buildCard(buildShelfRow(browse));
    loadEnhanced();
    await flush();

    pointer(img, 'pointerover');

    expect(card.classList.contains('yp-card-lit')).toBe(true);
    const glow = card.querySelector('.yp-card-glow');
    expect(glow).not.toBeNull();
    expect(card.firstElementChild).toBe(glow);
    expect(glow.getAttribute('src')).toBe(img.currentSrc);
    expect(thumb.querySelector('.yp-card-sweep')).not.toBeNull();
    const dim = browse.querySelector('.yp-card-dim');
    expect(dim).not.toBeNull();
    expect(browse.firstElementChild).toBe(dim);

    // The same pointer position over the same card is YouTube re-firing the
    // event while the preview loads: nothing is torn down and nothing doubles.
    pointer(img, 'pointerover');
    expect(card.querySelectorAll('.yp-card-glow')).toHaveLength(1);
    expect(card.classList.contains('yp-card-lit')).toBe(true);

    // The pointer rests and the page scrolls: same coordinates, no card under it.
    pointer(browse, 'pointerover');
    expect(card.classList.contains('yp-card-lit')).toBe(false);
    expect(card.querySelector('.yp-card-sweep')).toBeNull();
    expect(card.querySelector('.yp-card-glow')).toBeTruthy();

    await finishAll();

    expect(browse.querySelector('.yp-card-dim')).toBeNull();
    expect(document.querySelector('.yp-card-glow')).toBeNull();
    expect(document.getAnimations()).toHaveLength(0);
  });

  test('moving to another card releases the first one and reuses one glow layer', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const browse = document.createElement('ytd-browse');
    document.body.appendChild(browse);
    const row = buildShelfRow(browse);
    const first = buildCard(row);
    const second = buildCard(row);
    loadEnhanced();
    await flush();

    pointer(first.img, 'pointerover', { x: 1, y: 1 });
    expect(first.card.classList.contains('yp-card-lit')).toBe(true);

    pointer(second.img, 'pointerover', { x: 2, y: 2 });
    expect(first.card.classList.contains('yp-card-lit')).toBe(false);
    expect(second.card.classList.contains('yp-card-lit')).toBe(true);
    expect(document.querySelectorAll('.yp-card-glow')).toHaveLength(1);
    expect(document.querySelectorAll('.yp-card-dim')).toHaveLength(1);

    pointer(document.documentElement, 'pointerleave');
    expect(second.card.classList.contains('yp-card-lit')).toBe(false);
    await finishAll();
    expect(document.querySelectorAll('.yp-card-glow')).toHaveLength(0);
    expect(document.querySelectorAll('.yp-card-dim')).toHaveLength(0);
  });

  test('only shelf rows light up, and the row is marked with the card', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const loose = buildCard(document.body);
    const row = buildShelfRow();
    const shelved = buildCard(row);
    loadEnhanced();
    await flush();

    pointer(loose.img, 'pointerover', { x: 3, y: 3 });
    expect(loose.card.classList.contains('yp-card-lit')).toBe(false);
    expect(document.querySelector('.yp-card-glow')).toBeNull();

    pointer(shelved.img, 'pointerover', { x: 4, y: 4 });
    expect(shelved.card.classList.contains('yp-card-lit')).toBe(true);
    expect(row.classList.contains('yp-card-lit-row')).toBe(true);

    pointer(document.documentElement, 'pointerleave');
    expect(shelved.card.classList.contains('yp-card-lit')).toBe(false);
    expect(row.classList.contains('yp-card-lit-row')).toBe(false);

    await finishAll();
    expect(document.querySelector('.yp-card-dim')).toBeNull();
  });

  test('with the hover preview off no card lights up, in a shelf or outside it', async () => {
    installDeps({ storeSettings: { enableStyles: true, styles: { thumbnailHover: false } } });
    const loose = buildCard(document.body);
    const shelved = buildCard(buildShelfRow());
    loadEnhanced();
    await flush();

    pointer(loose.img, 'pointerover', { x: 1, y: 1 });
    pointer(shelved.img, 'pointerover', { x: 2, y: 2 });

    expect(document.querySelector('.yp-card-lit, .yp-card-glow, .yp-card-dim')).toBeNull();
  });

  test('a touch pointer never lights a card', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const { card, img } = buildCard(buildShelfRow());
    loadEnhanced();
    await flush();

    pointer(img, 'pointerover', { pointerType: 'touch' });
    expect(card.classList.contains('yp-card-lit')).toBe(false);
    expect(document.querySelector('.yp-card-glow')).toBeNull();
  });
});

describe('preview zoom', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetModules();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    detachFns.forEach(fn => {
      fn();
    });
    detachFns = [];
    delete Element.prototype.animate;
    delete Element.prototype.getAnimations;
  });

  /** A preview box jsdom reports as laid out (`offset*` and `offsetParent`). */
  function buildPreview() {
    const page = document.createElement('div');
    page.id = 'page-manager';
    document.body.appendChild(page);
    const masthead = document.createElement('div');
    masthead.id = 'masthead-container';
    document.body.appendChild(masthead);
    const host = document.createElement('div');
    const box = document.createElement('div');
    box.id = 'video-preview-container';
    box.innerHTML = '<div id="inline-preview-player"></div>';
    host.appendChild(box);
    document.body.appendChild(host);
    box.style.setProperty('--yp-preview-zoom', '1.25');
    Object.defineProperty(box, 'offsetParent', { configurable: true, value: host });
    Object.defineProperty(box, 'offsetLeft', { configurable: true, value: 40 });
    Object.defineProperty(box, 'offsetTop', { configurable: true, value: 60 });
    Object.defineProperty(box, 'offsetWidth', { configurable: true, value: 320 });
    Object.defineProperty(box, 'offsetHeight', { configurable: true, value: 180 });
    box.getBoundingClientRect = () => ({
      top: 60,
      left: 40,
      right: 360,
      bottom: 240,
      width: 320,
      height: 180,
      x: 40,
      y: 60,
    });
    host.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: 1280,
      bottom: 720,
      width: 1280,
      height: 720,
      x: 0,
      y: 0,
    });
    return { page, box, host };
  }

  test('hovering a preview box zooms it and dims the page, leaving the boxes in place', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const { page, box } = buildPreview();
    loadEnhanced();
    await flush();

    pointer(box.querySelector('#inline-preview-player'), 'pointerover');

    expect(box.classList.contains('yp-preview-zoomed')).toBe(true);
    expect(box.style.transformOrigin).not.toBe('');
    expect(page.querySelector('.yp-card-dim')).not.toBeNull();

    // A second hover on the same box keeps it as it is.
    pointer(box.querySelector('#inline-preview-player'), 'pointerover');
    expect(box.classList.contains('yp-preview-zoomed')).toBe(true);

    // Hovering away ends the zoom and takes the dim away once the fade finishes.
    pointer(document.body, 'pointerover');
    expect(box.classList.contains('yp-preview-zoomed')).toBe(false);
    await finishAll();
    expect(page.querySelector('.yp-card-dim')).toBeNull();
    expect(document.getAnimations()).toHaveLength(0);
  });

  test('a preview without a zoom factor, or without layout, is left alone', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const { page, box } = buildPreview();
    box.style.setProperty('--yp-preview-zoom', '1');
    loadEnhanced();
    await flush();

    pointer(box.querySelector('#inline-preview-player'), 'pointerover');
    expect(box.classList.contains('yp-preview-zoomed')).toBe(false);
    expect(page.querySelector('.yp-card-dim')).toBeNull();
    expect(box.style.transformOrigin).toBe('');

    box.style.setProperty('--yp-preview-zoom', '1.25');
    Object.defineProperty(box, 'offsetParent', { configurable: true, value: null });
    pointer(box.querySelector('#inline-preview-player'), 'pointerover');
    expect(box.classList.contains('yp-preview-zoomed')).toBe(false);
  });

  test('a lit card brings the dim before the preview, and the zoom keeps it', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const { page, box } = buildPreview();
    const browse = document.createElement('ytd-browse');
    const shelf = document.createElement('ytd-rich-shelf-renderer');
    const row = document.createElement('div');
    shelf.appendChild(row);
    browse.appendChild(shelf);
    document.body.appendChild(browse);
    const { card, img } = buildCard(row);
    loadEnhanced();
    await flush();

    pointer(img, 'pointerover', { x: 7, y: 7 });
    expect(card.classList.contains('yp-card-lit')).toBe(true);
    expect(browse.querySelector('.yp-card-dim')).not.toBeNull();

    pointer(box.querySelector('#inline-preview-player'), 'pointerover', { x: 8, y: 8 });
    expect(box.classList.contains('yp-preview-zoomed')).toBe(true);
    // The dim is already on the page under the lit card: the zoom keeps it where
    // it is instead of moving it above the page manager.
    expect(page.querySelectorAll('.yp-card-dim')).toHaveLength(0);
    expect(browse.querySelectorAll('.yp-card-dim')).toHaveLength(1);

    // The card cools down, the preview stays: the dim belongs to the preview now.
    pointer(document.documentElement, 'pointerleave');
    expect(card.classList.contains('yp-card-lit')).toBe(false);
    expect(browse.querySelector('.yp-card-dim')).not.toBeNull();

    // Moving to a second preview re-anchors the dim above the page manager.
    const second = document.createElement('div');
    second.id = 'video-preview-container';
    second.innerHTML = '<div id="inline-preview-player"></div>';
    box.parentElement.appendChild(second);
    second.style.setProperty('--yp-preview-zoom', '1.2');
    Object.defineProperty(second, 'offsetParent', { configurable: true, value: box.parentElement });
    second.getBoundingClientRect = () => ({
      top: 10,
      left: 10,
      right: 330,
      bottom: 190,
      width: 320,
      height: 180,
      x: 10,
      y: 10,
    });
    pointer(second.querySelector('#inline-preview-player'), 'pointerover', { x: 9, y: 9 });

    expect(box.classList.contains('yp-preview-zoomed')).toBe(false);
    expect(second.classList.contains('yp-preview-zoomed')).toBe(true);
    expect(page.querySelectorAll('.yp-card-dim')).toHaveLength(1);
    expect(browse.querySelectorAll('.yp-card-dim')).toHaveLength(0);
  });
});

describe('immersive search', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetModules();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    detachFns.forEach(fn => {
      fn();
    });
    detachFns = [];
    delete Element.prototype.animate;
    delete Element.prototype.getAnimations;
  });

  function buildSearch() {
    const center = document.createElement('div');
    center.id = 'center';
    const box = document.createElement('yt-searchbox');
    center.appendChild(box);
    document.body.appendChild(center);
    const masthead = document.createElement('div');
    masthead.id = 'masthead-container';
    document.body.appendChild(masthead);
    box.getBoundingClientRect = () => ({
      top: 100,
      left: 0,
      right: 400,
      bottom: 140,
      width: 400,
      height: 40,
      x: 0,
      y: 100,
    });
    masthead.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: 1280,
      bottom: 64,
      width: 1280,
      height: 64,
      x: 0,
      y: 0,
    });
    return { center, box };
  }

  test('focus opens the search dim and focus loss fades it out', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const { center, box } = buildSearch();
    loadEnhanced();
    await flush();

    box.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const dim = center.querySelector('.yp-search-dim');
    expect(dim).not.toBeNull();
    expect(center.firstElementChild).toBe(dim);

    box.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await finishAll();

    expect(center.querySelector('.yp-search-dim')).toBeNull();
    expect(document.getAnimations()).toHaveLength(0);
  });

  /** Report a navigation phase to the search box, the only subscriber to all of them. */
  const navigate = phase => {
    for (const [report, opts] of window.YouTubeUtils.onNavigate.mock.calls) {
      if (opts?.phase === 'all') report({ phase });
    }
  };

  test('after a search the box closes at once instead of waiting for the results', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const { box } = buildSearch();
    const input = document.createElement('input');
    box.append(input);
    loadEnhanced();
    await flush();

    input.focus();
    await flush();
    navigate('start');
    // YouTube drops the focus and takes it straight back.
    input.blur();
    input.focus();
    expect(document.activeElement).not.toBe(input);

    // The user can open the box again while the results are loading.
    input.focus();
    expect(document.activeElement).toBe(input);
  });

  test('a navigation with the box closed leaves the next focus alone', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const { box } = buildSearch();
    const input = document.createElement('input');
    box.append(input);
    loadEnhanced();
    await flush();

    navigate('start');
    input.focus();
    expect(document.activeElement).toBe(input);
  });

  test('a focus event outside the search box changes nothing', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    const { center } = buildSearch();
    loadEnhanced();
    await flush();

    document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(center.querySelector('.yp-search-dim')).toBeNull();
  });
});

describe('chat scrollbar and scheduled styles', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetModules();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    detachFns.forEach(fn => {
      fn();
    });
    detachFns = [];
    delete Element.prototype.animate;
    delete Element.prototype.getAnimations;
  });

  test('the chat iframe gets its own scrollbar rules exactly once', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    // The initial frame is in place before the module boots.
    const first = document.createElement('iframe');
    first.id = 'chatframe';
    document.body.appendChild(first);
    loadEnhanced();
    await flush();

    const doc = first.contentDocument;
    expect(doc.getElementById('yp-chat-scrollbar')).not.toBeNull();
    const scrollbarCss = window.YouTubePlusDesignSystem.getStyle('scrollbar');
    expect(scrollbarCss).toContain('::-webkit-scrollbar');
    expect(doc.getElementById('yp-chat-scrollbar').textContent).toBe(scrollbarCss);

    // A later frame of the same kind is styled by the delegated load listener.
    const second = document.createElement('iframe');
    second.id = 'chatframe';
    document.body.appendChild(second);
    second.dispatchEvent(new Event('load'));
    expect(second.contentDocument.getElementById('yp-chat-scrollbar')).not.toBeNull();

    // Styling twice keeps one element.
    second.dispatchEvent(new Event('load'));
    expect(second.contentDocument.querySelectorAll('#yp-chat-scrollbar')).toHaveLength(1);
  });

  test('a frame that is not the chat is left untouched', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    loadEnhanced();
    await flush();

    const player = document.createElement('iframe');
    document.body.appendChild(player);
    player.dispatchEvent(new Event('load'));
    expect(player.contentDocument.getElementById('yp-chat-scrollbar')).toBeNull();
  });

  test('the non-critical bundle is applied in the same turn, and removed with the styles', async () => {
    installDeps({ storeSettings: { enableStyles: true, styles: { thumbnailHover: true } } });
    loadEnhanced();
    await flush();
    window.YouTubeUtils.StyleManager.add.mockClear();

    emitSettings({ enableStyles: true, styles: { thumbnailHover: true } });
    const hoverCss = window.YouTubePlusDesignSystem.getStyle('thumbnail-hover');
    expect(hoverCss).not.toBe('');
    expect(window.YouTubeUtils.StyleManager.add).toHaveBeenCalledWith(
      'style-features-noncritical',
      expect.stringContaining(hoverCss)
    );

    emitSettings({ enableStyles: false });
    expect(window.YouTubeUtils.StyleManager.remove).toHaveBeenCalledWith(
      'style-features-noncritical'
    );
  });
});

describe('tab delegation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetModules();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    detachFns.forEach(fn => {
      fn();
    });
    detachFns = [];
    delete Element.prototype.animate;
    delete Element.prototype.getAnimations;
  });

  test('a tab switch re-attaches the scroll listener through the delegated click', async () => {
    installDeps({ storeSettings: { enableStyles: true } });
    document.body.innerHTML =
      '<div id="right-tabs"><button class="tab-btn" tyt-tab-content></button></div>';
    loadEnhanced();
    await flush();

    const btn = document.querySelector('.tab-btn');
    expect(() => btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))).not.toThrow();
    expect(env.ctx.delegate).toHaveBeenCalled();
  });
});

describe('miniplayer hover auto-pause', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetModules();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    detachFns.forEach(fn => {
      fn();
    });
    detachFns = [];
    delete Element.prototype.animate;
    delete Element.prototype.getAnimations;
  });

  function setHomeLocation() {
    mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/',
      search: '',
      href: 'https://www.youtube.com/',
    });
  }

  function buildMiniplayer(opts = {}) {
    const app = opts.appAttr ? document.createElement('ytd-app') : null;
    if (app && opts.appAttr) {
      app.setAttribute(opts.appAttr, '');
      document.body.appendChild(app);
    }
    const mini = document.createElement('ytd-miniplayer');
    if (opts.attr !== null) mini.setAttribute(opts.attr || 'active', '');
    if (opts.hidden) mini.setAttribute('hidden', '');
    if (opts.styleDisplay) mini.style.display = opts.styleDisplay;
    if (opts.styleVisibility) mini.style.visibility = opts.styleVisibility;
    const video = document.createElement('video');
    let paused = Boolean(opts.paused);
    let ended = Boolean(opts.ended);
    Object.defineProperty(video, 'paused', {
      configurable: true,
      get: () => paused,
    });
    Object.defineProperty(video, 'ended', {
      configurable: true,
      get: () => ended,
    });
    video.pause = jest.fn(() => {
      paused = true;
    });
    video.play = jest.fn(() => {
      paused = false;
      return opts.rejectPlay ? Promise.reject(new Error('blocked')) : Promise.resolve();
    });
    let player = null;
    if (opts.withPlayerApi) {
      player = document.createElement('div');
      player.id = 'movie_player';
      player.pauseVideo = jest.fn(() => {
        paused = true;
      });
      player.playVideo = jest.fn(() => {
        paused = false;
      });
      player.appendChild(video);
      mini.appendChild(player);
    } else {
      mini.appendChild(video);
    }
    (app || document.body).appendChild(mini);
    return {
      app,
      mini,
      player,
      video,
      setPaused: v => {
        paused = v;
      },
      setEnded: v => {
        ended = v;
      },
    };
  }

  function buildFeedCard(parent = document.body, tag = 'ytd-rich-item-renderer') {
    const card = document.createElement(tag);
    const model = document.createElement('yt-thumbnail-view-model');
    const anchor = document.createElement('a');
    anchor.id = 'thumbnail';
    anchor.href = '/watch?v=cardVideo12';
    const img = document.createElement('img');
    model.appendChild(anchor);
    model.appendChild(img);
    card.appendChild(model);
    parent.appendChild(card);
    return { card, model, anchor, img };
  }

  function buildLockupCard(parent = document.body) {
    const card = document.createElement('ytd-rich-item-renderer');
    const lockup = document.createElement('yt-lockup-view-model');
    const anchor = document.createElement('a');
    anchor.className = 'ytLockupViewModelContentImage';
    anchor.href = '/watch?v=lockup12345';
    const thumb = document.createElement('yt-thumbnail-view-model');
    const img = document.createElement('img');
    thumb.appendChild(img);
    anchor.appendChild(thumb);
    lockup.appendChild(anchor);
    card.appendChild(lockup);
    parent.appendChild(card);
    return { card, lockup, anchor, thumb, img };
  }

  function pointerAt(target, type, opts = {}) {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: opts.x ?? 40,
      clientY: opts.y ?? 50,
      screenX: opts.x ?? 40,
      screenY: opts.y ?? 50,
    });
    Object.defineProperty(event, 'pointerType', { value: opts.pointerType ?? 'mouse' });
    target.dispatchEvent(event);
  }

  test('pauses active miniplayer via player API after 350ms, runs two-phase chain wake + single retry, stays paused across preview/cards, and resumes after 180ms leave', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    env.cleanupManager.unregisterTimeout = jest.fn();
    env.cleanupManager.unregisterListener = jest.fn();
    setHomeLocation();
    const { player, video } = buildMiniplayer({ rejectPlay: true, withPlayerApi: true });
    const { card: card1, model: model1, anchor: anchor1 } = buildFeedCard();
    const { anchor: anchor2 } = buildFeedCard();
    const preview = document.createElement('div');
    preview.id = 'video-preview';
    const previewInner = document.createElement('div');
    previewInner.id = 'inline-preview-player';
    preview.appendChild(previewInner);
    document.body.appendChild(preview);

    const anchorEvents = [];
    for (const type of [
      'pointerout',
      'mouseout',
      'pointerleave',
      'mouseleave',
      'pointerover',
      'mouseover',
      'pointerenter',
      'mouseenter',
      'pointermove',
      'mousemove',
    ]) {
      anchor1.addEventListener(type, e => {
        if (e.target === anchor1) anchorEvents.push(type);
      });
    }
    const cardLeaveEnter = [];
    for (const type of ['pointerleave', 'mouseleave', 'pointerenter', 'mouseenter']) {
      card1.addEventListener(type, () => cardLeaveEnter.push(type));
    }
    const modelLeaveEnter = [];
    for (const type of ['pointerleave', 'mouseleave', 'pointerenter', 'mouseenter']) {
      model1.addEventListener(type, () => modelLeaveEnter.push(type));
    }

    let docPointerOverCount = 0;
    document.addEventListener('pointerover', () => {
      docPointerOverCount++;
    });

    loadEnhanced();
    await flush();

    // Hover card 1: before 350ms miniplayer keeps playing
    pointerAt(anchor1, 'pointerover', { x: 12, y: 15 });
    expect(docPointerOverCount).toBe(1);
    anchorEvents.length = 0;
    jest.advanceTimersByTime(340);
    expect(player.pauseVideo).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();

    // At 350ms it pauses miniplayer via player.pauseVideo() and dispatches leave phase across the chain
    jest.advanceTimersByTime(15);
    expect(player.pauseVideo).toHaveBeenCalledTimes(1);
    expect(video.pause).not.toHaveBeenCalled();
    expect(anchorEvents).toEqual(['pointerout', 'mouseout', 'pointerleave', 'mouseleave']);
    expect(modelLeaveEnter).toEqual(['pointerleave', 'mouseleave']);
    expect(cardLeaveEnter).toEqual(['pointerleave', 'mouseleave']);

    // At +80ms it dispatches enter phase across thumbnail -> model -> card chain
    jest.advanceTimersByTime(80);
    expect(anchorEvents).toEqual([
      'pointerout',
      'mouseout',
      'pointerleave',
      'mouseleave',
      'pointerover',
      'mouseover',
      'pointerenter',
      'mouseenter',
      'pointermove',
      'mousemove',
    ]);
    expect(modelLeaveEnter).toEqual(['pointerleave', 'mouseleave', 'pointerenter', 'mouseenter']);
    expect(cardLeaveEnter).toEqual(['pointerleave', 'mouseleave', 'pointerenter', 'mouseenter']);

    // At +220ms + +40ms, since #inline-preview-player is not visible (offsetParent === null), runs one retry
    jest.advanceTimersByTime(225);
    expect(anchorEvents.slice(-4)).toEqual([
      'pointerout',
      'mouseout',
      'pointerleave',
      'mouseleave',
    ]);
    jest.advanceTimersByTime(45);
    expect(anchorEvents.slice(-6)).toEqual([
      'pointerover',
      'mouseover',
      'pointerenter',
      'mouseenter',
      'pointermove',
      'mousemove',
    ]);
    // No extra automatic retries after the single fallback retry
    const countBeforeExtraWait = anchorEvents.length;
    jest.advanceTimersByTime(500);
    expect(anchorEvents.length).toBe(countBeforeExtraWait);

    // Moving onto YouTube's inline preview or directly to another card keeps miniplayer paused
    pointerAt(previewInner, 'pointerover', { x: 20, y: 20 });
    pointerAt(anchor2, 'pointerover', { x: 80, y: 20 });
    jest.advanceTimersByTime(300);
    expect(player.playVideo).not.toHaveBeenCalled();
    expect(video.play).not.toHaveBeenCalled();

    // Leaving cards + preview starts 180ms resume delay; re-hovering preview cancels resume
    pointerAt(document.body, 'pointerover', { x: 1, y: 1 });
    jest.advanceTimersByTime(100);
    pointerAt(previewInner, 'pointerover', { x: 22, y: 22 });
    jest.advanceTimersByTime(250);
    expect(player.playVideo).not.toHaveBeenCalled();

    // Leaving via documentElement pointerleave waits 180ms then resumes via player.playVideo()
    document.documentElement.dispatchEvent(new MouseEvent('pointerleave', { bubbles: false }));
    jest.advanceTimersByTime(175);
    expect(player.playVideo).not.toHaveBeenCalled();
    jest.advanceTimersByTime(10);
    expect(player.playVideo).toHaveBeenCalledTimes(1);
    expect(video.play).not.toHaveBeenCalled();
    await flush();
  });

  test('regular video shelves (Latest/Subscriptions), yt-lockup-view-model, visible fallback miniplayer, and same-card re-hover work cleanly while retry skips visible previews', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    setHomeLocation();
    // Miniplayer with no [active]/[enabled] attr, visible :not([hidden]), starts paused then begins playing
    const playingState = buildMiniplayer({ attr: null, paused: true });

    // Regular home/subscriptions shelf (without is-shorts) MUST auto-pause
    const regularShelf = document.createElement('ytd-rich-shelf-renderer');
    const lockup = buildLockupCard(regularShelf);
    document.body.appendChild(regularShelf);

    const preview = document.createElement('div');
    preview.id = 'video-preview';
    const previewInner = document.createElement('div');
    previewInner.id = 'inline-preview-player';
    Object.defineProperty(previewInner, 'offsetParent', {
      configurable: true,
      get: () => preview,
    });
    preview.appendChild(previewInner);
    document.body.appendChild(preview);

    const thumbEvents = [];
    const anchorEvents = [];
    const lockupEvents = [];
    for (const type of ['pointerenter', 'mouseenter']) {
      lockup.thumb.addEventListener(type, () => thumbEvents.push(type));
      lockup.anchor.addEventListener(type, () => anchorEvents.push(type));
      lockup.lockup.addEventListener(type, () => lockupEvents.push(type));
    }

    loadEnhanced();
    await flush();

    // Hover lockup BEFORE playback starts, then start playback and re-enter thumb on same card
    pointerAt(lockup.thumb, 'pointerover', { x: 14, y: 14 });
    jest.advanceTimersByTime(400);
    expect(playingState.video.pause).not.toHaveBeenCalled();

    playingState.setPaused(false);
    pointerAt(lockup.thumb, 'pointerover', { x: 16, y: 16 });
    jest.advanceTimersByTime(360);
    expect(playingState.video.pause).toHaveBeenCalledTimes(1);

    // Wait +80ms for enter across thumb -> anchor -> yt-lockup-view-model
    jest.advanceTimersByTime(80);
    expect(thumbEvents).toEqual(['pointerenter', 'mouseenter']);
    expect(anchorEvents).toEqual(['pointerenter', 'mouseenter']);
    expect(lockupEvents).toEqual(['pointerenter', 'mouseenter']);

    // Since #inline-preview-player IS visible (offsetParent !== null), fallback retry is skipped
    jest.advanceTimersByTime(350);
    expect(thumbEvents).toEqual(['pointerenter', 'mouseenter']);
  });

  test('leaving before 350ms cancels pause timer, hidden/display:none and already-paused miniplayers are never touched', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    env.cleanupManager.unregisterTimeout = jest.fn();
    setHomeLocation();
    const playing = buildMiniplayer({ attr: 'enabled' });
    const { anchor } = buildFeedCard();
    loadEnhanced();
    await flush();

    pointerAt(anchor, 'pointerover', { x: 10, y: 10 });
    jest.advanceTimersByTime(200);
    pointerAt(document.body, 'pointerover', { x: 200, y: 200 });
    jest.advanceTimersByTime(500);
    expect(playing.video.pause).not.toHaveBeenCalled();
    expect(playing.video.play).not.toHaveBeenCalled();

    // Remove active miniplayer and mount a hidden one -> never paused
    playing.mini.remove();
    const hiddenMini = buildMiniplayer({ attr: null, styleDisplay: 'none' });
    pointerAt(anchor, 'pointerover', { x: 15, y: 15 });
    jest.advanceTimersByTime(450);
    expect(hiddenMini.video.pause).not.toHaveBeenCalled();

    // A miniplayer the user paused is never auto-resumed. YouTube marks it on
    // ytd-app, with and without the trailing underscore.
    hiddenMini.mini.remove();
    for (const appAttr of ['miniplayer-is-active_', 'miniplayer-is-active']) {
      const pausedByUser = buildMiniplayer({ appAttr, attr: null, paused: true });
      pointerAt(anchor, 'pointerover', { x: 11, y: 11 });
      jest.advanceTimersByTime(450);
      pointerAt(document.body, 'pointerover', { x: 200, y: 200 });
      jest.advanceTimersByTime(250);
      expect(pausedByUser.video.pause).not.toHaveBeenCalled();
      expect(pausedByUser.video.play).not.toHaveBeenCalled();
      pausedByUser.mini.remove();
    }
  });

  test('ignores Shorts shelves/cards, touch pointers, miniplayer cards, and scroll-induced pointerover', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    setHomeLocation();
    const { mini, video } = buildMiniplayer();

    const shortsShelf = document.createElement('ytd-rich-shelf-renderer');
    shortsShelf.setAttribute('is-shorts', '');
    const shortsShelfCard = buildFeedCard(shortsShelf);
    document.body.appendChild(shortsShelf);

    const shortsCard = buildFeedCard();
    shortsCard.anchor.setAttribute('href', '/shorts/abcDEF12345');

    const innerCard = buildFeedCard(mini);
    const { anchor: normalAnchor } = buildFeedCard();

    loadEnhanced();
    await flush();

    pointerAt(shortsShelfCard.anchor, 'pointerover', { x: 10, y: 10 });
    pointerAt(shortsCard.anchor, 'pointerover', { x: 20, y: 20 });
    pointerAt(innerCard.anchor, 'pointerover', { x: 30, y: 30 });
    pointerAt(normalAnchor, 'pointerover', { x: 40, y: 40, pointerType: 'touch' });
    jest.advanceTimersByTime(500);
    expect(video.pause).not.toHaveBeenCalled();

    // Stationary scroll (same screen coords after hovering body) does not arm timer
    pointerAt(document.body, 'pointerover', { x: 55, y: 55 });
    pointerAt(normalAnchor, 'pointerover', { x: 55, y: 55 });
    jest.advanceTimersByTime(500);
    expect(video.pause).not.toHaveBeenCalled();
  });

  test('clicking a card or navigating to /watch drops paused state without resuming playback', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    // Exercise CleanupManager.timeout / clearTimeout branch too
    const timers = new Set();
    env.cleanupManager.timeout = jest.fn((fn, ms) => {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    });
    env.cleanupManager.clearTimeout = jest.fn(id => {
      timers.delete(id);
      clearTimeout(id);
    });
    env.cleanupManager.unregisterListener = jest.fn();

    setHomeLocation();
    const { video } = buildMiniplayer();
    const { anchor } = buildFeedCard();
    loadEnhanced();
    await flush();

    pointerAt(anchor, 'pointerover', { x: 14, y: 14 });
    jest.advanceTimersByTime(360);
    expect(video.pause).toHaveBeenCalledTimes(1);

    // Click on hovered card clears state without calling play()
    anchor.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    jest.advanceTimersByTime(300);
    expect(video.play).not.toHaveBeenCalled();

    // Repeat with navigation finish on /watch
    video.play();
    video.play.mockClear();
    video.pause.mockClear();
    pointerAt(anchor, 'pointerover', { x: 18, y: 18 });
    jest.advanceTimersByTime(360);
    expect(video.pause).toHaveBeenCalledTimes(1);

    mockLocation({
      pathname: '/watch',
      search: '?v=xyz',
      href: 'https://www.youtube.com/watch?v=xyz',
    });
    env.navigations.forEach(fn => {
      fn({ phase: 'finish' });
    });
    jest.advanceTimersByTime(300);
    expect(video.play).not.toHaveBeenCalled();
  });

  test('disabling styles.thumbnailHover unregisters listeners, clears pending timers, and resumes paused miniplayer', async () => {
    installDeps({ storeSettings: HOVER_STYLES });
    env.cleanupManager.unregisterTimeout = jest.fn();
    env.cleanupManager.unregisterListener = jest.fn();
    setHomeLocation();
    const { video } = buildMiniplayer();
    const { anchor } = buildFeedCard();
    loadEnhanced();
    await flush();

    pointerAt(anchor, 'pointerover', { x: 30, y: 30 });
    jest.advanceTimersByTime(360);
    expect(video.pause).toHaveBeenCalledTimes(1);

    emitSettings({ enableStyles: true, styles: { thumbnailHover: false, immersiveSearch: true } });
    // Three of the preview and two of the card spotlight.
    expect(env.cleanupManager.unregisterListener).toHaveBeenCalledTimes(5);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(env.cleanupManager.unregisterTimeout).toHaveBeenCalled();
  });
});
