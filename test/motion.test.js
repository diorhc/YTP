/**
 * @jest-environment jsdom
 *
 * The motion engine on the real module (src/styles.js, `@motion-core` block),
 * with Web Animations mocked: jsdom has no `Element.animate`. The assertions are
 * about observable behaviour: what runs, what the end state is, and that a newer
 * interaction wins over an older one.
 */

const load = () => {
  jest.resetModules();
  require('../src/styles.js');
  return window.YouTubePlusMotion;
};

/** A controllable stand-in for an Animation. */
const makeAnimation = () => {
  /** @type {(value?: unknown) => void} */
  let resolve;
  /** @type {(reason?: unknown) => void} */
  let reject;
  const finished = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {
    finished,
    cancel: jest.fn(),
    resolve: () => resolve(),
    reject: () => reject(new Error('cancelled')),
  };
};

/** @type {ReturnType<typeof makeAnimation>[]} */
let animations;

/** Live motion: `--yp-dur-3` is not 0s and animate exists. */
const enableMotion = (motionOn = true) => {
  document.documentElement.style.setProperty('--yp-dur-3', motionOn ? '220ms' : '0s');
};

describe('motion engine', () => {
  beforeEach(() => {
    animations = [];
    document.documentElement.style.cssText = '';
    /** @type {any} */ (Element.prototype).animate = jest.fn(() => {
      const animation = makeAnimation();
      animations.push(animation);
      return animation;
    });
    enableMotion(true);
  });

  afterEach(() => {
    delete (/** @type {any} */ (Element.prototype).animate);
    delete (/** @type {any} */ (Element.prototype).getAnimations);
    delete (/** @type {any} */ (Document.prototype).getAnimations);
  });

  test('spring converges to 1, is cached, and produces a valid linear() curve', () => {
    const M = load();
    const pill = M.spring('pill');
    expect(M.spring('pill')).toBe(pill); // solved once
    expect(M.spring('unknown')).toEqual(M.spring('pill')); // documented fallback
    expect(pill.easing.startsWith('linear(0,')).toBe(true);
    expect(pill.easing.endsWith(',1)')).toBe(true);
    const values = pill.easing.slice('linear('.length, -1).split(',').map(Number);
    expect(values.every(value => Number.isFinite(value) && value >= 0 && value <= 1.2)).toBe(true);
    expect(pill.duration).toBeGreaterThan(100);
    expect(pill.duration).toBeLessThan(3000);
    const css = M.tokensCss();
    expect(css).toContain(`--yp-spring-pill:${pill.easing}`);
    expect(css).toContain(`--yp-spring-pill-dur:${pill.duration}ms`);
    expect(css).toContain('--yp-spring-knob');
  });

  test('with --yp-dur-3: 0s nothing animates and the end state is already there', async () => {
    const M = load();
    enableMotion(false);
    const el = document.createElement('div');
    document.body.appendChild(el);
    expect(M.live()).toBe(false);

    M.enter(el, 'toast');
    expect(Element.prototype.animate).not.toHaveBeenCalled();

    const done = jest.fn();
    await M.exit(el, 'toast', done);
    expect(done).toHaveBeenCalledTimes(1);
    expect(Element.prototype.animate).not.toHaveBeenCalled();

    // A swap applies its state in the same turn.
    const stage = document.createElement('div');
    for (let i = 0; i < 2; i += 1) stage.appendChild(document.createElement('section'));
    await M.swap(stage, stage.children[1]);
    expect(/** @type {HTMLElement} */ (stage.children[0]).hidden).toBe(true);
    expect(/** @type {HTMLElement} */ (stage.children[1]).hidden).toBe(false);
  });

  test('highlight delegates, so an item added after creation is found', () => {
    const M = load();
    enableMotion(false);
    const box = document.createElement('div');
    box.className = 'row';
    document.body.appendChild(box);

    const hl = M.highlight(box, { item: '.chip', hover: true });
    expect(box.firstElementChild?.classList.contains('yp-hl')).toBe(true);

    const chip = document.createElement('button');
    chip.className = 'chip';
    box.appendChild(chip);
    const event = new Event('pointerover', { bubbles: true });
    Object.defineProperty(event, 'pointerType', { value: 'mouse' });
    chip.dispatchEvent(event);

    const marker = /** @type {HTMLElement} */ (box.querySelector('.yp-hl'));
    expect(marker.style.opacity).toBe('1');
    expect(marker.style.translate).not.toBe('');

    hl.destroy();
    expect(box.querySelector('.yp-hl')).toBeNull();
  });

  test('with only the always-on base bundle, the marker stays out of the flex row', () => {
    // Animations off (the default) means no `motion` bundle; the tab bar's
    // marker must still be absolute, or it takes a flex slot and shifts tabs.
    const bundles = require('../styles/bundles.json');
    expect(bundles.motion).not.toContain('.yp-hl{');
    const style = document.createElement('style');
    style.textContent = bundles.base;
    document.head.appendChild(style);
    const M = load();
    enableMotion(false);
    const row = document.createElement('div');
    row.style.display = 'flex';
    const tab = document.createElement('a');
    tab.className = 'tab';
    row.appendChild(tab);
    document.body.appendChild(row);

    const hl = M.highlight(row, { item: '.tab', hover: true });
    const marker = /** @type {HTMLElement} */ (row.querySelector('.yp-hl'));
    expect(getComputedStyle(marker).position).toBe('absolute');
    expect(getComputedStyle(marker).pointerEvents).toBe('none');
    expect(getComputedStyle(row).position).toBe('relative');

    hl.destroy();
    row.remove();
    style.remove();
  });

  test('YouTube popup menus take the material only in the glass style', () => {
    const style = document.createElement('style');
    style.textContent = require('../styles/bundles.json').popups;
    document.head.appendChild(style);
    const dropdown = document.createElement('tp-yt-iron-dropdown');
    const menus = ['ytd-menu-popup-renderer', 'yt-sheet-view-model'].map(tag =>
      dropdown.appendChild(document.createElement(tag))
    );
    const layout = menus[1].appendChild(document.createElement('yt-contextual-sheet-layout'));
    document.body.appendChild(dropdown);
    const root = document.documentElement;

    root.setAttribute('data-yp-style', 'glass');
    for (const menu of menus) expect(getComputedStyle(menu).boxShadow).toMatch(/^inset/);
    expect(getComputedStyle(layout).backgroundColor).toBe('rgba(0, 0, 0, 0)');

    root.setAttribute('data-yp-style', 'solid');
    for (const menu of menus) expect(getComputedStyle(menu).boxShadow).not.toMatch(/^inset/);

    root.removeAttribute('data-yp-style');
    dropdown.remove();
    style.remove();
  });

  test('dialogs, toasts and tooltips take the material only in the glass style', () => {
    const style = document.createElement('style');
    style.textContent = require('../styles/bundles.json').popups;
    document.head.appendChild(style);
    const host = document.body.appendChild(document.createElement('div'));
    const add = (tag, cls, parent = host) => {
      const el = parent.appendChild(document.createElement(tag));
      el.className = cls;
      return el;
    };
    const dialog = add('tp-yt-paper-dialog', '');
    const inner = add('dialog-layout', 'ytSpecDialogLayoutHost', dialog);
    const tooltip = add('div', 'tp-yt-paper-tooltip', add('tp-yt-paper-tooltip', ''));
    tooltip.id = 'tooltip';
    const surfaces = [dialog, tooltip, add('snackbar-view-model', 'snackbarViewModelHost')];
    const root = document.documentElement;

    root.setAttribute('data-yp-style', 'glass');
    for (const el of surfaces) expect(getComputedStyle(el).boxShadow).toMatch(/^inset/);
    expect(getComputedStyle(inner).backgroundColor).toBe('rgba(0, 0, 0, 0)');

    root.setAttribute('data-yp-style', 'solid');
    for (const el of surfaces) expect(getComputedStyle(el).boxShadow).not.toMatch(/^inset/);

    root.removeAttribute('data-yp-style');
    host.remove();
    style.remove();
  });

  test('the guide drawer takes the material only in the glass style', () => {
    const style = document.createElement('style');
    style.textContent = require('../styles/bundles.json').base;
    document.head.appendChild(style);
    const drawer = document.createElement('tp-yt-app-drawer');
    drawer.id = 'guide';
    const container = drawer.appendChild(document.createElement('div'));
    container.id = 'contentContainer';
    const content = container.appendChild(document.createElement('div'));
    content.id = 'guide-content';
    content.style.backgroundColor = 'rgb(15, 15, 15)';
    document.body.appendChild(drawer);
    const root = document.documentElement;

    root.setAttribute('data-yp-style', 'glass');
    expect(getComputedStyle(container).boxShadow).toMatch(/^inset/);

    root.setAttribute('data-yp-style', 'solid');
    expect(getComputedStyle(container).boxShadow).not.toMatch(/^inset/);

    root.removeAttribute('data-yp-style');
    drawer.remove();
    style.remove();
  });

  test('stop cancels a held animation even when the page hides it from getAnimations', () => {
    const M = load();
    const el = document.createElement('div');
    el.style.opacity = '1';
    document.body.appendChild(el);

    /** @type {any} */ (Element.prototype).animate = jest.fn((frames, options) => {
      const before = el.style.opacity;
      const animation = {
        finished: new Promise(() => {}),
        cancel: jest.fn(() => {
          el.style.opacity = before;
        }),
      };
      if (options && options.fill === 'forwards') {
        const last = frames[frames.length - 1] || {};
        if (last.opacity !== undefined) el.style.opacity = String(last.opacity);
      }
      return animation;
    });
    // YouTube's polyfill only sees its own animations, never the native one.
    /** @type {any} */ (Element.prototype).getAnimations = () => [];

    M.play(el, [{ opacity: 1 }, { opacity: 0 }], { hold: true });
    expect(getComputedStyle(el).opacity).toBe('0');

    M.stop(el);
    expect(getComputedStyle(el).opacity).toBe('1');
  });

  test('stop leaves CSS animations alone unless the caller opts in', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const cssAnimation = { effect: { target: el }, cancel: jest.fn() };
    // A bound function stringifies as native, so the engine accepts it as the
    // reader it captured before YouTube's polyfill took over.
    /** @type {any} */ (Document.prototype).getAnimations = /** @type {any} */ (
      function () {
        return [cssAnimation];
      }.bind(null)
    );
    const M = load();

    M.stop(el);
    expect(cssAnimation.cancel).not.toHaveBeenCalled();

    M.stop(el, { css: true });
    expect(cssAnimation.cancel).toHaveBeenCalledTimes(1);
  });

  test('the registry forgets an animation without hold when it finishes', async () => {
    const M = load();
    const el = document.createElement('div');
    document.body.appendChild(el);

    M.play(el, [{ opacity: 1 }, { opacity: 0 }]);
    const animation = /** @type {ReturnType<typeof makeAnimation>} */ (animations.at(-1));
    animation.resolve();
    await Promise.resolve();
    await Promise.resolve();

    M.stop(el);
    expect(animation.cancel).not.toHaveBeenCalled();
  });

  test('a held frame survives finish and stop releases it without a native reader', async () => {
    // The engine is built while YouTube's polyfill owns getAnimations and the
    // native reader is not available, so only the registry can undo the frame.
    /** @type {any} */ (Document.prototype).getAnimations = () => [];
    /** @type {any} */ (Element.prototype).getAnimations = () => [];
    const M = load();
    const el = document.createElement('div');
    el.style.opacity = '1';
    document.body.appendChild(el);

    /** @type {any} */
    let animation;
    /** @type {any} */ (Element.prototype).animate = jest.fn((frames, options) => {
      const before = el.style.opacity;
      /** @type {(value?: unknown) => void} */
      let resolve;
      const finished = new Promise(res => {
        resolve = res;
      });
      animation = {
        finished,
        resolve,
        cancel: jest.fn(() => {
          el.style.opacity = before;
        }),
      };
      if (options && options.fill === 'forwards') {
        const last = frames[frames.length - 1] || {};
        if (last.opacity !== undefined) el.style.opacity = String(last.opacity);
      }
      return animation;
    });

    M.play(el, [{ opacity: 1 }, { opacity: 0 }], { hold: true });
    expect(getComputedStyle(el).opacity).toBe('0');

    animation.resolve();
    await animation.finished;
    await Promise.resolve();
    expect(getComputedStyle(el).opacity).toBe('0');

    M.stop(el);
    expect(animation.cancel).toHaveBeenCalledTimes(1);
    expect(getComputedStyle(el).opacity).toBe('1');
  });

  test('the registry forgets a cancelled animation and stop is idempotent', () => {
    const M = load();
    const el = document.createElement('div');
    document.body.appendChild(el);

    M.play(el, [{ opacity: 1 }, { opacity: 0 }], { hold: true });
    const animation = /** @type {ReturnType<typeof makeAnimation>} */ (animations[0]);
    M.stop(el);
    expect(animation.cancel).toHaveBeenCalledTimes(1);

    M.stop(el);
    expect(animation.cancel).toHaveBeenCalledTimes(1);
  });

  test('a second play on the same element keeps both animations', () => {
    const M = load();
    const el = document.createElement('div');
    document.body.appendChild(el);

    M.play(el, [{ opacity: 1 }, { opacity: 0 }], { hold: true });
    M.play(el, [{ scale: 1 }, { scale: 1.1 }], { hold: true });
    M.stop(el);

    expect(animations).toHaveLength(2);
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
    expect(animations[1].cancel).toHaveBeenCalledTimes(1);
  });

  test('stop cancels a registry animation after the element left the DOM', () => {
    const M = load();
    const el = document.createElement('div');
    document.body.appendChild(el);

    M.play(el, [{ opacity: 1 }, { opacity: 0 }], { hold: true });
    const animation = /** @type {ReturnType<typeof makeAnimation>} */ (animations[0]);
    el.remove();

    M.stop(el);
    expect(animation.cancel).toHaveBeenCalledTimes(1);
  });

  test('highlight makes its box the containing block and releases it', () => {
    const M = load();
    const box = document.createElement('div');
    document.body.appendChild(box);

    const hl = M.highlight(box, { item: '.chip' });
    expect(box.classList.contains('yp-hl-host')).toBe(true);

    hl.destroy();
    expect(box.classList.contains('yp-hl-host')).toBe(false);
  });

  test('highlight leaves a positioned box without a host class', () => {
    const M = load();
    const box = document.createElement('div');
    box.style.position = 'absolute';
    document.body.appendChild(box);

    const hl = M.highlight(box, { item: '.chip' });
    expect(box.classList.contains('yp-hl-host')).toBe(false);
    expect(getComputedStyle(box).position).toBe('absolute');
    expect(box.querySelector('.yp-hl')).not.toBeNull();
    // It is marked all the same: its items must not paint a second highlight.
    expect(box.hasAttribute('data-yp-hl')).toBe(true);

    hl.destroy();
    expect(box.hasAttribute('data-yp-hl')).toBe(false);
    expect(box.classList.contains('yp-hl-host')).toBe(false);
    expect(getComputedStyle(box).position).toBe('absolute');
  });

  test('highlight leaves a host class it did not add', () => {
    const M = load();
    const box = document.createElement('div');
    box.classList.add('yp-hl-host');
    document.body.appendChild(box);

    const hl = M.highlight(box, { item: '.chip' });
    hl.destroy();
    expect(box.classList.contains('yp-hl-host')).toBe(true);
  });

  test('a second swap during the exit wins: the skipped panel never shows', async () => {
    const M = load();
    const stage = document.createElement('div');
    const first = document.createElement('section');
    const second = document.createElement('section');
    const third = document.createElement('section');
    for (const panel of [first, second, third]) {
      panel.getClientRects = () => [/** @type {DOMRect} */ ({ width: 10, height: 10 })];
      stage.appendChild(panel);
    }
    document.body.appendChild(stage);
    first.hidden = false;
    second.hidden = true;
    third.hidden = true;

    const shown = jest.fn();
    const show = () => {
      first.hidden = true;
      second.hidden = true;
      third.hidden = false;
    };
    const firstSwap = M.swap(stage, second, { apply: () => (shown('second'), show()) });
    const secondSwap = M.swap(stage, third, { apply: () => (shown('third'), show()) });
    // Release every queued animation, including both exit phases.
    for (const animation of animations) animation.resolve();
    await Promise.all([firstSwap, secondSwap]);

    expect(shown.mock.calls.map(call => call[0])).not.toContain('second');
    expect(shown).toHaveBeenCalledWith('third');
    expect(third.hidden).toBe(false);
  });

  test('a swap whose exit never reports finishing still shows the next panel', async () => {
    const M = load();
    const stage = document.createElement('div');
    const first = document.createElement('section');
    const second = document.createElement('section');
    first.getClientRects = () => [/** @type {DOMRect} */ ({ width: 10, height: 10 })];
    stage.append(first, second);
    document.body.appendChild(stage);
    second.hidden = true;

    const apply = jest.fn(() => {
      first.hidden = true;
      second.hidden = false;
    });
    // No animation is ever resolved: the browser never settles the exit frame.
    await M.swap(stage, second, { apply });

    expect(apply).toHaveBeenCalledTimes(1);
    expect(second.hidden).toBe(false);
    // The held exit frame on the old panel was dropped.
    expect(animations[0].cancel).toHaveBeenCalled();
  });

  test('a swap exit holds no end frame, so a missed cancel cannot blank the panel later', async () => {
    const M = load();
    const stage = document.createElement('div');
    const first = document.createElement('section');
    const second = document.createElement('section');
    first.getClientRects = () => [/** @type {DOMRect} */ ({ width: 10, height: 10 })];
    stage.append(first, second);
    document.body.appendChild(stage);
    second.hidden = true;

    await M.swap(stage, second, {
      apply: () => {
        first.hidden = true;
        second.hidden = false;
      },
    });
    const calls = /** @type {any} */ (Element.prototype.animate).mock;
    const exitIndex = calls.instances.indexOf(first);
    expect(exitIndex).toBeGreaterThanOrEqual(0);
    expect(calls.calls[exitIndex][1].fill).not.toBe('forwards');
  });

  test('Classic uses its own quiet preset, and leaves faster than it enters', async () => {
    const M = load();
    const el = document.createElement('div');
    document.body.appendChild(el);
    const calls = /** @type {any} */ (Element.prototype.animate).mock.calls;

    M.enter(el, 'modal');
    expect(JSON.stringify(calls[0][0])).toContain('rotateX');

    document.documentElement.setAttribute('data-yp-variant', 'classic');
    try {
      M.enter(el, 'modal');
      const exiting = M.exit(el, 'modal', jest.fn());
      const [enter, exit] = calls.slice(1);
      expect(JSON.stringify([enter[0], exit[0]])).not.toMatch(/rotate|blur/);
      expect(enter[1].duration).toBeLessThanOrEqual(300);
      expect(exit[1].duration).toBeLessThan(enter[1].duration);
      animations.at(-1).resolve();
      await exiting;
    } finally {
      document.documentElement.removeAttribute('data-yp-variant');
    }
  });

  describe('a menu that grows out of its button', () => {
    const box = (left, top, width, height) => () => ({ left, top, width, height });
    /** @type {HTMLElement} */
    let button;
    /** @type {HTMLElement} */
    let menu;
    const calls = () => /** @type {any} */ (Element.prototype.animate).mock.calls;

    beforeEach(() => {
      // jsdom has no DOMMatrixReadOnly: a menu centred with translateX(-50%).
      /** @type {any} */ (window).DOMMatrixReadOnly = class {
        e = -100;
        f = 0;
      };
      button = document.body.appendChild(document.createElement('button'));
      button.getBoundingClientRect = /** @type {any} */ (box(300, 80, 40, 40));
      menu = document.body.appendChild(document.createElement('div'));
      menu.getBoundingClientRect = /** @type {any} */ (box(220, 130, 200, 400));
    });

    afterEach(() => {
      delete (/** @type {any} */ (window).DOMMatrixReadOnly);
      document.documentElement.removeAttribute('data-yp-variant');
      button.remove();
      menu.remove();
    });

    test('it starts at the size and centre of the button and returns there', async () => {
      const M = load();
      const done = jest.fn();
      M.enter(menu, 'pop', button);

      // 320 (button centre) - 220 (menu) - 100 (its own translate); 100 - 130.
      expect(menu.style.transformOrigin).toBe('0px -30px');
      const grow = calls().find(([frames]) => 'scale' in frames[0]);
      expect(grow[0]).toEqual([{ scale: '0.200 0.100' }, { scale: '1' }]);
      // A blur keeps the whole run off the compositor.
      expect(JSON.stringify(calls().map(([frames]) => frames))).not.toContain('blur');

      const leaving = M.exit(menu, 'pop', done);
      expect(calls().at(-1)[0].at(-1)).toEqual({ opacity: 0, scale: '0.200 0.100' });
      expect(menu.style.pointerEvents).toBe('none');
      expect(done).not.toHaveBeenCalled();
      animations.at(-1).resolve();
      await leaving;
      expect(done).toHaveBeenCalledTimes(1);
      expect(menu.style.pointerEvents).toBe('');
    });

    test('turned round half way, it carries on from where it is', async () => {
      const M = load();
      const done = jest.fn();
      M.enter(menu, 'pop', button);
      const real = window.getComputedStyle;
      const half = jest.spyOn(window, 'getComputedStyle').mockImplementation(el => {
        const style = real.call(window, el);
        if (el !== menu) return style;
        return /** @type {any} */ ({ opacity: '0.5', scale: '0.6 0.4', transform: 'none' });
      });
      try {
        const leaving = M.exit(menu, 'pop', done);
        expect(calls().at(-1)[0][0]).toEqual({ opacity: 0.5, scale: '0.6 0.4' });
        M.enter(menu, 'pop', button);
        expect(calls().at(-1)[0][0]).toEqual({ scale: '0.6 0.4' });
        expect(menu.style.pointerEvents).toBe('');
        for (const animation of animations) animation.resolve();
        await leaving;
        expect(done).not.toHaveBeenCalled();
      } finally {
        half.mockRestore();
      }
    });

    test('in Classic it only leans towards the button, a tall menu no further than a short one', async () => {
      const M = load();
      const done = jest.fn();
      document.documentElement.setAttribute('data-yp-variant', 'classic');
      const height = jest.spyOn(menu, 'offsetHeight', 'get').mockReturnValue(100);
      M.enter(menu, 'pop', button);
      expect(menu.style.transformOrigin).toBe('0px -30px');
      expect(calls().at(-1)).toEqual([
        [{ scale: '0.950' }, { scale: '1' }],
        expect.objectContaining({ duration: 180 }),
      ]);
      height.mockReturnValue(480);
      M.enter(menu, 'pop', button);
      expect(calls().at(-1)[0][1]).toEqual({ scale: '1' });
      expect(JSON.stringify(calls().map(([frames]) => frames))).not.toMatch(/blur|translate/);

      const leaving = M.exit(menu, 'pop', done);
      expect(calls().at(-1)[0].at(-1)).toEqual({ opacity: 0, scale: '0.975' });
      expect(calls().at(-1)[1].duration).toBe(100);
      // Short enough to stay under the pointer.
      expect(menu.style.pointerEvents).toBe('');
      animations.at(-1).resolve();
      await leaving;
      expect(done).toHaveBeenCalledTimes(1);
      height.mockRestore();
    });

    test('a missing button and motion off keep the plain entrance', () => {
      const M = load();
      M.enter(menu, 'pop', null);
      expect(calls().at(-1)[0][0].filter).toBe('blur(4px)');

      button.getBoundingClientRect = /** @type {any} */ (box(0, 0, 0, 0));
      M.enter(menu, 'pop', button);
      expect(calls().at(-1)[0][0].filter).toBe('blur(4px)');

      button.getBoundingClientRect = /** @type {any} */ (box(300, 80, 40, 40));
      document.documentElement.setAttribute('data-yp-variant', 'classic');
      M.enter(menu, 'pop', null);
      expect(calls().at(-1)[0][0]).toEqual({ opacity: 0, scale: 0.96, translate: '0 4px' });
      expect(menu.style.transformOrigin).toBe('');

      enableMotion(false);
      const before = calls().length;
      M.enter(menu, 'pop', button);
      expect(calls()).toHaveLength(before);
    });
  });

  test('dropping the CSS entrance of a dialog keeps the fade of its backdrop', () => {
    const el = document.body.appendChild(document.createElement('div'));
    const own = { effect: { target: el }, cancel: jest.fn() };
    const backdrop = { effect: { target: el, pseudoElement: '::backdrop' }, cancel: jest.fn() };
    /** @type {any} */ (Document.prototype).getAnimations = /** @type {any} */ (
      function () {
        return [own, backdrop];
      }.bind(null)
    );
    const M = load();

    // Vision keeps the entrance unless the caller asks; Classic never doubles it.
    M.enter(el, 'modal');
    expect(own.cancel).not.toHaveBeenCalled();
    document.documentElement.setAttribute('data-yp-variant', 'classic');
    M.enter(el, 'modal');
    expect(own.cancel).toHaveBeenCalledTimes(1);
    M.stop(el, { css: true });
    expect(own.cancel).toHaveBeenCalledTimes(2);
    expect(backdrop.cancel).not.toHaveBeenCalled();
    document.documentElement.removeAttribute('data-yp-variant');
  });

  test('exit calls done exactly once and drops the held frame', async () => {
    const M = load();
    const el = document.createElement('div');
    document.body.appendChild(el);
    const done = jest.fn();

    const leaving = M.exit(el, 'modal', done);
    expect(animations).toHaveLength(1);
    // Holding the end frame until the caller hides the element.
    const options = /** @type {any} */ (Element.prototype.animate).mock.calls[0][1];
    expect(options.fill).toBe('forwards');

    animations[0].resolve();
    await leaving;
    expect(done).toHaveBeenCalledTimes(1);
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
  });

  test('exit calls done even when the browser never settles the animation', async () => {
    const M = load();
    const el = document.createElement('div');
    document.body.appendChild(el);
    const done = jest.fn();

    // Never resolved: an open dialog would otherwise stay invisible on top.
    await M.exit(el, 'modal', done);
    expect(done).toHaveBeenCalledTimes(1);
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
  });

  test('exit still calls done once when the animation is interrupted', async () => {
    const M = load();
    const el = document.createElement('div');
    document.body.appendChild(el);
    const done = jest.fn();

    const leaving = M.exit(el, 'toast', done);
    animations[0].reject();
    await leaving;
    expect(done).toHaveBeenCalledTimes(1);
  });

  test('a surface reopened while it leaves is not hidden by the old exit', async () => {
    const M = load();
    const el = document.body.appendChild(document.createElement('div'));
    const hide = jest.fn();

    const exiting = M.exit(el, 'pop', hide);
    expect(M.leaving(el)).toBe(true);
    animations[0].cancel.mockImplementation(() => animations[0].reject());
    M.enter(el, 'pop');
    await exiting;
    expect(hide).not.toHaveBeenCalled();
    expect(M.leaving(el)).toBe(false);

    // The next exit is an ordinary one.
    const again = M.exit(el, 'pop', hide);
    animations.at(-1).resolve();
    await again;
    expect(hide).toHaveBeenCalledTimes(1);
  });

  test('dismiss keeps the dialog open for its exit and closes it once', async () => {
    const M = load();
    const dialog = /** @type {any} */ (document.body.appendChild(document.createElement('dialog')));
    dialog.open = true;
    dialog.close = jest.fn(() => {
      dialog.open = false;
    });
    const cancel = new Event('cancel', { cancelable: true });
    dialog.addEventListener('cancel', e => M.dismiss(dialog, e));

    dialog.dispatchEvent(cancel);
    M.dismiss(dialog);
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialog.close).not.toHaveBeenCalled();
    expect(animations).toHaveLength(1);
    animations[0].resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(dialog.close).toHaveBeenCalledTimes(1);
  });

  test('a window that grew out of a button goes back into it before its dialog closes', async () => {
    const M = load();
    /** @type {any} */ (window).DOMMatrixReadOnly = class {
      e = 0;
      f = 0;
    };
    const rect = (left, top, width, height) => () => ({ left, top, width, height });
    const button = document.body.appendChild(document.createElement('button'));
    button.getBoundingClientRect = /** @type {any} */ (rect(100, 80, 40, 40));
    const dialog = document.body.appendChild(document.createElement('dialog'));
    const shell = dialog.appendChild(document.createElement('div'));
    shell.getBoundingClientRect = /** @type {any} */ (rect(300, 200, 400, 400));
    dialog.open = true;
    dialog.close = jest.fn(() => {
      dialog.open = false;
    });
    const calls = /** @type {any} */ (Element.prototype.animate).mock;
    try {
      M.enter(shell, 'modal', button);
      expect(shell.style.transformOrigin).toBe('-180px -100px');
      M.dismiss(dialog, null, shell);
      expect(calls.contexts.at(-1)).toBe(shell);
      expect(calls.calls.at(-1)[0].at(-1)).toEqual({ opacity: 0, scale: '0.100 0.100' });
      expect(dialog.inert).toBe(true);
      expect(dialog.close).not.toHaveBeenCalled();
      M.dismiss(dialog, null, shell); // a second Escape changes nothing
      animations.at(-1).resolve();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(dialog.close).toHaveBeenCalledTimes(1);

      // A window without a button leaves as a whole dialog, as in Classic.
      dialog.open = true;
      M.enter(shell, 'modal');
      M.dismiss(dialog, null, shell);
      expect(calls.contexts.at(-1)).toBe(dialog);
    } finally {
      delete (/** @type {any} */ (window).DOMMatrixReadOnly);
    }
  });

  test('without motion dismiss closes at once and leaves Escape to the browser', () => {
    const M = load();
    enableMotion(false);
    const dialog = /** @type {any} */ (document.body.appendChild(document.createElement('dialog')));
    dialog.open = true;
    dialog.close = jest.fn();
    const cancel = new Event('cancel', { cancelable: true });
    dialog.addEventListener('cancel', e => M.dismiss(dialog, e));

    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(false);
    expect(dialog.close).not.toHaveBeenCalled();
    M.dismiss(dialog);
    expect(dialog.close).toHaveBeenCalledTimes(1);
  });

  test('an interrupted height run does not lift the clip of the next one', async () => {
    const M = load();
    const box = document.body.appendChild(document.createElement('div'));
    let height = 10;
    box.getBoundingClientRect = () => /** @type {any} */ ({ height });

    const first = M.height(box, () => {
      height = 40;
    });
    animations[0].cancel.mockImplementation(() => animations[0].reject());
    const second = M.height(box, () => {
      height = 80;
    });
    await first;
    expect(box.style.overflow).toBe('clip');
    animations[1].resolve();
    await second;
    expect(box.style.overflow).toBe('');
  });

  test('no spring runs longer than the 600ms the design contract allows', () => {
    const M = load();
    const names = ['pill', 'snap', 'pop', 'soft', 'toast', 'knob', 'item'];
    const over = names.filter(name => M.spring(name).duration > 600);
    expect(over).toEqual([]);
    // Modals and wave items carry most of the entrance: kept under 450ms.
    expect(M.spring('soft').duration).toBeLessThanOrEqual(450);
    expect(M.spring('item').duration).toBeLessThanOrEqual(450);
  });

  test('wave animates at most 12 items, with a staggered delay', () => {
    const M = load();
    const items = Array.from({ length: 15 }, () => document.createElement('div'));
    M.wave(items);
    expect(Element.prototype.animate).toHaveBeenCalledTimes(12);
    const delays = animations.map(
      (_, index) => /** @type {any} */ (Element.prototype.animate).mock.calls[index][1].delay
    );
    expect(delays[0]).toBe(60);
    expect(delays[1]).toBe(88);
    expect(delays[11]).toBe(60 + 11 * 28);
  });

  test('roll keeps one value in the slot when motion is off', () => {
    const M = load();
    enableMotion(false);
    const slot = document.createElement('span');
    document.body.appendChild(slot);
    M.roll(slot, '1x');
    M.roll(slot, '2x');
    expect(slot.textContent).toBe('2x');
    expect(slot.children).toHaveLength(1);
  });

  test('roll with the same value does nothing', () => {
    const M = load();
    const slot = document.createElement('span');
    document.body.appendChild(slot);
    M.roll(slot, '1x');
    const first = slot.firstElementChild;
    M.roll(slot, '1x');
    expect(slot.children).toHaveLength(1);
    expect(slot.firstElementChild).toBe(first);
    expect(Element.prototype.animate).not.toHaveBeenCalled();
  });

  test('with --yp-dur-3: 0s every primitive lands on its end state without an animation', async () => {
    const M = load();
    enableMotion(false);

    const modal = document.createElement('div');
    const toast = document.createElement('div');
    const staged = document.createElement('div');
    const next = document.createElement('section');
    const slot = document.createElement('span');
    const cards = [document.createElement('div'), document.createElement('div')];
    const box = document.createElement('div');
    const rows = [document.createElement('div')];
    for (const child of [modal, toast, staged, slot, box, ...rows])
      document.body.appendChild(child);
    staged.appendChild(next);
    box.appendChild(document.createElement('button'));

    M.enter(modal, 'modal');
    const done = jest.fn();
    await M.exit(toast, 'toast', done);
    const applied = jest.fn();
    await M.swap(staged, next, { apply: applied });
    M.roll(slot, '2x');
    M.wave(cards);
    const hl = M.highlight(box, { item: 'button', hover: true });
    hl.to(box.querySelector('button'));
    M.flip(rows, () => undefined);
    await M.height(box, () => undefined);
    M.slidePill(box, box.querySelector('button'));

    expect(Element.prototype.animate).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledTimes(1);
    expect(applied).toHaveBeenCalledTimes(1);
    expect(slot.textContent).toBe('2x');
    expect(box.querySelector('.yp-hl')).not.toBeNull();
    hl.destroy();
  });

  test('tempo scales every duration and reads back', () => {
    const M = load();
    expect(M.tempo).toBe(1);
    M.tempo = 4;
    expect(M.tempo).toBe(4);

    const el = document.createElement('div');
    document.body.appendChild(el);
    M.enter(el, 'toast');
    const options = /** @type {any} */ (Element.prototype.animate).mock.calls[0][1];
    expect(options.duration).toBe(M.spring('toast').duration * 4);
    M.tempo = 1;
  });

  test('place positions the highlight and to(null) fades it out', () => {
    const M = load();
    const box = document.createElement('div');
    const chip = document.createElement('button');
    chip.className = 'chip';
    box.appendChild(chip);
    document.body.appendChild(box);

    const hl = M.highlight(box, { item: '.chip' });
    hl.place(chip);
    const marker = /** @type {HTMLElement} */ (box.querySelector('.yp-hl'));
    expect(marker.style.opacity).toBe('1');

    hl.to(null);
    expect(marker.style.opacity).toBe('0');
    expect(animations.length).toBeGreaterThan(0);

    hl.place(null);
    expect(marker.style.opacity).toBe('0');
    hl.destroy();
  });

  test('the highlight is scaled between close sizes and resized between far ones', () => {
    const M = load();
    const box = document.body.appendChild(document.createElement('div'));
    const item = (left, width) => {
      const el = box.appendChild(document.createElement('button'));
      el.getBoundingClientRect = /** @type {any} */ (() => ({ left, top: 0, width, height: 36 }));
      return el;
    };
    const [icon, badge, wide] = [item(0, 36), item(40, 45), item(90, 200)];
    const hl = M.highlight(box, { item: 'button' });
    const mark = /** @type {HTMLElement} */ (box.querySelector('.yp-hl'));
    const at = el => {
      mark.getBoundingClientRect = el.getBoundingClientRect;
    };
    const frames = () => /** @type {any} */ (Element.prototype.animate).mock.calls.at(-1)[0];

    hl.to(icon);
    at(icon);
    hl.to(badge);
    expect(frames()).toEqual([
      { translate: '0px 0px', scale: '0.8 1' },
      { translate: '40px 0px', scale: '1' },
    ]);
    expect(mark.style.transformOrigin).toBe('0 0');
    expect(mark.style.width).toBe('45px');

    at(badge);
    hl.to(wide);
    expect(frames()[0]).toEqual({ translate: '40px 0px', width: '45px', height: '36px' });
    expect(mark.style.transformOrigin).toBe('');
    hl.destroy();
  });

  test('pointerleave fades the highlight after its delay', () => {
    jest.useFakeTimers();
    try {
      const M = load();
      const box = document.createElement('div');
      const chip = document.createElement('button');
      chip.className = 'chip';
      box.appendChild(chip);
      document.body.appendChild(box);

      const hl = M.highlight(box, { item: '.chip', hover: true });
      hl.to(chip);
      box.dispatchEvent(new Event('pointerleave'));
      jest.advanceTimersByTime(200);

      const marker = /** @type {HTMLElement} */ (box.querySelector('.yp-hl'));
      expect(marker.style.opacity).toBe('0');
      hl.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  test('slidePill flies from the current rect to the next one', () => {
    const M = load();
    const from = document.createElement('button');
    const to = document.createElement('button');
    from.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: 50,
      bottom: 20,
      width: 50,
      height: 20,
      x: 0,
      y: 0,
    });
    to.getBoundingClientRect = () => ({
      top: 0,
      left: 50,
      right: 120,
      bottom: 20,
      width: 70,
      height: 20,
      x: 50,
      y: 0,
    });
    document.body.append(from, to);

    M.slidePill(from, to);
    const [frames, options] = /** @type {any} */ (Element.prototype.animate).mock.calls[0];
    // Composited FLIP: no layout property in any frame.
    expect(frames.some(frame => 'inset' in frame || 'width' in frame || 'left' in frame)).toBe(
      false
    );
    expect(frames[0]).toMatchObject({ translate: '-50px 0px', scale: `${50 / 70} 1` });
    expect(frames[1]).toMatchObject({ translate: '0 0', scale: '1' });
    expect(frames[0].transformOrigin).toBe('0 0');
    expect(options.easing).toBe(M.spring('pill').easing);
    expect(options.duration).toBeLessThanOrEqual(400);
  });

  test('height grows the box and clears the clip once the frame ends', async () => {
    const M = load();
    const box = document.createElement('div');
    let height = 10;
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
    document.body.appendChild(box);

    const growing = M.height(box, () => {
      height = 40;
    });
    expect(box.style.overflow).toBe('clip');
    const [frames] = /** @type {any} */ (Element.prototype.animate).mock.calls.at(-1);
    expect(frames).toEqual([{ height: '10px' }, { height: '40px' }]);
    animations.at(-1).resolve();
    await growing;
    expect(box.style.overflow).toBe('');

    await M.height(box, () => undefined);
    expect(animations).toHaveLength(1);
  });

  test('flip moves only the neighbours that changed place', () => {
    const M = load();
    const still = document.createElement('div');
    const moving = document.createElement('div');
    const detached = document.createElement('div');
    let top = 0;
    still.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
    });
    moving.getBoundingClientRect = () => ({
      top,
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      x: 0,
      y: top,
    });
    detached.getBoundingClientRect = still.getBoundingClientRect;
    document.body.append(still, moving);

    M.flip([still, moving, detached], () => {
      top = 8;
    });
    expect(animations).toHaveLength(1);
    const [frames] = /** @type {any} */ (Element.prototype.animate).mock.calls[0];
    expect(frames).toEqual([{ translate: '0px -8px' }, { translate: '0 0' }]);
  });

  test('roll slides the old value out and removes it when the exit ends', async () => {
    const M = load();
    const slot = document.createElement('span');
    document.body.appendChild(slot);
    M.roll(slot, '1x');
    const old = slot.firstElementChild;

    M.roll(slot, '2x');
    expect(slot.lastElementChild?.textContent).toBe('2x');
    animations.at(-1).resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(slot.textContent).toBe('2x');
    expect(old?.isConnected).toBe(false);

    M.roll(slot, '3x');
    animations.at(-1).reject();
    await Promise.resolve();
    await Promise.resolve();
    expect(slot.textContent).toBe('3x');
  });

  test('roll adopts a text-only slot and keeps one value at the end', async () => {
    const M = load();
    const slot = document.createElement('span');
    slot.textContent = '1x';
    document.body.appendChild(slot);

    M.roll(slot, '1x');
    expect(slot.children).toHaveLength(0);

    M.roll(slot, '2x');
    expect(slot.lastElementChild?.textContent).toBe('2x');
    expect(slot.firstElementChild?.textContent).toBe('1x');
    animations.at(-1).resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(slot.textContent).toBe('2x');
  });

  test('a disabled helper returns a cancellable no-op playback', () => {
    const M = load();
    enableMotion(false);
    const playback = M.play(document.createElement('div'), []);
    expect(typeof playback.cancel).toBe('function');
    expect(() => playback.cancel()).not.toThrow();
  });
});
