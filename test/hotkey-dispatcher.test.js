/**
 * @jest-environment jsdom
 *
 * The single global-hotkey dispatcher: one keydown listener for the whole page,
 * whatever number of features register shortcuts through ctx.hotkey / U.hotkey.
 */

/**
 * @param {string} key
 * @param {Record<string, unknown>} [init]
 */
const press = (key, init = {}) => {
  const { repeat, isComposing, ...rest } = init;
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...rest });
  // jsdom's KeyboardEventInit ignores these two, so pin them directly.
  if (repeat !== undefined) {
    Object.defineProperty(event, 'repeat', { configurable: true, value: repeat });
  }
  if (isComposing !== undefined) {
    Object.defineProperty(event, 'isComposing', { configurable: true, value: isComposing });
  }
  document.dispatchEvent(event);
  return event;
};

/** Inert subscriber: the tests that use it only assert on the dispatcher. */
const noop = jest.fn();

/** @param {string} selector */
const focusInto = selector => {
  const el = document.createElement('input');
  el.id = selector.replace('#', '');
  document.body.appendChild(el);
  el.focus();
  return el;
};

describe('global hotkey dispatcher', () => {
  let cm;

  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = '';
    require('../src/cleanup-manager.js');
    require('../src/utils.js');
    require('../src/feature-registry.js');
    cm = window.YouTubePlusCleanupManager;
  });

  afterEach(() => {
    window.YouTubePlusFeatureRegistry?._reset?.();
    for (const key of [...cm.listeners.keys()]) cm.unregisterListener(key);
  });

  const keydownListeners = () =>
    [...cm.listeners.values()].filter(entry => entry.ev === 'keydown' && entry.target === document);

  test('one document keydown listener serves every registration', () => {
    const hotkey = window.YouTubeUtils.hotkey;
    expect(keydownListeners()).toHaveLength(0);

    hotkey({ key: 'a' }, noop);
    expect(keydownListeners()).toHaveLength(1);

    hotkey({ key: 'b' }, noop);
    hotkey({ key: 'c' }, noop);
    const ctx = window.YouTubePlusFeatureRegistry.FeatureLifecycle.createContext('probe');
    ctx.hotkey({ key: 'd' }, noop);
    ctx.hotkey({ key: 'e' }, noop);

    expect(keydownListeners()).toHaveLength(1);
  });

  test('a combo fires on its key and exact modifiers, and prevents the default', () => {
    const seen = [];
    window.YouTubeUtils.hotkey({ key: 'p', shiftKey: true }, event => seen.push(event.key));

    expect(press('P', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(seen).toEqual(['P']);

    // Wrong modifiers do not fire.
    press('P', { shiftKey: true, ctrlKey: true });
    press('P');
    expect(seen).toHaveLength(1);
  });

  test("modifiers 'at-least' ignores the modifiers it does not name", () => {
    const seen = [];
    window.YouTubeUtils.hotkey({ key: 'n', shiftKey: true, modifiers: 'at-least' }, () =>
      seen.push(1)
    );

    press('N', { shiftKey: true });
    press('N', { shiftKey: true, ctrlKey: true });
    press('N', { shiftKey: true, altKey: true });
    expect(seen).toHaveLength(3);

    press('N');
    expect(seen).toHaveLength(3);
  });

  test("modifiers 'shift-free' leaves Ctrl, Alt and Cmd combinations to the browser", () => {
    const seen = [];
    window.YouTubeUtils.hotkey({ key: '+', modifiers: 'shift-free' }, () => seen.push(1));

    press('+');
    press('+', { shiftKey: true });
    press('+', { ctrlKey: true, altKey: true, modifierAltGraph: true });
    expect(seen).toHaveLength(3);

    for (const modifier of ['ctrlKey', 'altKey', 'metaKey']) press('+', { [modifier]: true });
    expect(seen).toHaveLength(3);
  });

  test('a declared code matches, and key-or-code accepts the physical key', () => {
    const byCode = [];
    const byPhysical = [];
    window.YouTubeUtils.hotkey({ code: ['NumpadAdd'], match: 'code' }, () => byCode.push(1));
    window.YouTubeUtils.hotkey({ key: 'p', match: 'key-or-code' }, () => byPhysical.push(1));

    press('x', { code: 'NumpadAdd' });
    expect(byCode).toHaveLength(1);
    // 'KeyP' is the physical key that produces 'p' on a Latin layout.
    press('з', { code: 'KeyP' });
    expect(byPhysical).toHaveLength(1);
    // An event with no code at all never satisfies a derivation.
    press('p', { code: '' });
    expect(byPhysical).toHaveLength(2);
  });

  test('inputs are skipped unless the registration opts in', () => {
    const guarded = [];
    const allowed = [];
    window.YouTubeUtils.hotkey({ key: 'g' }, () => guarded.push(1));
    window.YouTubeUtils.hotkey({ key: 'g' }, () => allowed.push(1), { allowInInputs: true });

    focusInto('#comment-box');
    press('g');
    expect(guarded).toHaveLength(0);
    expect(allowed).toHaveLength(1);

    // A synthetic event on the document is judged by the focused element too.
    const direct = new KeyboardEvent('keydown', { key: 'g', bubbles: true });
    focusInto('#search');
    document.body.dispatchEvent(direct);
    expect(guarded).toHaveLength(0);

    document.activeElement?.blur?.();
    document.body.dispatchEvent(direct);
    expect(guarded).toHaveLength(1);
  });

  test('preventDefault is the default, and can be turned off', () => {
    window.YouTubeUtils.hotkey({ key: 'k' }, noop, { preventDefault: false });
    expect(press('k').defaultPrevented).toBe(false);
  });

  test('repeat, composition and stopPropagation follow the registration', () => {
    const repeat = [];
    const stopped = [];
    window.YouTubeUtils.hotkey({ key: 'r' }, () => repeat.push(1), { ignoreRepeat: true });
    window.YouTubeUtils.hotkey({ key: 'i' }, () => repeat.push(1), { ignoreRepeat: true });
    window.YouTubeUtils.hotkey({ key: 's' }, () => stopped.push(1), { stopPropagation: true });

    press('r', { repeat: true });
    press('i', { isComposing: true });
    expect(repeat).toHaveLength(0);

    const outside = jest.fn();
    document.addEventListener('keydown', outside);
    press('s');
    document.removeEventListener('keydown', outside);
    expect(stopped).toHaveLength(1);
    // Captured by the dispatcher, so the page-level listener never sees it.
    expect(outside).not.toHaveBeenCalled();
  });

  test('releasing a registration stops it, and a stopped feature releases its own', () => {
    const calls = [];
    const release = window.YouTubeUtils.hotkey({ key: 'v' }, () => calls.push(1));
    press('v');
    expect(calls).toHaveLength(1);

    release();
    press('v');
    expect(calls).toHaveLength(1);

    const lifecycle = window.YouTubePlusFeatureRegistry.FeatureLifecycle;
    const handle = lifecycle.define({
      id: 'hotkey-probe',
      start: ctx => ctx.hotkey({ key: 'b' }, () => calls.push(2)),
    });
    handle.sync();
    press('b');
    expect(calls).toHaveLength(2);

    handle.restart();
    expect(handle.isRunning()).toBe(true);
    press('b');
    expect(calls).toHaveLength(3);

    window.YouTubePlusFeatureRegistry.FeatureLifecycle._reset();
    press('b');
    expect(calls).toHaveLength(3);
  });

  test('the first registration wins a shared combination and the shadowed one is reported', () => {
    const logSpy = jest.spyOn(window.YouTubeUtils, 'logSuppressed');
    const first = [];
    const second = [];
    window.YouTubeUtils.hotkey({ key: 'w' }, () => first.push(1), { label: 'first' });
    window.YouTubeUtils.hotkey({ key: 'w' }, () => second.push(1), { label: 'second' });

    press('w');
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
    // The conflict is reported once, naming both functions.
    const conflict = logSpy.mock.calls.find(call => String(call[0])?.includes('Hotkey conflict'));
    expect(String(conflict?.[0])).toContain('first');
    expect(String(conflict?.[0])).toContain('second');

    press('w');
    expect(second).toHaveLength(0);
    expect(
      logSpy.mock.calls.filter(call => String(call[0])?.includes('Hotkey conflict'))
    ).toHaveLength(1);
  });

  test('the settings window can ask who owns a combination and warns the user', () => {
    window.YouTubeUtils.hotkey({ key: 'z', ctrlKey: true }, noop, { label: 'pip' });
    const show = jest.fn();
    window.YouTubeUtils.NotificationManager = { show };
    const translate = window.YouTubeUtils.t;
    window.YouTubeUtils.t = (key, params) => `${key}:${params?.functions}`;

    expect(window.YouTubeUtils.hotkeyOwners({ key: 'z', ctrlKey: true })).toEqual(['pip']);
    expect(window.YouTubeUtils.hotkeyOwners({ key: 'z', ctrlKey: true }, 'pip')).toEqual([]);
    expect(window.YouTubeUtils.getHotkeyConflicts()).toEqual([]);

    window.YouTubeUtils.warnHotkeyConflict({ key: 'z', ctrlKey: true }, 'screenshot');
    expect(show).toHaveBeenCalledWith(
      'hotkeyConflict:pip',
      expect.objectContaining({ duration: 5000 })
    );

    // No owner, no notice.
    show.mockClear();
    window.YouTubeUtils.warnHotkeyConflict({ key: 'q' }, 'screenshot');
    expect(show).not.toHaveBeenCalled();
    window.YouTubeUtils.t = translate;
  });

  test('getHotkeyConflicts lists the combinations claimed twice', () => {
    window.YouTubeUtils.hotkey({ key: 'y' }, noop, { label: 'alpha' });
    window.YouTubeUtils.hotkey({ key: 'y' }, noop, { label: 'beta' });
    window.YouTubeUtils.hotkey({ key: 'u' }, noop, { label: 'gamma' });

    const conflicts = window.YouTubeUtils.getHotkeyConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].labels.sort()).toEqual(['alpha', 'beta']);
    expect(conflicts[0].combo).toContain('Y');
  });

  test('a combination provider may answer with several key sets', () => {
    const calls = [];
    window.YouTubeUtils.hotkey(
      () => [
        { key: ['+'], modifiers: 'at-least' },
        { code: ['NumpadAdd'], match: 'code', modifiers: 'at-least' },
      ],
      () => calls.push(1)
    );

    press('+');
    press('x', { code: 'NumpadAdd' });
    press('x', { code: 'NumpadSubtract' });
    expect(calls).toHaveLength(2);
  });

  test('a provider that resolves to nothing disables the shortcut without re-registering', () => {
    let enabled = true;
    const calls = [];
    window.YouTubeUtils.hotkey(
      () => (enabled ? { key: 'm' } : null),
      () => calls.push(1)
    );

    press('m');
    expect(calls).toHaveLength(1);

    enabled = false;
    press('m');
    expect(calls).toHaveLength(1);

    enabled = true;
    press('m');
    expect(calls).toHaveLength(2);
  });

  test('a non-function subscriber and a stopped context are inert', () => {
    expect(() => window.YouTubeUtils.hotkey({ key: 'a' }, null)).not.toThrow();
    const ctx = window.YouTubePlusFeatureRegistry.FeatureLifecycle.createContext('inert');
    ctx.dispose();
    expect(() => ctx.hotkey(null, noop)()).not.toThrow();
  });
});
