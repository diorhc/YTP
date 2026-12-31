/**
 * @jest-environment jsdom
 *
 * YouTube interface motion (§6): the delegated listeners, the lazily created
 * hover highlight and its removal with the Animations feature. The recipes are
 * local to the Animations IIFE in src/styles.js and reach tests through its
 * `testHooks.youtube` bag.
 */

const load = () => {
  jest.resetModules();
  window.__YTP_TEST_HOOKS__ = true;
  const exposeTestHooks = (facadeName, hooks) => {
    const facade = (window[facadeName] = window[facadeName] || {});
    facade.testHooks = hooks;
    Object.assign(facade, hooks);
  };
  window.YouTubeUtils = { ...(window.YouTubeUtils || {}), exposeTestHooks };
  require('../src/styles.js');
  return window.YouTubePlusAnimations.testHooks.youtube;
};

/** A feature context stand-in that records listeners, frames and disposers. */
const makeCtx = () => {
  /** @type {Array<[EventTarget, string, EventListener, AddEventListenerOptions | boolean | undefined]>} */
  const listeners = [];
  /** @type {Array<() => void>} */
  const disposers = [];
  /** @type {Array<() => void>} */
  const navigations = [];
  /** @type {Array<() => void>} */
  const frames = [];
  const ctx = {
    listeners,
    disposers,
    navigations,
    frames,
    listen: jest.fn((target, type, handler, options) => {
      target.addEventListener(type, handler, options);
      listeners.push([target, type, handler, options]);
      disposers.push(() => target.removeEventListener(type, handler, options));
    }),
    onNavigate: jest.fn(cb => navigations.push(cb)),
    onDispose: jest.fn(fn => disposers.push(fn)),
    style: jest.fn(),
    timeout: jest.fn((fn, _delay) => {
      frames.push(fn);
      return 1;
    }),
    dispose() {
      while (disposers.length) disposers.pop()();
    },
  };
  return ctx;
};

/** Run queued frame callbacks, as the browser would on the next frames. */
const runFrames = (ctx, count = 1) => {
  for (let i = 0; i < count; i++) {
    const frame = ctx.frames.shift();
    if (!frame) return;
    frame();
  }
};

const pointer = (target, type = 'pointerover') => {
  const event = new MouseEvent(type, { bubbles: true });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  target.dispatchEvent(event);
};

describe('YouTube interface motion', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.documentElement.style.cssText = '';
    document.documentElement.style.setProperty('--yp-dur-3', '220ms');
    // The recipe gives up after six frames; the test drives them itself.
    delete (/** @type {any} */ (window).YouTubePlusCleanupManager);
    delete (/** @type {any} */ (window).requestAnimationFrame);
    /** @type {any} */ (Element.prototype).animate = jest.fn(() => ({
      finished: new Promise(() => {}),
      cancel: jest.fn(),
    }));
  });

  afterEach(() => {
    delete (/** @type {any} */ (Element.prototype).animate);
    delete window.YouTubeUtils;
    delete window.__YTP_TEST_HOOKS__;
    delete window.YouTubePlusAnimations;
  });

  test('two delegated document listeners and one navigation listener, all released', () => {
    const M = load();
    const ctx = makeCtx();

    expect(M).toBeDefined();
    M.start(ctx);

    const types = ctx.listeners.map(([, type]) => type);
    expect(types).toEqual(['pointerover', 'click']);
    expect(ctx.listeners[1][3]).toMatchObject({ capture: true });
    expect(ctx.onNavigate).toHaveBeenCalledTimes(1);

    ctx.dispose();

    expect(document.body.querySelectorAll('.yp-hl')).toHaveLength(0);
    delete window.YouTubeUtils;
  });

  test('the hover highlight is created once per container and removed with the feature', () => {
    const M = load();
    const ctx = makeCtx();
    const menu = document.createElement('tp-yt-iron-dropdown');
    const popup = document.createElement('ytd-menu-popup-renderer');
    const item = document.createElement('ytd-menu-service-item-renderer');
    popup.appendChild(item);
    menu.appendChild(popup);
    document.body.appendChild(menu);

    M.start(ctx);
    pointer(item);

    expect(popup.classList.contains('yp-hl-host')).toBe(true);
    expect(popup.querySelectorAll('.yp-hl')).toHaveLength(1);

    pointer(item);
    expect(popup.querySelectorAll('.yp-hl')).toHaveLength(1);
    expect(ctx.listeners).toHaveLength(2);

    ctx.dispose();
    expect(document.querySelectorAll('.yp-hl')).toHaveLength(0);
    expect(popup.classList.contains('yp-hl-host')).toBe(false);
  });

  test('a navigation resets the highlight instead of leaving it lit', () => {
    const M = load();
    const ctx = makeCtx();
    const menu = document.createElement('tp-yt-iron-dropdown');
    const popup = document.createElement('ytd-menu-popup-renderer');
    const item = document.createElement('ytd-menu-service-item-renderer');
    popup.appendChild(item);
    menu.appendChild(popup);
    document.body.appendChild(menu);

    M.start(ctx);
    pointer(item);
    const marker = /** @type {HTMLElement} */ (popup.querySelector('.yp-hl'));
    expect(marker.style.opacity).toBe('1');

    for (const navigate of ctx.navigations) navigate();
    expect(marker.style.opacity).toBe('0');
    ctx.dispose();
  });

  test('a chip click slides the pill once YouTube selects the next chip', () => {
    const M = load();
    const ctx = makeCtx();
    const bar = document.createElement('ytd-feed-filter-chip-bar-renderer');
    const first = document.createElement('yt-chip-cloud-chip-renderer');
    const second = document.createElement('yt-chip-cloud-chip-renderer');
    first.setAttribute('aria-selected', 'true');
    bar.append(first, second);
    document.body.appendChild(bar);

    M.start(ctx);
    second.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // YouTube marks the new selection after the click handler returns.
    first.removeAttribute('aria-selected');
    second.setAttribute('aria-selected', 'true');
    runFrames(ctx);

    expect(Element.prototype.animate).toHaveBeenCalled();
    ctx.dispose();
  });

  test('a chip whose selection never changes is dropped after six frames', () => {
    const M = load();
    const ctx = makeCtx();
    const bar = document.createElement('ytd-feed-filter-chip-bar-renderer');
    const chip = document.createElement('yt-chip-cloud-chip-renderer');
    chip.setAttribute('aria-selected', 'true');
    bar.appendChild(chip);
    document.body.appendChild(bar);

    M.start(ctx);
    chip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    runFrames(ctx, 6);

    expect(Element.prototype.animate).not.toHaveBeenCalled();
    expect(ctx.frames).toHaveLength(0);
    ctx.dispose();
  });

  test('an expansion click animates the box to its new height', () => {
    const M = load();
    const ctx = makeCtx();
    const box = document.createElement('ytd-expander');
    let height = 20;
    box.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: 0,
      bottom: height,
      width: 0,
      height,
      x: 0,
      y: 0,
    });
    const toggle = document.createElement('button');
    toggle.id = 'more';
    box.appendChild(toggle);
    document.body.appendChild(box);

    M.start(ctx);
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    height = 80;
    runFrames(ctx);

    const [frames] = /** @type {any} */ (Element.prototype.animate).mock.calls[0];
    expect(frames).toEqual([{ height: '20px' }, { height: '80px' }]);
    ctx.dispose();
  });

  test('a click outside a recipe does nothing', () => {
    const M = load();
    const ctx = makeCtx();
    const plain = document.createElement('div');
    document.body.appendChild(plain);

    M.start(ctx);
    plain.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(Element.prototype.animate).not.toHaveBeenCalled();
    expect(ctx.frames).toHaveLength(0);
    ctx.dispose();
  });

  test('without the feature there is no highlight and no listener', () => {
    load();
    const menu = document.createElement('tp-yt-iron-dropdown');
    const popup = document.createElement('ytd-menu-popup-renderer');
    const item = document.createElement('ytd-menu-service-item-renderer');
    popup.appendChild(item);
    menu.appendChild(popup);
    document.body.appendChild(menu);

    pointer(item);
    expect(document.querySelectorAll('.yp-hl')).toHaveLength(0);
    expect(popup.classList.contains('yp-hl-host')).toBe(false);
  });

  test('a non-recipe container is left alone', () => {
    const M = load();
    const ctx = makeCtx();
    const plain = document.createElement('div');
    const child = document.createElement('span');
    plain.appendChild(child);
    document.body.appendChild(plain);

    M.start(ctx);
    pointer(child);

    expect(document.querySelectorAll('.yp-hl')).toHaveLength(0);
    ctx.dispose();
  });
});
