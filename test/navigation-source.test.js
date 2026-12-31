/**
 * @jest-environment jsdom
 *
 * The navigation contract: src/utils.js is the only module subscribed to
 * YouTube's SPA lifecycle events. It collapses them into one phased
 * 'yp-navigate' event, and every other consumer — infrastructure through
 * U.onNavigate, features through ctx.onNavigate — reads that event instead.
 */

const WATCH_A = 'https://www.youtube.com/watch?v=aaaaaaaaaaa';
const WATCH_B = 'https://www.youtube.com/watch?v=bbbbbbbbbbb';

/** @param {string} href */
const goto = href => {
  const path = href.replace('https://www.youtube.com', '') || '/';
  global.mockLocation({
    hostname: 'www.youtube.com',
    pathname: path.split('?')[0],
    search: path.includes('?') ? `?${path.split('?')[1]}` : '',
    href,
  });
};

/** One SPA transition: the start of the old page plus every finish source. */
const transition = () => {
  document.dispatchEvent(new Event('yt-navigate-start'));
  document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
  window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
  document.dispatchEvent(new CustomEvent('yt-page-data-updated'));
};

describe('single navigation source', () => {
  let cm;

  beforeEach(() => {
    jest.resetModules();
    goto(WATCH_A);
    require('../src/cleanup-manager.js');
    require('../src/utils.js');
    require('../src/settings-store.js');
    require('../src/feature-registry.js');
    cm = window.YouTubePlusCleanupManager;
  });

  afterEach(() => {
    // Session-scoped hooks outlive a test's module registry; drop them so a
    // probe from one test cannot react in the next.
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
    for (const key of [...cm.listeners.keys()]) cm.unregisterListener(key);
  });

  test('one transition emits exactly one start and one finish per subscriber', () => {
    const starts = [];
    const finishes = [];
    window.YouTubeUtils.onNavigate(() => starts.push(1), { phase: 'start', scope: 'session' });
    window.YouTubeUtils.onNavigate(() => finishes.push(1), {
      phase: 'finish',
      scope: 'session',
    });

    goto(WATCH_B);
    transition();

    expect(starts).toHaveLength(1);
    expect(finishes).toHaveLength(1);
  });

  test('repeated source events for the same URL stay a single finish', () => {
    const finishes = [];
    window.YouTubeUtils.onNavigate(() => finishes.push(1), { scope: 'session' });
    goto(WATCH_B);
    transition();
    // A late re-render signal on the same page is the same transition.
    document.dispatchEvent(new CustomEvent('yt-page-data-fetched'));
    window.dispatchEvent(new Event('popstate'));
    expect(finishes).toHaveLength(1);
  });

  test('a navigation to the same URL emits its own finish once it starts', () => {
    const finishes = [];
    window.YouTubeUtils.onNavigate(() => finishes.push(1), { scope: 'session' });
    goto(WATCH_B);
    transition();
    expect(finishes).toHaveLength(1);

    // Leaving and re-entering the same video: the start opens a transition.
    document.dispatchEvent(new Event('yt-navigate-start'));
    goto(WATCH_B);
    document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    expect(finishes).toHaveLength(2);
  });

  test('the detail carries the phase, route, href and video id', () => {
    const details = [];
    window.YouTubeUtils.onNavigate(detail => details.push(detail), {
      phase: 'all',
      scope: 'session',
    });

    goto(WATCH_B);
    transition();

    expect(details).toHaveLength(2);
    expect(details[0]).toMatchObject({ phase: 'start', route: 'watch', href: WATCH_B });
    expect(details[1]).toMatchObject({
      phase: 'finish',
      route: 'watch',
      href: WATCH_B,
      videoId: 'bbbbbbbbbbb',
    });
  });

  test("phase 'all' sees both phases and the unsubscribe stops it", () => {
    const phases = [];
    const off = window.YouTubeUtils.onNavigate(detail => phases.push(detail.phase), {
      phase: 'all',
      scope: 'session',
    });

    goto(WATCH_B);
    transition();
    expect(phases).toEqual(['start', 'finish']);

    off();
    goto(WATCH_A);
    transition();
    expect(phases).toEqual(['start', 'finish']);
  });

  test('onNavigate ignores a non-function subscriber', () => {
    expect(() => window.YouTubeUtils.onNavigate('nope')).not.toThrow();
    expect(window.YouTubeUtils.onNavigate(null)).toEqual(expect.any(Function));
    expect(window.YouTubeUtils.navListener('nope', 'finish')).toEqual(expect.any(Function));
  });

  test('browser back and forward surface as a finish with the popstate type', () => {
    jest.useFakeTimers();
    try {
      const history = [];
      const finishes = [];
      window.YouTubeUtils.onNavigate(() => finishes.push(1), { scope: 'session' });
      window.addEventListener('yp-history-navigate', event => history.push(event.detail));

      goto(WATCH_B);
      window.dispatchEvent(new Event('popstate'));
      // popstate is a fallback: the finish waits for a real lifecycle event.
      expect(finishes).toHaveLength(0);
      jest.advanceTimersByTime(1500);
      expect(finishes).toHaveLength(1);
      expect(history.at(-1)).toMatchObject({ type: 'popstate', phase: 'finish' });

      // Forward onto the page already shown: the URL is unchanged, no emission.
      window.dispatchEvent(new Event('popstate'));
      jest.advanceTimersByTime(1500);
      expect(finishes).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('a feature reads the phases through ctx.onNavigate and releases on stop', () => {
    const calls = [];
    const lifecycle = window.YouTubePlusFeatureRegistry.FeatureLifecycle;
    const handle = lifecycle.define({
      id: 'nav-probe',
      routes: ['watch'],
      start: ctx => ctx.onNavigate(() => calls.push(1), { phase: 'finish' }),
    });

    handle.sync();
    expect(handle.isRunning()).toBe(true);
    const baseline = cm.getListenerStats().active;

    goto(WATCH_B);
    transition();
    expect(calls).toHaveLength(1);

    // Leaving the route stops the feature and releases its subscription.
    goto('https://www.youtube.com/');
    transition();
    expect(lifecycle.isRunning('nav-probe')).toBe(false);
    expect(cm.getListenerStats().active).toBeLessThanOrEqual(baseline);

    // Re-entering the route starts the feature again with a fresh hook.
    calls.length = 0;
    goto(WATCH_B);
    transition();
    expect(calls).toHaveLength(1);
  });

  test('a watch-to-watch transition keeps a running feature and its hook', () => {
    const stops = [];
    const calls = [];
    const lifecycle = window.YouTubePlusFeatureRegistry.FeatureLifecycle;
    const handle = lifecycle.define({
      id: 'watch-probe',
      routes: ['watch'],
      start: ctx => ctx.onNavigate(() => calls.push(1), { phase: 'finish' }),
      stop: () => stops.push(1),
    });

    handle.sync();
    expect(handle.isRunning()).toBe(true);

    goto(WATCH_B);
    transition();
    expect(calls).toHaveLength(1);
    // Same route: the host does not restart it, so its own hook does the work.
    expect(stops).toHaveLength(0);
    expect(handle.isRunning()).toBe(true);
  });

  test('ctx.onNavigate falls back to the raw event without the utils helper', () => {
    const phases = [];
    const utils = window.YouTubeUtils;
    // A partial realm: the facade exists but without the shared listener
    // helper, and nothing emits the composed event.
    window.YouTubeUtils = { ...utils, navListener: undefined };
    const handle = window.YouTubePlusFeatureRegistry.FeatureLifecycle.define({
      id: 'fallback-probe',
      start: ctx => ctx.onNavigate(detail => phases.push(detail?.phase), { phase: 'all' }),
    });
    handle.sync();

    window.dispatchEvent(new CustomEvent('yp-navigate', { detail: { phase: 'finish' } }));
    window.dispatchEvent(new CustomEvent('yp-navigate', { detail: { phase: 'start' } }));
    expect(phases).toEqual(['finish', 'start']);

    // A dispatch with the other phase only is filtered out.
    const finishes = [];
    const finishHandle = window.YouTubePlusFeatureRegistry.FeatureLifecycle.define({
      id: 'fallback-finish',
      start: ctx => ctx.onNavigate(() => finishes.push(1), { phase: 'finish' }),
    });
    finishHandle.sync();
    window.dispatchEvent(new CustomEvent('yp-navigate', { detail: { phase: 'start' } }));
    expect(finishes).toHaveLength(0);
    window.dispatchEvent(new CustomEvent('yp-navigate', { detail: { phase: 'finish' } }));
    expect(finishes).toHaveLength(1);
  });

  test('ctx.onNavigate is a no-op without a subscriber or a live context', () => {
    const ctx = window.YouTubePlusFeatureRegistry.FeatureLifecycle.createContext('guard-probe');
    expect(() => ctx.onNavigate(null)()).not.toThrow();
    ctx.dispose();
    const inert = jest.fn();
    expect(() => ctx.onNavigate(inert)()).not.toThrow();
  });

  test('a shorts-to-shorts transition likewise stays running', () => {
    goto('https://www.youtube.com/shorts/aaaaaaaaaaa');
    const lifecycle = window.YouTubePlusFeatureRegistry.FeatureLifecycle;
    const handle = lifecycle.define({
      id: 'shorts-probe',
      routes: ['shorts'],
      start: () => {
        // The route gate is what this probe exercises.
      },
    });

    handle.sync();
    expect(handle.isRunning()).toBe(true);

    goto('https://www.youtube.com/shorts/bbbbbbbbbbb');
    transition();
    expect(handle.isRunning()).toBe(true);
  });

  test('a raw transition still sweeps page-scoped resources', () => {
    const pageScoped = jest.fn();
    cm.register(pageScoped);
    expect(cm.getListenerStats().active).toBeGreaterThan(0);

    document.dispatchEvent(new Event('yt-navigate-start'));

    expect(pageScoped).toHaveBeenCalledTimes(1);
  });
});
