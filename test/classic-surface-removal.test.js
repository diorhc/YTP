/**
 * Classic player-control surface removal used when the Vision variant takes
 * over: each owner module releases its own button and listeners, and
 * basic.js delegates to all of them. Real CleanupManager, registry and
 * design-system; only the player markup is synthetic.
 * @jest-environment jsdom
 */

function loadCore() {
  require('../src/cleanup-manager.js');
  require('../src/utils.js');
  require('../src/settings-store.js');
  window.YouTubePlusSettingsStore.set('styles.themeVariant', 'classic');
  require('../src/safe-dom.js');
  require('../src/event-delegation.js');
  require('../src/i18n.js');
  require('../src/feature-registry.js');
  require('../src/styles.js');
  window.YouTubePlusSettingsStore.set('styles.themeVariant', 'classic');
  window.YouTubePlusDesignSystem?.applyThemeVariant?.('classic');
}

const watchPage = () => {
  document.body.innerHTML = '<div id="movie_player"></div>';
  global.mockLocation({
    hostname: 'www.youtube.com',
    pathname: '/watch',
    search: '?v=abc',
    href: 'https://www.youtube.com/watch?v=abc',
  });
};

const mountControls = () => {
  const controls = document.createElement('div');
  controls.className = 'ytp-right-controls';
  document.querySelector('#movie_player').appendChild(controls);
  return controls;
};

describe('Classic loop surface removal', () => {
  beforeEach(() => {
    jest.resetModules();
    document.head.innerHTML = '';
    localStorage.clear();
    watchPage();
    loadCore();
    window.YouTubePlusSettingsStore.set('styles.themeVariant', 'classic');
    window.YouTubePlusDesignSystem?.applyThemeVariant?.('classic');
    require('../src/time.js');
  });

  afterEach(() => {
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
  });

  test('releases the classic button, its listener and the classic dropdown', () => {
    window.YouTubePlusDesignSystem?.applyThemeVariant?.('classic');
    const controls = mountControls();
    window.YouTubePlusTimeLoop.addClassicLoopButton(controls);

    const btn = controls.querySelector('.yp-loop-button');
    expect(btn).not.toBeNull();
    expect(document.getElementById('yp-classic-loop-dropdown')).not.toBeNull();

    btn.click();

    window.YouTubePlusTimeLoop.removeClassicLoopButton();

    expect(controls.querySelector('.yp-loop-button')).toBeNull();
    expect(document.getElementById('yp-classic-loop-dropdown')).toBeNull();
  });
});

describe('Loop setting', () => {
  const LOOP_KEY = 'ytp_loop_v1';
  const store = () => window.YouTubePlusSettingsStore;
  const loop = () => window.YouTubePlusTimeLoop;
  const savedLoop = () => JSON.parse(store().readGmKey(LOOP_KEY));

  /** @param {{ enabled?: boolean, variant?: string }} [options] */
  const load = ({ enabled = true, variant = 'classic' } = {}) => {
    loadCore();
    store().set('styles.themeVariant', variant);
    store().set('enableLoop', enabled);
    window.YouTubeUtils.NotificationManager = { show: jest.fn(), remove: jest.fn() };
    require('../src/time.js');
  };

  const addVideo = () => {
    const video = document.createElement('video');
    document.querySelector('#movie_player').appendChild(video);
    return video;
  };

  beforeEach(() => {
    jest.resetModules();
    delete window.__ytpTimeInitDone__;
    document.head.innerHTML = '';
    localStorage.clear();
    watchPage();
  });

  afterEach(() => {
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
  });

  test('off at load, the Classic button is not added', () => {
    load({ enabled: false });
    const controls = mountControls();

    loop().addClassicLoopButton(controls);

    expect(controls.querySelector('.yp-loop-button')).toBeNull();
    expect(document.getElementById('yp-classic-loop-dropdown')).toBeNull();
  });

  test('the Classic button follows the setting without a reload', () => {
    load();
    const controls = mountControls();
    loop().addClassicLoopButton(controls);
    expect(controls.querySelectorAll('.yp-loop-button')).toHaveLength(1);

    store().set('enableLoop', false);
    expect(controls.querySelector('.yp-loop-button')).toBeNull();
    expect(document.getElementById('yp-classic-loop-dropdown')).toBeNull();

    store().set('enableLoop', true);
    expect(controls.querySelectorAll('.yp-loop-button')).toHaveLength(1);
    controls.querySelector('.yp-loop-button').click();
    expect(loop().getLoopState().enabled).toBe(true);
  });

  test('turning the setting on leaves the first mount to the page setup', () => {
    load({ enabled: false });
    const controls = mountControls();

    store().set('enableLoop', true);

    expect(controls.querySelector('.yp-loop-button')).toBeNull();
  });

  test.each(['classic', 'vision'])('turning it off ends a running loop in %s', variant => {
    load({ variant });
    const video = addVideo();
    loop().toggleLoop();
    expect(video.loop).toBe(true);

    store().set('enableLoop', false);

    expect(video.loop).toBe(false);
    expect(loop().getLoopState().enabled).toBe(false);
    expect(savedLoop().enabled).toBe(false);

    store().set('enableLoop', true);
    expect(video.loop).toBe(false);
  });

  test('turning it off stops an A-B loop and keeps its points', () => {
    load();
    const video = addVideo();
    video.currentTime = 10;
    loop().setLoopPoint('A');
    video.currentTime = 20;
    loop().setLoopPoint('B');
    loop().toggleLoop();
    video.currentTime = 25;
    video.dispatchEvent(new Event('timeupdate'));
    expect(video.currentTime).toBe(10);

    store().set('enableLoop', false);

    video.currentTime = 25;
    video.dispatchEvent(new Event('timeupdate'));
    expect(video.currentTime).toBe(25);
    expect(loop().getLoopState()).toMatchObject({
      enabled: false,
      pointA: 10,
      pointB: 20,
    });
  });

  test("turning it off leaves the browser's own repeat alone", () => {
    load();
    const video = addVideo();
    video.loop = true;

    store().set('enableLoop', false);

    expect(video.loop).toBe(true);
  });
});

describe('Classic speed button removal', () => {
  beforeEach(() => {
    jest.resetModules();
    document.head.innerHTML = '';
    localStorage.clear();
    watchPage();
    loadCore();
    window.YouTubePlusSettingsStore.set('enableSpeedControl', true);
    require('../src/speedcontrol.js');
  });

  afterEach(() => {
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
  });

  const enhancer = () => ({
    speedControl: {
      currentSpeed: 1,
      availableSpeeds: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3],
      storageKey: 'youtube_playback_speed',
    },
    getElement: () => null,
    settings: { enableSpeedControl: true },
    isEditableTarget: () => false,
  });

  test('removeClassicButton drops the classic button and keeps the shared dropdown', () => {
    const controls = mountControls();

    window.YouTubePlusSpeedControl.addButton(enhancer(), controls);
    expect(controls.querySelector('.speed-control-btn')).not.toBeNull();

    window.YouTubePlusSpeedControl.removeClassicButton();

    expect(controls.querySelector('.speed-control-btn')).toBeNull();
  });

  test('removeClassicButton is safe when no classic button is mounted', () => {
    expect(() => window.YouTubePlusSpeedControl.removeClassicButton()).not.toThrow();
  });
});

describe('basic.js Vision surface delegation', () => {
  beforeEach(() => {
    jest.resetModules();
    document.head.innerHTML = '';
    localStorage.clear();
    watchPage();
    require('../src/cleanup-manager.js');
    require('../src/styles.js');
    require('../src/utils.js');
    require('../src/safe-dom.js');
    require('../src/settings-store.js');
    require('../src/settings-helpers.js');
    require('../src/basic.js');
  });

  afterEach(() => {
    delete window.__ytpBasicInitDone__;
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
  });

  test('removeClassicButtons delegates to every Classic surface owner', () => {
    const calls = [];
    window.YouTubePlusScreenshot = { removeClassicButton: () => calls.push('screenshot') };
    window.YouTubePlusDownloadButton = { removeClassicButtons: () => calls.push('download') };
    window.YouTubePlusSpeedControl = { removeClassicButton: () => calls.push('speed') };
    window.YouTubePlusTimeLoop = { removeClassicLoopButton: () => calls.push('loop') };

    window.YouTubePlusBasic.YouTubeEnhancer.removeClassicButtons();

    expect(calls).toEqual(['screenshot', 'download', 'speed', 'loop']);
  });

  test('removeClassicButtons tolerates missing owner modules', () => {
    window.YouTubePlusScreenshot = undefined;
    window.YouTubePlusDownloadButton = undefined;
    window.YouTubePlusSpeedControl = undefined;
    window.YouTubePlusTimeLoop = undefined;

    expect(() => window.YouTubePlusBasic.YouTubeEnhancer.removeClassicButtons()).not.toThrow();
  });
});
