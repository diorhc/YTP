/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://music.youtube.com/"}
 *
 * Unit tests for YouTube+ Music module
 *
 * Tests the real music.js IIFE through its public window.YouTubePlusMusic facade
 * and the canonical settings store integration.
 */

describe('Music Module', () => {
  const musicDefaults = {
    enableMusic: true,
    immersiveSearchStyles: true,
    hoverStyles: true,
    playerSidebarStyles: true,
    centeredPlayerStyles: true,
    playerBarStyles: true,
    centeredPlayerBarStyles: true,
    miniPlayerStyles: true,
    scrollToTopStyles: true,
  };

  /** @type {jest.Mock} */
  let styleManagerAdd;
  /** @type {jest.Mock} */
  let styleManagerRemove;
  /** @type {jest.Mock} */
  let getMusicSettings;

  const setupMusicDeps = () => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';

    styleManagerAdd = jest.fn();
    styleManagerRemove = jest.fn();

    getMusicSettings = jest.fn(() => ({ ...musicDefaults }));

    Object.defineProperty(window, 'YouTubePlusSettingsStore', {
      configurable: true,
      writable: true,
      value: {
        getMusicSettings,
        /** Mirrors the store's changed-key routing for the module filters. */
        affectsModule: (event, name, alsoKeys = []) => {
          const keys = event?.changedKeys;
          if (!Array.isArray(keys)) return true;
          return keys.some(
            k =>
              k === 'modules' ||
              k === `modules.${name}` ||
              k.startsWith(`modules.${name}.`) ||
              alsoKeys.includes(k)
          );
        },
      },
    });

    Object.defineProperty(window, 'YouTubeUtils', {
      configurable: true,
      writable: true,
      value: {
        $: jest.fn(sel => document.querySelector(sel)),
        $$: jest.fn(sel => Array.from(document.querySelectorAll(sel))),
        byId: jest.fn(id => document.getElementById(id)),
        t: jest.fn(key => key || ''),
        logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn(), info: jest.fn() },
        StyleManager: { add: styleManagerAdd, remove: styleManagerRemove, clear: jest.fn() },
        loadFeatureEnabled: jest.fn(() => true),
        isMusicDomain: jest.fn(() => true),
        createWithErrorBoundary: jest.fn(() => fn => fn),
        createVisibilityAwareInterval: jest.fn(() => ({
          stop: jest.fn(),
          pause: jest.fn(),
          resume: jest.fn(),
          active: true,
        })),
        logSuppressed: jest.fn(),
        whenRelevant: jest.fn(opts => {
          if (typeof opts.onEnter === 'function') opts.onEnter();
          return { active: true, check: jest.fn(), dispose: jest.fn() };
        }),
      },
    });

    Object.defineProperty(window, 'YouTubePlusDesignSystem', {
      configurable: true,
      writable: true,
      value: {
        getStyle: jest.fn(id => {
          if (id && id.includes('music')) return `/* ${id} */ .ytmusic-nav-bar { border: none; }`;
          return '';
        }),
      },
    });

    Object.defineProperty(window, 'YouTubePlusDOMCache', {
      configurable: true,
      writable: true,
      value: {
        get: jest.fn(),
        getAll: jest.fn(),
        querySelector: jest.fn(),
        querySelectorAll: jest.fn(),
        getElementById: jest.fn(),
        invalidate: jest.fn(),
        clear: jest.fn(),
      },
    });
  };

  beforeEach(() => {
    jest.resetModules();
    delete window.YouTubePlusMusic;
    delete window.YouTubeMusic;
    setupMusicDeps();
  });

  // The listeners sit on the shared document and window: release them with the module.
  afterEach(() => {
    const cm = window.YouTubePlusCleanupManager;
    for (const key of [...cm.listeners.keys()]) cm.unregisterListener(key);
  });

  test('exposes public facade on music.youtube.com', () => {
    require('../src/music.js');

    expect(window.YouTubePlusMusic).toBeDefined();
    expect(window.YouTubeMusic).toBe(window.YouTubePlusMusic);
    expect(typeof window.YouTubePlusMusic.applySettingsChanges).toBe('function');
  });

  test('applies styles when enableMusic is true on load', () => {
    require('../src/music.js');

    expect(styleManagerAdd).toHaveBeenCalled();
    const musicStyleCall = styleManagerAdd.mock.calls.find(
      ([key]) => key === 'youtube-plus-music-styles'
    );
    expect(musicStyleCall).toBeTruthy();
    expect(musicStyleCall[1]).toContain('music');
  });

  test('applySettingsChanges removes styles when enableMusic becomes false', () => {
    require('../src/music.js');
    expect(window.YouTubePlusMusic).toBeDefined();

    getMusicSettings.mockReturnValue({ ...musicDefaults, enableMusic: false });
    window.YouTubePlusMusic.applySettingsChanges();

    expect(styleManagerRemove).toHaveBeenCalledWith('youtube-plus-music-styles');
    const styleEl = document.getElementById('youtube-plus-music-styles');
    expect(styleEl).toBeNull();
  });

  test('applySettingsChanges re-applies styles when enableMusic toggles back on', () => {
    require('../src/music.js');
    expect(window.YouTubePlusMusic).toBeDefined();

    getMusicSettings.mockReturnValue({ ...musicDefaults, enableMusic: false });
    window.YouTubePlusMusic.applySettingsChanges();

    const removeCallsBefore = styleManagerRemove.mock.calls.length;

    getMusicSettings.mockReturnValue({ ...musicDefaults, enableMusic: true });
    window.YouTubePlusMusic.applySettingsChanges();

    expect(styleManagerAdd.mock.calls.length).toBeGreaterThan(removeCallsBefore);
    const lastAdd = styleManagerAdd.mock.calls[styleManagerAdd.mock.calls.length - 1];
    expect(lastAdd[0]).toBe('youtube-plus-music-styles');
  });

  test('falls back to defaults when the settings store is absent', () => {
    require('../src/music.js');
    const api = window.YouTubePlusMusic;

    delete window.YouTubePlusSettingsStore;
    expect(() => api.applySettingsChanges()).not.toThrow();
    expect(styleManagerAdd).toHaveBeenCalledWith('youtube-plus-music-styles', expect.any(String));
  });

  test('re-applies from the unified settings event only for music keys', () => {
    require('../src/music.js');

    const callsBefore = styleManagerAdd.mock.calls.length;
    window.dispatchEvent(
      Object.assign(new CustomEvent('youtube-plus-settings-updated'), {
        changedKeys: ['styles.themeVariant'],
      })
    );
    expect(styleManagerAdd.mock.calls.length).toBe(callsBefore);

    getMusicSettings.mockReturnValue({ ...musicDefaults, hoverStyles: false });
    window.dispatchEvent(
      Object.assign(new CustomEvent('youtube-plus-settings-updated'), {
        changedKeys: ['modules.music.hoverStyles'],
      })
    );
    expect(styleManagerAdd.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  describe('Escape in the immersive search', () => {
    /** The box as YouTube Music draws it: the field stops the key it is given. */
    const openSearch = ({ suggestions = false } = {}) => {
      document.body.innerHTML = `<ytmusic-search-box ${suggestions ? 'opened' : ''}><input></ytmusic-search-box>`;
      const field = document.querySelector('input');
      field.addEventListener('keydown', event => event.stopPropagation());
      field.focus();
      return field;
    };
    const press = (field, key, init = {}) =>
      field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));

    test('leaves the field when no suggestions are open', () => {
      require('../src/music.js');
      const field = openSearch();
      press(field, 'a');
      expect(document.activeElement).toBe(field);
      press(field, 'Escape');
      expect(document.activeElement).toBe(document.body);
    });

    test('leaves open suggestions to YouTube and an input method its own Escape', () => {
      require('../src/music.js');
      let field = openSearch({ suggestions: true });
      press(field, 'Escape');
      expect(document.activeElement).toBe(field);
      field = openSearch();
      press(field, 'Escape', { isComposing: true });
      expect(document.activeElement).toBe(field);
    });

    test('does nothing in another field or with the immersive search off', () => {
      require('../src/music.js');
      document.body.innerHTML = '<input>';
      const other = document.querySelector('input');
      other.focus();
      press(other, 'Escape');
      expect(document.activeElement).toBe(other);

      getMusicSettings.mockReturnValue({ ...musicDefaults, immersiveSearchStyles: false });
      window.YouTubePlusMusic.applySettingsChanges();
      const field = openSearch();
      press(field, 'Escape');
      expect(document.activeElement).toBe(field);
    });
  });

  describe('Song/video switch', () => {
    const CLIP = 'aaaaaaaaaaa';
    const NEXT_CLIP = 'bbbbbbbbbbb';
    /** Images the module asked for, answered by hand. */
    let requested;
    let RealImage;
    let videoId;

    beforeEach(() => {
      requested = [];
      videoId = CLIP;
      RealImage = window.Image;
      window.Image = global.Image = class {
        constructor() {
          requested.push(this);
        }
      };
      document.body.innerHTML =
        '<ytmusic-player video-mode><div id="song-video"><div id="movie_player"><video></video></div></div></ytmusic-player>';
      document.querySelector('#movie_player').getVideoData = () => ({ video_id: videoId });
      window.YouTubePlusSettingsStore.updateMusicSettings = jest.fn();
      require('../src/music.js');
    });
    afterEach(() => {
      window.Image = global.Image = RealImage;
    });

    const button = picture => document.querySelector(`[data-picture="${picture}"]`);
    const cover = () => document.querySelector('.yp-music-cover');
    const answer = (image, naturalWidth) => {
      image.naturalWidth = naturalWidth;
      image.onload();
    };
    const trackLoaded = () =>
      document.querySelector('video').dispatchEvent(new Event('loadedmetadata'));

    test('swaps the picture, saves the choice and leaves the player alone', () => {
      const playerClick = jest.fn();
      document.querySelector('ytmusic-player').addEventListener('click', playerClick);
      expect(button('video').getAttribute('aria-pressed')).toBe('true');
      expect(requested).toHaveLength(0);

      button('song').click();
      expect(button('song').getAttribute('aria-pressed')).toBe('true');
      expect(window.YouTubePlusSettingsStore.updateMusicSettings).toHaveBeenCalledWith({
        preferSong: true,
      });
      // The video stays until the cover has loaded.
      expect(cover().hasAttribute('src')).toBe(false);
      answer(requested[0], 1280);
      expect(cover().src).toBe(`https://i.ytimg.com/vi/${CLIP}/maxresdefault.jpg`);
      expect(cover().classList.contains('yp-on')).toBe(true);

      button('video').click();
      expect(cover().classList.contains('yp-on')).toBe(false);
      expect(playerClick).not.toHaveBeenCalled();
    });

    test('follows the next clip and ignores a late answer for the previous one', () => {
      button('song').click();
      videoId = NEXT_CLIP;
      trackLoaded();
      answer(requested[1], 1280);
      answer(requested[0], 1280);
      expect(cover().src).toContain(NEXT_CLIP);
      trackLoaded();
      expect(requested).toHaveLength(2);
    });

    test('takes the smaller cover instead of the placeholder, and the video when there is none', () => {
      button('song').click();
      answer(requested[0], 120);
      answer(requested[1], 320);
      expect(cover().src).toContain('mqdefault');

      videoId = NEXT_CLIP;
      trackLoaded();
      requested[2].onerror();
      requested[3].onerror();
      expect(cover().hasAttribute('src')).toBe(false);
    });

    test('joins a player that appears later and leaves when the module is switched off', () => {
      const player = document.querySelector('ytmusic-player');
      const fresh = player.cloneNode(true);
      fresh.querySelectorAll('.yp-music-switch, .yp-music-cover').forEach(el => {
        el.remove();
      });
      player.replaceWith(fresh);
      trackLoaded();
      expect(fresh.querySelectorAll('.yp-music-switch')).toHaveLength(1);

      const listeners = window.YouTubePlusCleanupManager.listeners.size;
      getMusicSettings.mockReturnValue({ ...musicDefaults, enableMusic: false });
      window.YouTubePlusMusic.applySettingsChanges();
      expect(document.querySelector('.yp-music-switch, .yp-music-cover')).toBeNull();
      expect(window.YouTubePlusCleanupManager.listeners.size).toBe(listeners - 2);
      trackLoaded();
      expect(document.querySelector('.yp-music-switch')).toBeNull();
    });
  });
});
