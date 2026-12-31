/**
 * Adaptive Video Accent (src/styles.js + styles/adaptive-accent.css + FeatureLifecycle).
 * Real CleanupManager, Utils, SettingsStore, FeatureRegistry and DesignSystem.
 * @jest-environment jsdom
 */

const fs = require('node:fs');
const path = require('node:path');

function loadChain(bundles) {
  globalThis.__YouTubePlusKnownStyleIds__ = '|adaptive-accent|';
  globalThis.__YouTubePlusEmbeddedStyles__ = {
    'adaptive-accent': bundles['adaptive-accent'] || '',
  };
  require('../src/cleanup-manager.js');
  require('../src/error-boundary.js');
  require('../src/utils.js');
  require('../src/settings-store.js');
  require('../src/migrations.js');
  require('../src/safe-dom.js');
  require('../src/event-delegation.js');
  require('../src/i18n.js');
  require('../src/feature-registry.js');
  require('../src/styles.js');
  require('../src/settings-helpers.js');
}

const flushMicrotasks = () => new Promise(resolve => setTimeout(resolve, 15));

function counts() {
  const cm = window.YouTubePlusCleanupManager;
  return {
    listeners: cm.getListenerStats().active,
    observers: cm.observers.size,
    timeouts: cm.timeouts.size + cm.sessionTimeouts.size,
  };
}

describe('Adaptive Video Accent', () => {
  const bundles = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'styles', 'bundles.json'), 'utf8')
  );

  beforeEach(async () => {
    jest.resetModules();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('dark');
    document.documentElement.removeAttribute('data-yp-adaptive-accent');
    document.documentElement.style.removeProperty('--yp-accent');
    document.documentElement.style.removeProperty('--yp-accent-soft');
    document.documentElement.style.removeProperty('--yp-text-on-accent');
    document.documentElement.style.removeProperty('--yt-saturated-raised-background');
    localStorage.clear();
    sessionStorage.clear();
    delete globalThis.GM_xmlhttpRequest;
    delete globalThis.YouTubePlusAdaptiveAccent;
    delete window.__ytplusThemeSync;
    delete globalThis.__YouTubePlusKnownStyleIds__;
    delete globalThis.__YouTubePlusEmbeddedStyles__;
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      search: '?v=dQw4w9WgXcQ',
      href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
    loadChain(bundles);
    await flushMicrotasks();
  });

  afterEach(() => {
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
    window.YouTubePlusDesignSystem?.StyleManager?.clear?.();
    delete globalThis.GM_xmlhttpRequest;
    delete globalThis.__YouTubePlusKnownStyleIds__;
    delete globalThis.__YouTubePlusEmbeddedStyles__;
  });

  const hooks = () => window.YouTubePlusAdaptiveAccent;
  const store = () => window.YouTubePlusSettingsStore;
  const lifecycle = () => window.YouTubePlusFeatureRegistry.FeatureLifecycle;

  test('pure color parsers, resolvers, and HSL conversions cover all branches', () => {
    const h = hooks();

    // Hex parsing (#rgb, #rgba, #rrggbb, #rrggbbaa, invalid)
    expect(h.parseCssColor_('#0f8')).toEqual({ r: 0, g: 255, b: 136 });
    expect(h.parseCssColor_('#0f8f')).toEqual({ r: 0, g: 255, b: 136 });
    expect(h.parseCssColor_('#0f80')).toBeNull();
    expect(h.parseCssColor_('#172616')).toEqual({ r: 23, g: 38, b: 22 });
    expect(h.parseCssColor_('#172616ff')).toEqual({ r: 23, g: 38, b: 22 });
    expect(h.parseCssColor_('#17261602')).toBeNull();
    expect(h.parseCssColor_('#zzzzzz')).toBeNull();
    expect(h.parseCssColor_('#12')).toBeNull();
    expect(h.parseCssColor_('')).toBeNull();

    // rgb / rgba / hsl / hsla parsing (comma, space/slash, percentages, hue units, transparent, malformed)
    expect(h.parseCssColor_('rgb(23, 38, 22)')).toEqual({ r: 23, g: 38, b: 22 });
    expect(h.parseCssColor_('rgba(23, 38, 22, 0.85)')).toEqual({ r: 23, g: 38, b: 22 });
    expect(h.parseCssColor_('rgb(100 180 60 / 80%)')).toEqual({ r: 100, g: 180, b: 60 });
    expect(h.parseCssColor_('rgb(50%, 20%, 80%)')).toEqual({ r: 128, g: 51, b: 204 });
    expect(h.parseCssColor_('rgba(100, 180, 60, 0.01)')).toBeNull();
    expect(h.parseCssColor_('rgb(100, 180)')).toBeNull();
    expect(h.parseCssColor_('rgb(a, b, c)')).toBeNull();
    expect(h.parseCssColor_('rgb(, 10, 20)')).toBeNull();
    expect(h.parseCssColor_('hsl(120, 50%, 40%)')).toEqual({ r: 51, g: 153, b: 51 });
    expect(h.parseCssColor_('hsla(0.5turn, 100%, 50%, 0.9)')).toEqual({ r: 0, g: 255, b: 255 });
    expect(h.parseCssColor_('hsl(200grad 50% 50% / 80%)')).toEqual({ r: 64, g: 191, b: 191 });
    expect(h.parseCssColor_('hsl(0rad, 0%, 25%)')).toEqual({ r: 64, g: 64, b: 64 });
    expect(h.parseCssColor_('hsla(120, 50%, 50%, 0.01)')).toBeNull();
    expect(h.parseCssColor_('hsl(a, b, c)')).toBeNull();
    expect(h.parseCssColor_('hsl(120, 50%)')).toBeNull();
    expect(h.parseCssColor_('not-a-color')).toBeNull();

    // CSS var resolution (nested var with unset outer var -> fallback var)
    const el = document.createElement('div');
    el.style.setProperty('--t7f4f2c6d54836ce0', 'rgb(23, 38, 22)');
    el.style.setProperty(
      '--yt-active-playlist-panel-background-color',
      'var(--yt-saturated-raised-background, var(--t7f4f2c6d54836ce0))'
    );
    document.body.appendChild(el);
    const cs = window.getComputedStyle(el);
    expect(
      h.resolveCssVar_(cs, 'var(--yt-saturated-raised-background, var(--t7f4f2c6d54836ce0))')
    ).toBe('rgb(23, 38, 22)');
    expect(h.resolveCssVar_(cs, 'var(--missing-var-no-fallback)')).toBe('');

    // HSL conversions across gray + red/green/blue hue sectors
    expect(h.rgbToHsl_(128, 128, 128).s).toBe(0);
    expect(h.hslToRgb_(0, 0, 0.5)).toEqual({ r: 128, g: 128, b: 128 });
    for (const sample of [
      { r: 220, g: 40, b: 60 },
      { r: 40, g: 200, b: 90 },
      { r: 30, g: 90, b: 230 },
      { r: 230, g: 200, b: 30 },
    ]) {
      const hsl = h.rgbToHsl_(sample.r, sample.g, sample.b);
      const back = h.hslToRgb_(hsl.h, hsl.s, hsl.l);
      expect(Math.abs(back.r - sample.r)).toBeLessThanOrEqual(2);
      expect(Math.abs(back.g - sample.g)).toBeLessThanOrEqual(2);
      expect(Math.abs(back.b - sample.b)).toBeLessThanOrEqual(2);
    }

    // Chromatic & usable neutral detection + dark/light adaptation + WCAG contrast
    expect(h.isChromatic_({ r: 23, g: 38, b: 22 })).toBe(true);
    expect(h.isChromatic_({ r: 37, g: 37, b: 37 })).toBe(false);
    expect(h.isChromatic_({ r: 48, g: 38, b: 41 })).toBe(false);
    expect(h.isUsableNeutral_({ r: 15, g: 15, b: 15 })).toBe(false);
    expect(h.isUsableNeutral_({ r: 0, g: 0, b: 0 })).toBe(false);
    expect(h.isUsableNeutral_({ r: 255, g: 255, b: 255 })).toBe(false);
    expect(h.isUsableNeutral_({ r: 37, g: 37, b: 37 })).toBe(true);
    expect(h.isUsableNeutral_({ r: 229, g: 229, b: 229 })).toBe(true);

    // Pure grey & barely tinted grey stay neutral grey (never distorted pink)
    const neutralDark = h.adaptAccentPalette_({ r: 37, g: 37, b: 37 }, true);
    expect(neutralDark).toEqual({
      accent: '#808080',
      soft: 'rgba(128, 128, 128, 0.18)',
      onAccent: '#fff',
    });
    const neutralLight = h.adaptAccentPalette_({ r: 46, g: 38, b: 40 }, false);
    const neutralLightRgb = /** @type {{ r: number, g: number, b: number }} */ (
      h.parseCssColor_(neutralLight.accent)
    );
    expect(
      Math.max(neutralLightRgb.r, neutralLightRgb.g, neutralLightRgb.b) -
        Math.min(neutralLightRgb.r, neutralLightRgb.g, neutralLightRgb.b)
    ).toBeLessThanOrEqual(12);
    expect(neutralLight.onAccent).toBe('#fff');
    expect(h.adaptAccentPalette_({ r: 37, g: 37, b: 37 }, false).accent).toBe('#6b6b6b');

    // Softly muted chromatic ramp keeps hue without oversaturating
    const mutedSlate = h.adaptAccentPalette_({ r: 80, g: 108, b: 82 }, true);
    const mutedSlateRgb = /** @type {{ r: number, g: number, b: number }} */ (
      h.parseCssColor_(mutedSlate.accent)
    );
    expect(mutedSlateRgb.g).toBeGreaterThan(mutedSlateRgb.r);

    const darkGreen = h.adaptAccentPalette_({ r: 23, g: 38, b: 22 }, true);
    const darkGreenRgb = /** @type {{ r: number, g: number, b: number }} */ (
      h.parseCssColor_(darkGreen.accent)
    );
    expect(darkGreenRgb.g).toBeGreaterThan(darkGreenRgb.r);
    expect(darkGreenRgb.g).toBeGreaterThan(darkGreenRgb.b);
    expect(h.rgbToHsl_(darkGreenRgb.r, darkGreenRgb.g, darkGreenRgb.b).l).toBeGreaterThanOrEqual(
      0.5
    );
    expect(darkGreen.soft).toContain('0.18)');

    const lightAmber = h.adaptAccentPalette_({ r: 240, g: 220, b: 30 }, false);
    const lightYellowDark = h.adaptAccentPalette_({ r: 255, g: 235, b: 90 }, true);
    expect(lightAmber.onAccent).toBe('#fff');
    expect(['#0f0f0f', '#fff']).toContain(lightYellowDark.onAccent);

    const deepBlue = h.adaptAccentPalette_({ r: 10, g: 20, b: 120 }, true);
    const deepBlueRgb = /** @type {{ r: number, g: number, b: number }} */ (
      h.parseCssColor_(deepBlue.accent)
    );
    expect(h.rgbToHsl_(deepBlueRgb.r, deepBlueRgb.g, deepBlueRgb.b).l).toBeGreaterThanOrEqual(0.58);
  });

  test('extractDominantRgb_ ignores neutral/transparent pixels and picks vivid cluster', () => {
    const h = hooks();
    // 4 transparent/grey pixels + 6 green pixels + 2 red pixels
    const pixels = new Uint8ClampedArray([
      255,
      255,
      255,
      0, // transparent
      20,
      20,
      20,
      255, // near-black
      180,
      180,
      180,
      255, // gray
      250,
      250,
      250,
      255, // near-white
      30,
      190,
      60,
      255,
      34,
      200,
      64,
      255,
      28,
      185,
      58,
      255,
      36,
      195,
      70,
      255,
      32,
      188,
      62,
      255,
      40,
      210,
      68,
      255,
      200,
      30,
      30,
      255,
      205,
      32,
      32,
      255,
    ]);
    const dominant = h.extractDominantRgb_(pixels);
    expect(dominant).not.toBeNull();
    expect(dominant.g).toBeGreaterThan(dominant.r);
    expect(dominant.g).toBeGreaterThan(dominant.b);

    // Pure dark/transparent pixels return null, while monochrome mid-tone grey + tiny noise returns neutral grey
    const darkAndTransparent = new Uint8ClampedArray([0, 0, 0, 0, 10, 10, 10, 255]);
    expect(h.extractDominantRgb_(darkAndTransparent)).toBeNull();

    const monochromeAndNoise = new Uint8ClampedArray(256 * 4);
    for (let i = 0; i < 256; i++) {
      const off = i * 4;
      if (i < 10) {
        // 10 noisy muted warm/pink pixels (< 4%)
        monochromeAndNoise[off] = 170;
        monochromeAndNoise[off + 1] = 105;
        monochromeAndNoise[off + 2] = 120;
        monochromeAndNoise[off + 3] = 255;
      } else {
        monochromeAndNoise[off] = 112;
        monochromeAndNoise[off + 1] = 112;
        monochromeAndNoise[off + 2] = 112;
        monochromeAndNoise[off + 3] = 255;
      }
    }
    expect(h.extractDominantRgb_(monochromeAndNoise)).toEqual({ r: 112, g: 112, b: 112 });
  });

  test('settings schema defaults to false and UI toggle renders under Interface styles', () => {
    expect(store().hasKey('styles.adaptiveAccent')).toBe(true);
    expect(store().get('styles.adaptiveAccent')).toBe(false);
    expect(lifecycle().isRunning('adaptive-accent')).toBe(false);

    const helpers = window.YouTubePlusSettingsHelpers;
    const html = helpers.createBasicSettingsSection(
      { enableStyles: true, styles: { adaptiveAccent: true } },
      k => k
    );
    expect(html).toContain('data-setting="styles.adaptiveAccent"');
    const doc = document.createElement('div');
    doc.innerHTML = html;
    const input = /** @type {HTMLInputElement} */ (
      doc.querySelector('input[data-setting="styles.adaptiveAccent"]')
    );
    expect(input.checked).toBe(true);
  });

  test('applies YouTube swatch CSS vars (nested fallback), responds to theme flip, and cleans up on disable', () => {
    const panel = document.createElement('ytd-playlist-panel-renderer');
    panel.style.setProperty('--t7f4f2c6d54836ce0', 'rgb(23, 38, 22)');
    panel.style.setProperty(
      '--yt-active-playlist-panel-background-color',
      'var(--yt-saturated-raised-background, var(--t7f4f2c6d54836ce0))'
    );
    document.body.appendChild(panel);
    document.documentElement.setAttribute('dark', '');

    store().set('styles.adaptiveAccent', true);

    expect(lifecycle().isRunning('adaptive-accent')).toBe(true);
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(true);
    expect(window.YouTubePlusDesignSystem.StyleManager.has('adaptive-accent')).toBe(true);

    const darkAccent = document.documentElement.style.getPropertyValue('--yp-accent');
    expect(darkAccent).toMatch(/^#[0-9a-f]{6}$/i);

    // Light mode lowers lightness for readability
    document.documentElement.removeAttribute('dark');
    window.dispatchEvent(
      new CustomEvent('youtube-plus-settings-updated', {
        detail: { changedKeys: ['styles.themePreference'] },
      })
    );
    const lightAccent = document.documentElement.style.getPropertyValue('--yp-accent');
    expect(lightAccent).not.toBe(darkAccent);

    // Master styles switch OFF tears down adaptive accent
    store().set('enableStyles', false);
    expect(lifecycle().isRunning('adaptive-accent')).toBe(false);
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--yp-accent')).toBe('');
    expect(window.YouTubePlusDesignSystem.StyleManager.has('adaptive-accent')).toBe(false);

    // Turning enableStyles back ON restores it
    store().set('enableStyles', true);
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(true);
  });

  test('reads selected playlist row backgroundColor and resets outside watch/shorts routes', () => {
    const panel = document.createElement('ytd-playlist-panel-renderer');
    const row = document.createElement('ytd-playlist-panel-video-renderer');
    row.setAttribute('selected', '');
    row.style.backgroundColor = 'rgb(20, 60, 140)';
    panel.appendChild(row);
    document.body.appendChild(panel);

    store().set('styles.adaptiveAccent', true);
    const blue = /** @type {{ r: number, g: number, b: number }} */ (
      hooks().parseCssColor_(document.documentElement.style.getPropertyValue('--yp-accent'))
    );
    expect(blue.b).toBeGreaterThan(blue.r);

    // Navigate to Home -> stops feature and restores default red
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/',
      href: 'https://www.youtube.com/',
    });
    window.dispatchEvent(new CustomEvent('yp-navigate'));
    expect(lifecycle().isRunning('adaptive-accent')).toBe(false);
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);

    // Navigate to /shorts/<11-char id> -> starts again
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/shorts/AbCdEfGh123',
      search: '',
      href: 'https://www.youtube.com/shorts/AbCdEfGh123',
    });
    window.dispatchEvent(new CustomEvent('yp-navigate'));
    expect(lifecycle().isRunning('adaptive-accent')).toBe(true);
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(true);
  });

  test('samples #cinematics canvas / video and isolates canvas SecurityError without throwing', () => {
    const cinematics = document.createElement('div');
    cinematics.id = 'cinematics';
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 18;
    cinematics.appendChild(canvas);
    document.body.appendChild(cinematics);

    const createElementNative = document.createElement.bind(document);
    const sampleCtx = {
      clearRect: jest.fn(),
      drawImage: jest.fn(),
      getImageData: jest.fn(() => ({
        data: new Uint8ClampedArray([
          220, 80, 20, 255, 225, 85, 25, 255, 215, 78, 18, 255, 230, 90, 22, 255,
        ]),
      })),
    };
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(sampleCtx);

    store().set('styles.adaptiveAccent', true);
    const orange = /** @type {{ r: number, g: number, b: number }} */ (
      hooks().parseCssColor_(document.documentElement.style.getPropertyValue('--yp-accent'))
    );
    expect(orange.r).toBeGreaterThan(orange.b);

    // Simulated tainted canvas SecurityError on video element does not crash
    store().set('styles.adaptiveAccent', false);
    cinematics.remove();
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      search: '?v=tainted0001',
      href: 'https://www.youtube.com/watch?v=tainted0001',
    });
    const video = createElementNative('video');
    video.className = 'video-stream';
    Object.defineProperty(video, 'readyState', { value: 3, configurable: true });
    Object.defineProperty(video, 'videoWidth', { value: 640, configurable: true });
    Object.defineProperty(video, 'videoHeight', { value: 360, configurable: true });
    document.body.appendChild(video);

    sampleCtx.getImageData.mockImplementation(() => {
      throw new DOMException('Tainted canvas', 'SecurityError');
    });
    store().set('styles.adaptiveAccent', true);
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);
    jest.restoreAllMocks();
  });

  test('fetches thumbnail via GM_xmlhttpRequest fallback, caches result, and cancels cleanly', () => {
    const requests = [];
    globalThis.GM_xmlhttpRequest = jest.fn(opts => {
      const req = { abort: jest.fn(), opts };
      requests.push(req);
      return req;
    });

    const OrigImage = globalThis.Image;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:mock-thumb');
    URL.revokeObjectURL = jest.fn();

    const sampleCtx = {
      clearRect: jest.fn(),
      drawImage: jest.fn(),
      getImageData: jest.fn(() => ({
        data: new Uint8ClampedArray([
          160, 40, 210, 255, 170, 45, 220, 255, 165, 42, 215, 255, 175, 48, 225, 255,
        ]),
      })),
    };
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(sampleCtx);

    class FakeImage {
      constructor() {
        this.onload = null;
        this.onerror = null;
      }
      set src(_val) {
        this.onload?.();
      }
    }
    // @ts-expect-error test double
    globalThis.Image = FakeImage;

    store().set('styles.adaptiveAccent', true);
    expect(requests.length).toBe(1);
    expect(requests[0].opts.url).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');

    requests[0].opts.onload({
      status: 200,
      response: new Blob(['img'], { type: 'image/jpeg' }),
    });
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(true);
    expect(hooks().colorCache.has('dQw4w9WgXcQ')).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-thumb');

    // Cache hit avoids redundant request on page update
    document.dispatchEvent(new CustomEvent('yt-page-data-updated'));
    expect(requests.length).toBe(1);

    // LRU cap evicts oldest after > 32 videos
    for (let i = 0; i < 35; i++) {
      hooks().colorCache.set(`vid_${String(i).padStart(7, '0')}`, { r: 20, g: 120, b: 40 });
    }
    const videoId2 = 'xxxxxxxxx99';
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      search: `?v=${videoId2}`,
      href: `https://www.youtube.com/watch?v=${videoId2}`,
    });
    document.dispatchEvent(new CustomEvent('yt-page-data-updated'));
    expect(requests.length).toBe(2);
    // Duplicate navigation signal while request for same video is in flight does not re-fetch
    window.dispatchEvent(new CustomEvent('yp-navigate', { detail: { phase: 'finish' } }));
    expect(requests.length).toBe(2);
    requests[1].opts.onload({
      status: 200,
      response: new Blob(['img'], { type: 'image/jpeg' }),
    });
    expect(hooks().colorCache.size).toBeLessThanOrEqual(32);

    // Error response, HTTP error, and image error branches are handled cleanly
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      search: '?v=zzzzzzzzz88',
      href: 'https://www.youtube.com/watch?v=zzzzzzzzz88',
    });
    document.dispatchEvent(new CustomEvent('yt-page-data-updated'));
    requests[2].opts.ontimeout();
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);

    requests[2].opts.onerror();
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);

    requests[2].opts.onload({ status: 404, response: null });
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);

    const brokenImg = {
      onload: null,
      onerror: null,
      set src(_val) {
        this.onerror?.();
      },
    };
    // @ts-expect-error test double
    globalThis.Image = function () {
      return brokenImg;
    };
    requests[2].opts.onload({
      status: 200,
      response: new Blob(['bad'], { type: 'image/jpeg' }),
    });
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);

    // loadeddata on active video also triggers sampling without thumbnail fetch
    const videoEl = document.createElement('video');
    videoEl.className = 'video-stream';
    Object.defineProperty(videoEl, 'readyState', { value: 3, configurable: true });
    Object.defineProperty(videoEl, 'videoWidth', { value: 320, configurable: true });
    Object.defineProperty(videoEl, 'videoHeight', { value: 180, configurable: true });
    document.body.appendChild(videoEl);
    videoEl.dispatchEvent(new Event('loadeddata', { bubbles: false }));
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(true);

    // Stopping while request in flight aborts cleanly
    videoEl.remove();
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      search: '?v=yyyyyyyyy77',
      href: 'https://www.youtube.com/watch?v=yyyyyyyyy77',
    });
    document.dispatchEvent(new CustomEvent('yt-page-data-updated'));
    store().set('styles.adaptiveAccent', false);
    expect(requests[3].abort).toHaveBeenCalled();

    globalThis.Image = OrigImage;
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
    jest.restoreAllMocks();
  });

  test('neutral grey queue row applies grey accent and resists pink cache poisoning across async SPA transitions', async () => {
    document.documentElement.setAttribute('dark', '');
    document.documentElement.style.setProperty(
      '--yt-saturated-raised-background',
      'rgb(33, 33, 33)'
    );

    const flexy = document.createElement('ytd-watch-flexy');
    flexy.setAttribute('video-id', 'oldPink0001');
    const metadata = document.createElement('ytd-watch-metadata');
    flexy.appendChild(metadata);

    const panel = document.createElement('ytd-playlist-panel-renderer');
    const row1 = document.createElement('ytd-playlist-panel-video-renderer');
    row1.setAttribute('selected', '');
    row1.style.backgroundColor = 'rgb(227, 36, 96)';
    const link1 = document.createElement('a');
    link1.id = 'wc-endpoint';
    link1.setAttribute('href', '/watch?v=oldPink0001');
    row1.appendChild(link1);

    const row2 = document.createElement('ytd-playlist-panel-video-renderer');
    row2.style.backgroundColor = 'rgb(37, 37, 37)';
    const link2 = document.createElement('a');
    link2.id = 'wc-endpoint';
    link2.setAttribute('href', '/watch?v=newGrey0002');
    row2.appendChild(link2);

    panel.append(row1, row2);
    flexy.appendChild(panel);
    document.body.appendChild(flexy);

    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      search: '?v=oldPink0001',
      href: 'https://www.youtube.com/watch?v=oldPink0001',
    });

    store().set('styles.adaptiveAccent', true);
    const pinkRgb = /** @type {{ r: number, g: number, b: number }} */ (
      hooks().parseCssColor_(document.documentElement.style.getPropertyValue('--yp-accent'))
    );
    expect(pinkRgb.r).toBeGreaterThan(pinkRgb.g);

    // Navigate to newGrey0002 BEFORE YouTube updates flexy[video-id] and [selected] row
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      search: '?v=newGrey0002',
      href: 'https://www.youtube.com/watch?v=newGrey0002',
    });
    document.dispatchEvent(new CustomEvent('yt-navigate-finish'));

    // Stale oldPink0001 DOM must NOT poison newGrey0002 cache or turn newGrey0002 pink
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);
    expect(hooks().colorCache.has('newGrey0002')).toBe(false);

    // YouTube finishes async update: flexy[video-id] and [selected] move to newGrey0002
    flexy.setAttribute('video-id', 'newGrey0002');
    row1.removeAttribute('selected');
    row2.setAttribute('selected', '');
    await new Promise(resolve => setTimeout(resolve, 140));

    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--yp-accent')).toBe('#808080');
    expect(document.documentElement.style.getPropertyValue('--yp-text-on-accent')).toBe('#fff');
    expect(hooks().colorCache.get('newGrey0002')).toEqual({ r: 37, g: 37, b: 37 });
  });

  test('ignores hidden watch flexy on shorts, ignores root neutral defaults, and aborts thumbnail fetch when swatch arrives', () => {
    document.documentElement.setAttribute('dark', '');
    // Root theme surface grey should be ignored on ytd-app, while metadata neutral differing from root works
    document.documentElement.style.setProperty(
      '--yt-saturated-raised-background',
      'rgb(33, 33, 33)'
    );
    const ytdApp = document.createElement('ytd-app');
    ytdApp.style.setProperty('--yt-saturated-raised-background', 'rgb(33, 33, 33)');
    document.body.appendChild(ytdApp);

    const flexy = document.createElement('ytd-watch-flexy');
    flexy.setAttribute('hidden', '');
    flexy.style.setProperty('--yt-saturated-raised-background', 'rgb(220, 40, 120)');
    document.body.appendChild(flexy);

    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/shorts/AbCdEfGh123',
      search: '',
      href: 'https://www.youtube.com/shorts/AbCdEfGh123',
    });

    const requests = [];
    globalThis.GM_xmlhttpRequest = jest.fn(opts => {
      const req = { abort: jest.fn(), opts };
      requests.push(req);
      return req;
    });

    store().set('styles.adaptiveAccent', true);
    // Hidden ytd-watch-flexy pink must not leak onto /shorts
    expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);
    expect(requests.length).toBe(1);

    // Late authoritative swatch on active reel aborts pending thumbnail request
    const reel = document.createElement('ytd-reel-video-renderer');
    reel.setAttribute('is-active', '');
    reel.style.setProperty('--yt-saturated-raised-background', 'hsl(0, 0%, 40%)');
    document.body.appendChild(reel);
    expect(hooks().sample_(false)).toBe(true);
    expect(requests[0].abort).toHaveBeenCalled();
    expect(document.documentElement.style.getPropertyValue('--yp-accent')).toBe('#808080');
  });

  test('10 on/off cycles leave zero leaked listeners, observers, timers, styles, or attributes', () => {
    const panel = document.createElement('ytd-playlist-panel-renderer');
    panel.style.setProperty('--yt-saturated-raised-background', 'rgb(15, 110, 45)');
    document.body.appendChild(panel);

    store().set('styles.adaptiveAccent', true);
    store().set('styles.adaptiveAccent', false);
    const baseline = counts();

    for (let i = 0; i < 10; i++) {
      store().set('styles.adaptiveAccent', true);
      expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(true);
      store().set('styles.adaptiveAccent', false);
      expect(document.documentElement.hasAttribute('data-yp-adaptive-accent')).toBe(false);
    }

    expect(counts()).toEqual(baseline);
    expect(window.YouTubePlusDesignSystem.StyleManager.has('adaptive-accent')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--yp-accent')).toBe('');
  });

  test('compiled adaptive-accent stylesheet covers player, Shorts, YouTube logo, and page accents', () => {
    const css = bundles['adaptive-accent'] || '';
    expect(css).toContain('html[data-yp-adaptive-accent]');
    expect(css).toContain('.ytp-play-progress');
    expect(css).toContain('.ytp-scrubber-button');
    expect(css).toContain('.ytProgressBarLineProgressBarPlayed');
    expect(css).toContain('ytd-topbar-logo-renderer');
    expect(css).toContain('ytd-thumbnail-overlay-resume-playback-renderer #progress');
    expect(css).toContain('.ytSpecIconBadgeShapeBadge');
    expect(css).toContain('.yp-settings-nav-item.active');
    expect(css).toContain('var(--yp-accent)');
    expect(css).toContain('var(--yp-text-on-accent)');
  });
});
