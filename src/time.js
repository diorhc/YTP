// Resume playback (the overlay on /watch) and the A-B loop.
//
// Runs once per page: `__ytpTimeInitDone__` makes a second injection a no-op.
// Positions and loop state have their own GM keys (`ytp_resume_v1`,
// `ytp_loop_v1`), so frequent writes never wake the cross-tab settings listener.
// The legacy localStorage keys are read once for migration and left untouched.

(function () {
  if (window.__ytpTimeInitDone__) return;
  window.__ytpTimeInitDone__ = true;

  const U = window.YouTubeUtils;
  /**
   * Shared SVG icons live in utils; a trimmed test double may omit them.
   * @param {string} name
   * @param {number} [size]
   * @returns {string}
   */
  const renderIcon = (name, size) => window.YouTubeUtils?.renderIcon?.(name, size) || '';
  const escapeHTML = window.YouTubeSafeDOM.escapeHTML;
  // Stable dock-button closures and hover wiring, so repeated
  // mountDock calls dedup to a single live registration per event.
  /** @type {WeakMap<HTMLElement, (e: Event) => void>} */
  const loopClickHandlers = new WeakMap();
  /** @type {WeakMap<HTMLElement, () => void>} */
  const loopPopoverWiring = new WeakMap();
  /**
   * Delegated click disposals for the Vision loop pill, keyed by the pill
   * element. The pill is reused across re-renders, so the delegated
   * registration is created once and re-population stays a pure content
   * update instead of stacking four fresh listener entries per render.
   * @type {WeakMap<HTMLElement, () => void>}
   */
  const loopPillClickDisposals = new WeakMap();
  /**
   * Single-slot owner of the classic loop hover wiring. Exactly one classic
   * loop button exists at a time (active-surface-only mount); the disposer
   * owns both the button's and the shared dropdown's native listeners, so
   * replacing the button releases the wiring instead of stacking it on the
   * reused dropdown.
   * @type {(() => void) | null}
   */
  let classicLoopPopoverDispose = /** @type {(() => void) | null} */ (null);
  /**
   * Single-slot owner of the classic dropdown click delegation plus the
   * element it is bound to, so a page-replaced dropdown releases cleanly.
   * @type {{ el: HTMLElement, dispose: () => void } | null}
   */
  let classicLoopDropdownDelegation =
    /** @type {{ el: HTMLElement, dispose: () => void } | null} */ (null);
  /** Release key for the classic loop button click listener. @type {symbol | null} */
  let classicLoopButtonClickKey = null;
  /**
   * Single-slot owner of the progress-bar loop marker listeners (Vision pill
   * or Classic flag-pins plus variant-change sync), released when loop points
   * are cleared or marker elements are replaced.
   * @type {{ els: HTMLElement[], isAlive: () => boolean, dispose: () => void } | null}
   */
  let loopRangePillBinding = null;
  /**
   * The classic loop state listener is a session-lifetime registration (like
   * the vision pill's): it resolves the current classic buttons at dispatch
   * time and is registered exactly once, so per-mount lifecycle cycles can
   * never stack a persistent document listener per button.
   */
  let classicLoopStateListenerRegistered = false;
  /** Session-scoped state listener: resolves the pill at dispatch time. */
  const loopStateHandler = () => {
    const state = window.YouTubePlusTimeLoop?.getLoopState?.() || {
      enabled: false,
      pointA: null,
      pointB: null,
    };
    document.getElementById('yp-vision-loop-btn')?.classList.toggle('is-looping', state.enabled);
    const pill = /** @type {HTMLElement|null} */ (document.getElementById('yp-vision-loop-pill'));
    if (!pill?.classList.contains('visible')) return;
    populateVisionLoopPill(pill, state);
  };
  const logS = window.YouTubePlusMakeLogS('Time');
  const withErrorBoundary = U.createWithErrorBoundary('Time');
  /**
   * Stable classic-surface state handler. Registered once (see
   * addClassicLoopButton) as a session-lifetime document listener; it colors
   * every existing classic loop button and refreshes the classic dropdown
   * when visible, resolving current DOM at dispatch time instead of closing
   * over a per-mount button.
   */
  const classicLoopStateHandler = () => {
    const state = window.YouTubePlusTimeLoop?.getLoopState?.();
    if (!state) return;
    for (const btn of document.querySelectorAll('.yp-loop-button')) {
      btn.classList.toggle('is-looping', state.enabled);
    }
    const dropdown = document.getElementById('yp-classic-loop-dropdown');
    if (dropdown?.classList.contains('visible')) {
      populateClassicLoopDropdown(dropdown, state);
    }
  };

  /**
   * Minimal logger shape covering logger.js createLogger() and the lightweight
   * test shims. Methods are optional so `?.warn?.(...)` stays safe.
   * @typedef {{
   *   error?: (...args: unknown[]) => void,
   *   warn?: (...args: unknown[]) => void,
   *   info?: (...args: unknown[]) => void,
   *   debug?: (...args: unknown[]) => void,
   *   log?: (...args: unknown[]) => void
   * }} MinimalLogger
   */

  /**
   * Resolve the logger at call time. Capturing it once at IIFE start is
   * unsafe when this file loads before logger.js.
   * @returns {MinimalLogger | null}
   */
  const getLogger = () =>
    /** @type {MinimalLogger | null} */ (window.YouTubePlusLogger || U?.logger || null);

  /**
   * Resume playback follows the FeatureLifecycle contract
   * (feature-registry.js): `resumeCtx` exists only while the setting is
   * on, and the per-video group (`videoScope`) is rebuilt for every
   * attached <video>, so a replaced player releases exactly its own
   * listeners, overlay and timers.
   * @type {YouTubePlusFeatureContext | null}
   */
  let resumeCtx = null;
  /** @type {YouTubePlusFeatureContext | null} */
  let videoScope = null;

  // Narrow setTimeout wrapper. `YouTubeUtils.setTimeout_` (if present)
  // routes the timer through the cleanupManager so the central lifecycle can
  // dispose it on SPA cleanup; otherwise fall back to the native setTimeout
  // so a scheduled callback is never silently dropped.
  /** @type {(...args: unknown[]) => unknown} */
  const timeSetTimeout_ =
    /** @type {(...args: unknown[]) => unknown} */ (U?.setTimeout_) || setTimeout;

  // Shared DOM helpers from YouTubeUtils
  const { $ } = U || {};
  const onDomReady =
    U?.onDomReady ||
    (cb => {
      if (document.readyState !== 'loading') cb();
      else
        window.YouTubePlusCleanupManager?.registerListener?.(
          document,
          'DOMContentLoaded',
          cb,
          { once: true },
          true
        );
    });

  /**
   * Document-level delegation for the overlay buttons, owned by the
   * running feature ctx.
   * @param {YouTubePlusFeatureContext} ctx
   */
  const setupResumeDelegation = ctx => {
    const handler = (/** @type {Event} */ _ev, /** @type {Element | null} */ target) => {
      const action = target?.getAttribute('data-yp-resume-action');
      if (!(action && target)) return;
      const wrap = target.closest('.yp-resume-overlay');
      if (!wrap) return;

      if (action === 'resume') {
        wrap.dispatchEvent(new CustomEvent('yp:resume', { bubbles: true }));
      } else if (action === 'restart') {
        wrap.dispatchEvent(new CustomEvent('yp:restart', { bubbles: true }));
      }
    };

    ctx.delegate(document, 'click', '.yp-resume-btn', handler);
    ctx.delegate(
      document,
      // lint:custom:ignore local key: Enter/Space activates the resume button
      'keydown',
      '.yp-resume-btn',
      (/** @type {Event} */ ev, /** @type {Element} */ target) => {
        if (
          /** @type {KeyboardEvent} */ (ev).key === 'Enter' ||
          /** @type {KeyboardEvent} */ (ev).key === ' '
        ) {
          ev.preventDefault();
          handler(ev, target);
        }
      }
    );
  };

  const RESUME_STORAGE_KEY = 'ytp_resume_v1';
  const RESUME_SCHEMA_VERSION = 1;
  const OVERLAY_ID = 'yt-resume-overlay';
  const RESUME_STYLE_ID = 'resume';
  const AUTO_HIDE_MS = 10000; // hide overlay after 10s
  const RESUME_MAX_ENTRIES = 500; // cap for stored video positions
  const RESUME_PERSIST_DELAY_MS = 2000; // debounce window for storage writes
  const RESUME_MIN_WRITE_INTERVAL_MS = 5000; // minimum gap between writes

  // Translation helper: delegates to YouTubeUtils.t when present.
  const t =
    U?.t ||
    ((/** @type {string} */ key, /** @type {Record<string, unknown>} */ _p = {}) => {
      const val = key;
      if (!_p || Object.keys(_p).length === 0) return val;
      let result = val;
      for (const [k, v] of Object.entries(_p)) {
        const token = `{${k}}`;
        result = result.split(token).join(String(v));
      }
      return result;
    });

  /** @typedef {{ time: number, updatedAt: number }} ResumeEntry */

  // Standalone GM keys live outside the settings blob (the store falls back to
  // localStorage) so this state never wakes the cross-tab blob listener.

  /** In-memory resume map keyed by videoId. @type {Map<string, ResumeEntry> | null} */
  let resumeEntries = null;
  /** True when entries were staged since the last persist. */
  let resumeDirty = false;
  /** videoIds staged since the last persist. @type {Set<string>} */
  const resumeDirtyIds = new Set();
  /** Release for the debounced persist timer (feature-owned via ctx.timeout). */
  /** @type {(() => void) | null} */
  let resumePersistRelease = null;
  let resumeLastWriteAt = 0;
  /** Watching this long past an ignored overlay replaces the position it offered. */
  const RESUME_KEEP_MS = 60_000;
  /** A video watched to within this many seconds of its end has nothing to resume. */
  const RESUME_END_MARGIN_S = 10;
  /** Video id the current per-video group was built for. @type {string | null} */
  let attachedVideoId = null;

  /**
   * @param {unknown} value
   * @returns {ResumeEntry | null}
   */
  const normalizeResumeEntry_ = value => {
    if (typeof value === 'number') {
      return Number.isFinite(value) && value > 0
        ? { time: Math.floor(value), updatedAt: Date.now() }
        : null;
    }
    if (value && typeof value === 'object') {
      const rec = /** @type {{ time?: unknown, updatedAt?: unknown, timestamp?: unknown }} */ (
        value
      );
      const time = Number(rec.time);
      if (!Number.isFinite(time) || time <= 0) return null;
      const at = Number(rec.updatedAt ?? rec.timestamp);
      return { time: Math.floor(time), updatedAt: Number.isFinite(at) && at > 0 ? at : Date.now() };
    }
    return null;
  };

  /**
   * Parse a stored resume payload. Accepts the versioned shape
   * `{v, entries:{id:{time, updatedAt}}}` and the legacy flat shape
   * `{id: seconds}` or `{id: {time, updatedAt|timestamp}}`.
   * @param {string|null} raw
   * @returns {Map<string, ResumeEntry>}
   */
  const parseResumePayload_ = raw => {
    /** @type {Map<string, ResumeEntry>} */
    const out = new Map();
    if (!raw) return out;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (_e) {
      logS(_e);
      return out;
    }
    const source =
      parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object'
        ? parsed.entries
        : parsed;
    if (!source || typeof source !== 'object') return out;
    for (const [id, value] of Object.entries(source)) {
      const entry = normalizeResumeEntry_(value);
      if (entry) out.set(id, entry);
    }
    return out;
  };

  /** Evict the oldest entries until the map is within the cap. @param {Map<string, ResumeEntry>} map */
  const capResumeEntries_ = map => {
    while (map.size > RESUME_MAX_ENTRIES) {
      let oldestId = null;
      let oldestAt = Infinity;
      for (const [id, entry] of map) {
        if (entry.updatedAt < oldestAt) {
          oldestAt = entry.updatedAt;
          oldestId = id;
        }
      }
      if (oldestId === null) break;
      map.delete(oldestId);
    }
  };

  /**
   * In-memory resume map. Hydrates from the standalone key once per page,
   * migrating the legacy localStorage key (both shapes) on first read.
   * @returns {Map<string, ResumeEntry>}
   */
  const readResumeEntries = () => {
    if (resumeEntries) return resumeEntries;
    /** @type {Map<string, ResumeEntry>} */
    let entries;
    try {
      entries = parseResumePayload_(
        window.YouTubePlusSettingsStore?.readGmKey?.(RESUME_STORAGE_KEY) ?? null
      );
      if (entries.size === 0) {
        const key = U?.migrations?.keyOf?.('resume');
        const legacy = parseResumePayload_(key ? (U?.storage?.getItem?.(key) ?? null) : null);
        if (legacy.size > 0) {
          entries = legacy;
          resumeDirty = true;
          for (const id of entries.keys()) resumeDirtyIds.add(id);
          scheduleResumePersist();
        }
      }
    } catch (e) {
      logS(e);
      getLogger()?.warn?.('Time', 'Failed to parse resume storage', e);
      entries = new Map();
    }
    resumeEntries = entries;
    return resumeEntries;
  };

  const persistResumeMemoryNow = () => {
    resumePersistRelease?.();
    resumePersistRelease = null;
    if (!(resumeEntries && resumeDirty)) return;
    try {
      // Read-modify-write: another tab may have saved entries after our hydrate.
      const merged = parseResumePayload_(
        window.YouTubePlusSettingsStore?.readGmKey?.(RESUME_STORAGE_KEY) ?? null
      );
      for (const id of resumeDirtyIds) {
        const entry = resumeEntries.get(id);
        if (entry) merged.set(id, entry);
        else merged.delete(id);
      }
      capResumeEntries_(merged);
      const payload = JSON.stringify({
        v: RESUME_SCHEMA_VERSION,
        entries: Object.fromEntries(merged),
      });
      if (!(window.YouTubePlusSettingsStore?.writeGmKey?.(RESUME_STORAGE_KEY, payload) ?? false)) {
        throw new Error('resume persist rejected');
      }
      resumeEntries = merged;
      resumeDirty = false;
      resumeDirtyIds.clear();
      resumeLastWriteAt = Date.now();
    } catch (e) {
      logS(e);
      getLogger()?.warn?.('Time', 'Failed to save resume time', e);
    }
  };

  const scheduleResumePersist = () => {
    if (resumePersistRelease) return;
    const sinceLast = Date.now() - resumeLastWriteAt;
    const wait = Math.max(RESUME_PERSIST_DELAY_MS, RESUME_MIN_WRITE_INTERVAL_MS - sinceLast);
    resumePersistRelease =
      resumeCtx?.timeout(() => {
        resumePersistRelease = null;
        persistResumeMemoryNow();
      }, wait) || null;
  };

  /**
   * Stage one position update and schedule a debounced persist. Writes are
   * throttled (see scheduleResumePersist) so playback never floods storage.
   * @param {string} videoId
   * @param {number} seconds
   */
  const stageResumeEntry_ = (videoId, seconds) => {
    if (!(videoId && Number.isFinite(seconds) && seconds > 0)) return;
    const map = readResumeEntries();
    map.set(videoId, { time: Math.floor(seconds), updatedAt: Date.now() });
    resumeDirty = true;
    resumeDirtyIds.add(videoId);
    scheduleResumePersist();
  };

  /**
   * Extract the current video ID from a variety of YouTube page shapes
   * (URL `?v=`, the head link tag, embedded `ytInitialPlayerResponse`,
   * `/watch/...` and `/shorts/...` pathnames). Returns `null` when no ID can
   * be determined.
   * @returns {string | null}
   */
  const resolveVideoId = () => {
    try {
      const base = window.YouTubeUtils?.getVideoIdFromLocation?.();
      if (base) return base;

      const canonicalLink = $('link[rel="canonical"]');
      const meta = /** @type {HTMLLinkElement | null} */ (canonicalLink);
      if (meta?.href) {
        const u = new URL(meta.href);
        const vParam = u.searchParams.get('v');
        if (vParam) return vParam;

        // Try extracting from pathname (for /watch/ or /shorts/ URLs)
        const pathMatch = u.pathname.match(/\/(watch|shorts)\/([^/?]+)/);
        if (pathMatch?.[2]) return pathMatch[2];
      }

      // Fallback to ytInitialPlayerResponse
      const yipr = window.ytInitialPlayerResponse;
      const fromPlayer = yipr?.videoDetails?.videoId;
      if (typeof fromPlayer === 'string' && fromPlayer) return fromPlayer;

      // Last resort: try to extract from current URL pathname
      const pathMatch = window.location.pathname.match(/\/(watch|shorts)\/([^/?]+)/);
      if (pathMatch?.[2]) return pathMatch[2];

      return null;
    } catch (_e) {
      logS(_e);
      return null;
    }
  };

  /**
   * Build and mount the resume overlay. Every resource the overlay
   * acquires (DOM node, once-listeners, focus frame, auto-hide timer,
   * inline position fix on YouTube's containers) is owned by the given
   * group scope and released when it is disposed; the overlay is
   * skipped when one is already present.
   * @param {number} seconds
   * @param {() => void} onResume
   * @param {() => void} onRestart
   * @param {string} [videoId]
   * @param {YouTubePlusFeatureContext} [scope]
   */
  const createOverlay = (seconds, onResume, onRestart, videoId, scope) => {
    if (document.getElementById(OVERLAY_ID)) return;
    if (!scope) return;
    // A child scope so hiding the overlay releases exactly its own listeners,
    // timer and node without touching the video's.
    const overlayScope = typeof scope.scope === 'function' ? scope.scope() : scope;
    const wrap = overlayScope.own(document.createElement('div'));
    wrap.id = OVERLAY_ID;
    wrap.setAttribute('role', 'alertdialog');
    wrap.setAttribute('aria-label', t('resumePlayback'));
    if (videoId) wrap.setAttribute('data-vid', videoId);

    // Do NOT append inside #movie_player: YouTube recreates/empties that
    // element during full page loads and removes foreign DOM. Instead,
    // append to the player container (#player-container) when available;
    // it is a stable ancestor and gives us absolute positioning over the
    // video. On a page load the player may mount later, so the prompt starts
    // on the player or body and moves to the container once it is there.
    wrap.className = 'yp-resume-overlay yp-mat-thin';
    wrap.style.position = 'absolute';
    wrap.style.left = '50%';
    // Clear of the player's own controls.
    wrap.style.bottom = '76px';
    wrap.style.transform = 'translateX(-50%)';
    wrap.style.zIndex = '2147483647';
    wrap.style.pointerEvents = 'auto';

    /**
     * Inline position changes on YouTube's own elements, restored when
     * the group releases.
     * @type {{ el: HTMLElement, prop: string, prev: string }[]}
     */
    const positionFixes = [];
    /**
     * @param {HTMLElement} el
     * @param {string} position
     */
    const fixPosition = (el, position) => {
      const computed = window.getComputedStyle(el);
      if (computed.position === position) {
        positionFixes.push({ el, prop: 'position', prev: el.style.position });
        el.style.position = 'relative';
      }
    };

    /** @param {Element | null} container @returns {boolean} */
    const placeOverVideo = container => {
      if (!(container instanceof HTMLElement)) return false;
      fixPosition(container, 'static');
      wrap.style.position = 'absolute';
      wrap.style.bottom = '76px';
      container.appendChild(wrap);
      return true;
    };
    // Straight from the document: the DOM cache may still hold an early miss.
    if (!placeOverVideo(document.querySelector('#player-container'))) {
      const player = document.querySelector('#movie_player');
      if (player instanceof HTMLElement) {
        fixPosition(player, 'static');
        player.appendChild(wrap);
      } else {
        wrap.style.position = 'fixed';
        wrap.style.bottom = '8%';
        (document.body || document.documentElement).appendChild(wrap);
      }
      void U?.waitForElement?.('#player-container', AUTO_HIDE_MS)?.then(container => {
        if (!wrap.isConnected) return;
        const focused = wrap.contains(document.activeElement);
        if (placeOverVideo(container) && focused) btnResume.focus();
      });
    }
    overlayScope.onDispose(() => {
      for (const fix of positionFixes) fix.el.style.setProperty(fix.prop, fix.prev);
    });

    const title = document.createElement('div');
    title.className = 'yp-resume-title';
    title.textContent = `${t('resumePlayback')} (${formatTime(seconds)})`;

    const btnResume = document.createElement('button');
    btnResume.className = 'yp-resume-btn primary';
    btnResume.textContent = t('resume');
    btnResume.setAttribute('aria-label', `${t('resume')} (${formatTime(seconds)})`);
    btnResume.tabIndex = 0;
    btnResume.setAttribute('data-yp-resume-action', 'resume');

    const btnRestart = document.createElement('button');
    btnRestart.className = 'yp-resume-btn ghost';
    btnRestart.textContent = t('startOver');
    btnRestart.setAttribute('aria-label', t('startOver'));
    btnRestart.tabIndex = 0;
    btnRestart.setAttribute('data-yp-resume-action', 'restart');

    /** Release the overlay's own scope before removing it. */
    const detachOverlay = () => {
      overlayScope.dispose();
      wrap.remove();
    };
    const removeOverlay = () => {
      const motion = window.YouTubePlusMotion;
      if (motion) void motion.exit(wrap, 'toast', detachOverlay);
      else detachOverlay();
    };

    /**
     * @param {() => void} cb
     * @param {string} label
     */
    const runAndRemove = (cb, label) => {
      try {
        cb();
      } catch (err) {
        logS(err);
        getLogger()?.error?.('Time', `${label} error`, err);
      }
      removeOverlay();
    };

    const handleResume = () => runAndRemove(onResume, 'Resume');
    const handleRestart = () => runAndRemove(onRestart, 'Restart');

    overlayScope.listen(wrap, 'yp:resume', () => handleResume(), { once: true });
    overlayScope.listen(wrap, 'yp:restart', () => handleRestart(), { once: true });

    // group actions and center them
    const actions = document.createElement('div');
    actions.className = 'yp-resume-actions';
    actions.appendChild(btnResume);
    actions.appendChild(btnRestart);

    wrap.appendChild(title);
    wrap.appendChild(actions);
    window.YouTubePlusMotion?.enter(wrap, 'toast');

    const updateOverlayLabels = () => {
      wrap.setAttribute('aria-label', t('resumePlayback'));
      title.textContent = `${t('resumePlayback')} (${formatTime(seconds)})`;
      btnResume.textContent = t('resume');
      btnResume.setAttribute('aria-label', `${t('resume')} (${formatTime(seconds)})`);
      btnRestart.textContent = t('startOver');
      btnRestart.setAttribute('aria-label', t('startOver'));
    };
    window.addEventListener('youtube-plus-i18n-ready', updateOverlayLabels); // lint:custom:ignore managed by overlayScope.onDispose
    window.addEventListener('youtube-plus-language-changed', updateOverlayLabels); // lint:custom:ignore managed by overlayScope.onDispose
    overlayScope.onDispose(() => {
      window.removeEventListener('youtube-plus-i18n-ready', updateOverlayLabels);
      window.removeEventListener('youtube-plus-language-changed', updateOverlayLabels);
    });

    // Set focus to primary button for keyboard accessibility
    overlayScope.frame(() => btnResume.focus());

    // Auto-hide the overlay after the window elapses.
    overlayScope.timeout(removeOverlay, AUTO_HIDE_MS);
  };

  /**
   * Format seconds as `H:MM:SS` / `M:SS` for display in the overlay.
   * Delegates to `YouTubeUtils.formatTime` when present.
   * @param {number} secs
   * @returns {string}
   */
  const formatTime =
    U.formatTime ??
    ((/** @type {number} */ secs) => {
      if (!Number.isFinite(secs) || secs < 0) return '--:--';
      const h = Math.floor(secs / 3600);
      const m = Math.floor((secs % 3600) / 60);
      const s = Math.floor(secs % 60);
      return h > 0
        ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
        : `${m}:${String(s).padStart(2, '0')}`;
    });

  /** During an ad the shared <video> element reports the ad's own playhead. */
  const isAdShowing_ = () => Boolean($('#movie_player')?.matches('.ad-showing, .ad-interrupting'));

  /** Forget a saved position. @param {string} videoId */
  const dropResumeEntry_ = videoId => {
    if (!readResumeEntries().delete(videoId)) return;
    resumeDirty = true;
    resumeDirtyIds.add(videoId);
    scheduleResumePersist();
  };

  /**
   * Record the playhead of `vid`. Skipped while the element plays something
   * else (an ad, or the last video right after a navigation). An earlier
   * playhead does not replace `kept`, the position the overlay offers.
   * @param {HTMLVideoElement} videoEl
   * @param {string} vid
   * @param {number | null} kept
   */
  const recordPlayhead_ = (videoEl, vid, kept) => {
    if (resolveVideoId() !== vid || isAdShowing_()) return;
    const seconds = Math.floor(videoEl.currentTime || 0);
    if (!seconds) return;
    const { duration } = videoEl;
    if (Number.isFinite(duration) && duration - seconds <= RESUME_END_MARGIN_S) {
      dropResumeEntry_(vid);
      return;
    }
    if (kept && seconds < kept) return;
    stageResumeEntry_(vid, seconds);
  };

  /**
   * Attach resume handlers to a `<video>` element. YouTube keeps one element
   * across navigations, so the marker `videoEl._ytpResumeAttached` counts only
   * for the video id it was set for; re-attaching that pair is a no-op. All video
   * listeners, the overlay and its timers live in the per-video group scope:
   * attaching a different video releases the group it replaces, and stopping
   * the feature releases the current one.
   * @param {HTMLVideoElement} videoEl
   */
  const attachResumeHandlers = videoEl => {
    if (!resumeCtx) return;
    if (videoEl?.tagName !== 'VIDEO') {
      getLogger()?.warn?.('Time', 'Invalid video element for resume handlers');
      return;
    }

    const vid = resolveVideoId();
    if (videoEl._ytpResumeAttached && attachedVideoId === vid) return;

    // The per-video group: rebuilt when another video attaches.
    videoScope?.dispose();
    videoScope = resumeCtx.scope();
    const scope = videoScope;
    videoEl._ytpResumeAttached = true;
    attachedVideoId = vid;
    scope.onDispose(() => {
      delete videoEl._ytpResumeAttached;
    });
    if (!vid) return;

    const saved = readResumeEntries().get(vid)?.time ?? null;

    // Save current time using `timeupdate` event (throttled) instead of interval
    /** @type {(() => void) | null} */
    let saveListenerRelease = null;
    let lastSavedAt = 0;
    const SAVE_THROTTLE_MS = 800; // minimum ms between writes
    // An ignored overlay is not an answer: the offered position survives until
    // the viewer picks "start over" or keeps watching from here for a while.
    let restarted = false;
    let watchedMs = 0;
    const keptPosition = () =>
      document.getElementById(OVERLAY_ID) || !(restarted || watchedMs >= RESUME_KEEP_MS)
        ? saved
        : null;

    const startSaving = () => {
      if (saveListenerRelease) return;
      saveListenerRelease = scope.listen(
        videoEl,
        'timeupdate',
        () => {
          try {
            const now = Date.now();
            if (lastSavedAt && now - lastSavedAt <= SAVE_THROTTLE_MS) return;
            if (lastSavedAt && !isAdShowing_()) watchedMs += now - lastSavedAt;
            lastSavedAt = now;
            recordPlayhead_(videoEl, vid, keptPosition());
          } catch (e) {
            logS(e);
            getLogger()?.warn?.('Time', 'Error saving playback time', e);
          }
        },
        { passive: true }
      );
    };

    const stopSaving = () => {
      saveListenerRelease?.();
      saveListenerRelease = null;
      lastSavedAt = 0;
    };

    // If saved time exists and is > 5s, show overlay
    if (saved && saved > 5 && !document.getElementById(OVERLAY_ID)) {
      createOverlay(
        saved,
        () => {
          try {
            videoEl.currentTime = saved;
            videoEl.play();
          } catch (e) {
            logS(e);
            getLogger()?.error?.('Time', 'Failed to resume playback', e);
          }
        },
        () => {
          restarted = true;
          try {
            videoEl.currentTime = 0;
            videoEl.play();
          } catch (e) {
            logS(e);
            getLogger()?.error?.('Time', 'Failed to start over', e);
          }
        },
        vid,
        scope
      );
    }

    // Autoplay usually starts before this runs, so its `play` event is gone.
    if (!videoEl.paused) startSaving();
    scope.listen(videoEl, 'play', () => startSaving(), { passive: true });
    scope.listen(
      videoEl,
      'pause',
      () => {
        stopSaving();
        persistResumeMemoryNow();
      },
      { passive: true }
    );
  };

  /**
   * Find the primary HTML5 video element on a YouTube watch page.
   * Tries several selectors in order of specificity.
   * @returns {HTMLVideoElement | null}
   */
  const findVideoElement = () => {
    // Try multiple selectors for better compatibility
    const selectors = [
      'video.html5-main-video',
      'video.video-stream',
      '#movie_player video',
      'video',
    ];

    for (const selector of selectors) {
      const video = $(selector);
      if (video && video.tagName === 'VIDEO') {
        return /** @type {HTMLVideoElement} */ (video);
      }
    }

    return null;
  };

  /**
   * Initialize (or re-initialize) the resume overlay for the current
   * watch page. Safe to call repeatedly: existing overlays for the
   * current video ID are preserved across SPA re-inits.
   */
  const initResume = withErrorBoundary(() => {
    if (!resumeCtx) return;
    // Only run on watch/shorts pages; the resume overlay applies to both.
    if (!/\/(watch|shorts)\b/.test(window.location.pathname)) {
      document.getElementById(OVERLAY_ID)?.remove();
      return;
    }

    // Drop an existing overlay unless it belongs to the current video id.
    const currentVid = resolveVideoId();
    const existingOverlay = document.getElementById(OVERLAY_ID);
    if (existingOverlay && existingOverlay.getAttribute('data-vid') !== currentVid) {
      existingOverlay.remove();
    }

    const videoEl = findVideoElement();
    if (videoEl) {
      attachResumeHandlers(videoEl);
      return;
    }

    // The player mounts its <video> shortly after navigation. Wait once;
    // a page that never gets one is picked up by the next navigation.
    const waitFor = U?.waitForElement || U?.waitFor;
    if (typeof waitFor !== 'function') return;
    waitFor('video', 1200).then((/** @type {Element | null} */ el) => {
      if (resumeCtx && el?.tagName === 'VIDEO') {
        attachResumeHandlers(/** @type {HTMLVideoElement} */ (el));
      }
    });
  }, 'initResume');

  // Navigation events from the YouTube SPA. The 150ms delay lets the new
  // <video> element mount before we look for it.
  /** @type {(() => void) | null} */
  let navRelease = null;
  const onNavigate = () => {
    navRelease?.();
    navRelease = resumeCtx?.timeout(() => initResume(), 150) || null;
  };

  /** @param {YouTubePlusFeatureContext} ctx */
  const startResume = ctx => {
    resumeCtx = ctx;
    ctx.style(RESUME_STYLE_ID, window.YouTubePlusDesignSystem?.getStyle?.(RESUME_STYLE_ID) || '');
    setupResumeDelegation(ctx);
    // Flush pending resume writes when the tab is hidden or closed;
    // owned by the feature and released with it.
    ctx.listen(window, 'visibilitychange', () => {
      if (document.hidden) persistResumeMemoryNow();
    });
    ctx.listen(window, 'pagehide', () => persistResumeMemoryNow());
    ctx.onNavigate(onNavigate);
    initResume();
  };

  const stopResume = () => {
    // Persist a debounced write that would otherwise be lost with the
    // feature's timers.
    persistResumeMemoryNow();
    videoScope?.dispose();
    videoScope = null;
    attachedVideoId = null;
    resumeCtx = null;
  };

  /**
   * Resume playback on the FeatureLifecycle contract (feature-registry.js). The
   * host follows the `enableResumeTime` setting and drives start/stop.
   * @type {YouTubePlusFeatureHandle | null | undefined}
   */
  const resumeTimeFeature = window.YouTubePlusFeatureRegistry?.FeatureLifecycle?.define?.({
    id: 'resumeTime',
    settingsKey: 'enableResumeTime',
    start: startResume,
    stop: stopResume,
  });

  window.YouTubePlusTimeResume = {
    createOverlay,
    initResume,
  };

  onDomReady(() => resumeTimeFeature?.sync());

  // A-B Loop keyboard shortcuts

  /**
   * Clamp a single hotkey value to a single lowercase character.
   * @param {unknown} value
   * @param {string} fallback
   * @returns {string}
   */
  const normalizeLoopHotkey_ = (value, fallback) => {
    const candidate = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (candidate) return candidate.slice(0, 1);
    return String(fallback || '')
      .trim()
      .toLowerCase()
      .slice(0, 1);
  };

  /**
   * Normalize every hotkey value in a map against defaults.
   * @param {Partial<LoopHotkeyMap> | null | undefined} source
   * @param {LoopHotkeyMap} defaults
   * @returns {LoopHotkeyMap}
   */
  const normalizeLoopHotkeyMap_ = (source, defaults) => {
    /** @type {Record<string, string>} */
    const out = { ...(source && typeof source === 'object' ? source : {}) };
    for (const rawKey of Object.keys(defaults)) {
      const key = /** @type {keyof LoopHotkeyMap} */ (rawKey);
      out[key] = normalizeLoopHotkey_(out[key], defaults[key]);
    }
    return /** @type {LoopHotkeyMap} */ (/** @type {unknown} */ (out));
  };

  /**
   * @typedef {{ toggleLoop: string, setPointA: string, setPointB: string, resetPoints: string }} LoopHotkeyMap
   */
  const LOOP_HOTKEY_DEFAULTS = Object.freeze(
    /** @type {LoopHotkeyMap} */
    ({ toggleLoop: 'r', setPointA: 'k', setPointB: 'l', resetPoints: 'o' })
  );

  /** Read loop hotkeys from the settings store and normalize them. */
  const readLoopHotkeys_ = () => {
    try {
      const store = window.YouTubePlusSettingsStore;
      const raw = /** @type {Partial<LoopHotkeyMap> | null | undefined} */ (
        store?.get?.('loopHotkeys', {})
      );
      return normalizeLoopHotkeyMap_(raw, LOOP_HOTKEY_DEFAULTS);
    } catch (e) {
      logS(e);
      getLogger()?.warn?.('Time', 'Failed to read loop hotkeys', e);
      return normalizeLoopHotkeyMap_({}, LOOP_HOTKEY_DEFAULTS);
    }
  };

  /**
   * Persist loop hotkeys to the settings store.
   * @param {Record<string, string>} hotkeys
   */
  const saveLoopHotkeys_ = hotkeys => {
    const store = window.YouTubePlusSettingsStore;
    if (store?.set) {
      store.set('loopHotkeys', hotkeys);
    }
  };

  /** One-shot migration: rewrite stored hotkey values that equal the legacy
   *  defaults, then persist once. */
  const migrateLegacyLoopHotkeys_ = () => {
    try {
      const hotkeys = readLoopHotkeys_();
      let migrated = false;
      // values matching the legacy defaults: setPointA: 'l', setPointB: 'o', resetPoints: 'k'
      if (hotkeys.setPointA === 'l') {
        hotkeys.setPointA = 'k';
        migrated = true;
      }
      if (hotkeys.setPointB === 'o') {
        hotkeys.setPointB = 'l';
        migrated = true;
      }
      if (hotkeys.resetPoints === 'k') {
        hotkeys.resetPoints = 'o';
        migrated = true;
      }
      if (migrated) {
        saveLoopHotkeys_(hotkeys);
      }
    } catch (_e) {
      logS(_e);
      // ignore migration errors
    }
  };

  /** @type {(() => void) | null} */
  let loopHotkeyRelease_ = null;
  /** @type {boolean} */
  let loopHotkeysMigrated_ = false;

  /**
   * The A-B loop combinations, live: null while the feature is off, and the
   * A/B/reset keys only while the loop is running, so `k`/`l`/`o` keep
   * YouTube's own shortcuts until the user turns the loop on. Re-read on every
   * keydown, so the shared dispatcher picks the change up without re-registering.
   * @param {{ settings?: { enableLoop?: unknown } } | null | undefined} enhancer
   * @returns {() => YouTubePlusHotkeyCombo | null}
   */
  const loopHotkeyCombo_ = enhancer => () => {
    const enhancerEnabled = enhancer?.settings?.enableLoop;
    const enabled =
      typeof enhancerEnabled === 'boolean'
        ? enhancerEnabled
        : U?.loadFeatureEnabled?.('enableLoop', true) !== false;
    if (!enabled) return null;
    const hotkeys = readLoopHotkeys_();
    const keys = [hotkeys.toggleLoop];
    if (loopControl.enabled) {
      keys.push(hotkeys.setPointA, hotkeys.setPointB, hotkeys.resetPoints);
    }
    // No modifiers, exactly as before; input fields are skipped by the
    // dispatcher, so `shouldHandleLoopHotkey` only supplies the setting gate.
    const normalized = [...new Set(keys.map(v => String(v || '').slice(0, 1)).filter(Boolean))];
    return normalized.length ? { key: normalized } : null;
  };

  /**
   * Register the A-B loop keyboard shortcuts. Can be called with an
   * enhancer surface (as basic.js does) or without arguments for
   * self-registration when this module loads after boot.
   *
   * Settings are re-read on every keystroke so changes made through
   * the settings modal take effect immediately without a page reload.
   * @param {{ settings?: { enableLoop?: boolean } } | null} [enhancer]
   */
  function registerHotkeys(enhancer) {
    try {
      if (loopHotkeyRelease_) return;

      if (!loopHotkeysMigrated_) {
        migrateLegacyLoopHotkeys_();
        loopHotkeysMigrated_ = true;
      }

      const handle = (/** @type {KeyboardEvent} */ e) => {
        const key = String(e.key).toLowerCase();
        const hotkeys = readLoopHotkeys_();

        if (key === hotkeys.toggleLoop) {
          toggleLoop();
        } else if (key === hotkeys.setPointA) {
          setLoopPoint('A');
        } else if (key === hotkeys.setPointB) {
          setLoopPoint('B');
        } else if (key === hotkeys.resetPoints) {
          resetLoopPoints();
        }
      };

      // Session lifetime through the shared dispatcher: one keydown listener
      // for every feature, released by the registry teardown.
      const register = U?.hotkey || window.YouTubePlusFeatureRegistry?.hotkey;
      loopHotkeyRelease_ =
        register?.(loopHotkeyCombo_(enhancer), handle, { label: 'time-loop' }) || null;
    } catch (e) {
      logS(e);
      getLogger()?.warn?.('Time', 'Failed to register loop keyboard shortcuts', e);
    }
  }

  // A-B Loop Control

  /**
   * A-B loop control state. `pointA` / `pointB` are stored in
   * seconds from the start of the video; `null` means "unset".
   * @typedef {{
   *   enabled: boolean,
   *   pointA: number | null,
   *   pointB: number | null,
   *   videoId: string | null,
   *   frameA: string | null,
   *   frameB: string | null,
   *   storageKey: string,
   *   timeUpdateListener: ((this: HTMLVideoElement, ev: Event) => void) | null
   * }} LoopState
   */

  /** @type {LoopState} */
  const loopControl = {
    enabled: false,
    pointA: null,
    pointB: null,
    // The video these points belong to; the loop is only ever applied to it.
    videoId: null,
    // Thumbnail previews (data URLs) captured when each loop point was set.
    // Not persisted; cheap to recapture on the next set.
    frameA: null,
    frameB: null,
    storageKey: 'ytp_loop_v1',
    timeUpdateListener: null,
  };

  const _featureEnabled = () => U?.loadFeatureEnabled?.('enableLoop') !== false;

  /**
   * Compute the [start, end] seconds range for the current loop
   * points, normalized so start <= end. Returns `null` when only
   * one or zero points are set.
   * @returns {{ start: number, end: number } | null}
   */
  const getLoopRange = () => {
    const a = loopControl.pointA;
    const b = loopControl.pointB;
    if (a === null || b === null) return null;
    return { start: Math.min(a, b), end: Math.max(a, b) };
  };

  /** Persist the loop state to its standalone key. Non-fatal on failure. */
  function saveLoopState() {
    const videoId = resolveVideoId();
    loopControl.videoId = videoId;
    try {
      const state = {
        v: 1,
        videoId,
        enabled: loopControl.enabled,
        pointA: loopControl.pointA,
        pointB: loopControl.pointB,
      };
      if (
        !(
          window.YouTubePlusSettingsStore?.writeGmKey?.(
            loopControl.storageKey,
            JSON.stringify(state)
          ) ?? false
        )
      ) {
        throw new Error('loop state write rejected');
      }
    } catch (e) {
      logS(e);
      getLogger()?.warn?.('Time', 'Failed to save loop state', e);
    }
  }

  const getVideoElement = () =>
    /** @type {HTMLVideoElement | null} */ (
      U?.getShortsPlayer?.()?.querySelector('video') ||
        window.YouTubePlusDOMCache?.querySelector?.('video') ||
        document.querySelector('video')
    );

  /** The Shorts player's own `loop` flag while this feature holds it. @type {boolean | null} */
  let shortsOwnLoop = null;

  /**
   * @param {HTMLVideoElement} video
   * @param {boolean} on
   */
  function setVideoLoop(video, on) {
    if (U?.getShortsPlayer?.()) shortsOwnLoop ??= video.loop;
    video.loop = on;
  }

  /**
   * Hand the flag back. A Short repeats by itself, so it gets its own value;
   * a regular video plays once.
   * @param {HTMLVideoElement} video
   */
  function releaseVideoLoop(video) {
    if (!U?.getShortsPlayer?.()) video.loop = false;
    else if (shortsOwnLoop !== null) video.loop = shortsOwnLoop;
    shortsOwnLoop = null;
  }

  /** Registration of the active loop listener. @type {symbol | null | undefined} */
  let loopListenerKey = null;

  function removeLoopListener() {
    if (!loopControl.timeUpdateListener) return;
    window.YouTubePlusCleanupManager?.unregisterListener?.(loopListenerKey ?? null);
    loopListenerKey = null;
    loopControl.timeUpdateListener = null;
  }

  /**
   * Install a timeupdate listener that snaps the video back to
   * `startTime` whenever it reaches `endTime`.
   * @param {HTMLVideoElement} video
   */
  function setupLoopListener(video) {
    removeLoopListener();
    const range = getLoopRange();
    if (!range) return;

    loopControl.timeUpdateListener = () => {
      if (loopControl.enabled && video.currentTime >= range.end) {
        video.currentTime = range.start;
      }
    };

    loopListenerKey = window.YouTubePlusCleanupManager?.registerListener?.(
      video,
      'timeupdate',
      loopControl.timeUpdateListener,
      undefined,
      false
    );
  }

  function disposeLoopRangePillBinding() {
    if (!loopRangePillBinding) return;
    loopRangePillBinding.dispose();
    loopRangePillBinding = null;
  }

  function clearClassicMarkers() {
    for (const el of document.querySelectorAll('.yp-loop-classic-marker')) el.remove();
  }

  function clearVisionPill() {
    const pill = document.querySelector('.yp-loop-range-pill');
    if (pill) pill.remove();
  }

  function removeLoopBubbles() {
    disposeLoopRangePillBinding();
    clearVisionPill();
    clearClassicMarkers();
  }

  /** @param {number} percent */
  const clampPercent = percent => Math.min(100, Math.max(0, percent));

  /** @param {number} seconds */
  const formatLoopDuration = seconds => {
    const rounded = Math.max(0, Math.round(seconds));
    return rounded >= 60 ? formatTime(rounded) : t('secondsShort', { n: rounded });
  };

  /** @param {number | null} seconds */
  function seekVideoTo(seconds) {
    const video = getVideoElement();
    if (video && typeof seconds === 'number' && Number.isFinite(seconds)) {
      video.currentTime = seconds;
    }
  }

  /** @param {'A' | 'B'} point */
  const seekLoopPointTo = point => {
    const range = getLoopRange();
    if (range) {
      seekVideoTo(point === 'A' ? range.start : range.end);
      return;
    }
    seekVideoTo(point === 'A' ? loopControl.pointA : loopControl.pointB);
  };

  /** @type {readonly [string, () => void][]} */
  const LOOP_RANGE_PILL_ACTIONS = [
    ['.yp-loop-pill-toggle', () => toggleLoop()],
    ['.yp-loop-pill-reset', () => resetLoopPoints()],
    ['.yp-loop-pill-seek-a, .yp-loop-classic-marker-a', () => seekLoopPointTo('A')],
    ['.yp-loop-pill-seek-b, .yp-loop-classic-marker-b', () => seekLoopPointTo('B')],
    ['.yp-loop-pill-seek-single', () => seekVideoTo(loopControl.pointA ?? loopControl.pointB)],
  ];

  /** @param {Event} e */
  const stopLoopPillPropagation = e => {
    e.stopPropagation();
  };

  /** @param {Event} e */
  function handleLoopRangePillClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    for (const [selector, action] of LOOP_RANGE_PILL_ACTIONS) {
      if (target.closest(selector)) {
        action();
        return;
      }
    }
  }

  /** @param {HTMLElement[]} els */
  function bindLoopMarkers(els) {
    const prevEls = loopRangePillBinding?.els || [];
    const sameEls = prevEls.length === els.length && els.every((el, idx) => prevEls[idx] === el);
    if (sameEls && loopRangePillBinding?.isAlive()) return;
    disposeLoopRangePillBinding();
    const cm = window.YouTubePlusCleanupManager;
    if (typeof cm?.registerListener !== 'function') return;
    /** @type {readonly [string, (e: Event) => void][]} */
    const bindings = [
      ['mousedown', stopLoopPillPropagation],
      ['pointerdown', stopLoopPillPropagation],
      ['click', handleLoopRangePillClick],
    ];
    const keys = [
      ...els.flatMap(el =>
        bindings.map(([ev, fn]) => cm.registerListener(el, ev, fn, undefined, false))
      ),
      cm.registerListener(
        document,
        'yp-theme-variant-changed',
        updateLoopProgressBar,
        undefined,
        false
      ),
    ];
    loopRangePillBinding = {
      els,
      isAlive: () => !cm.listeners || keys.some(key => Boolean(key && cm.listeners.has(key))),
      dispose: () => {
        for (const key of keys) {
          if (key) cm.unregisterListener?.(key);
        }
      },
    };
  }

  /** @param {Element} progressBar */
  function getOrCreateLoopRangePill(progressBar) {
    clearClassicMarkers();
    let pill = /** @type {HTMLElement | null} */ (progressBar.querySelector('.yp-loop-range-pill'));
    if (!pill) {
      clearVisionPill();
      pill = document.createElement('div');
      progressBar.appendChild(pill);
    }
    bindLoopMarkers([pill]);
    return pill;
  }

  /**
   * @param {HTMLElement} pill
   * @param {string} modeClass
   * @param {number} posPercent
   */
  function setLoopPillShell(pill, modeClass, posPercent) {
    pill.className = `yp-loop-range-pill yp-mat vision-loop-pill ${modeClass}${loopControl.enabled ? ' is-active' : ''}`;
    pill.style.setProperty('--yp-loop-pos', `${posPercent}%`);
  }

  /**
   * @param {Element} progressBar
   * @param {'A' | 'B'} point
   * @param {number} time
   * @param {number} percent
   */
  function renderSingleLoopPill(progressBar, point, time, percent) {
    const pill = getOrCreateLoopRangePill(progressBar);
    setLoopPillShell(pill, 'yp-loop-pill--single', percent);
    const pointLabel = escapeHTML(t(point === 'A' ? 'pointA' : 'pointB'));
    const formattedTime = formatTime(time);
    const resetLabel = escapeHTML(t('resetLoopPoints'));
    U.setSafeHTML?.(
      pill,
      `
        <button class="yp-loop-pill-btn yp-loop-pill-seek-single" type="button" data-yp-tip="${pointLabel}" aria-label="${pointLabel} ${formattedTime}">
          <span class="yp-loop-point-tag yp-loop-point-tag--solo">${point}</span>
          <span class="yp-loop-time-val">${formattedTime}</span>
        </button>
        <button class="yp-loop-pill-btn yp-loop-pill-reset" type="button" data-yp-tip="${resetLabel}" aria-label="${resetLabel}">${renderIcon('close', 12)}</button>
      `
    );
  }

  /**
   * @param {Element} progressBar
   * @param {{ start: number, end: number }} range
   * @param {number} startPercent
   * @param {number} endPercent
   */
  function renderFullLoopPill(progressBar, range, startPercent, endPercent) {
    const pill = getOrCreateLoopRangePill(progressBar);
    setLoopPillShell(pill, 'yp-loop-pill--range', (startPercent + endPercent) / 2);
    const isEnabled = loopControl.enabled;
    const toggleLabel = escapeHTML(t('enableLoopLabel'));
    const labelA = escapeHTML(t('pointA'));
    const labelB = escapeHTML(t('pointB'));
    const formattedA = formatTime(range.start);
    const formattedB = formatTime(range.end);
    const durationText = escapeHTML(formatLoopDuration(range.end - range.start));
    const resetLabel = escapeHTML(t('resetLoopPoints'));

    U.setSafeHTML?.(
      pill,
      `
        <button class="yp-loop-pill-btn yp-loop-pill-toggle" type="button" data-yp-tip="${toggleLabel}" aria-label="${toggleLabel}" aria-pressed="${isEnabled ? 'true' : 'false'}">
          <span class="yp-loop-status-dot" aria-hidden="true"></span>
        </button>
        <button class="yp-loop-pill-btn yp-loop-pill-seek-a" type="button" data-yp-tip="${labelA}" aria-label="${labelA} ${formattedA}">
          <span class="yp-loop-point-tag">A</span>
          <span class="yp-loop-time-val">${formattedA}</span>
        </button>
        <span class="yp-loop-pill-arrow" aria-hidden="true">${renderIcon('arrowRight', 13)}</span>
        <button class="yp-loop-pill-btn yp-loop-pill-seek-b" type="button" data-yp-tip="${labelB}" aria-label="${labelB} ${formattedB}">
          <span class="yp-loop-point-tag">B</span>
          <span class="yp-loop-time-val">${formattedB}</span>
        </button>
        <span class="yp-loop-pill-sep" aria-hidden="true"></span>
        <span class="yp-loop-pill-duration">${durationText}</span>
        <button class="yp-loop-pill-btn yp-loop-pill-reset" type="button" data-yp-tip="${resetLabel}" aria-label="${resetLabel}">${renderIcon('close', 12)}</button>
      `
    );
  }

  /**
   * @param {Element} progressBar
   * @param {'A' | 'B'} point
   * @returns {HTMLButtonElement}
   */
  function getOrCreateClassicMarker(progressBar, point) {
    const selector = `.yp-loop-classic-marker-${point.toLowerCase()}`;
    let marker = /** @type {HTMLButtonElement | null} */ (progressBar.querySelector(selector));
    if (!marker) {
      const stale = document.querySelector(selector);
      if (stale) stale.remove();
      marker = document.createElement('button');
      marker.type = 'button';
      progressBar.appendChild(marker);
    }
    return marker;
  }

  /**
   * @param {HTMLButtonElement} marker
   * @param {'A' | 'B'} point
   * @param {number} time
   * @param {number} percent
   * @param {'is-align-left' | 'is-align-right'} alignClass
   * @param {boolean} lifted
   */
  function populateClassicMarker(marker, point, time, percent, alignClass, lifted) {
    const formatted = formatTime(time);
    const pointLabel = escapeHTML(t(point === 'A' ? 'pointA' : 'pointB'));
    marker.className = `yp-loop-classic-marker yp-loop-classic-marker-${point.toLowerCase()} ${alignClass}${lifted ? ' is-lifted' : ''}${loopControl.enabled ? ' is-active' : ''}`;
    marker.style.left = `${percent}%`;
    marker.setAttribute('data-yp-tip', pointLabel);
    marker.setAttribute('aria-label', `${pointLabel} ${formatted}`);
    U.setSafeHTML?.(
      marker,
      `
        <div class="yp-loop-classic-flag">
          <span class="yp-loop-classic-flag-letter">${point}</span>
          <span class="yp-loop-classic-flag-time">${formatted}</span>
        </div>
        <div class="yp-loop-classic-needle"></div>
      `
    );
  }

  /**
   * @param {Element} progressBar
   * @param {'A' | 'B'} point
   * @param {number} time
   * @param {number} percent
   */
  function renderClassicSingleMarker(progressBar, point, time, percent) {
    clearVisionPill();
    const otherSelector = `.yp-loop-classic-marker-${point === 'A' ? 'b' : 'a'}`;
    for (const el of document.querySelectorAll(otherSelector)) el.remove();
    const marker = getOrCreateClassicMarker(progressBar, point);
    const align = percent > 88 ? 'is-align-left' : 'is-align-right';
    populateClassicMarker(marker, point, time, percent, align, false);
    bindLoopMarkers([marker]);
  }

  /**
   * @param {Element} progressBar
   * @param {{ start: number, end: number }} range
   * @param {number} startPercent
   * @param {number} endPercent
   */
  function renderClassicRangeMarkers(progressBar, range, startPercent, endPercent) {
    clearVisionPill();
    const nearLeft = startPercent < 12;
    const nearRight = !nearLeft && endPercent > 88;
    const tight = endPercent - startPercent < 14;
    const alignA = nearLeft ? 'is-align-right' : 'is-align-left';
    const alignB = nearRight ? 'is-align-left' : 'is-align-right';
    const markerA = getOrCreateClassicMarker(progressBar, 'A');
    const markerB = getOrCreateClassicMarker(progressBar, 'B');
    populateClassicMarker(markerA, 'A', range.start, startPercent, alignA, nearLeft && tight);
    populateClassicMarker(markerB, 'B', range.end, endPercent, alignB, nearRight && tight);
    bindLoopMarkers([markerA, markerB]);
  }

  function findLoopProgressBarElement() {
    let progressBar =
      U?.getShortsPlayer?.()?.querySelector('.ytp-progress-bar-container') ||
      document.querySelector('.ytp-progress-bar-container') ||
      document.querySelector('.ytp-scrubber-container') ||
      document.querySelector('[role="slider"][aria-label*="video"]') ||
      document.querySelector('.html5-progress-bar');

    if (!progressBar) {
      const playbackUI = document.querySelector('.html5-video-player');
      if (playbackUI) {
        progressBar = playbackUI.querySelector('[role="slider"]');
      }
    }
    return progressBar;
  }

  /** @param {Element} progressBar */
  function getOrCreateLoopIndicator(progressBar) {
    let indicator = /** @type {HTMLElement | null} */ (
      progressBar.querySelector('.yp-loop-indicator')
    );
    if (!indicator) {
      const stale = document.querySelector('.yp-loop-indicator');
      if (stale) stale.remove();
      indicator = document.createElement('div');
      indicator.className = 'yp-loop-indicator';
      const compStyle = window.getComputedStyle(progressBar);
      if (!compStyle || compStyle.position === 'static') {
        /** @type {HTMLElement} */ (progressBar).style.position = 'relative';
      }
      progressBar.appendChild(indicator);
    }
    return indicator;
  }

  /**
   * @param {Element} progressBar
   * @param {HTMLElement} indicator
   * @param {HTMLVideoElement} video
   * @param {'A' | 'B'} point
   * @param {boolean} isVision
   */
  function updateSingleLoopPointIndicator(progressBar, indicator, video, point, isVision) {
    const timeVal = point === 'A' ? loopControl.pointA : loopControl.pointB;
    if (timeVal === null) return;
    const percent = clampPercent((timeVal / video.duration) * 100);
    indicator.style.left = `${percent}%`;
    indicator.style.width = '2px';
    indicator.style.display = 'block';
    indicator.classList.add('is-single');
    indicator.classList.toggle('is-active', loopControl.enabled);
    if (isVision) renderSingleLoopPill(progressBar, point, timeVal, percent);
    else renderClassicSingleMarker(progressBar, point, timeVal, percent);
  }

  /** Render the on-screen progress-bar indicator for the loop range. */
  function updateLoopProgressBar() {
    if (loopControl.pointA === null && loopControl.pointB === null) {
      const existingIndicator = document.querySelector('.yp-loop-indicator');
      if (existingIndicator) existingIndicator.remove();
      removeLoopBubbles();
      return;
    }

    const video = getVideoElement();
    if (!video?.duration) return;

    const progressBar = findLoopProgressBarElement();
    if (!progressBar) return;

    const isVision =
      document.documentElement.getAttribute('data-yp-variant') === 'vision' ||
      document.documentElement.getAttribute('data-yp-layout') === 'vision' ||
      document.body.classList.contains('yp-vision-layout');

    const indicator = getOrCreateLoopIndicator(progressBar);

    if (loopControl.pointA !== null && loopControl.pointB === null) {
      updateSingleLoopPointIndicator(progressBar, indicator, video, 'A', isVision);
      return;
    }

    if (loopControl.pointB !== null && loopControl.pointA === null) {
      updateSingleLoopPointIndicator(progressBar, indicator, video, 'B', isVision);
      return;
    }

    const range = getLoopRange();
    if (!range) return;
    const startPercent = clampPercent((range.start / video.duration) * 100);
    const endPercent = clampPercent((range.end / video.duration) * 100);

    indicator.style.left = `${startPercent}%`;
    indicator.style.width = `${Math.max(0.2, endPercent - startPercent)}%`;
    indicator.style.display = 'block';
    indicator.classList.remove('is-single');
    indicator.classList.toggle('is-active', loopControl.enabled);

    if (isVision) renderFullLoopPill(progressBar, range, startPercent, endPercent);
    else renderClassicRangeMarkers(progressBar, range, startPercent, endPercent);
  }

  function notifyLoopStateChanged() {
    document.dispatchEvent(
      new CustomEvent('yp-loop-state-changed', {
        detail: {
          enabled: loopControl.enabled,
          pointA: loopControl.pointA,
          pointB: loopControl.pointB,
        },
      })
    );
  }

  /** Capture snapshot frame data URL from current video */
  function captureCurrentFrame() {
    const video = getVideoElement();
    if (!video?.videoWidth) return null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.8);
      }
    } catch (_e) {
      logS(_e);
      /* Intentional: cross-origin safety */
    }
    return null;
  }

  /** Public: toggle A-B loop on the current `<video>`. */
  function toggleLoop() {
    if (!_featureEnabled()) return;

    loopControl.enabled = !loopControl.enabled;

    const video = getVideoElement();
    if (!video) {
      saveLoopState();
      notifyLoopStateChanged();
      return;
    }

    if (loopControl.enabled) {
      if (loopControl.pointA === null && loopControl.pointB === null) {
        setVideoLoop(video, true);
      } else {
        setVideoLoop(video, false);
        setupLoopListener(video);
      }
      U?.NotificationManager.show(t('loopEnabled'), {
        duration: 1500,
        type: 'success',
      });
    } else {
      releaseVideoLoop(video);
      removeLoopListener();
      U?.NotificationManager.show(t('loopDisabled'), {
        duration: 1500,
        type: 'info',
      });
    }

    updateLoopProgressBar();
    saveLoopState();
    notifyLoopStateChanged();
  }

  /**
   * Public: set loop point A or B to the current `currentTime`.
   * @param {'A' | 'B'} point
   */
  function setLoopPoint(point) {
    if (!_featureEnabled()) return;

    const video = getVideoElement();
    if (!video) return;

    const currentTime = video.currentTime;

    if (point === 'A') {
      loopControl.pointA = currentTime;
      loopControl.frameA = captureCurrentFrame();
      U?.NotificationManager.show(`${t('loopPointASet')}: ${formatTime(currentTime)}`, {
        duration: 1500,
        type: 'success',
      });
    } else if (point === 'B') {
      loopControl.pointB = currentTime;
      loopControl.frameB = captureCurrentFrame();
      U?.NotificationManager.show(`${t('loopPointBSet')}: ${formatTime(currentTime)}`, {
        duration: 1500,
        type: 'success',
      });
    }

    // If both points are set and loop is active, (re-)install the
    // timeupdate listener using the normalized range.
    if (loopControl.enabled && getLoopRange()) {
      setVideoLoop(video, false);
      setupLoopListener(video);
    }

    updateLoopProgressBar();
    saveLoopState();
    notifyLoopStateChanged();
  }

  /** Public: clear loop points A and B. */
  function resetLoopPoints() {
    if (!_featureEnabled()) return;

    loopControl.pointA = null;
    loopControl.pointB = null;
    loopControl.frameA = null;
    loopControl.frameB = null;

    if (loopControl.enabled) {
      const video = getVideoElement();
      if (video) {
        setVideoLoop(video, true);
        removeLoopListener();
      }
    }

    U?.NotificationManager.show(t('loopPointsReset'), {
      duration: 1500,
      type: 'info',
    });

    updateLoopProgressBar();
    saveLoopState();
    notifyLoopStateChanged();
  }

  /** Public: re-apply the saved loop state to the current `<video>`. */
  function applyLoopStateToCurrentVideo() {
    const video = getVideoElement();
    if (!video) return;

    removeLoopListener();

    if (!(_featureEnabled() && loopControl.enabled)) {
      releaseVideoLoop(video);
      updateLoopProgressBar();
      notifyLoopStateChanged();
      return;
    }

    if (getLoopRange()) {
      setVideoLoop(video, false);
      setupLoopListener(video);
    } else {
      setVideoLoop(video, true);
    }

    updateLoopProgressBar();
    notifyLoopStateChanged();
  }

  /** Load and validate the persisted loop state, scoped to its own video. */
  function loadLoopState() {
    try {
      const raw = window.YouTubePlusSettingsStore?.readGmKey?.(loopControl.storageKey) ?? null;
      if (!raw) return;
      /** @type {Record<string, unknown>} */
      const state = JSON.parse(raw);
      if (!state || typeof state !== 'object') return;

      const currentVid = resolveVideoId();
      // Only the saved video's points are restored; another video's state is
      // neither applied nor erased.
      if (!currentVid || state.videoId !== currentVid) return;

      loopControl.videoId = currentVid;
      loopControl.enabled = Boolean(state.enabled);
      loopControl.pointA =
        typeof state.pointA === 'number' && Number.isFinite(state.pointA) ? state.pointA : null;
      loopControl.pointB =
        typeof state.pointB === 'number' && Number.isFinite(state.pointB) ? state.pointB : null;

      timeSetTimeout_(() => applyLoopStateToCurrentVideo(), 1000);
    } catch (e) {
      logS(e);
      getLogger()?.warn?.('Time', 'Failed to load loop state', e);
    }
  }

  /** @param {boolean} enabled */
  const refreshVisibility = enabled => {
    const btns = document.querySelectorAll('.yp-loop-button');
    btns.forEach(btn => {
      if (/** @type {HTMLElement} */ (btn).style) {
        /** @type {HTMLElement} */ (btn).style.setProperty(
          'display',
          enabled ? '' : 'none',
          'important'
        );
      }
    });
    const dd = document.querySelector('#yp-classic-loop-dropdown');
    if (dd && /** @type {HTMLElement} */ (dd).style) {
      /** @type {HTMLElement} */ (dd).style.setProperty(
        'display',
        enabled ? '' : 'none',
        'important'
      );
      if (!enabled) dd.classList.remove('visible');
    }
    const pill = document.querySelector('#yp-vision-loop-pill');
    if (pill && /** @type {HTMLElement} */ (pill).style) {
      /** @type {HTMLElement} */ (pill).style.setProperty(
        'display',
        enabled ? '' : 'none',
        'important'
      );
      if (!enabled) pill.classList.remove('visible');
    }
  };

  /**
   * Public A-B loop API used by hotkey handlers in basic.js and the
   * keyboard shortcut module. Backed by `loopControl` state and
   * `storage[loopControl.storageKey]`.
   * @type {{
   *   toggleLoop: () => void,
   *   setLoopPoint: (point: 'A' | 'B') => void,
   *   resetLoopPoints: () => void,
   *   applyLoopStateToCurrentVideo: () => void,
   *   registerHotkeys: (enhancer?: { settings?: { enableLoop?: boolean }, isEditableTarget?: (target: EventTarget | null | undefined) => boolean } | null) => void,
   *   getLoopState: () => { enabled: boolean, pointA: number | null, pointB: number | null, frameA: string | null, frameB: string | null },
   *   captureCurrentFrame: () => string | null,
   *   updateLoopProgressBar: () => void,
   *   refreshVisibility: (enabled: boolean) => void,
   *   [key: string]: unknown
   * }}
   */
  window.YouTubePlusTimeLoop = {
    toggleLoop,
    setLoopPoint,
    resetLoopPoints,
    applyLoopStateToCurrentVideo,
    registerHotkeys,
    refreshVisibility,
    getLoopState: () => ({
      enabled: loopControl.enabled,
      pointA: loopControl.pointA,
      pointB: loopControl.pointB,
      frameA: loopControl.frameA,
      frameB: loopControl.frameB,
    }),
    captureCurrentFrame,
    updateLoopProgressBar,
  };

  // Classic controls loop button (extracted from basic.js)
  const formatLoopTime = /** @param {number|null} tVal */ tVal => {
    if (typeof tVal !== 'number') return '--:--';
    const m = Math.floor(tVal / 60);
    const s = Math.floor(tVal % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  /** Delegated actions for the classic loop dropdown items. */
  const CLASSIC_LOOP_DROPDOWN_ACTIONS = /** @type {[string, () => void][]} */ ([
    ['.yp-classic-loop-toggle-item', () => window.YouTubePlusTimeLoop?.toggleLoop?.()],
    ['.yp-classic-set-a-item', () => window.YouTubePlusTimeLoop?.setLoopPoint?.('A')],
    ['.yp-classic-set-b-item', () => window.YouTubePlusTimeLoop?.setLoopPoint?.('B')],
    ['.yp-classic-reset-item', () => window.YouTubePlusTimeLoop?.resetLoopPoints?.()],
  ]);

  /**
   * Bind the classic dropdown's click delegation once per dropdown element.
   * The dropdown is a page-lifetime singleton; when the page replaces it,
   * addClassicLoopButton releases the delegation in this slot before
   * re-binding.
   * @param {HTMLElement} dropdown
   */
  const ensureClassicLoopDropdownDelegation = dropdown => {
    if (classicLoopDropdownDelegation && classicLoopDropdownDelegation.el === dropdown) return;
    classicLoopDropdownDelegation?.dispose?.();
    const d = window.YouTubePlusEventDelegation;
    if (!dropdown || typeof d?.on !== 'function') {
      classicLoopDropdownDelegation = null;
      return;
    }
    const offs = /** @type {(() => void)[]} */ ([]);
    for (const [selector, action] of CLASSIC_LOOP_DROPDOWN_ACTIONS) {
      const handler = (/** @type {Event} */ e, /** @type {HTMLElement|null} */ _target) => {
        e?.preventDefault?.();
        action();
      };
      d.on(dropdown, 'click', selector, handler);
      offs.push(() => d.off(dropdown, 'click', selector, handler));
    }
    // Escape and outside clicks close the popover natively; mirror that into
    // the `.visible` state flag the module reads.
    const onToggle = (/** @type {Event} */ event) => {
      if (/** @type {ToggleEvent} */ (event).newState === 'closed') {
        dropdown.classList.remove('visible');
      }
    };
    const toggleKey = window.YouTubePlusCleanupManager?.registerListener?.(
      dropdown,
      'toggle',
      onToggle,
      undefined,
      true
    );
    if (toggleKey) {
      offs.push(() => window.YouTubePlusCleanupManager?.unregisterListener?.(toggleKey));
    }
    classicLoopDropdownDelegation = {
      el: dropdown,
      dispose: () => {
        for (const off of offs) off();
      },
    };
  };

  /**
   * @param {HTMLElement} dropdown
   * @param {{ enabled: boolean, pointA: number|null, pointB: number|null }} state
   */
  const populateClassicLoopDropdown = (dropdown, state) => {
    const isEnabled = state.enabled;
    const timeA = formatLoopTime(state.pointA);
    const timeB = formatLoopTime(state.pointB);
    const hasPoints = typeof state.pointA === 'number' || typeof state.pointB === 'number';

    U.setSafeHTML?.(
      dropdown,
      `
        <div class="studio-dropdown-item yp-classic-loop-item yp-classic-loop-toggle-item${isEnabled ? ' is-active' : ''}">
          <span class="yp-classic-loop-item-left">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
            <span>${escapeHTML(t('enableLoopLabel')) || 'Повтор видео'}</span>
          </span>
          <span class="yp-classic-loop-status-badge">${isEnabled ? t('stateOn') : t('stateOff')}</span>
        </div>
        <div class="yp-classic-loop-divider"></div>
        <div class="studio-dropdown-item yp-classic-loop-item yp-classic-set-a-item${typeof state.pointA === 'number' ? ' has-point' : ''}">
          <span class="yp-classic-loop-item-left">
            <span class="yp-classic-loop-point-badge">A</span>
            <span>${escapeHTML(t('setPointAHotkey')) || 'Задать точку A'}</span>
          </span>
          <span class="yp-classic-loop-time-badge">${timeA}</span>
        </div>
        <div class="studio-dropdown-item yp-classic-loop-item yp-classic-set-b-item${typeof state.pointB === 'number' ? ' has-point' : ''}">
          <span class="yp-classic-loop-item-left">
            <span class="yp-classic-loop-point-badge">B</span>
            <span>${escapeHTML(t('setPointBHotkey')) || 'Задать точку B'}</span>
          </span>
          <span class="yp-classic-loop-time-badge">${timeB}</span>
        </div>
        <div class="yp-classic-loop-divider"></div>
        <div class="studio-dropdown-item yp-classic-loop-item yp-classic-reset-item${hasPoints ? '' : ' is-disabled'}">
          <span class="yp-classic-loop-item-left">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
            <span>${escapeHTML(t('loopPointsReset')) || 'Сбросить A-B'}</span>
          </span>
        </div>
      `
    );

    // Delegation is registered once per dropdown and matches buttons by selector
    // at dispatch time, so re-populating the content registers nothing new.
    ensureClassicLoopDropdownDelegation(dropdown);
  };

  /** Stable classic loop button click handler; resolves state at dispatch time
   *  and is released by removeClassicLoopButton. */
  const classicLoopButtonClickHandler = (/** @type {Event} */ e) => {
    e.preventDefault();
    window.YouTubePlusTimeLoop?.toggleLoop?.();
  };

  /**
   * @param {HTMLElement} controls
   */
  const addClassicLoopButton = controls => {
    try {
      if (window.YouTubePlusDesignSystem?.getThemeVariant?.() === 'vision') return;
      if (!controls || controls.querySelector('.yp-loop-button')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ytp-button yp-loop-button';
      btn.classList.toggle(
        'is-looping',
        Boolean(window.YouTubePlusTimeLoop?.getLoopState?.()?.enabled)
      );
      btn.setAttribute('data-yp-tip', t('enableLoopLabel') || 'Loop');
      btn.setAttribute('aria-label', t('enableLoopLabel') || 'Loop');
      btn.setAttribute('tabindex', '0');
      window.YouTubeUtils?.renderTemplateClone?.(
        btn,
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>'
      );

      // The page may replace the shared dropdown; release the stale delegation
      // slot before re-binding.
      if (classicLoopDropdownDelegation && !classicLoopDropdownDelegation.el.isConnected) {
        classicLoopDropdownDelegation.dispose();
        classicLoopDropdownDelegation = null;
      }
      let dropdown = /** @type {HTMLElement|null} */ (
        classicLoopDropdownDelegation?.el || document.querySelector('#yp-classic-loop-dropdown')
      );
      if (!dropdown) {
        dropdown = document.createElement('div');
        dropdown.id = 'yp-classic-loop-dropdown';
        document.body.appendChild(dropdown);
      }
      dropdown.setAttribute('popover', 'auto');
      // The dropdown delegation is created once per element; content refreshes
      // never register anything.
      ensureClassicLoopDropdownDelegation(dropdown);

      const updateDropdown = () => {
        if (!dropdown) return;
        const state = window.YouTubePlusTimeLoop?.getLoopState?.() || {
          enabled: false,
          pointA: null,
          pointB: null,
        };
        btn.classList.toggle('is-looping', state.enabled);
        populateClassicLoopDropdown(dropdown, state);
      };

      // The classic popover wiring (button + shared dropdown listeners) is
      // owned by this slot: releasing it before wiring the new button keeps
      // native listeners from accumulating on the reused dropdown across
      // player mounts.
      classicLoopPopoverDispose?.();
      classicLoopPopoverDispose =
        window.YouTubePlusEventDelegation?.attachHoverPopover?.(btn, dropdown, {
          show: () => {
            updateDropdown();
            const rect = btn.getBoundingClientRect();
            if (rect.width !== 0 || rect.height !== 0) {
              dropdown.style.left = `${Math.max(
                120,
                Math.min(window.innerWidth - 120, rect.left + rect.width / 2)
              )}px`;
              dropdown.style.right = 'auto';
              // The shared positioner decides up vs down; this classic anchor
              // opens upward, matching the bar it hangs from.
              window.YouTubePlusFeatureRegistry?.PopoverController?.positionDropdown?.(
                btn,
                dropdown,
                { preferDown: false, gap: 10 }
              );
            }
            const motion = window.YouTubePlusMotion;
            // Already up (the pointer came back to the button): no second entrance.
            const shown = dropdown.classList.contains('visible') && !motion?.leaving?.(dropdown);
            dropdown.classList.add('visible');
            if (!dropdown.matches(':popover-open') && typeof dropdown.showPopover === 'function') {
              dropdown.showPopover();
            }
            if (!shown) motion?.enter(dropdown, 'pop', btn);
          },
          hide: () => {
            const hide = () => {
              dropdown.classList.remove('visible');
              if (dropdown.matches(':popover-open')) dropdown.hidePopover();
            };
            if (!dropdown.classList.contains('visible')) return;
            const motion = window.YouTubePlusMotion;
            // Escape may have closed it natively: then there is nothing left to play.
            if (dropdown.matches(':popover-open') && motion?.live?.()) {
              void motion.exit(dropdown, 'pop', hide);
            } else hide();
          },
        }) || null;

      // The session-lifetime state listener is registered exactly once; the
      // stable handler resolves current buttons at dispatch time.
      if (!classicLoopStateListenerRegistered) {
        classicLoopStateListenerRegistered = true;
        window.YouTubePlusCleanupManager?.registerListener?.(
          document,
          'yp-loop-state-changed',
          classicLoopStateHandler,
          undefined,
          true
        );
      }

      // Per-mount click registration (non-persistent): swept with the
      // navigation sweep, re-created with the recreated button.
      classicLoopButtonClickKey = window.YouTubePlusCleanupManager?.registerListener?.(
        btn,
        'click',
        classicLoopButtonClickHandler,
        undefined,
        false
      );

      controls.insertBefore(btn, controls.firstChild);
    } catch (e) {
      logS(e);
    }
  };

  /**
   * Release the Classic loop surface: the button, its click listener, the
   * hover popover and the classic dropdown. The Vision pill is untouched.
   */
  const removeClassicLoopButton = () => {
    if (classicLoopButtonClickKey) {
      window.YouTubePlusCleanupManager?.unregisterListener?.(classicLoopButtonClickKey);
      classicLoopButtonClickKey = null;
    }
    for (const btn of document.querySelectorAll('.ytp-right-controls .yp-loop-button')) {
      btn.remove();
    }
    classicLoopPopoverDispose?.();
    classicLoopPopoverDispose = null;
    classicLoopDropdownDelegation?.dispose?.();
    classicLoopDropdownDelegation = null;
    document.getElementById('yp-classic-loop-dropdown')?.remove();
  };

  window.YouTubePlusTimeLoop.addClassicLoopButton = addClassicLoopButton;
  window.YouTubePlusTimeLoop.removeClassicLoopButton = removeClassicLoopButton;

  registerHotkeys();

  if (_featureEnabled()) {
    timeSetTimeout_(loadLoopState, 1000);
  }

  // FeatureRegistry descriptor: loop (Vision dock surface)
  // Owns the dock button and the hover loop pill; the loop feature has one
  // implementation.
  const descLoopIconSVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';

  const formatVisionLoopTime = (/** @type {number|null} */ tv) => {
    if (typeof tv !== 'number') return '--:--';
    const m = Math.floor(tv / 60);
    const s = Math.floor(tv % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const renderVisionLoopPreviewCard = (
    /** @type {'A' | 'B'} */ point,
    /** @type {string} */ pointTitle,
    /** @type {string} */ timeStr,
    /** @type {string} */ frame,
    /** @type {boolean} */ hasPoint
  ) => `
      <button class="yp-vision-loop-card yp-vision-set-btn yp-vision-set-${point.toLowerCase()}-btn${hasPoint ? ' has-point' : ''}" type="button">
        <div class="yp-vision-loop-card-top">
          <span class="yp-vision-loop-card-label">
            <span class="yp-vision-set-btn-tag">${point}</span>
            <span class="yp-vision-loop-card-title">${pointTitle}</span>
          </span>
          <span class="yp-vision-set-btn-val">${timeStr}</span>
        </div>
        <div class="yp-vision-loop-preview-box">
          ${
            frame
              ? `<img src="${frame}" class="yp-vision-loop-preview-img" alt="${pointTitle}" />`
              : `<div class="yp-vision-loop-preview-empty">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="4"/><polygon points="10 8 16 12 10 16 10 8"/></svg>
                  <span>${escapeHTML(t('noPreview')) || 'Нет кадра'}</span>
                 </div>`
          }
        </div>
      </button>
    `;

  const populateVisionLoopPill = (
    /** @type {HTMLElement} */ loopPill,
    /** @type {{ enabled: boolean, pointA: number | null, pointB: number | null, frameA?: string | null, frameB?: string | null }} */ state
  ) => {
    const isEnabled = state.enabled;
    const timeA = formatVisionLoopTime(state.pointA);
    const timeB = formatVisionLoopTime(state.pointB);
    const durationSec =
      state.pointA !== null && state.pointB !== null
        ? t('secondsShort', { n: Math.abs(Math.round(state.pointB - state.pointA)) })
        : '';

    const labelA = `${t('pointA') || 'Точка A'} (${t('start') || 'Старт'})`;
    const labelB = `${t('pointB') || 'Точка B'} (${t('end') || 'Конец'})`;

    U.setSafeHTML?.(
      loopPill,
      `
        <div class="yp-vision-loop-header">
          <button class="yp-vision-loop-toggle-btn ${isEnabled ? 'is-active' : ''}" type="button">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.1"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
            <span>${escapeHTML(t('loopState', { state: isEnabled ? t('stateOn') : t('stateOff') }))}</span>
          </button>
          <button class="yp-vision-reset-btn yp-studio-btn" type="button" data-yp-tip="${escapeHTML(t('resetLoopPoints'))}" aria-label="${escapeHTML(t('resetLoopPoints'))}">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
          </button>
        </div>
        <div class="yp-vision-loop-cards">
          ${renderVisionLoopPreviewCard('A', labelA, timeA, state.frameA || '', state.pointA !== null)}
          <div class="yp-vision-loop-middle">
            <span class="yp-vision-loop-middle-arrow">${renderIcon('arrowRight', 16)}</span>
            ${durationSec ? `<span class="yp-vision-loop-middle-duration">${durationSec}</span>` : ''}
          </div>
          ${renderVisionLoopPreviewCard('B', labelB, timeB, state.frameB || '', state.pointB !== null)}
        </div>
      `
    );

    // The pill's click wiring is one delegated registration per pill element
    // (created on first populate). The pill is reused across re-renders, so
    // matching the fresh buttons by selector at dispatch time keeps
    // re-population from registering anything.
    ensureVisionLoopPillDelegation(loopPill);
  };

  /**
   * Bind the Vision loop pill's click delegation once per pill element.
   * Actions resolve the loop API at dispatch time; the disposer is held by
   * the mountDock dispose (host-owned custom mount).
   * @param {HTMLElement} pill
   */
  const ensureVisionLoopPillDelegation = pill => {
    if (!pill || loopPillClickDisposals.has(pill)) return;
    const d = window.YouTubePlusEventDelegation;
    if (typeof d?.on !== 'function') return;
    const actions = /** @type {[string, () => void][]} */ ([
      ['.yp-vision-loop-toggle-btn', () => toggleLoop()],
      ['.yp-vision-set-a-btn', () => setLoopPoint('A')],
      ['.yp-vision-set-b-btn', () => setLoopPoint('B')],
      ['.yp-vision-reset-btn', () => resetLoopPoints()],
    ]);
    const offs = /** @type {(() => void)[]} */ ([]);
    for (const [selector, action] of actions) {
      const handler = (/** @type {Event} */ e, /** @type {HTMLElement|null} */ _target) => {
        e?.preventDefault?.();
        action();
      };
      d.on(pill, 'click', selector, handler);
      offs.push(() => d.off(pill, 'click', selector, handler));
    }
    loopPillClickDisposals.set(pill, () => {
      for (const off of offs) off();
    });
  };

  window.YouTubePlusTimeLoop.populateVisionLoopPill = populateVisionLoopPill;

  const DESCRIPTOR = {
    id: 'loop',
    titleKey: 'enableLoopLabel',
    fallbackTitle: 'Loop',
    settingsKey: 'enableLoop',
    iconSVG: descLoopIconSVG,
    command(/** @type {unknown} */ _shim) {
      window.YouTubePlusTimeLoop?.toggleLoop?.();
      return true;
    },
    mountDock(/** @type {HTMLElement} */ player, /** @type {HTMLElement} */ dock) {
      try {
        let btn = /** @type {HTMLButtonElement|null} */ (dock.querySelector('#yp-vision-loop-btn'));
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'vision-dock-btn yp-loop-button';
          btn.id = 'yp-vision-loop-btn';
          const title = t('enableLoopLabel') || 'Loop';
          btn.setAttribute('data-yp-tip', title);
          btn.setAttribute('aria-label', title);
          btn.setAttribute('tabindex', '0');
          if (U?.setSafeHTML) {
            U.setSafeHTML(btn, descLoopIconSVG);
          } else if (window.YouTubePlusSafeDOM?.setInnerHTML) {
            window.YouTubePlusSafeDOM.setInnerHTML(btn, descLoopIconSVG);
          } else if (window.YouTubeSafeDOM?.setHTML) {
            window.YouTubeSafeDOM.setHTML(btn, descLoopIconSVG);
          }
          dock.appendChild(btn);
        }
        // The loop is remembered between pages: a new button starts lit.
        btn.classList.toggle(
          'is-looping',
          Boolean(window.YouTubePlusTimeLoop?.getLoopState?.()?.enabled)
        );

        // Hover pill (was zoom.js setupVisionLoopPopover).
        let loopPill = /** @type {HTMLElement|null} */ (
          player.querySelector('#yp-vision-loop-pill')
        );
        if (!loopPill) {
          // The pill of another player is stale once the dock has moved.
          document.getElementById('yp-vision-loop-pill')?.remove();
          loopPill = document.createElement('div');
          loopPill.id = 'yp-vision-loop-pill';
          player.appendChild(loopPill);
        }

        const updatePillContent = () => {
          if (!loopPill) return;
          const state = window.YouTubePlusTimeLoop?.getLoopState?.() || {
            enabled: false,
            pointA: null,
            pointB: null,
          };
          populateVisionLoopPill(loopPill, state);
        };

        const positionPill = () => {
          if (!loopPill) return;
          const playerRect = player.getBoundingClientRect();
          const btnRect = btn.getBoundingClientRect();
          if (btnRect.width === 0 && btnRect.height === 0) return;
          const dockEl = window.YouTubePlusZoom?.closestDock?.(btn);
          const bottomAnchor = dockEl ? dockEl.getBoundingClientRect().bottom : btnRect.bottom;
          const pad = parseFloat(getComputedStyle(player).getPropertyValue('--yp-s-2')) || 8;
          const width = loopPill.offsetWidth;
          const height = loopPill.offsetHeight;
          const playerRight = Number.isFinite(playerRect.right)
            ? playerRect.right
            : playerRect.left + playerRect.width;
          // The popover is centred on its dock button (translateX(-50%)). At
          // the player edges that would push half of it outside #movie_player,
          // which clips it, so clamp the centre to the padded player box.
          const minCenter = playerRect.left + pad + width / 2;
          const maxCenter = playerRight - pad - width / 2;
          const wantedCenter = btnRect.left + btnRect.width / 2;
          const center =
            maxCenter >= minCenter
              ? Math.min(Math.max(wantedCenter, minCenter), maxCenter)
              : playerRect.left + playerRect.width / 2;
          let top = bottomAnchor - playerRect.top + 10;
          if (height > 0) {
            const minTop = pad;
            const maxTop = playerRect.height - pad - height;
            top = maxTop >= minTop ? Math.min(Math.max(top, minTop), maxTop) : minTop;
          }
          loopPill.style.left = `${center - playerRect.left}px`;
          loopPill.style.right = 'auto';
          loopPill.style.top = `${top}px`;
          loopPill.style.bottom = 'auto';
        };

        // Re-attach the hover wiring cleanly: release the button's native
        // listeners before wiring a fresh set.
        const prevPopover = loopPopoverWiring.get(btn);
        if (prevPopover) prevPopover();
        const popoverDisposer = window.YouTubePlusEventDelegation?.attachHoverPopover?.(
          btn,
          loopPill,
          {
            show: () => {
              updatePillContent();
              positionPill();
              btn.classList.add('yp-loop-pill-open');
              const motion = window.YouTubePlusMotion;
              const shown = loopPill.classList.contains('visible') && !motion?.leaving?.(loopPill);
              loopPill.classList.add('visible');
              if (!shown) motion?.enter(loopPill, 'pop', btn);
            },
            hide: () => {
              const hide = () => {
                loopPill.classList.remove('visible');
                btn.classList.remove('yp-loop-pill-open');
              };
              if (!loopPill.classList.contains('visible')) return;
              const motion = window.YouTubePlusMotion;
              if (motion?.live?.()) void motion.exit(loopPill, 'pop', hide);
              else hide();
            },
          }
        );
        loopPopoverWiring.set(
          btn,
          typeof popoverDisposer === 'function' ? popoverDisposer : () => {}
        );

        // stable click closure (dedup-safe re-mounts).
        let clickFn = loopClickHandlers.get(btn);
        if (!clickFn) {
          clickFn = /** @type {(e: Event) => void} */ (
            e => {
              e.preventDefault();
              toggleLoop();
            }
          );
          loopClickHandlers.set(btn, clickFn);
        }
        const cm = window.YouTubePlusCleanupManager;
        const clickKey = cm?.registerListener?.(btn, 'click', clickFn, undefined, false);
        const stateKey = cm?.registerListener?.(
          document,
          'yp-loop-state-changed',
          loopStateHandler,
          undefined,
          true
        );
        // Dispose is idempotent; it releases the button registration, the
        // session-scoped state listener, the hover wiring and the delegated click.
        return () => {
          if (clickKey) cm?.unregisterListener?.(clickKey);
          if (stateKey) cm?.unregisterListener?.(stateKey);
          const wiring = loopPopoverWiring.get(btn);
          if (wiring) {
            wiring();
            loopPopoverWiring.delete(btn);
          }
          const pillClicks = loopPillClickDisposals.get(loopPill);
          if (pillClicks) {
            pillClicks();
            loopPillClickDisposals.delete(loopPill);
          }
          btn.classList.remove('yp-loop-pill-open');
        };
      } catch (e) {
        logS(e);
        return () => {};
      }
    },
  };

  window.YouTubePlusTimeLoop.DESCRIPTOR = DESCRIPTOR;
  window.YouTubePlusFeatureRegistry?.register?.(DESCRIPTOR);
})();
