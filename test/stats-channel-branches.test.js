/**
 * @jest-environment jsdom
 *
 * Branch coverage for the channel half (src/stats-channel.js): the numbers it
 * asks YouTube for (retries, refreshes, failures), the channel it names from the
 * address, the digit/difference rendering of the banner overlay, the
 * display-option layout recalculation and the overlay lifecycle helpers.
 * Real module throughout, mocked network, timers and animation frames.
 */

const mockLocation = globalThis.mockLocation;

/** The network stub installed for the current test. */
let fetchSpy;

function setupChannelDeps() {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  delete window.__ytpVideoStatsModuleInit;
  delete window.__ytpChannelStatsModuleInit;
  delete window.YouTubeStats;
  delete window.YouTubePlusStats;
  delete window.ytInitialData;
  // A realistic page: YouTube publishes the InnerTube key in ytcfg.
  window.ytcfg = { get: key => (key === 'INNERTUBE_API_KEY' ? 'test-key' : null) };
  delete window.__ytp_history_wrapped;
  require('../src/cleanup-manager.js');
  require('../src/utils.js');

  localStorage.clear();

  mockLocation({
    href: 'https://www.youtube.com/@TestChannel',
    hostname: 'www.youtube.com',
    pathname: '/@TestChannel',
    search: '',
  });

  const cleanupManager = {
    registerListener: jest.fn((target, event, handler, options) => {
      if (target && typeof target.addEventListener === 'function') {
        target.addEventListener(event, handler, options);
      }
      return { dispose: () => target.removeEventListener(event, handler, options) };
    }),
    unregisterListener: jest.fn(),
    register: jest.fn(),
    cleanup: jest.fn(),
    registerAnimationFrame: jest.fn(id => id),
    disconnectSubtree: jest.fn(),
  };

  Object.defineProperty(window, 'YouTubePlusCleanupManager', {
    configurable: true,
    writable: true,
    value: cleanupManager,
  });

  Object.defineProperty(window, 'YouTubeUtils', {
    configurable: true,
    writable: true,
    value: {
      setSafeHTML: (el, html) => {
        if (el) el.innerHTML = html;
      },
      $: (selector, root) => (root || document).querySelector(selector),
      $$: (selector, root) => Array.from((root || document).querySelectorAll(selector)),
      byId: id => document.getElementById(id),
      buildInnerTubeUrl: (endpoint, { key }) =>
        `https://www.youtube.com/youtubei/v1/${endpoint}?key=${key}`,
      t: key => key,
      debounce: fn => fn,
      // No warn/error: the module must fall back to the console.
      logger: { debug: jest.fn() },
      logSuppressed: jest.fn(),
      logError: jest.fn(),
      isStudioPage: jest.fn(() => false),
      isChannelPage: jest.fn(url => {
        const checkUrl = url || window.location.href;
        return /\/channel\/|\/@|\/c\/|\/user\//.test(checkUrl);
      }),
      isSettingsModalOpen: jest.fn(() => false),
      registerListenerSafe: (target, event, handler, options) => {
        if (target && typeof target.addEventListener === 'function') {
          target.addEventListener(event, handler, options);
        }
        return `${event}-listener`;
      },
      createRetryScheduler: jest.fn(() => ({ stop: jest.fn() })),
      createVisibilityAwareInterval: jest.fn(() => ({
        stop: jest.fn(),
        pause: jest.fn(),
        resume: jest.fn(),
        active: true,
      })),
      cleanupManager,
      StyleManager: { add: jest.fn(), remove: jest.fn() },
      onDomReady: cb => cb(),
      getRoute: () => {
        const p = window.location.pathname || '/';
        if (p === '/watch') return 'watch';
        if (p.startsWith('/shorts')) return 'shorts';
        return window.YouTubeUtils.isChannelPage(window.location.href) ? 'channel' : 'other';
      },
      storage: {
        getItem: key => localStorage.getItem(key),
        setItem: (key, value) => {
          localStorage.setItem(key, value);
          return true;
        },
      },
      migrations: global.ytpMigrations,
    },
  });

  const handles = [];
  const makeCtx = () => ({
    style: jest.fn(),
    listen: (target, type, fn, opts) => {
      if (target && typeof target.addEventListener === 'function') {
        target.addEventListener(type, fn, opts);
      }
      return jest.fn();
    },
    own: el => el,
    onDispose: jest.fn(),
    scope: () => makeCtx(),
    onNavigate: globalThis.ytpOnNavigate,
    dispose: jest.fn(),
  });
  Object.defineProperty(window, 'YouTubePlusFeatureRegistry', {
    configurable: true,
    writable: true,
    value: {
      FeatureLifecycle: {
        define: jest.fn(def => {
          if (!def || typeof def.start !== 'function') return null;
          const ctx = makeCtx();
          let running = false;
          const matches = () => {
            const route = window.YouTubeUtils.getRoute();
            return !def.routes?.length || def.routes.includes(route);
          };
          const handle = {
            id: def.id,
            ctx,
            sync() {
              const should = matches();
              if (should && !running) {
                running = true;
                def.start(ctx);
              } else if (!should && running) {
                running = false;
                def.stop?.();
              }
            },
            isRunning: () => running,
            restart() {
              def.stop?.();
              running = false;
              this.sync();
            },
          };
          handles.push(handle);
          return handle;
        }),
        _reset: jest.fn(),
      },
      _handles: handles,
    },
  });

  require('../src/modal-handlers.js');
  Object.defineProperty(window, 'YouTubePlusDesignSystem', {
    configurable: true,
    writable: true,
    value: {
      initGlassDropdown:
        window.YouTubePlusModalHandlers?.initGlassDropdown ||
        window.YouTubePlusDesignSystem?.initGlassDropdown ||
        jest.fn(),
      getStyle: () => '',
    },
  });
}

function renderBanner() {
  const banner = document.createElement('div');
  banner.id = 'page-header-banner-sizer';
  banner.getBoundingClientRect = () => ({
    width: 900,
    height: 200,
    top: 0,
    left: 0,
    right: 900,
    bottom: 200,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  document.body.appendChild(banner);
  return banner;
}

/** The About panel in YouTube's words: subscribers rounded, the rest exact. */
const ABOUT = {
  subscriberCountText: '1.23K subscribers',
  viewCountText: '56,789 views',
  videoCountText: '100 videos',
};
const answer = payload => ({ ok: true, status: 200, json: async () => payload });
const failure = status => ({ ok: false, status, json: async () => ({}) });

/** YouTube's three answers: the name, the channel header, the About panel. */
function installFetch(overrides = {}) {
  const state = {
    resolve: () => answer({ endpoint: { browseEndpoint: { browseId: 'UC-resolved' } } }),
    header: () => answer({ header: { continuationCommand: { token: 'about-token' } } }),
    about: () => answer({ aboutChannelViewModel: ABOUT }),
    ...overrides,
  };
  const fetchMock = jest.fn(async (url, options) => {
    // The statistics button reads the channel's tabs from its page.
    if (!String(url).includes('/youtubei/')) return failure(404);
    if (String(url).includes('resolve_url')) return state.resolve();
    return JSON.parse(options.body).continuation ? state.about() : state.header();
  });
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: fetchMock,
  });
  fetchSpy = fetchMock;
  return fetchMock;
}

const countRequests = () =>
  fetchSpy.mock.calls.filter(([url]) => String(url).includes('/youtubei/'));

/** Bodies of the requests made so far, by the field that names their kind. */
const asked = field =>
  countRequests()
    .map(([, options]) => JSON.parse(options.body)[field])
    .filter(Boolean);

/** The slider's default of 5 stands for five minutes. */
const REFRESH_MS = 5 * 60 * 1000;

const flush = async (times = 2) => {
  for (let i = 0; i < times; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => setTimeout(resolve, 0));
  }
};

const overlay = () => document.querySelector('.channel-banner-overlay');
const statText = cls => overlay().querySelector(`.${cls}-number`).textContent;

describe('stats channel branch coverage', () => {
  let intervalCb;
  let intervalHandles;

  beforeEach(() => {
    jest.resetModules();
    setupChannelDeps();
    // The module logs through the console whenever no logger is wired.
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    window.YouTubeUtils.createVisibilityAwareInterval = jest.fn(cb => {
      intervalCb = cb;
      const handle = { stop: jest.fn(), pause: jest.fn(), resume: jest.fn(), active: true };
      intervalHandles.push(handle);
      return handle;
    });
    window.YouTubeUtils.createRetryScheduler = jest.fn(({ check }) => {
      // The banner exists, so the first check runs immediately; later checks
      // stay under the test's control.
      check();
      return { stop: jest.fn(), check };
    });
    intervalCb = null;
    intervalHandles = [];
    installFetch();
    renderBanner();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  // settings menu

  test('the font dropdown toggle opens and closes the font list', async () => {
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await flush();
    expect(overlay()).not.toBeNull();

    const dropdown = document.querySelector('.glass-dropdown__toggle').closest('.glass-dropdown');
    const list = /** @type {HTMLElement} */ (dropdown.querySelector('.glass-dropdown__list'));
    expect(dropdown.getAttribute('aria-expanded')).toBe('false');
    expect(list.matches(':popover-open')).toBe(false);

    dropdown
      .querySelector('.glass-dropdown__toggle')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dropdown.getAttribute('aria-expanded')).toBe('true');
    expect(list.matches(':popover-open')).toBe(true);

    dropdown
      .querySelector('.glass-dropdown__toggle')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dropdown.getAttribute('aria-expanded')).toBe('false');
    expect(list.matches(':popover-open')).toBe(false);

    const item = dropdown.querySelector(
      '.glass-dropdown__item[data-value="Verdana, Geneva, sans-serif"]'
    );
    if (item) {
      item.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(localStorage.getItem('youtubeEnhancerFontFamily')).toBe('Verdana, Geneva, sans-serif');
    }
  });

  // display-option layout

  describe('overlay layout follows the visible options', () => {
    const boot = async () => {
      require('../src/stats-video.js');
      require('../src/stats-channel.js');
      await flush();
      await flush();
      expect(overlay()).not.toBeNull();
      return Array.from(overlay().querySelectorAll('.channel-stat'));
    };

    // The layout pass derives its visibility key from the number container's class
    // list, so a hidden counter is declared with exactly that derived key.
    const hideOption = name => {
      const numberEl = overlay().querySelector('.' + name + '-number');
      localStorage.setItem('show-' + numberEl.className.replace('-number', ''), 'false');
      const checkbox = document.getElementById('show-' + name);
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    };

    test('three visible options split the row into thirds', async () => {
      const containers = await boot();
      expect(containers).toHaveLength(3);
      expect(containers.map(c => c.style.width)).toEqual(['33.33%', '33.33%', '33.33%']);
      expect(containers.every(c => c.style.display === 'flex')).toBe(true);
    });

    test('one visible option takes the full width', async () => {
      await boot();
      hideOption('views');
      hideOption('videos');

      expect(overlay().querySelector('.channel-stat').style.width).toBe('100%');
      expect(overlay().querySelectorAll('.channel-stat')[1].style.display).toBe('none');
      expect(overlay().querySelectorAll('.channel-stat')[2].style.display).toBe('none');
    });

    test('two visible options split the row in half', async () => {
      await boot();
      hideOption('videos');

      const containers = Array.from(overlay().querySelectorAll('.channel-stat'));
      // Only the visible counters are re-laid out; the hidden one is dropped
      // from the row entirely.
      expect(containers.slice(0, 2).map(c => c.style.width)).toEqual(['50%', '50%']);
      expect(containers[2].style.display).toBe('none');
    });

    test('hiding every option hides the row instead of stretching it', async () => {
      await boot();
      for (const name of ['subscribers', 'views', 'videos']) hideOption(name);

      expect(
        Array.from(overlay().querySelectorAll('.channel-stat')).every(
          c => c.style.display === 'none'
        )
      ).toBe(true);
    });

    test('a display option checkbox persists its flag', async () => {
      await boot();
      const checkbox = document.getElementById('show-views');
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));

      expect(localStorage.getItem('show-views')).toBe('false');
    });
  });

  // the numbers and the requests behind them

  describe('numbers from YouTube', () => {
    const boot = () => {
      require('../src/stats-video.js');
      require('../src/stats-channel.js');
    };

    test('the banner shows the About numbers and asks only YouTube', async () => {
      boot();
      await flush(4);

      expect([statText('subscribers'), statText('views'), statText('videos')]).toEqual([
        '1.23K',
        '56,789',
        '100',
      ]);
      expect(overlay().querySelector('.spinner-container')).toBeNull();
      expect(overlay().querySelector('.channel-stat--hidden')).toBeNull();
      const hosts = fetchSpy.mock.calls.map(([url]) => new URL(url).host);
      expect(new Set(hosts)).toEqual(new Set(['www.youtube.com']));
    });

    test('a refresh asks for the About panel alone', async () => {
      jest.useFakeTimers();
      boot();
      await jest.advanceTimersByTimeAsync(0);
      expect(countRequests()).toHaveLength(3);

      await jest.advanceTimersByTimeAsync(REFRESH_MS);
      intervalCb();
      await jest.advanceTimersByTimeAsync(0);

      expect(countRequests()).toHaveLength(4);
      expect(asked('continuation')).toHaveLength(2);
    });

    test('a tick before the refresh is due asks nothing', async () => {
      jest.useFakeTimers();
      boot();
      await jest.advanceTimersByTimeAsync(REFRESH_MS / 2);
      intervalCb();
      await jest.advanceTimersByTimeAsync(0);

      expect(countRequests()).toHaveLength(3);
    });

    test('a failing request is repeated with pauses, then the page gives the subscribers', async () => {
      jest.useFakeTimers();
      installFetch({ resolve: () => failure(500) });
      const sub = document.createElement('div');
      sub.id = 'subscriber-count';
      sub.textContent = '1.2M subscribers';
      document.body.appendChild(sub);
      boot();
      await jest.advanceTimersByTimeAsync(10000);

      expect(countRequests()).toHaveLength(4);
      expect([statText('subscribers'), statText('views'), statText('videos')]).toEqual([
        '1.2M',
        '---',
        '---',
      ]);
      // A failure is a result too: the spinner ends and the counters are named.
      expect(overlay().querySelector('.spinner-container')).toBeNull();
      expect(overlay().querySelector('.views-label').textContent).toBe('views');
      expect(console.error).toHaveBeenCalledWith(
        '[YouTube+][Stats]',
        'Failed to fetch channel stats:',
        expect.objectContaining({ message: 'Failed to fetch: 500' })
      );
    });

    test.each([
      ['no digits here', '---'],
      ['K', '---'],
      ['2.3K', '2.3K'],
      ['867', '867'],
    ])('after a failure a page count reading %p shows %p', async (text, shown) => {
      jest.useFakeTimers();
      installFetch({ resolve: () => failure(404) });
      const sub = document.createElement('div');
      sub.id = 'subscriber-count';
      sub.textContent = text;
      document.body.appendChild(sub);
      boot();
      await jest.advanceTimersByTimeAsync(0);

      expect(statText('subscribers')).toBe(shown);
      expect(countRequests()).toHaveLength(1);
    });

    test('a channel without an About panel is asked once, not four times', async () => {
      jest.useFakeTimers();
      installFetch({ header: () => answer({ header: {} }) });
      boot();
      await jest.advanceTimersByTimeAsync(10000);

      expect(asked('browseId')).toHaveLength(1);
      expect(statText('subscribers')).toBe('---');
    });

    test('a failed refresh leaves the shown numbers alone', async () => {
      jest.useFakeTimers();
      let down = false;
      const orDown = good => () => (down ? failure(500) : answer(good));
      installFetch({
        resolve: orDown({ endpoint: { browseEndpoint: { browseId: 'UC-resolved' } } }),
        about: orDown({ aboutChannelViewModel: ABOUT }),
      });
      boot();
      await jest.advanceTimersByTimeAsync(0);
      down = true;
      await jest.advanceTimersByTimeAsync(REFRESH_MS);
      intervalCb();
      await jest.advanceTimersByTimeAsync(10000);

      expect(countRequests().length).toBeGreaterThan(4);
      expect(statText('subscribers')).toBe('1.23K');
      expect(statText('views')).toBe('56,789');
    });

    test('a request that dies on the way is repeated and recovers', async () => {
      jest.useFakeTimers();
      let calls = 0;
      installFetch({
        resolve: () => {
          calls += 1;
          if (calls === 1) throw new Error('network down');
          return answer({ endpoint: { browseEndpoint: { browseId: 'UC-resolved' } } });
        },
      });
      boot();
      await jest.advanceTimersByTimeAsync(1000);

      expect(statText('views')).toBe('56,789');
    });

    test('an answer for the channel already left does not reach the next one', async () => {
      jest.useFakeTimers();
      /** @type {(value: unknown) => void} */
      let release;
      let first = true;
      installFetch({
        about: () => {
          if (!first) return answer({ aboutChannelViewModel: ABOUT });
          first = false;
          return new Promise(resolve => {
            release = () =>
              resolve(answer({ aboutChannelViewModel: { ...ABOUT, videoCountText: '7 videos' } }));
          });
        },
      });
      boot();
      await jest.advanceTimersByTimeAsync(0);
      mockLocation({
        href: 'https://www.youtube.com/@OtherChannel',
        hostname: 'www.youtube.com',
        pathname: '/@OtherChannel',
        search: '',
      });
      document.dispatchEvent(new Event('yt-navigate-finish'));
      await jest.advanceTimersByTimeAsync(0);
      release();
      await jest.advanceTimersByTimeAsync(0);

      expect(statText('videos')).toBe('100');
      expect(asked('url')).toEqual([
        'https://www.youtube.com/@TestChannel',
        'https://www.youtube.com/@OtherChannel',
      ]);
    });

    test('a tab opened in the background asks once it is looked at', async () => {
      let visibility = 'hidden';
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => visibility,
      });
      try {
        boot();
        await flush(3);
        expect(overlay()).not.toBeNull();
        expect(countRequests()).toHaveLength(0);

        visibility = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        await flush(4);
        expect(statText('videos')).toBe('100');
      } finally {
        delete document.visibilityState;
      }
    });

    test('the interval slider counts minutes', async () => {
      boot();
      await flush(3);
      const slider = document.querySelector('.interval-slider');
      slider.value = '8';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));

      expect(document.querySelector('.interval-value').textContent).toBe('8 min');
      expect(window.YouTubeUtils.createVisibilityAwareInterval).toHaveBeenLastCalledWith(
        expect.any(Function),
        8 * 60 * 1000
      );
      expect(localStorage.getItem('youtubeEnhancerInterval')).toBe('8000');
    });
  });

  // digit rendering, differences and animation

  describe('counter rendering over several updates', () => {
    const viewsAfter = async (before, after) => {
      jest.useFakeTimers();
      let viewCountText = before;
      installFetch({
        about: () => answer({ aboutChannelViewModel: { ...ABOUT, viewCountText } }),
      });
      require('../src/stats-video.js');
      require('../src/stats-channel.js');
      await jest.advanceTimersByTimeAsync(0);
      viewCountText = after;
      await jest.advanceTimersByTimeAsync(REFRESH_MS);
      intervalCb();
      await jest.advanceTimersByTimeAsync(0);
      return overlay().querySelector('.views-difference');
    };

    test('a growing counter shows the difference for a second', async () => {
      const difference = await viewsAfter('1,234 views', '2,234 views');
      expect(statText('views')).toBe('2,234');
      expect(difference.textContent).toBe('+1,000');
      expect(difference.classList.contains('yp-stats-change-positive')).toBe(true);

      await jest.advanceTimersByTimeAsync(1000);
      expect(difference.textContent).toBe('');
    });

    test('a shrinking counter renders a negative difference', async () => {
      const difference = await viewsAfter('5,000 views', '4,000 views');
      expect(difference.textContent).toBe('-1,000');
      expect(difference.classList.contains('yp-stats-change-negative')).toBe(true);
    });

    test.each([
      ['an unchanged counter', '10 views', '10 views'],
      ['a counter that grew from zero', 'No views', '7 views'],
      ['a counter YouTube stopped giving', '10 views', ''],
    ])('%s renders no difference', async (_name, before, after) => {
      expect((await viewsAfter(before, after)).textContent).toBe('');
    });
  });

  // legacy channel URL shapes and switching channels

  describe('channel URL shapes', () => {
    test.each([
      ['/c/LegacyName', 'c/LegacyName'],
      ['/user/SomeUser', 'user/SomeUser'],
    ])('%s mounts the overlay for %s', async (pathname, channelName) => {
      mockLocation({
        href: `https://www.youtube.com${pathname}`,
        hostname: 'www.youtube.com',
        pathname,
        search: '',
      });
      require('../src/stats-video.js');
      require('../src/stats-channel.js');
      await flush(3);

      expect(overlay()).not.toBeNull();
      expect(window.YouTubeUtils.logger.debug).toHaveBeenCalledWith(
        '[YouTube+][Stats]',
        'Added overlay for channel:',
        channelName
      );
    });

    test('switching channels replaces the overlay and restarts the counter timer', async () => {
      require('../src/stats-video.js');
      require('../src/stats-channel.js');
      await flush(3);
      expect(intervalHandles).toHaveLength(1);

      mockLocation({
        href: 'https://www.youtube.com/@OtherChannel',
        hostname: 'www.youtube.com',
        pathname: '/@OtherChannel',
        search: '',
      });
      document.dispatchEvent(new Event('yt-navigate-finish'));
      await flush(3);

      expect(window.YouTubeUtils.logger.debug).toHaveBeenCalledWith(
        '[YouTube+][Stats]',
        'Added overlay for channel:',
        'OtherChannel'
      );
      // The previous counter timer is released instead of leaking a second one.
      expect(intervalHandles[0].stop).toHaveBeenCalled();
      expect(intervalHandles).toHaveLength(2);
      expect(overlay()).not.toBeNull();
    });
  });

  // channel metadata and banner discovery

  test('an explicit page-header banner is accepted without the sizer', async () => {
    document.getElementById('page-header-banner-sizer').remove();
    const banner = document.createElement('div');
    banner.id = 'page-header-banner';
    banner.getBoundingClientRect = () => ({ width: 900, height: 200, toJSON: () => ({}) });
    document.body.appendChild(banner);

    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await flush(3);

    expect(overlay()).not.toBeNull();
  });

  test('a video banner gets the counter in the room above the channel name', async () => {
    // The hidden page of the channel left behind still holds its image banner.
    const left = document.getElementById('page-header-banner-sizer');
    left.getBoundingClientRect = () => ({ width: 0, height: 0, toJSON: () => ({}) });
    const room = document.createElement('div');
    room.className = 'ytPageHeaderViewModelVideoBannerSpacer';
    room.getBoundingClientRect = () => ({ width: 1070, height: 326, toJSON: () => ({}) });
    document.body.appendChild(room);

    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await flush(4);

    expect(overlay().parentElement).toBe(room);
    expect(overlay().classList.contains('channel-banner-overlay--video')).toBe(true);
    expect(statText('views')).toBe('56,789');
  });

  test('an image banner keeps the counter over its whole surface', async () => {
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await flush(3);

    expect(overlay().classList.contains('channel-banner-overlay--video')).toBe(false);
  });

  test('a banner that has not been laid out yet is rejected', async () => {
    const banner = document.getElementById('page-header-banner-sizer');
    banner.getBoundingClientRect = () => ({ width: 0, height: 0, toJSON: () => ({}) });

    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await flush(3);

    expect(overlay()).toBeNull();
  });

  test('without a retry scheduler factory no overlay is ensured', async () => {
    window.YouTubeUtils.createRetryScheduler = undefined;
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await flush(3);

    expect(overlay()).toBeNull();
  });

  test('a stat container without a number column is left untouched', async () => {
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await flush(3);
    const extra = document.createElement('div');
    extra.className = 'channel-stat';
    overlay().appendChild(extra);
    const before = extra.getAttribute('style');

    const views = document.getElementById('show-views');
    views.checked = false;
    views.dispatchEvent(new Event('change', { bubbles: true }));

    expect(extra.getAttribute('style')).toBe(before);
  });

  test('updates stop for a detached overlay and for a hidden page', async () => {
    jest.useFakeTimers();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await jest.advanceTimersByTimeAsync(0);
    const counterCalls = () => countRequests().length;
    const callsBefore = counterCalls();

    overlay().remove();
    jest.advanceTimersByTime(REFRESH_MS);
    intervalCb();
    await jest.advanceTimersByTimeAsync(0);
    expect(counterCalls()).toBe(callsBefore);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    try {
      jest.advanceTimersByTime(REFRESH_MS);
      intervalCb();
      await jest.advanceTimersByTimeAsync(0);
      expect(counterCalls()).toBe(callsBefore);
    } finally {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
    }
  });

  test('the settings-modal event without a channel checkbox is inert', () => {
    require('../src/stats-video.js');
    require('../src/stats-channel.js');

    expect(() =>
      document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'))
    ).not.toThrow();
  });

  test('clicking the font list outside an item changes nothing', async () => {
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await flush();
    const list = document.querySelector('.glass-dropdown__list');
    list.style.display = 'block';

    list.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(localStorage.getItem('youtubeEnhancerFontFamily')).toBeNull();
  });
});
