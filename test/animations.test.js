/**
 * The Animations feature on the real chain: CleanupManager, SettingsStore,
 * FeatureRegistry and src/styles.js.
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');

function goTo(url) {
  const u = new URL(url);
  global.mockLocation({
    hostname: u.hostname,
    pathname: u.pathname,
    search: u.search,
    href: u.href,
  });
}

function navigate(url) {
  goTo(url);
  window.dispatchEvent(new CustomEvent('yp-history-navigate', { detail: { type: 'navigate' } }));
}

function load() {
  window.__YTP_TEST_HOOKS__ = true;
  require('../src/cleanup-manager.js');
  require('../src/utils.js');
  require('../src/settings-store.js');
  require('../src/styles.js');
  require('../src/safe-dom.js');
  require('../src/event-delegation.js');
  require('../src/i18n.js');
  require('../src/feature-registry.js');
}

const store = () => window.YouTubePlusSettingsStore;
const hooks = () => window.YouTubePlusAnimations.testHooks;
const has = () => window.YouTubePlusDesignSystem.StyleManager.has('motion');

/**
 * jsdom has no Web Animations. The motion engine keeps the browser's own
 * Document.getAnimations, which a bound function stands for: it prints as native.
 */
let running = [];
const run = (target, currentTime) => ({
  animationName: 'yp-card-in',
  currentTime,
  effect: { target },
});

describe('animations feature', () => {
  beforeEach(() => {
    jest.resetModules();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    localStorage.clear();
    goTo('https://www.youtube.com/');
    running = [];
    Document.prototype.getAnimations = (() => running).bind(null);
    load();
  });

  afterEach(() => {
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
    delete window.__YTP_TEST_HOOKS__;
    delete Document.prototype.getAnimations;
  });

  test('is off by default and adds no CSS', () => {
    expect(store().get('enableAnimations')).toBe(false);
    expect(has()).toBe(false);
  });

  test('turning it on adds its style and the spring tokens; turning it off removes both', () => {
    store().set('enableAnimations', true);
    expect(has()).toBe(true);
    expect(window.YouTubePlusDesignSystem.StyleManager.has('yp-motion-tokens')).toBe(true);
    const tokens = window.YouTubePlusDesignSystem.StyleManager.get('yp-motion-tokens');
    expect(tokens).toContain('--yp-spring-pill:linear(');
    expect(tokens).toMatch(/--yp-spring-pill-dur:\d+ms/);
    expect(tokens).toContain('--yp-spring-knob');

    store().set('enableAnimations', false);
    expect(has()).toBe(false);
    expect(window.YouTubePlusDesignSystem.StyleManager.has('yp-motion-tokens')).toBe(false);
  });

  test('a performanceMode switch left in storage by an older release no longer gates the bundle', () => {
    // Older releases persisted this master switch next to `enableAnimations`.
    // The store keeps keys it has no default for, so the value is still there
    // on an upgraded profile; nothing reads it any more.
    store().set('performanceMode', true);
    expect(store().get('performanceMode')).toBe(true);

    store().set('enableAnimations', true);
    expect(has()).toBe(true);
  });

  test('runs on YouTube pages and never on Music or Studio', () => {
    expect(hooks().ROUTES).not.toContain('music');
    expect(hooks().ROUTES).not.toContain('studio');
    store().set('enableAnimations', true);
    navigate('https://www.youtube.com/watch?v=abc');
    expect(has()).toBe(true);
  });

  test('ten on/off cycles leave nothing behind', () => {
    for (let i = 0; i < 10; i++) {
      store().set('enableAnimations', true);
      store().set('enableAnimations', false);
    }
    expect(has()).toBe(false);
  });

  test('uses the shared motion bundle, inside a no-preference query', () => {
    store().set('enableAnimations', true);
    const css = window.YouTubePlusDesignSystem.StyleManager.get('motion');
    expect(css).toContain('@media (prefers-reduced-motion:no-preference)');
    expect(css).not.toMatch(/@import|transition:all\b|will-change/);
    const defined = new Set([...css.matchAll(/@keyframes\s+([-\w]+)/g)].map(match => match[1]));
    for (const match of css.matchAll(/animation:\s*([-\w]+)/g)) {
      expect(defined.has(match[1])).toBe(true);
    }
  });

  test('cards enter on time, not on scroll, and leave no fill behind', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'styles', 'motion.css'), 'utf8');
    // S8 keeps the bundle to the CSS for YouTube's own UI; the YouTube+ surfaces
    // are driven by the motion engine. The ceiling covers staggered entrances and the skeleton shimmer.
    expect(Buffer.byteLength(css)).toBeLessThanOrEqual(4950);
    expect(css).toContain('yp-card-in');
    expect(css).toMatch(/animation:yp-card-in [^}]*backwards/);
    expect(css).not.toContain('animation-timeline');
    expect(css).not.toContain('yp-anim-rise');
    expect(css).not.toContain('view-transition');
    // A held transform moves everything fixed inside the channel page header.
    expect(css).not.toContain('ytd-browse #header');
    // A held `both` frame would keep the last frame and fight the element's own
    // state after the animation; entrances fill backwards only.
    expect(css).not.toMatch(/animation:[^;}]*\bboth\b/);
    // Comment and playlist rows join the card wave instead of a second rule.
    expect(css).not.toContain('yp-item-in');
    expect(css).toContain('ytd-comment-thread-renderer');
    const selector = hooks().CARD_SELECTOR;
    for (const part of [
      'ytd-rich-item-renderer',
      'ytd-video-renderer',
      'ytm-shorts-lockup-view-model',
      'yt-lockup-view-model',
    ]) {
      expect(selector).toContain(part);
    }
    // The shelf wrapper contains cards from the same list; animating both
    // would run two entrances on one visual unit.
    expect(selector).not.toContain('ytd-rich-section-renderer');
  });

  test('replays visible card animations and ignores other routes', () => {
    store().set('enableAnimations', true);
    const card = document.createElement('ytd-rich-item-renderer');
    const hidden = document.createElement('ytd-rich-item-renderer');
    hidden.style.display = 'none';
    document.body.append(card, hidden);
    Object.defineProperty(card, 'getClientRects', { configurable: true, value: () => [{}] });
    Object.defineProperty(hidden, 'getClientRects', { configurable: true, value: () => [] });

    const visibleAnimation = run(card, 120);
    const hiddenAnimation = run(hidden, 90);
    running = [visibleAnimation, hiddenAnimation];

    hooks().replayCardEntrance('home');
    expect(visibleAnimation.currentTime).toBe(0);
    expect(hiddenAnimation.currentTime).toBe(90);

    visibleAnimation.currentTime = 60;
    hooks().replayCardEntrance('shorts');
    expect(visibleAnimation.currentTime).toBe(60);
  });

  test('restarts a finished entrance without leaving an inline style', () => {
    store().set('enableAnimations', true);
    const card = document.createElement('ytd-rich-item-renderer');
    document.body.appendChild(card);
    Object.defineProperty(card, 'getClientRects', { configurable: true, value: () => [{}] });

    hooks().replayCardEntrance('home');
    expect(card.style.animationName).toBe('');
  });
});
