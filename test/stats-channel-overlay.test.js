/**
 * @jest-environment jsdom
 */

const mockLocation = globalThis.mockLocation;

describe('Channel Stats Overlay', () => {
  let mockCleanupManager;
  let mockRetryScheduler;
  let mockVisibilityInterval;

  function setupDeps() {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    delete window.__ytpVideoStatsModuleInit;
    delete window.__ytpChannelStatsModuleInit;
    delete window.YouTubeStats;
    delete window.YouTubePlusStats;
    delete window.ytInitialData;
    window.ytcfg = { get: key => (key === 'INNERTUBE_API_KEY' ? 'test-key' : null) };
    delete window.__ytp_history_wrapped;
    require('../src/cleanup-manager.js');
    require('../src/utils.js');

    mockLocation({
      href: 'https://www.youtube.com/@TestChannel',
      hostname: 'www.youtube.com',
      pathname: '/@TestChannel',
      search: '',
    });

    mockCleanupManager = {
      registerListener: jest.fn((target, event, handler, options) => {
        if (target && typeof target.addEventListener === 'function') {
          target.addEventListener(event, handler, options);
        }
        return `${event}-listener`;
      }),
      unregisterListener: jest.fn(),
      register: jest.fn(),
      disconnectSubtree: jest.fn(),
    };

    mockRetryScheduler = { stop: jest.fn() };
    mockVisibilityInterval = {
      stop: jest.fn(),
      pause: jest.fn(),
      resume: jest.fn(),
      active: true,
    };

    Object.defineProperty(window, 'YouTubePlusCleanupManager', {
      configurable: true,
      writable: true,
      value: mockCleanupManager,
    });

    // The stats enable flags are settings-store keys; keep a small store double
    // so the checkbox handlers can read and write them.
    const storeValues = {};
    Object.defineProperty(window, 'YouTubePlusSettingsStore', {
      configurable: true,
      writable: true,
      value: {
        get: jest.fn(key => storeValues[key]),
        set: jest.fn((key, value) => {
          storeValues[key] = value;
          return true;
        }),
        affectsModule: jest.fn(() => true),
      },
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
        createRetryScheduler: jest.fn(({ check }) => {
          try {
            if (typeof check === 'function') {
              check();
            }
          } catch {
            /* ignore */
          }
          return mockRetryScheduler;
        }),
        createVisibilityAwareInterval: jest.fn((cb, _delay) => {
          try {
            if (typeof cb === 'function') {
              cb();
            }
          } catch {
            /* ignore */
          }
          return mockVisibilityInterval;
        }),
        cleanupManager: mockCleanupManager,
        StyleManager: {
          add: jest.fn(),
          remove: jest.fn(),
        },
        isStudioPage: jest.fn(() => false),
        isChannelPage: jest.fn(url => {
          const checkUrl = url || window.location.href;
          return /\/channel\/|\/@|\/c\//.test(checkUrl);
        }),
        isSettingsModalOpen: jest.fn(() => false),
        logSuppressed: jest.fn(),
        log: jest.fn(),
        logError: jest.fn(),
        logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
        createWithErrorBoundary: _name => fn => fn,
        onDomReady: cb => cb(),
        getRoute: () => {
          const p = window.location.pathname || '/';
          if (p === '/watch') return 'watch';
          if (p.startsWith('/shorts')) return 'shorts';
          if (window.YouTubeUtils?.isChannelPage?.(window.location.href)) return 'channel';
          return 'other';
        },
        registerListenerSafe: (target, event, handler, options) => {
          if (target && typeof target.addEventListener === 'function') {
            target.addEventListener(event, handler, options);
          }
          return `${event}-listener`;
        },
        storage: {
          getItem: jest.fn(key => {
            if (key === 'youtube_channel_stats_settings') return 'true';
            return null;
          }),
          setItem: jest.fn(),
        },
        migrations: global.ytpMigrations,
        whenRelevant: jest.fn(config => {
          if (config.name === 'stats.channel') {
            config.onEnter();
          }
        }),
      },
    });

    // Minimal route-aware lifecycle host: starts/stops each definition by its
    // routes, with a context whose listeners attach for real.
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
            return {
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
          }),
          _reset: jest.fn(),
        },
      },
    });

    require('../src/modal-handlers.js');
    Object.defineProperty(window, 'YouTubePlusDesignSystem', {
      configurable: true,
      writable: true,
      value: {
        initGlassDropdown:
          window.YouTubePlusModalHandlers?.initGlassDropdown ||
          window.YouTubePlusDesignSystem?.initGlassDropdown,
        getStyle: () => '',
      },
    });

    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      writable: true,
      value: jest.fn(async (url, options) => {
        let payload = { header: { continuationCommand: { token: 'about' } } };
        if (String(url).includes('resolve_url')) {
          payload = { endpoint: { browseEndpoint: { browseId: 'UC-resolved' } } };
        } else if (JSON.parse(options.body).continuation) {
          payload = {
            aboutChannelViewModel: {
              subscriberCountText: '1.23K subscribers',
              viewCountText: '1,234,567 views',
              videoCountText: '100 videos',
            },
          };
        }
        return { ok: true, status: 200, json: async () => payload };
      }),
    });
  }

  beforeEach(() => {
    jest.resetModules();
    setupDeps();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  function renderBanner() {
    let banner = document.getElementById('page-header-banner-sizer');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'page-header-banner-sizer';
      document.body.appendChild(banner);
    }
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
    return banner;
  }

  function renderSettingsCheckbox() {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = 'yp-setting-enableChannelStats';
    document.body.appendChild(cb);
    return cb;
  }

  test('1. Initializes and creates overlay when banner is present', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    expect(window.YouTubePlusStats.init).toBeDefined();

    const overlay = document.querySelector('.channel-banner-overlay');
    expect(overlay).toBeTruthy();
    expect(document.querySelector('.settings-button')).toBeTruthy();
  });

  test('2. Does not initialize overlay on non-channel routes', async () => {
    mockLocation({
      href: 'https://www.youtube.com/watch?v=123',
      hostname: 'www.youtube.com',
      pathname: '/watch',
      search: '?v=123',
    });
    window.YouTubeUtils.isChannelPage.mockReturnValue(false);

    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const overlay = document.querySelector('.channel-banner-overlay');
    expect(overlay).toBeFalsy();
  });

  test('3. Uses retry scheduler if banner is initially missing', async () => {
    let savedCheck;
    window.YouTubeUtils.createRetryScheduler = jest.fn(({ check }) => {
      savedCheck = check;
      return mockRetryScheduler;
    });

    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    // Banner missing, shouldn't have overlay
    expect(document.querySelector('.channel-banner-overlay')).toBeFalsy();

    // Simulate retry scheduler finding banner
    renderBanner();
    expect(typeof savedCheck).toBe('function');
    savedCheck();

    expect(document.querySelector('.channel-banner-overlay')).toBeTruthy();
  });

  test('4. Settings button click opens settings menu', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const settingsButton = document.querySelector('.settings-button');
    const settingsMenu = document.querySelector('.settings-menu');

    expect(settingsMenu.classList.contains('show')).toBe(false);

    settingsButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(settingsMenu.classList.contains('show')).toBe(true);

    // A second click on the toggle closes the menu.
    settingsButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(settingsMenu.classList.contains('show')).toBe(false);
  });

  test('5. Settings button Keydown Enter opens settings menu', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const settingsButton = document.querySelector('.settings-button');
    const settingsMenu = document.querySelector('.settings-menu');

    settingsButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(settingsMenu.classList.contains('show')).toBe(true);
  });

  test('6. Native dismissal (Escape) closes the settings menu state', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const settingsButton = document.querySelector('.settings-button');
    const settingsMenu = /** @type {HTMLElement} */ (document.querySelector('.settings-menu'));

    settingsButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(settingsMenu.classList.contains('show')).toBe(true);

    settingsMenu.hidePopover();
    expect(settingsMenu.classList.contains('show')).toBe(false);
  });

  test('7. Native light dismissal closes the settings menu state', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const settingsButton = document.querySelector('.settings-button');
    const settingsMenu = /** @type {HTMLElement} */ (document.querySelector('.settings-menu'));

    settingsButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(settingsMenu.classList.contains('show')).toBe(true);

    // A click outside a popover makes the platform close it; the shim emits
    // the same `toggle` the browser does.
    settingsMenu.hidePopover();
    expect(settingsMenu.classList.contains('show')).toBe(false);
  });

  test('8. Checkboxes update visibility and localStorage', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const checkbox = document.getElementById('show-subscribers');
    expect(checkbox).toBeTruthy();

    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));

    expect(window.YouTubeUtils.storage.setItem).toHaveBeenCalledWith('show-subscribers', 'false');
  });

  test('9. Font dropdown selection updates localStorage and styles', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();
    await Promise.resolve(); // microtask for initFontDropdown

    const fontDropdownList = document.querySelector('.glass-dropdown__list');
    const item = fontDropdownList.querySelector(
      '.glass-dropdown__item[data-value="Impact, Charcoal, sans-serif"]'
    );

    item.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(window.YouTubeUtils.storage.setItem).toHaveBeenCalledWith(
      'youtubeEnhancerFontFamily',
      'Impact, Charcoal, sans-serif'
    );
  });

  test('10. Font size slider updates localStorage and styles', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const controlsSection = document.querySelector('.yp-stats-channel-menu > div:nth-child(2)');
    const sizeSlider = controlsSection.querySelector('.font-size-slider');

    sizeSlider.value = '32';
    sizeSlider.dispatchEvent(new Event('input', { bubbles: true }));
    // Persistence happens when the slider settles, not on every input step.
    sizeSlider.dispatchEvent(new Event('change', { bubbles: true }));

    expect(window.YouTubeUtils.storage.setItem).toHaveBeenCalledWith(
      'youtubeEnhancerFontSize',
      '32'
    );
  });

  test('11. Interval slider updates interval and restarts visibility timer', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const controlsSection = document.querySelector('.yp-stats-channel-menu > div:nth-child(2)');
    const intervalSlider = controlsSection.querySelector('.interval-slider');

    intervalSlider.value = '8';
    intervalSlider.dispatchEvent(new Event('input', { bubbles: true }));
    intervalSlider.dispatchEvent(new Event('change', { bubbles: true }));

    expect(window.YouTubeUtils.storage.setItem).toHaveBeenCalledWith(
      'youtubeEnhancerInterval',
      '8000'
    );
    expect(mockVisibilityInterval.stop).toHaveBeenCalled();
  });

  test('12. Opacity slider updates overlay style and localStorage', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const controlsSection = document.querySelector('.yp-stats-channel-menu > div:nth-child(2)');
    const opacitySlider = controlsSection.querySelector('.opacity-slider');

    opacitySlider.value = '60';
    opacitySlider.dispatchEvent(new Event('input', { bubbles: true }));
    opacitySlider.dispatchEvent(new Event('change', { bubbles: true }));

    expect(window.YouTubeUtils.storage.setItem).toHaveBeenCalledWith(
      'youtubeEnhancerOpacity',
      '0.6'
    );
    const overlay = document.querySelector('.channel-banner-overlay');
    expect(overlay.style.backgroundColor).toBe('rgba(0, 0, 0, 0.6)');
  });

  test('17. Navigation yt-navigate-finish to channel page adds overlay', async () => {
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    renderBanner();
    document.dispatchEvent(new Event('yt-navigate-finish'));
    await Promise.resolve();

    expect(document.querySelector('.channel-banner-overlay')).toBeTruthy();
  });

  test('18. Navigation yt-navigate-finish away removes overlay', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();
    expect(document.querySelector('.channel-banner-overlay')).toBeTruthy();

    window.YouTubeUtils.isChannelPage.mockReturnValue(false);
    document.dispatchEvent(new Event('yt-navigate-finish'));
    await Promise.resolve();

    expect(document.querySelector('.channel-banner-overlay')).toBeFalsy();
  });

  test('19. A navigation renders a removed overlay again', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    document.querySelector('.channel-banner-overlay').remove();
    document.dispatchEvent(new Event('yt-navigate-finish'));
    await Promise.resolve();

    expect(document.querySelector('.channel-banner-overlay')).toBeTruthy();
  });

  test('21. The channel-stats checkbox is owned by the settings modal', async () => {
    window.YouTubeUtils.isSettingsModalOpen = jest.fn(() => true);
    const cb = renderSettingsCheckbox();
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    expect(document.querySelector('.channel-banner-overlay')).toBeTruthy();

    cb.checked = false;
    cb.dispatchEvent(new Event('change'));
    await Promise.resolve();

    // The module attaches no handler: the overlay stays and the store write is
    // the general settings handler's job.
    expect(cb.dataset.handlerAttached).toBeUndefined();
    expect(window.YouTubePlusSettingsStore.set).not.toHaveBeenCalledWith(
      'enableChannelStats',
      false
    );
    expect(document.querySelector('.channel-banner-overlay')).toBeTruthy();
  });

  test('22. The channel-stats flag off keeps the overlay absent and the checkbox unbound', async () => {
    window.YouTubeUtils.isSettingsModalOpen = jest.fn(() => true);
    window.YouTubePlusSettingsStore.set('enableChannelStats', false);

    const cb = renderSettingsCheckbox();
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    await new Promise(r => setTimeout(r, 200));

    expect(document.querySelector('.channel-banner-overlay')).toBeFalsy();
    expect(cb.dataset.handlerAttached).toBeUndefined();
  });

  test('23. Cleanup method removes overlays and clears timers', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    expect(document.querySelector('.channel-banner-overlay')).toBeTruthy();

    window.YouTubePlusStats.cleanup();
    expect(document.querySelector('.channel-banner-overlay')).toBeFalsy();
    expect(mockVisibilityInterval.stop).toHaveBeenCalled();
  });

  test('24. Mobile responsiveness keeps the counters in one row', async () => {
    window.innerWidth = 500;
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const overlay = document.querySelector('.channel-banner-overlay');
    expect(overlay.style.flexDirection).toBe('row');
    expect(overlay.style.padding).toBe('6px');
    expect(overlay.style.minHeight).toBe('0');
  });

  test('25. Overlay Accessibility properties', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    const overlay = document.querySelector('.channel-banner-overlay');
    expect(overlay.getAttribute('role')).toBe('region');
    expect(overlay.getAttribute('tabindex')).toBe('-1');
  });

  test('26. Exact counts are grouped by commas, each digit in its own cell', async () => {
    renderBanner();
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await new Promise(resolve => setTimeout(resolve, 0));

    const views = document.querySelector('.views-number');
    expect(views.textContent).toBe('1,234,567');
    expect(views.querySelectorAll('.channel-stat-digit')).toHaveLength(7);
    expect(views.querySelectorAll('.channel-stat-comma')).toHaveLength(2);
  });

  test('30. youtube-plus-settings-modal-opened event runs initChannelStats', async () => {
    require('../src/stats-video.js');
    require('../src/stats-channel.js');
    await Promise.resolve();

    document.dispatchEvent(new Event('youtube-plus-settings-modal-opened'));
    await Promise.resolve();

    expect(window.YouTubePlusStats.init).toBeDefined();
  });
});
