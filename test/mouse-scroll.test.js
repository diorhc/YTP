/**
 * @jest-environment jsdom
 *
 * Tests for Mouse Scroll controls (src/enhanced.js, src/speedcontrol.js,
 * src/settings-store.js, src/settings-helpers.js, src/modal-handlers.js).
 */

const fs = require('node:fs');
const path = require('node:path');

const BUNDLES = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'styles', 'bundles.json'), 'utf8')
);

function resetGlobals() {
  for (const k of [
    'YouTubeUtils',
    'YouTubePlusCleanupManager',
    'YouTubePlusSettingsStore',
    'YouTubeSafeDOM',
    'YouTubePlusSafeDOM',
    'YouTubePlusDOMCache',
    'YouTubePlusMutationCoordinator',
    'YouTubePlusEventDelegation',
    'YouTubePlusI18n',
    'YouTubePlusFeatureRegistry',
    'YouTubePlusDesignSystem',
    'YouTubePlusSettingsHelpers',
    'YouTubePlusModalHandlers',
    'YouTubePlusSpeedControl',
    'YouTubePlusEnhanced',
    '_ytpSettingsStoreGmListenerId',
    '_ytpSettingsStoreStorageKey',
    '_ytpSettingsStoreUpdateKey',
    'waitForElement',
  ]) {
    delete (/** @type {any} */ (window)[k]);
  }
}

/**
 * Load the real dependency chain needed by enhanced.js mouse scroll controls.
 * @param {{ withSpeedControl?: boolean, safeDomFallback?: boolean }} [opts]
 */
function loadModules(opts = {}) {
  window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
  window.YouTubePlusFeatureRegistry?._reset?.();
  resetGlobals();
  jest.resetModules();
  localStorage.clear();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  global.mockLocation({
    hostname: 'www.youtube.com',
    pathname: '/watch',
    href: 'https://www.youtube.com/watch?v=test_mouse_scroll',
  });

  require('../src/cleanup-manager.js');
  require('../src/utils.js');
  require('../src/settings-store.js');
  require('../src/safe-dom.js');
  require('../src/dom-cache.js');
  require('../src/mutation-coordinator.js');
  require('../src/event-delegation.js');
  require('../src/i18n.js');
  require('../src/feature-registry.js');
  require('../src/styles.js');
  require('../src/settings-helpers.js');
  require('../src/modal-handlers.js');

  window.YouTubePlusDesignSystem.StyleManager.clear();
  // Seed style dictionary via embedded cache hook
  if (BUNDLES['mouse-scroll']) {
    globalThis.__YouTubePlusEmbeddedStyles__ = {
      ...(globalThis.__YouTubePlusEmbeddedStyles__ || {}),
      'mouse-scroll': BUNDLES['mouse-scroll'],
    };
  }
  if (opts.safeDomFallback) {
    window.YouTubeUtils.setSafeHTML = /** @type {any} */ (undefined);
  }
  if (opts.withSpeedControl) {
    require('../src/speedcontrol.js');
  }
  require('../src/enhanced.js');
}

/**
 * Create a synthetic player DOM tree with volume, progress, speed, and radio menu elements.
 * @param {{ withApi?: boolean, volume?: number, muted?: boolean, duration?: number, currentTime?: number, speed?: number }} [opts]
 */
function mountPlayerDom(opts = {}) {
  const player = /** @type {any} */ (document.createElement('div'));
  player.id = 'movie_player';
  player.className = 'html5-video-player';

  const video = /** @type {any} */ (document.createElement('video'));
  video.className = 'html5-main-video';
  let vol = typeof opts.volume === 'number' ? opts.volume : 50;
  let muted = Boolean(opts.muted);
  let cur = typeof opts.currentTime === 'number' ? opts.currentTime : 20;
  const dur = typeof opts.duration === 'number' ? opts.duration : 4000;
  video.volume = vol / 100;
  video.muted = muted;
  video.playbackRate = typeof opts.speed === 'number' ? opts.speed : 1;
  Object.defineProperty(video, 'duration', { configurable: true, get: () => dur });
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    get: () => cur,
    set: v => {
      cur = v;
    },
  });

  if (opts.withApi !== false) {
    player.getVolume = jest.fn(() => vol);
    player.setVolume = jest.fn(v => {
      vol = v;
      video.volume = v / 100;
    });
    player.isMuted = jest.fn(() => muted);
    player.mute = jest.fn(() => {
      muted = true;
      video.muted = true;
    });
    player.unMute = jest.fn(() => {
      muted = false;
      video.muted = false;
    });
    player.getDuration = jest.fn(() => dur);
    player.getCurrentTime = jest.fn(() => cur);
    player.seekTo = jest.fn(t => {
      cur = t;
    });
  }

  const volumeArea = document.createElement('div');
  volumeArea.className = 'ytp-volume-area';
  const slider = document.createElement('div');
  slider.className = 'ytp-volume-slider';
  volumeArea.appendChild(slider);

  const progressBar = document.createElement('div');
  progressBar.className = 'ytp-progress-bar-container';

  const speedBtn = document.createElement('button');
  speedBtn.type = 'button';
  speedBtn.className = 'ytp-button speed-control-btn';

  const settingsMenu = document.createElement('div');
  settingsMenu.className = 'ytp-settings-menu';
  settingsMenu.style.display = 'block';
  const panelMenu = document.createElement('div');
  panelMenu.className = 'ytp-panel-menu';
  for (const label of ['Auto', '1080p', '720p']) {
    const item = document.createElement('div');
    item.className = 'ytp-menuitem';
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', label === '1080p' ? 'true' : 'false');
    const lbl = document.createElement('div');
    lbl.className = 'ytp-menuitem-label';
    lbl.textContent = label;
    item.appendChild(lbl);
    item.scrollIntoView = jest.fn();
    panelMenu.appendChild(item);
  }
  settingsMenu.appendChild(panelMenu);

  player.append(video, volumeArea, progressBar, speedBtn, settingsMenu);
  document.body.appendChild(player);

  return {
    player,
    video,
    slider,
    progressBar,
    speedBtn,
    panelMenu,
    settingsMenu,
    getState: () => ({ vol, muted, cur }),
  };
}

/**
 * Dispatch a cancelable WheelEvent on target.
 * @param {Element} target
 * @param {number} deltaY
 * @param {{ shiftKey?: boolean, ctrlKey?: boolean, metaKey?: boolean }} [mods]
 */
function dispatchWheel(target, deltaY, mods = {}) {
  const ev = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    deltaY,
    shiftKey: Boolean(mods.shiftKey),
    ctrlKey: Boolean(mods.ctrlKey),
    metaKey: Boolean(mods.metaKey),
  });
  target.dispatchEvent(ev);
  return ev;
}

describe('Mouse scroll controls', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
    window.YouTubePlusFeatureRegistry?._reset?.();
    resetGlobals();
    delete globalThis.__YouTubePlusEmbeddedStyles__;
    jest.useRealTimers();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  test('settings-store registers mouseScroll defaults, subkeys, and enhanced feature alias', () => {
    loadModules();
    const S = window.YouTubePlusSettingsStore;

    expect(S.hasKey('enableMouseScroll')).toBe(true);
    expect(S.hasKey('mouseScroll.volumeStep')).toBe(true);
    expect(S.hasKey('mouseScroll.seekStep')).toBe(true);
    expect(S.hasKey('mouseScroll.showHud')).toBe(true);
    expect(S.get('enableMouseScroll')).toBe(true);
    expect(S.get('mouseScroll')).toEqual({
      volume: true,
      volumeStep: 5,
      progress: true,
      seekStep: 5,
      speed: true,
      dropdown: true,
      showHud: true,
    });

    const spy = jest.fn();
    const unsub = S.subscribe('enhanced', spy);
    S.set('mouseScroll.volumeStep', 10);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].mouseScroll.volumeStep).toBe(10);
    unsub();
  });

  test('settings-helpers renders mouseScroll submenu and modal-handlers toggles visibility', () => {
    loadModules();
    const helpers = /** @type {any} */ (window.YouTubePlusSettingsHelpers);
    const htmlEnabled = helpers.createAdvancedSettingsSection(
      {
        enableMouseScroll: true,
        mouseScroll: {
          volume: false,
          volumeStep: 10,
          progress: true,
          seekStep: 15,
          showHud: false,
        },
      },
      k => k
    );
    expect(htmlEnabled).toContain('data-setting="enableMouseScroll"');
    expect(htmlEnabled).toContain('data-submenu="mouse-scroll" style="display:block;"');
    expect(htmlEnabled).toContain('<option value="10" selected>10%</option>');
    expect(htmlEnabled).toContain('<option value="15" selected>15s</option>');

    const htmlDisabled = helpers.createAdvancedSettingsSection(
      {
        enableMouseScroll: false,
        mouseScroll: { volumeStep: 999, seekStep: 999 },
      },
      k => k
    );
    expect(htmlDisabled).toContain('data-submenu="mouse-scroll" style="display:none;"');
    expect(htmlDisabled).toContain('<option value="5" selected>5%</option>');
    expect(htmlDisabled).toContain('<option value="5" selected>5s</option>');

    const container = document.createElement('div');
    window.YouTubeSafeDOM.setHTML(container, htmlEnabled, { sanitize: false });
    const cb = /** @type {HTMLInputElement} */ (
      container.querySelector('.yp-settings-checkbox[data-setting="enableMouseScroll"]')
    );
    cb.checked = false;
    window.YouTubePlusModalHandlers.handleSimpleSettingToggle(
      cb,
      'enableMouseScroll',
      {},
      {},
      () => {
        /* empty */
      },
      container
    );
    const submenu = /** @type {HTMLElement} */ (container.querySelector('.mouse-scroll-submenu'));
    expect(submenu.style.display).toBe('none');
  });

  test('adjusts player volume, unmutes on scroll up, mutes at 0, and auto-hides HUD', () => {
    loadModules();
    const { player, slider } = mountPlayerDom({ volume: 2, muted: true });

    const upEv = dispatchWheel(slider, -100);
    expect(upEv.defaultPrevented).toBe(true);
    expect(player.unMute).toHaveBeenCalledTimes(1);
    expect(player.setVolume).toHaveBeenCalledWith(5);

    const hud = document.getElementById('yp-scroll-hud');
    expect(hud).not.toBeNull();
    expect(hud?.classList.contains('is-visible')).toBe(true);
    expect(hud?.querySelector('.yp-scroll-hud-label')?.textContent).toBe('5%');
    expect(
      /** @type {HTMLElement | null} */ (hud?.querySelector('.yp-scroll-hud-fill'))?.style.width
    ).toBe('5%');

    jest.advanceTimersByTime(100);
    const downEv = dispatchWheel(slider, 100);
    expect(downEv.defaultPrevented).toBe(true);
    expect(player.setVolume).toHaveBeenLastCalledWith(0);
    expect(player.mute).toHaveBeenCalledTimes(1);
    expect(hud?.querySelector('.yp-scroll-hud-label')?.textContent).toBe('0%');

    jest.advanceTimersByTime(950);
    expect(hud?.classList.contains('is-visible')).toBe(false);
  });

  test('volume fallback uses raw <video> element and reuses existing HUD safely', () => {
    loadModules({ safeDomFallback: true });
    const existingHud = document.createElement('div');
    existingHud.id = 'yp-scroll-hud';
    const row = document.createElement('div');
    const icon = document.createElement('span');
    icon.className = 'yp-scroll-hud-icon';
    const lbl = document.createElement('span');
    lbl.className = 'yp-scroll-hud-label';
    const bar = document.createElement('div');
    bar.className = 'yp-scroll-hud-bar';
    const fill = document.createElement('div');
    fill.className = 'yp-scroll-hud-fill';
    row.append(icon, lbl);
    bar.appendChild(fill);
    existingHud.append(row, bar);
    document.body.appendChild(existingHud);

    const { video, slider } = mountPlayerDom({ withApi: false, volume: 40 });
    window.YouTubePlusSettingsStore.set('mouseScroll.volumeStep', 10);

    dispatchWheel(slider, -120);
    expect(video.volume).toBeCloseTo(0.5);
    expect(existingHud.querySelector('.yp-scroll-hud-label')?.textContent).toBe('50%');
    expect(existingHud.querySelector('.yp-scroll-hud-icon svg')).not.toBeNull();

    // Removing HUD forces recreation, and showHud:false updates silently while muted scroll-down adjusts
    existingHud.remove();
    window.YouTubePlusSettingsStore.set('mouseScroll.showHud', false);
    video.muted = true;
    jest.advanceTimersByTime(100);
    dispatchWheel(slider, 120);
    expect(video.volume).toBeCloseTo(0.4);
    expect(document.getElementById('yp-scroll-hud')).toBeNull();

    // Stale partial HUD without .yp-scroll-hud-fill is replaced cleanly when HUD re-enabled
    const staleHud = document.createElement('div');
    staleHud.id = 'yp-scroll-hud';
    document.body.appendChild(staleHud);
    window.YouTubePlusSettingsStore.set('mouseScroll.showHud', true);
    jest.advanceTimersByTime(100);
    dispatchWheel(slider, -120);
    expect(staleHud.isConnected).toBe(false);
    expect(
      document.getElementById('yp-scroll-hud')?.querySelector('.yp-scroll-hud-label')?.textContent
    ).toBe('50%');

    // No player and no video gracefully no-ops
    document.body.innerHTML = '';
    const orphanVol = document.createElement('div');
    orphanVol.className = 'ytp-volume-area';
    document.body.appendChild(orphanVol);
    jest.advanceTimersByTime(100);
    dispatchWheel(orphanVol, -120);
    expect(document.getElementById('yp-scroll-hud')).toBeNull();
  });

  test('seeks progress bar with player API and <video> fallback, formatting M:SS and H:MM:SS', () => {
    loadModules();
    const { player, progressBar } = mountPlayerDom({ duration: 4000, currentTime: 3655 });
    window.YouTubePlusSettingsStore.set('mouseScroll.seekStep', 10);

    dispatchWheel(progressBar, -100);
    expect(player.seekTo).toHaveBeenCalledWith(3665, true);
    expect(document.querySelector('.yp-scroll-hud-label')?.textContent).toBe('+10s · 1:01:05');

    jest.advanceTimersByTime(100);
    dispatchWheel(progressBar, 100);
    expect(player.seekTo).toHaveBeenLastCalledWith(3655, true);
    expect(document.querySelector('.yp-scroll-hud-label')?.textContent).toBe('-10s · 1:00:55');

    // Progress seek with showHud: false
    window.YouTubePlusSettingsStore.set('mouseScroll.showHud', false);
    jest.advanceTimersByTime(100);
    dispatchWheel(progressBar, 100);
    expect(player.seekTo).toHaveBeenLastCalledWith(3645, true);

    // Fallback without player API + short duration formatting
    window.YouTubePlusSettingsStore.set('mouseScroll.showHud', true);
    document.body.innerHTML = '';
    const raw = mountPlayerDom({ withApi: false, duration: 120, currentTime: 25 });
    jest.advanceTimersByTime(100);
    dispatchWheel(raw.progressBar, -100);
    expect(raw.video.currentTime).toBe(35);
    expect(document.querySelector('.yp-scroll-hud-label')?.textContent).toBe('+10s · 0:35');

    // Invalid duration does not intercept wheel
    document.body.innerHTML = '';
    const emptyDur = mountPlayerDom({ withApi: false, duration: 0, currentTime: 0 });
    jest.advanceTimersByTime(100);
    const ev = dispatchWheel(emptyDur.progressBar, -100);
    expect(ev.defaultPrevented).toBe(false);
  });

  test('steps playback speed via SpeedControl silently or via <video> fallback', () => {
    loadModules({ withSpeedControl: true });
    const { speedBtn, video } = mountPlayerDom({ speed: 1 });
    const spy = jest.spyOn(window.YouTubePlusSpeedControl, 'adjustSpeedByStep');

    const ev1 = dispatchWheel(speedBtn, -100);
    expect(ev1.defaultPrevented).toBe(true);
    expect(spy).toHaveBeenCalledWith(expect.any(Object), 1, { silentIndicator: true });
    expect(document.querySelector('.yp-scroll-hud-label')?.textContent).toBe('1.25x');
    expect(document.querySelector('.yp-scroll-hud-bar')?.classList.contains('is-hidden')).toBe(
      true
    );
    expect(video.playbackRate).toBe(1.25);

    jest.advanceTimersByTime(100);
    dispatchWheel(speedBtn, 100);
    expect(document.querySelector('.yp-scroll-hud-label')?.textContent).toBe('1x');

    // Clamping at minimum speed
    window.YouTubePlusSpeedControl.changeSpeed(
      { speedControl: { currentSpeed: 0.25, availableSpeeds: [0.25, 1] } },
      0.25,
      { silentIndicator: true }
    );
    jest.advanceTimersByTime(100);
    dispatchWheel(speedBtn, 100);
    expect(document.querySelector('.yp-scroll-hud-label')?.textContent).toBe('0.25x');

    // Fallback without SpeedControl global (steps, clamps at 3x, and handles missing video)
    loadModules({ withSpeedControl: false });
    const bare = mountPlayerDom({ speed: 2.8 });
    dispatchWheel(bare.speedBtn, -100);
    expect(bare.video.playbackRate).toBe(3);
    window.YouTubePlusSettingsStore.set('mouseScroll.showHud', false);
    jest.advanceTimersByTime(100);
    dispatchWheel(bare.speedBtn, 100);
    expect(bare.video.playbackRate).toBe(2.5);

    document.body.innerHTML = '';
    const orphanSpeed = document.createElement('button');
    orphanSpeed.className = 'speed-control-btn';
    document.body.appendChild(orphanSpeed);
    window.YouTubePlusSettingsStore.set('mouseScroll.showHud', true);
    jest.advanceTimersByTime(100);
    dispatchWheel(orphanSpeed, -100);
    expect(document.getElementById('yp-scroll-hud')).toBeNull();
  });

  test('cycles glass-dropdown, native <select>, and player settings menu radio options', () => {
    loadModules();
    const { panelMenu, settingsMenu } = mountPlayerDom();

    // 1. Glass dropdown backed by <select>
    const glassWrap = document.createElement('div');
    const hiddenSel = document.createElement('select');
    hiddenSel.id = 'test-step';
    hiddenSel.style.display = 'none';
    for (const v of ['1', '5', '10']) {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = `${v}%`;
      if (v === '5') opt.selected = true;
      hiddenSel.appendChild(opt);
    }
    const dd = document.createElement('div');
    dd.className = 'glass-dropdown';
    dd.id = 'test-step-dropdown';
    const toggle = document.createElement('button');
    toggle.className = 'glass-dropdown__toggle';
    const lbl = document.createElement('span');
    lbl.className = 'glass-dropdown__label';
    lbl.textContent = '5%';
    toggle.appendChild(lbl);
    const list = document.createElement('ul');
    list.className = 'glass-dropdown__list';
    for (const v of ['1', '5', '10']) {
      const li = document.createElement('li');
      li.className = 'glass-dropdown__item';
      li.dataset.value = v;
      li.textContent = `${v}%`;
      if (v === '5') li.setAttribute('aria-selected', 'true');
      list.appendChild(li);
    }
    dd.append(toggle, list);
    glassWrap.append(hiddenSel, dd);
    document.body.appendChild(glassWrap);

    const onSelectChange = jest.fn();
    hiddenSel.addEventListener('change', onSelectChange);
    dispatchWheel(toggle, 100);
    expect(hiddenSel.value).toBe('10');
    expect(lbl.textContent).toBe('10%');
    expect(onSelectChange).toHaveBeenCalledTimes(1);

    // Motion live roll + missing aria-selected fallback + clamp at index 0
    const liveSpy = jest.spyOn(window.YouTubePlusMotion, 'live').mockReturnValue(true);
    const rollSpy = jest.spyOn(window.YouTubePlusMotion, 'roll');
    for (const item of list.querySelectorAll('.glass-dropdown__item')) {
      item.removeAttribute('aria-selected');
    }
    jest.advanceTimersByTime(150);
    dispatchWheel(toggle, -100);
    expect(onSelectChange).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(150);
    dispatchWheel(toggle, 100);
    expect(rollSpy).toHaveBeenCalledWith(lbl, '5%');
    liveSpy.mockRestore();
    rollSpy.mockRestore();

    // Overflowing open list must NOT be hijacked
    jest.advanceTimersByTime(150);
    list.classList.add('is-open');
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => 400 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => 180 });
    expect(dispatchWheel(list, 100).defaultPrevented).toBe(false);

    // Disabled glass dropdown (via parent or toggle aria-disabled) must NOT be hijacked
    toggle.setAttribute('aria-disabled', 'true');
    expect(dispatchWheel(toggle, -100).defaultPrevented).toBe(false);
    toggle.removeAttribute('aria-disabled');
    dd.setAttribute('aria-disabled', 'true');
    expect(dispatchWheel(toggle, -100).defaultPrevented).toBe(false);

    // Custom glass dropdown without -dropdown suffix resolves sibling <select>
    const sibWrap = document.createElement('div');
    const sibSel = document.createElement('select');
    sibSel.style.display = 'none';
    for (const v of ['x', 'y']) {
      const opt = document.createElement('option');
      opt.value = v;
      sibSel.appendChild(opt);
    }
    const sibDd = document.createElement('div');
    sibDd.className = 'glass-dropdown';
    sibDd.id = 'custom-dd';
    for (const v of ['x', 'y']) {
      const li = document.createElement('li');
      li.className = 'glass-dropdown__item';
      li.dataset.value = v;
      li.textContent = v;
      if (v === 'x') li.setAttribute('aria-selected', 'true');
      sibDd.appendChild(li);
    }
    sibWrap.append(sibSel, sibDd);
    document.body.appendChild(sibWrap);
    jest.advanceTimersByTime(150);
    dispatchWheel(sibDd, 100);
    expect(sibSel.value).toBe('y');

    // 2. Visible native <select> skipping disabled option + ignoring clamped / disabled / hidden
    const visSel = document.createElement('select');
    visSel.style.display = 'inline-block';
    for (const [val, dis] of [
      ['a', false],
      ['b', true],
      ['c', false],
      ['d', true],
    ]) {
      const opt = document.createElement('option');
      opt.value = String(val);
      opt.disabled = Boolean(dis);
      visSel.appendChild(opt);
    }
    visSel.selectedIndex = 0;
    document.body.appendChild(visSel);
    jest.advanceTimersByTime(150);
    dispatchWheel(visSel, 100);
    expect(visSel.value).toBe('c');

    // Remaining downward option 'd' is disabled -> clamped no-op
    jest.advanceTimersByTime(150);
    dispatchWheel(visSel, 100);
    expect(visSel.value).toBe('c');

    visSel.disabled = true;
    jest.advanceTimersByTime(150);
    expect(dispatchWheel(visSel, -100).defaultPrevented).toBe(false);

    // 3. YouTube player settings radio menu
    const items = Array.from(panelMenu.querySelectorAll('.ytp-menuitem[role="menuitemradio"]'));
    const clicked = [];
    for (const item of items) {
      item.addEventListener('click', () => clicked.push(item.textContent?.trim()));
    }
    jest.advanceTimersByTime(150);
    dispatchWheel(panelMenu, 100);
    expect(clicked).toEqual(['720p']);
    expect(document.querySelector('.yp-scroll-hud-label')?.textContent).toBe('720p');

    // Clamp at index 0 + hidden menu ignored + showHud:false
    for (const item of items) item.setAttribute('aria-checked', 'false');
    jest.advanceTimersByTime(150);
    dispatchWheel(panelMenu, -100);
    expect(clicked).toEqual(['720p']);

    window.YouTubePlusSettingsStore.set('mouseScroll.showHud', false);
    jest.advanceTimersByTime(150);
    dispatchWheel(panelMenu, 100);
    expect(clicked).toEqual(['720p', '1080p']);

    settingsMenu.style.display = 'none';
    jest.advanceTimersByTime(150);
    expect(dispatchWheel(panelMenu, 100).defaultPrevented).toBe(false);
  });

  test('ignores modifier keys, throttles rapid bursts, respects sub-toggles and full teardown', () => {
    loadModules();
    const { player, slider, progressBar, speedBtn } = mountPlayerDom({ volume: 50 });

    // Non-element target and unmatched element do not intercept wheel
    const docWheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 });
    document.dispatchEvent(docWheel);
    expect(docWheel.defaultPrevented).toBe(false);
    expect(dispatchWheel(document.body, -100).defaultPrevented).toBe(false);

    // Modifier keys and zero delta pass through
    expect(dispatchWheel(slider, -100, { shiftKey: true }).defaultPrevented).toBe(false);
    expect(dispatchWheel(slider, -100, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatchWheel(slider, -100, { metaKey: true }).defaultPrevented).toBe(false);
    expect(dispatchWheel(slider, 0).defaultPrevented).toBe(false);
    expect(player.setVolume).not.toHaveBeenCalled();

    // Throttle skips immediate second burst tick
    dispatchWheel(slider, -100);
    dispatchWheel(slider, -100);
    expect(player.setVolume).toHaveBeenCalledTimes(1);

    // Disabling individual controls lets page scroll through
    window.YouTubePlusSettingsStore.set('mouseScroll.volume', false);
    window.YouTubePlusSettingsStore.set('mouseScroll.progress', false);
    window.YouTubePlusSettingsStore.set('mouseScroll.speed', false);
    window.YouTubePlusSettingsStore.set('mouseScroll.dropdown', false);
    jest.advanceTimersByTime(200);
    expect(dispatchWheel(slider, -100).defaultPrevented).toBe(false);
    expect(dispatchWheel(progressBar, -100).defaultPrevented).toBe(false);
    expect(dispatchWheel(speedBtn, -100).defaultPrevented).toBe(false);

    // Turning enableMouseScroll off cleans HUD and style and detaches listener
    window.YouTubePlusSettingsStore.set('mouseScroll.volume', true);
    jest.advanceTimersByTime(200);
    dispatchWheel(slider, -100);
    expect(document.getElementById('yp-scroll-hud')).not.toBeNull();
    expect(window.YouTubePlusDesignSystem.StyleManager.has('mouse-scroll')).toBe(true);

    window.YouTubePlusSettingsStore.set('enableMouseScroll', false);
    expect(document.getElementById('yp-scroll-hud')).toBeNull();
    expect(window.YouTubePlusDesignSystem.StyleManager.has('mouse-scroll')).toBe(false);
    jest.advanceTimersByTime(200);
    expect(dispatchWheel(slider, -100).defaultPrevented).toBe(false);

    // Turning back on then toggling enableEnhanced off also tears down cleanly
    window.YouTubePlusSettingsStore.set('enableMouseScroll', true);
    jest.advanceTimersByTime(200);
    dispatchWheel(slider, -100);
    expect(document.getElementById('yp-scroll-hud')).not.toBeNull();

    window.YouTubePlusSettingsStore.set('enableEnhanced', false);
    expect(document.getElementById('yp-scroll-hud')).toBeNull();
    expect(window.YouTubePlusDesignSystem.StyleManager.has('mouse-scroll')).toBe(false);
  });
});
