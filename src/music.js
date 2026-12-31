/**
 * YouTube Music: style bundles by setting, Escape in the immersive search and the
 * song/video switch.
 */

/* global GM_addValueChangeListener */

(function () {
  const U = window.YouTubeUtils;
  /**
   * @param {unknown} err
   * @param {string} [label]
   */
  const logS = window.YouTubePlusMakeLogS('Music');
  const withErrorBoundary = U.createWithErrorBoundary('Music');

  if (typeof location !== 'undefined' && location.hostname !== 'music.youtube.com') {
    return;
  }

  const musicLogger = U?.logger || null;

  // YouTube Music settings live in the settings store
  // (window.YouTubePlusSettingsStore); reads delegate to it.

  /**
   * Flat YouTube Music settings: one boolean per style bundle plus
   * `enableMusic`. The style keys are read dynamically, hence the index
   * signature.
   * @typedef {Record<string, boolean | undefined>} MusicSettings
   */

  /**
   * Read YouTube Music settings from the settings store.
   * @returns {MusicSettings}
   */
  function readMusicSettings() {
    const store = typeof window !== 'undefined' ? window.YouTubePlusSettingsStore : null;
    if (store && typeof store.getMusicSettings === 'function') {
      return /** @type {MusicSettings} */ (store.getMusicSettings());
    }
    return {
      enableMusic: true,
      immersiveSearchStyles: true,
      hoverStyles: true,
      playerSidebarStyles: true,
      centeredPlayerStyles: true,
      playerBarStyles: true,
      centeredPlayerBarStyles: true,
      miniPlayerStyles: true,
      scrollToTopStyles: true,
      preferSong: false,
    };
  }

  /** @param {MusicSettings} settings */
  function isMusicModuleEnabled(settings) {
    return !!settings?.enableMusic;
  }

  /**
   * Mutable settings snapshot for live-apply.
   * @type {ReturnType<typeof readMusicSettings>}
   */
  let musicSettingsSnapshot = readMusicSettings();

  /** Optional CSS bundles gated by one settings flag each, in apply order. */
  const OPTIONAL_STYLE_KEYS = [
    ['immersiveSearchStyles', 'music-immersive-search'],
    ['hoverStyles', 'music-hover'],
    ['playerSidebarStyles', 'music-player-sidebar'],
    ['centeredPlayerStyles', 'music-centered-player'],
    ['playerBarStyles', 'music-player-bar'],
    ['centeredPlayerBarStyles', 'music-centered-player-bar'],
    ['miniPlayerStyles', 'music-mini-player'],
  ];

  /**
   * @param {MusicSettings} s
   * @returns {string[]}
   */
  const collectEnabledStyleParts = s => {
    const ds = window.YouTubePlusDesignSystem;
    const parts = [ds?.getStyle?.('music') || ''];
    for (const [key, id] of OPTIONAL_STYLE_KEYS) {
      if (s[key]) parts.push(ds?.getStyle?.(id) || '');
    }
    return parts.filter(Boolean);
  };

  /**
   * Apply every enabled music CSS bundle through the StyleManager
   * (`add()` is idempotent, so settings changes reuse the same keys).
   * @returns {void}
   */
  function applyStyles() {
    if (!U?.isMusicDomain?.()) return;

    const s = musicSettingsSnapshot || readMusicSettings();
    if (!s.enableMusic) return;

    const allStyles = `\n${collectEnabledStyleParts(s).join('\n')}\n`;
    U?.StyleManager?.add?.(
      'music-fab',
      window.YouTubePlusDesignSystem?.getStyle?.('music-fab') || ''
    );
    U?.StyleManager?.add?.('youtube-plus-music-styles', allStyles);
    // Drop a standalone <style id="youtube-plus-music-styles"> if one is
    // present, so the same CSS is not applied twice.
    document.querySelectorAll('#youtube-plus-music-styles').forEach(el => el.remove());
    U?.logger?.debug?.('[YouTube+][Music]', 'Styles applied');
  }

  /** @type {{ root: HTMLElement, cover: HTMLImageElement, buttons: HTMLButtonElement[], keys: (symbol | null | undefined)[] } | null} */
  let songSwitch = null;
  /** Video id the cover shows or is loading. */
  let coverVideoId = '';

  /** @returns {string} Id of the playing track; the address lags behind in the miniplayer. */
  function playingVideoId() {
    const player =
      /** @type {(HTMLElement & { getVideoData?: () => { video_id?: string } | null }) | null} */ (
        document.querySelector('#movie_player')
      );
    const id =
      (typeof player?.getVideoData === 'function' && player.getVideoData()?.video_id) ||
      new URLSearchParams(location.search).get('v') ||
      '';
    return /^[\w-]{11}$/.test(id) ? id : '';
  }

  /** Load the playing video's cover; the video stays visible until it is ready. */
  function updateCover() {
    const cover = songSwitch?.cover;
    const id = playingVideoId();
    if (!(cover && id) || id === coverVideoId) return;
    coverVideoId = id;
    const load = (/** @type {string[]} */ [name, ...rest]) => {
      const image = new Image();
      const isCurrent = () => coverVideoId === id && songSwitch?.cover === cover;
      const next = () => {
        if (!isCurrent()) return;
        if (rest.length) load(rest);
        else cover.removeAttribute('src');
      };
      image.onload = () => {
        // A missing size answers with a 120px grey placeholder.
        if (image.naturalWidth <= 120) next();
        else if (isCurrent()) cover.src = image.src;
      };
      image.onerror = next;
      image.src = `https://i.ytimg.com/vi/${id}/${name}.jpg`;
    };
    load(['maxresdefault', 'mqdefault']);
  }

  /** @param {boolean} preferSong */
  function choosePicture(preferSong) {
    musicSettingsSnapshot = { ...musicSettingsSnapshot, preferSong };
    syncSongSwitch();
    window.YouTubePlusSettingsStore?.updateMusicSettings?.({ preferSong });
  }

  /** @param {Element} player */
  function createSongSwitch(player) {
    const cm = window.YouTubePlusCleanupManager;
    const cover = document.createElement('img');
    cover.className = 'yp-music-cover';
    cover.alt = '';
    const root = document.createElement('div');
    root.className = 'yp-music-switch';
    root.setAttribute('role', 'group');
    const buttons = [true, false].map(preferSong => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.picture = preferSong ? 'song' : 'video';
      root.append(button);
      return button;
    });
    /** @param {Event} event */
    const onClick = event => {
      event.stopPropagation();
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (button) choosePicture(button.dataset.picture === 'song');
    };
    // The player below pauses on a click and goes full screen on a double one.
    const keepFromPlayer = (/** @type {Event} */ event) => event.stopPropagation();
    const keys = [
      cm?.registerListener?.(root, 'click', onClick, undefined, true),
      cm?.registerListener?.(root, 'dblclick', keepFromPlayer, undefined, true),
    ];
    player.append(cover, root);
    songSwitch = { root, cover, buttons, keys };
  }

  function removeSongSwitch() {
    if (!songSwitch) return;
    for (const key of songSwitch.keys) {
      if (key) window.YouTubePlusCleanupManager?.unregisterListener?.(key);
    }
    songSwitch.root.remove();
    songSwitch.cover.remove();
    songSwitch = null;
    coverVideoId = '';
  }

  /**
   * Song/video switch: on a clip it swaps the picture for the cover while the
   * same sound plays on. The styles show it only when YouTube Music marks the
   * player with `video-mode`, so plain songs have none.
   */
  function syncSongSwitch() {
    if (!isMusicModuleEnabled(musicSettingsSnapshot)) {
      removeSongSwitch();
      return;
    }
    const player = document.querySelector('ytmusic-player');
    if (!player) return;
    if (songSwitch?.root.parentElement !== player) {
      removeSongSwitch();
      createSongSwitch(player);
    }
    if (!songSwitch) return;
    const preferSong = !!musicSettingsSnapshot.preferSong;
    const labels = [U.t('musicSong'), U.t('musicVideo')];
    songSwitch.buttons.forEach((button, index) => {
      if (button.textContent !== labels[index]) button.textContent = labels[index];
      button.setAttribute('aria-pressed', String((index === 0) === preferSong));
    });
    songSwitch.cover.classList.toggle('yp-on', preferSong);
    if (preferSong) updateCover();
  }

  function startIfEnabled() {
    // Never start outside YouTube Music.
    if (!U?.isMusicDomain?.()) return;

    musicSettingsSnapshot = readMusicSettings();
    if (!isMusicModuleEnabled(musicSettingsSnapshot)) return;

    if (document.readyState === 'loading') {
      window.YouTubePlusCleanupManager?.registerListener?.(
        document,
        'DOMContentLoaded',
        applyStyles,
        {
          once: true,
        },
        true
      );
    } else {
      applyStyles();
    }
  }

  function applySettingsChanges() {
    musicSettingsSnapshot = readMusicSettings();

    // Disabled: drop the CSS entry from the shared style host right away,
    // regardless of hostname.
    if (!isMusicModuleEnabled(musicSettingsSnapshot)) {
      U?.StyleManager?.remove?.('youtube-plus-music-styles');
      U?.StyleManager?.remove?.('music-fab');
      document.querySelectorAll('#youtube-plus-music-styles').forEach(el => el.remove());
      removeSongSwitch();
      return;
    }

    if (!U?.isMusicDomain?.()) return;
    applyStyles();
    syncSongSwitch();
  }

  /**
   * Escape closes the immersive search. With suggestions open YouTube Music does
   * that itself; without them it swallows the key and leaves the field focused,
   * which keeps the box over the dimmed page.
   * @param {Event} event
   */
  const onSearchEscape = event => {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Escape' || event.isComposing) return;
    if (!(musicSettingsSnapshot.enableMusic && musicSettingsSnapshot.immersiveSearchStyles)) return;
    const field = event.target;
    if (!(field instanceof HTMLInputElement)) return;
    const box = field.closest('ytmusic-search-box, ytmusic-searchbox');
    if (box && !box.hasAttribute('opened')) field.blur();
  };

  const isMusicRoute = () => U?.isMusicDomain?.() ?? false;

  // Exposed for the settings live-apply path and tests; the second name is the
  // legacy alias.
  if (typeof window !== 'undefined') {
    window.YouTubePlusMusic = {
      applySettingsChanges,
    };
    window.YouTubeMusic = window.YouTubePlusMusic;
  }

  let musicRuntimeStarted = false;
  const startMusicRuntime = () => {
    if (musicRuntimeStarted) return;
    musicRuntimeStarted = true;

    window.YouTubePlusCleanupManager?.registerListener?.(
      window,
      'pagehide',
      (/** @type {PageTransitionEvent} */ event) => {
        // Not `beforeunload`: external-app links fire it on a page that stays.
        if (event?.persisted) return;
        U?.StyleManager?.remove?.('youtube-plus-music-styles');
        U?.StyleManager?.remove?.('music-fab');
        U?.logger?.debug?.('[YouTube+][Music]', 'Cleanup completed');
      },
      undefined,
      true
    );

    // Capture: YouTube Music stops the event at the field.
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'keydown', // lint:custom:ignore local key: acts on the search field only
      onSearchEscape,
      { capture: true, passive: true },
      true
    );

    // Media events do not bubble. Every track, gapless ones included, fires one of these.
    for (const type of ['loadedmetadata', 'durationchange']) {
      window.YouTubePlusCleanupManager?.registerListener?.(
        document,
        type,
        syncSongSwitch,
        { capture: true, passive: true },
        true
      );
    }
    window.YouTubePlusCleanupManager?.registerListener?.(
      window,
      'youtube-plus-language-changed',
      syncSongSwitch,
      undefined,
      true
    );

    // Start only if enabled; otherwise remain dormant.
    startIfEnabled();
    syncSongSwitch();

    // Live sync: the store dispatches one event for a blob change in any tab or
    // window. Only music keys matter here.
    window.YouTubePlusCleanupManager?.registerListener?.(
      window,
      'youtube-plus-settings-updated',
      (/** @type {CustomEvent & { changedKeys?: string[] }} */ event) => {
        // The pre-blob path signals music changes with the `music` alias.
        if (window.YouTubePlusSettingsStore?.affectsModule?.(event, 'music', ['music']) === false) {
          return;
        }
        musicSettingsSnapshot = readMusicSettings();
        applySettingsChanges();
      },
      undefined,
      true
    );

    // Only before the shared blob exists does the pre-3.0 GM key stay
    // authoritative, so watch it for cross-tab sync in that window alone.
    try {
      const legacyMusicKey = U.migrations?.keyOf?.('music');
      if (
        legacyMusicKey &&
        typeof GM_addValueChangeListener !== 'undefined' &&
        window.YouTubePlusSettingsStore?.hasSharedSettings?.() !== true
      ) {
        GM_addValueChangeListener(legacyMusicKey, () => {
          musicSettingsSnapshot = readMusicSettings();
          applySettingsChanges();
        });
      }
    } catch (e) {
      logS(e);
      musicLogger?.warn?.('Music', 'Settings listener registration error', e);
    }

    U?.logger?.debug?.('[YouTube+][Music]', 'Module loaded (lazy)', {
      hostname: U?.getHostname?.() ?? '',
      enabled: isMusicRoute() && isMusicModuleEnabled(musicSettingsSnapshot),
    });
  };

  // Activate on `music.youtube.com` only.
  U?.whenRelevant?.({
    name: 'music',
    isRelevant: () =>
      (U?.isMusicDomain?.() ?? false) && isMusicModuleEnabled(musicSettingsSnapshot),
    onEnter: withErrorBoundary(startMusicRuntime, 'runtime'),
  });
})();
