// Boot order, notifications and the settings button; builds `window.YouTubeUtils`.

const logS = window.YouTubePlusMakeLogS('Basic');

/**
 * Stable CSS class / id strings for the launcher elements basic.js
 * mounts on the host page; renaming them means editing one place.
 */
const BASIC_SETTINGS_BUTTON_SEL_ = '.yp-settings-button';
const BASIC_NOTIF_CONTAINER_ID_ = 'youtube-enhancer-notification-container';

/**
 * The newest toast joins at the bottom and the others slide up to make room.
 * @param {Element} container
 * @param {HTMLElement} toast
 * @param {Iterable<Element>} others
 */
const appendToast_ = (container, toast, others) => {
  const append = () => container.appendChild(toast);
  const motion = window.YouTubePlusMotion;
  if (motion) motion.flip(others, append);
  else append();
};

/**
 * A thin line along the toast's edge that shows the time it has left.
 * @param {HTMLElement} toast
 * @param {number} duration
 */
const startToastCountdown_ = (toast, duration) => {
  const motion = window.YouTubePlusMotion;
  if (!motion?.live()) return;
  const countdown = document.createElement('i');
  countdown.className = 'yp-toast-countdown';
  countdown.setAttribute('aria-hidden', 'true');
  toast.appendChild(countdown);
  motion.play(countdown, [{ scale: '1 1' }, { scale: '0 1' }], { duration, easing: 'linear' });
};
const BASIC_NOTIF_CLASS_ = 'youtube-enhancer-notification';

/**
 * Idempotent UI guards.
 *
 * The mount paths (settings button, guide toggle button) are
 * reachable from several call sites (init, the navigation finish
 * phase, the start-phase URL sweep) and the NotificationManager is
 * a hot path. Each guard consults the DOM cache when it is
 * installed, and falls back to a direct `querySelector` only when
 * the cache is not there (partial load / test harness).
 */
const basicHasSettingsButton_ = () => {
  const cache = window.YouTubePlusDOMCache;
  if (cache && typeof cache.querySelector === 'function') {
    return !!cache.querySelector(BASIC_SETTINGS_BUTTON_SEL_, document, true);
  }
  return typeof document !== 'undefined' && !!document.querySelector(BASIC_SETTINGS_BUTTON_SEL_);
};

const createActiveNotificationsStore_ = () => {
  const ws = new WeakSet();
  return {
    add(/** @type {Element} */ el) {
      if (el) ws.add(el);
      return this;
    },
    delete(/** @type {Element} */ el) {
      if (el) ws.delete(el);
      return true;
    },
    has(/** @type {Element} */ el) {
      return el ? ws.has(el) : false;
    },
    get size() {
      const container =
        typeof document !== 'undefined' ? document.getElementById(BASIC_NOTIF_CONTAINER_ID_) : null;
      return container ? container.children.length : 0;
    },
    forEach(/** @type {(item: Element) => void} */ fn) {
      const container =
        typeof document !== 'undefined' ? document.getElementById(BASIC_NOTIF_CONTAINER_ID_) : null;
      if (container) {
        Array.from(container.children).forEach(fn);
      }
    },
    clear() {
      const container =
        typeof document !== 'undefined' ? document.getElementById(BASIC_NOTIF_CONTAINER_ID_) : null;
      if (container) {
        container.replaceChildren();
      }
    },
    [Symbol.iterator]() {
      const container =
        typeof document !== 'undefined' ? document.getElementById(BASIC_NOTIF_CONTAINER_ID_) : null;
      const children = container ? Array.from(container.children) : [];
      return children[Symbol.iterator]();
    },
  };
};

/**
 * Centralized Notification System
 * Manages all notifications with queue and deduplication
 */
const NotificationManager = {
  queue: [],
  activeNotifications: createActiveNotificationsStore_(),
  maxVisible: 3,
  defaultDuration: 3000,

  /**
   * @param {string} message - Notification message
   * @param {{duration?: number, position?: string | null, action?: {text: string, callback: () => void} | null, type?: string}} [options] - Notification options
   * @returns {HTMLElement | null} Notification element
   */
  show(message, options = {}) {
    // Validate message
    if (!message || typeof message !== 'string') {
      window.YouTubeUtils?.logError?.(
        'NotificationManager',
        'Invalid message',
        new Error('Message must be a non-empty string')
      );
      return null;
    }

    const {
      duration = this.defaultDuration,
      position = null,
      action = null, // { text: string, callback: function }
    } = options;

    // Remove duplicate messages
    this.activeNotifications.forEach(notif => {
      if (notif instanceof HTMLElement && notif.dataset.message === message) {
        this.remove(notif);
      }
    });

    /** @type {{ [key: string]: { top?: string, right?: string, bottom?: string, left?: string } }} */
    const positions = {
      'top-right': { top: '20px', right: '20px' },
      'top-left': { top: '20px', left: '20px' },
      'bottom-right': { bottom: '20px', right: '20px' },
      'bottom-left': { bottom: '20px', left: '20px' },
    };

    // Use shared enhancer notification class for consistent appearance
    const notification = document.createElement('div');
    notification.className = `${BASIC_NOTIF_CLASS_} yp-mat`;
    notification.dataset.message = message; // Store message for deduplication
    // Keep minimal inline styles; main visuals come from the shared CSS class
    Object.assign(notification.style, {
      width: 'auto',
      display: 'flex',
      alignItems: 'center',
      ...(position && positions[position] ? positions[position] : {}),
    });

    // Add message (with accessibility attributes)
    notification.setAttribute('role', 'status');
    notification.setAttribute('aria-live', 'polite');
    notification.setAttribute('aria-atomic', 'true');

    const messageSpan = document.createElement('span');
    messageSpan.style.flex = '1';
    messageSpan.textContent = message;
    notification.appendChild(messageSpan);

    // Add action button if provided
    if (action?.text && typeof action.callback === 'function') {
      const actionBtn = document.createElement('button');
      actionBtn.className = 'yp-notification-action';
      window.YouTubePlusCleanupManager?.registerListener?.(
        actionBtn,
        'click',
        () => {
          action.callback();
          this.remove(notification);
        },
        undefined,
        false
      );
      actionBtn.textContent = action.text;
      notification.appendChild(actionBtn);
    }

    // Ensure a centralized bottom-center container exists and add notification there
    const _notifContainerId = BASIC_NOTIF_CONTAINER_ID_;
    let _notifContainer =
      window.YouTubePlusDOMCache?.getElementById?.(_notifContainerId) ||
      (typeof document !== 'undefined' ? document.getElementById(_notifContainerId) : null);
    if (!_notifContainer) {
      _notifContainer = document.createElement('div');
      _notifContainer.id = _notifContainerId;
      _notifContainer.className = 'youtube-enhancer-notification-container';
      // `popover=manual` puts the whole stack in the top layer, so notifications
      // stay above modals and the fullscreen player without a z-index.
      _notifContainer.setAttribute('popover', 'manual');
      const appendRoot = document.body || document.documentElement;
      if (!appendRoot) return null;
      appendRoot.appendChild(_notifContainer);
    }

    appendToast_(_notifContainer, notification, this.activeNotifications);

    // A popover outside an open modal dialog cannot be shown, and a popover
    // outside the fullscreen element is not painted above it. While either is
    // active, host the stack inside it, then re-open the popover so the toast
    // lands above that surface in the top layer.
    const openDialogs = document.querySelectorAll('dialog[open]');
    const host = openDialogs.length
      ? openDialogs[openDialogs.length - 1]
      : document.fullscreenElement || document.body || document.documentElement;
    const popoverHost = /** @type {HTMLElement} */ (_notifContainer);
    if (host && popoverHost.parentElement !== host) {
      if (popoverHost.matches(':popover-open')) popoverHost.hidePopover();
      host.appendChild(popoverHost);
    }
    if (popoverHost.isConnected && typeof popoverHost.showPopover === 'function') {
      if (popoverHost.matches(':popover-open')) popoverHost.hidePopover();
      popoverHost.showPopover();
    }

    // ensure notification accepts pointer events (container is pointer-events:none)
    notification.style.pointerEvents = 'auto';
    this.activeNotifications.add(notification);
    window.YouTubePlusMotion?.enter(notification, 'toast');

    // Auto-dismiss
    if (duration > 0) {
      startToastCountdown_(notification, duration);
      const dismiss = () => this.remove(notification);
      window.YouTubeUtils?.cleanupManager?.timeout?.(dismiss, duration);
    }

    // Limit visible notifications
    if (this.activeNotifications.size > this.maxVisible) {
      const oldest = Array.from(this.activeNotifications)[0];
      this.remove(oldest);
    }

    return notification;
  },

  /** @param {Element | null | undefined} notification */
  remove(notification) {
    if (!(notification instanceof HTMLElement && notification.isConnected)) return;
    if (notification.hidden) return;
    const motion = window.YouTubePlusMotion;
    const detach = () => {
      this.activeNotifications.delete(notification);
      if (motion) motion.flip(this.activeNotifications, () => notification.remove());
      else notification.remove();
    };
    if (motion) void motion.exit(notification, 'toast', detach);
    else detach();
  },

  clearAll() {
    this.activeNotifications.forEach(notif => {
      notif.remove();
    });
    this.activeNotifications.clear();
  },
};

// Global cleanup when the page is really discarded. Not `beforeunload`: an
// external-app link (the YTDL `ytdl://` hand-off) fires it while the page
// stays open, and this cleanup would strip every style from a live page.
// A page kept in the back/forward cache (`persisted`) keeps its state.
window.YouTubePlusCleanupManager?.registerListener?.(
  window,
  'pagehide',
  (/** @type {PageTransitionEvent} */ event) => {
    if (event?.persisted) return;
    window.YouTubeUtils?.cleanupManager?.cleanup?.();
    window.YouTubePlusDOMCache?.invalidate?.();
    window.YouTubeUtils?.StyleManager?.clear?.();
    NotificationManager.clearAll();
  },
  undefined,
  true
);

// Global error/rejection handling is owned exclusively by ErrorBoundary
// (installed in error-boundary.js with proper classification, third-party
// filtering, and dedup). Duplicate window-level handlers here caused the
// same failure to be logged twice ("Unhandled promise rejection" spam),
// so they were removed (Stage 10 console-noise fix).

// Make available globally
if (typeof window !== 'undefined') {
  // utils.js (build order) owns the facade; only NotificationManager lives
  // here, and it is only added when the facade does not already carry one.
  const existing = window.YouTubeUtils;
  if (existing.NotificationManager === undefined) {
    existing.NotificationManager = NotificationManager;
  }

  // Local alias for downstream code in this file
  const YouTubeUtils = window.YouTubeUtils;

  // The running version comes from the userscript metadata, never a
  // hardcoded literal (literals drifted out of sync here before).
  const basicScriptVersion = YouTubeUtils?.getScriptVersion?.() ?? 'dev';

  // Add initialization health check (non-intrusive)
  window.YouTubeUtils &&
    YouTubeUtils.logger?.debug?.(`[YouTube+ v${basicScriptVersion}] Core utilities merged`);

  window.YouTubePlusDebug = {
    version: basicScriptVersion,
    clearAll: () => {
      YouTubeUtils.cleanupManager.cleanup();
      window.YouTubePlusDOMCache?.invalidate?.();
      YouTubeUtils.StyleManager.clear();
      NotificationManager.clearAll();
      window.YouTubeUtils && YouTubeUtils.logger?.debug?.('[YouTube+] All resources cleared');
    },
    stats: () => ({
      observers: YouTubeUtils.cleanupManager.observers.size,
      listeners: YouTubeUtils.cleanupManager.listeners.size,
      intervals: YouTubeUtils.cleanupManager.intervals.size,
      timeouts: YouTubeUtils.cleanupManager.timeouts.size,
      animationFrames: YouTubeUtils.cleanupManager.animationFrames.size,
      styles: YouTubeUtils.StyleManager.styles.size,
      notifications: NotificationManager.activeNotifications.size,
    }),
  };
  // Page-context (unsafeWindow) exposure is opt-in: the Debug surface is the
  // only thing allowed past the sandbox boundary, and only when the user
  // enables the debug-surface setting (default off).
  const debugSurfaceEnabled = window.YouTubePlusSettingsStore?.get?.('enableDebugSurface') === true;
  if (debugSurfaceEnabled && typeof unsafeWindow !== 'undefined') {
    unsafeWindow.YouTubePlusDebug = window.YouTubePlusDebug;
  }

  // Startup notification, once per session. sessionStorage throws in sandboxed
  // frames, and that must not stop the boot.
  let firstStart = true;
  try {
    if (typeof sessionStorage !== 'undefined') {
      firstStart = !sessionStorage.getItem('youtube_plus_started');
      if (firstStart) sessionStorage.setItem('youtube_plus_started', 'true');
    }
  } catch (_e) {
    logS(_e);
    // sessionStorage unavailable (sandboxed page): assume first start.
    firstStart = true;
  }
  if (firstStart) {
    window.YouTubePlusCleanupManager?.timeout?.(() => {
      if (YouTubeUtils.NotificationManager) {
        YouTubeUtils.NotificationManager.show(`YouTube+ v${basicScriptVersion} loaded`, {
          type: 'success',
          duration: 2000,
          position: 'bottom-right',
        });
      }
    }, 1000);
  }
}
// YouTube enhancements module
(function () {
  const YouTubeUtils = window.YouTubeUtils;
  const _setSafeHTML = YouTubeUtils.setSafeHTML;

  // Local reference to translation function
  const { t } = YouTubeUtils;

  const YouTubeEnhancer = {
    // Speed control variables
    speedControl: {
      currentSpeed: 1,
      activeAnimationId: null,
      availableSpeeds: [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0],
    },

    _initialized: false,

    // Kept on the instance: CleanupManager dedupes by (target, event, fn), so a
    // repeated `init()` must pass the same functions.
    /** @type {(() => void) | null} */ _onVisibilityChange_: null,
    /** @type {(() => void) | null} */ _unsubscribeStoreSync_: null,
    /** @type {(() => void) | null} */ _onVariantChange_: null,
    /** @type {(() => void) | null} */ _onFullscreenChange_: null,
    /** @type {(() => void) | null} */ _onNavigateFinish_: null,
    /** @type {boolean} */ _navigationObserverStarted: false,

    // Settings
    /** @type {YoutubePlusSettings} */
    settings: (function () {
      const store = typeof window !== 'undefined' ? window.YouTubePlusSettingsStore : null;
      if (store && typeof store.load === 'function') {
        return store.load();
      }
      // The Store owns the defaults; the emergency fallback clones them
      // (DEFAULTS is frozen shallowly, and consumers mutate nested
      // styles/hotkeys objects). A duplicate list here would drift
      // from the store's restore behavior.
      const canonicalDefaults = store?._internals?.DEFAULTS;
      if (canonicalDefaults) {
        return JSON.parse(JSON.stringify(canonicalDefaults));
      }
      // Last-resort bootstrap (settings-store.js missing entirely): only the
      // flags the very first paint needs. The store owns the full defaults.
      return {
        enableSpeedControl: true,
        enableScreenshot: true,
        enableDownload: true,
        enableStyles: true,
      };
    })(),

    // Cached element getter.
    //
    // Routes through YouTubePlusDOMCache so basic.js stops
    // maintaining its own per-instance `Map`. The cache provides
    // TTL-based caching, a single shared observer for `waitForElement`,
    // and a global `invalidate()` / `clear()` surface. The `useCache`
    // parameter maps to the cache's `skipCache` flag so existing
    // callers (`useCache = false`) still force a fresh query.
    //
    // A small `isConnected` re-check is kept as a local safety net
    // because the cache's 5s TTL for found elements is
    // longer than a typical YouTube SPA teardown cycle, and a stale
    // detached element can break mount logic on the next navigation.
    getElement(/** @type {string} */ selector, useCache = true) {
      const cache = window.YouTubePlusDOMCache;
      return cache && typeof cache.querySelector === 'function'
        ? cache.querySelector(selector, document, !useCache)
        : typeof document !== 'undefined'
          ? document.querySelector(selector)
          : null;
    },

    loadSettings() {
      // Route settings reads through the store. The store
      // handles reading from the main settings key, migration from
      // the v2 settings key, and merging with defaults. basic.js keeps
      // `this.settings` as its in-memory working copy (mutated throughout
      // the module), so we merge the store's result into it rather than
      // replacing it.
      const store = window.YouTubePlusSettingsStore;
      const canonical = store && typeof store.load === 'function' ? store.load() : null;
      if (!canonical || typeof canonical !== 'object') return;
      const source = canonical;
      if (!source) return;
      if (window.YouTubeUtils?.safeMerge) {
        window.YouTubeUtils.safeMerge(this.settings, source);
      } else {
        Object.assign(this.settings, source);
      }
    },

    /**
     * Boot steps; their order matters. `_initialized` is set before they run, so
     * a step that throws is not repeated by a second call.
     */
    init() {
      if (this._initialized) {
        return;
      }
      this._initialized = true;

      this.loadAndNormalizeSettings_();
      this.mountBootUI_();
      this.setupCurrentPageIfWatch_();
      this.registerVisibilityListener_();
      this.registerVariantListener_();
      this.registerFeatureHotkeys_();
    },

    /**
     * Phase 1: load settings from the store and restore
     * the saved playback speed.
     */
    loadAndNormalizeSettings_() {
      this.loadSettings();
      this.syncSettingsFromStore_();
      this.restorePlaybackSpeed_();
    },

    /**
     * Keep the working copy current. Other modules and other tabs write
     * through the store (store.set, cross-tab GM changes); without this the
     * next modal toggle would save the stale snapshot over those values.
     * Session lifetime: Basic init runs once per page.
     */
    syncSettingsFromStore_() {
      if (this._unsubscribeStoreSync_) return;
      const store = window.YouTubePlusSettingsStore;
      if (!store || typeof store.subscribe !== 'function') return;
      this._unsubscribeStoreSync_ = store.subscribe('*', next => {
        if (!next || typeof next !== 'object') return;
        if (window.YouTubeUtils?.safeMerge) {
          window.YouTubeUtils.safeMerge(
            this.settings,
            /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (next))
          );
        } else {
          Object.assign(this.settings, next);
        }
      });
    },

    /**
     * Restore is owned by the Speed Control module (the single
     * owner of the speed state). Basic only mirrors the owner's value
     * into its compatibility surface (it never reads storage itself).
     */
    restorePlaybackSpeed_() {
      const restored = window.YouTubePlusSpeedControl?.restore?.();
      if (typeof restored === 'number' && restored > 0) {
        this.speedControl.currentSpeed = restored;
      }
    },

    /**
     * Phase 2: insert styles, mount the settings launcher
     * button, and set up the SPA navigation observer. All three
     * are idempotent (StyleManager.add is idempotent,
     * addSettingsButtonToHeader short-circuits via
     * basicHasSettingsButton_, setupNavigationObserver is
     * guarded by `_navigationObserverStarted`).
     */
    mountBootUI_() {
      this.insertStyles();
      this.addSettingsButtonToHeader();
      this.setupNavigationObserver();

      // YouTube can replace layout/head fragments shortly after boot.
      // Replay the core style registration once more after initial mount
      // so settings/modal shell styles do not end up missing on the
      // first settled paint.
      window.YouTubePlusCleanupManager?.timeout?.(() => {
        this.insertStyles();
      }, 1200);
    },

    /**
     * Phase 3: mount the per-page UI only on a /watch page. The
     * existing test harness uses pathname: '/watch' so this
     * gate must remain a `location.href` 'watch?v=' substring
     * match (not an exact-host match). A live stream can also
     * play under an address of its channel.
     */
    setupCurrentPageIfWatch_() {
      if (this.isVideoAddress_()) {
        this.setupCurrentPage();
      }
    },

    isVideoAddress_() {
      return location.href.includes('watch?v=') || Boolean(YouTubeUtils.isLiveWatchRoute?.());
    },

    /** Mount the page again when the tab returns to the foreground on /watch. */
    registerVisibilityListener_() {
      if (this._onVisibilityChange_) return;

      this._onVisibilityChange_ = () => {
        if (!document.hidden && this.isVideoAddress_()) {
          this.setupCurrentPage();
        }
      };
      // Session lifetime: Basic init runs once, so this document-level
      // listener must survive the per-navigation cleanup sweep, like
      // the other Basic dispatcher listeners below.
      YouTubeUtils.cleanupManager.registerListener(
        document,
        'visibilitychange',
        this._onVisibilityChange_,
        undefined,
        'session'
      );
    },

    /**
     * Remount the variant-scoped player controls when the design system
     * announces a live variant/style switch. Each owner module adds its own
     * button, so the surface follows whichever features are running.
     */
    registerVariantListener_() {
      if (this._onVariantChange_) return;

      this._onVariantChange_ = () => this.addCustomButtons();
      YouTubeUtils.cleanupManager.registerListener(
        document,
        'yp-theme-variant-changed',
        this._onVariantChange_,
        undefined,
        'session'
      );
    },

    /**
     * Phase 5: delegate hotkey registration to the feature
     * modules. One broken module must not prevent the others from
     * registering.
     */
    registerFeatureHotkeys_() {
      /** @param {() => void} register @param {string} message */
      const tryRegister = (register, message) => {
        try {
          register();
        } catch (e) {
          logS(e);
          YouTubeUtils?.logError?.('Basic', message, e);
        }
      };
      tryRegister(
        () => window.YouTubePlusScreenshot?.registerHotkey?.(this),
        'Failed to initialize screenshot hotkey module'
      );
      tryRegister(
        () => window.YouTubePlusSpeedControl?.registerHotkeys?.(this),
        'Failed to initialize speed hotkey module'
      );
      tryRegister(
        () => window.YouTubePlusTimeLoop?.registerHotkeys?.(this),
        'Failed to initialize loop hotkey module'
      );
    },

    isEditableTarget(/** @type {EventTarget | null | undefined} */ target) {
      const active = target instanceof HTMLElement ? target : null;
      if (!active) return false;
      const tag = active.tagName.toLowerCase();
      return (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(active.isContentEditable)
      );
    },

    saveSettings() {
      // Route settings writes through the store. The store
      // writes to `youtube_plus_settings` and dispatches the unified
      // `youtube-plus-settings-updated` event. basic.js keeps
      // `this.settings` as its in-memory working copy, so we pass it
      // to the store for persistence.
      const store = window.YouTubePlusSettingsStore;
      if (store && typeof store.save === 'function') {
        // Module settings (`modules.<name>`: PiP/Timecode/screenshot hotkeys,
        // music, …) are written straight to the store by their modules and
        // never pass through this working copy. Pull the current namespace
        // before writing, otherwise a modal Save reverts a just-changed module
        // setting to the stale snapshot value.
        const current = typeof store.load === 'function' ? store.load() : null;
        if (current && typeof current === 'object' && current.modules) {
          this.settings.modules = current.modules;
        }
        store.save(this.settings);
      } else if (typeof window.YouTubePlusLogger !== 'undefined') {
        window.YouTubePlusLogger?.warn?.(
          'Basic',
          'settings store unavailable; settings not persisted'
        );
      }

      this.updatePageBasedOnSettings();
      this.refreshDownloadButton();
    },

    updatePageBasedOnSettings() {
      window.YouTubePlusSpeedControl?.refreshVisibility?.(!!this.settings.enableSpeedControl);
      window.YouTubePlusDownloadButton?.refreshVisibility?.(!!this.settings.enableDownload);
    },

    /** Build the download-button manager for this enhancer. */
    createDownloadManagerForThis_() {
      if (typeof window !== 'undefined' && window.YouTubePlusDownloadButton) {
        return window.YouTubePlusDownloadButton.createDownloadButtonManager({
          settings: this.settings,
          t,
          getElement: this.getElement.bind(this),
          YouTubeUtils,
        });
      }
      return null;
    },

    /**
     * Refresh download button visibility - Delegates to download-button module
     */
    refreshDownloadButton() {
      this.createDownloadManagerForThis_()?.refreshDownloadButton();
    },

    setupCurrentPage() {
      this.waitForElement('#movie_player, .html5-video-player', 5000)
        .then(() => {
          this.addCustomButtons();
          window.YouTubePlusSpeedControl?.setupVideoObserver?.(this);
          window.YouTubePlusSpeedControl?.applyCurrentSpeed?.(this);
          window.YouTubePlusTimeLoop?.applyLoopStateToCurrentVideo?.();
          this.updatePageBasedOnSettings();
          this.refreshDownloadButton();
        })
        .catch((/** @type {unknown} */ e) => logS(e));
    },

    insertStyles() {
      // Critical styles, injected synchronously: the minimal set
      // needed before first paint
      const ds = window.YouTubePlusDesignSystem;
      // Player-surface CSS belongs to the features that draw on the player. A
      // page with every feature off has no dock, zoom control or loop badge, so
      // it must not pay for those rules.
      const playerSurfaceStyles = ds?.getStyle?.('player') || '';
      const playerFeatures = [
        'enableScreenshot',
        'enableDownload',
        'enablePip',
        'enableZoom',
        'enableLoop',
        'enableThumbnail',
        'enableSpeedControl',
        'enableStatsButton',
        'enableChannelStats',
        'enablePlayAll',
        'enableResumeTime',
      ];
      const needsPlayerSurface = playerFeatures.some(key => Boolean(this.settings?.[key]));

      const SM = YouTubeUtils?.StyleManager;
      if (SM && typeof SM.add === 'function') {
        for (const id of ['base', 'popups']) SM.add(id, ds?.getStyle?.(id) || '');
        if (needsPlayerSurface) {
          SM.add('player', playerSurfaceStyles);
        }
      }

      /** @type {{ ensureNonCriticalStyles?: () => void }} */ (this).ensureNonCriticalStyles =
        () => {
          const ncManager = YouTubeUtils?.StyleManager;
          if (ncManager && typeof ncManager.add === 'function') {
            ncManager.add('settings', ds?.getStyle?.('settings') || '');
            // The settings window is the first surface that needs the shared
            // glass components and dropdowns; a page that never opens it pays
            // nothing for those rules.
            ncManager.add('ui', ds?.getStyle?.('ui') || '');
          }
        };
    },

    openSettingsModal(/** @type {Event | undefined} */ event = undefined) {
      window.YouTubePlusSettingsModal?.open?.(this, event);
    },

    createSettingsLauncherButton() {
      const settingsButton = document.createElement('div');
      settingsButton.className = 'yp-settings-button';
      settingsButton.setAttribute('data-yp-tip', t('youtubeSettings'));
      settingsButton.setAttribute('aria-label', t('youtubeSettings'));
      _setSafeHTML(
        settingsButton,
        `
          <svg width="24" height="24" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M39.23,26a16.52,16.52,0,0,0,.14-2,16.52,16.52,0,0,0-.14-2l4.33-3.39a1,1,0,0,0,.25-1.31l-4.1-7.11a1,1,0,0,0-1.25-.44l-5.11,2.06a15.68,15.68,0,0,0-3.46-2l-.77-5.43a1,1,0,0,0-1-.86H19.9a1,1,0,0,0-1,.86l-.77,5.43a15.36,15.36,0,0,0-3.46,2L9.54,9.75a1,1,0,0,0-1.25.44L4.19,17.3a1,1,0,0,0,.25,1.31L8.76,22a16.66,16.66,0,0,0-.14,2,16.52,16.52,0,0,0,.14,2L4.44,29.39a1,1,0,0,0-.25,1.31l4.1,7.11a1,1,0,0,0,1.25.44l5.11-2.06a15.68,15.68,0,0,0,3.46,2l.77,5.43a1,1,0,0,0,1,.86h8.2a1,1,0,0,0,1-.86l.77-5.43a15.36,15.36,0,0,0,3.46-2l5.11,2.06a1,1,0,0,0,1.25-.44l4.1-7.11a1,1,0,0,0-.25-1.31ZM24,31.18A7.18,7.18,0,1,1,31.17,24,7.17,7.17,0,0,1,24,31.18Z"/>
          </svg>
        `
      );

      window.YouTubePlusCleanupManager?.registerListener?.(
        settingsButton,
        'click',
        this.openSettingsModal.bind(this),
        undefined,
        true
      );
      return settingsButton;
    },

    getSettingsButtonTargets() {
      const host = String(location.hostname || '').toLowerCase();
      if (host === 'music.youtube.com') {
        return [
          'ytmusic-nav-bar #right-content',
          'ytmusic-nav-bar .right-content',
          'ytmusic-nav-bar #right-divider ~ *',
          'ytmusic-nav-bar tp-yt-paper-icon-button#right-content',
          'ytmusic-nav-bar .center-content',
          'ytmusic-nav-bar',
        ];
      }

      if (host === 'studio.youtube.com' || host.endsWith('.studio.youtube.com')) {
        return [
          'ytcp-header #right-content',
          'ytcp-header .right-content',
          'ytcp-header #account-section',
          'ytcp-header #notifications-button',
          'tp-yt-app-header #right-content',
          'ytcp-header',
        ];
      }

      return ['ytd-masthead #end', 'ytd-masthead #buttons', 'ytd-masthead', '#end'];
    },

    mountSettingsButton(/** @type {Element} */ container) {
      if (basicHasSettingsButton_()) return;

      const settingsButton = this.createSettingsLauncherButton();
      const insertionPoint = container.querySelector(
        'ytd-topbar-menu-button-renderer, ytmusic-settings-button, ytmusic-user-settings-button, [id*="avatar" i], [aria-label*="account" i]'
      );

      if (insertionPoint && insertionPoint.parentElement === container) {
        container.insertBefore(settingsButton, insertionPoint);
        return;
      }

      container.appendChild(settingsButton);
    },

    addFloatingSettingsButton() {
      if (basicHasSettingsButton_()) return;
      const settingsButton = this.createSettingsLauncherButton();
      settingsButton.classList.add('yp-settings-button--floating');
      settingsButton.classList.add('yp-mat-thin');
      (document.body || document.documentElement).appendChild(settingsButton);
    },

    addSettingsButtonToHeader() {
      if (basicHasSettingsButton_()) return;

      const targets = this.getSettingsButtonTargets();
      for (const selector of targets) {
        const container = this.getElement(selector);
        if (container) {
          this.mountSettingsButton(container);
          return;
        }
      }

      // Wait for the most generic container (last target) since host-specific
      // sub-containers may render late or differ across YouTube surfaces.
      const fallbackTarget = targets[targets.length - 1];
      this.waitForElement(fallbackTarget, 5000)
        .then(() => {
          if (basicHasSettingsButton_()) return;
          for (const selector of targets) {
            const container = this.getElement(selector);
            if (container) {
              this.mountSettingsButton(container);
              return;
            }
          }
          this.addFloatingSettingsButton();
        })
        .catch((/** @type {unknown} */ e) => {
          // Header containers may never arrive (unexpected host layout): the
          // floating launcher keeps the settings reachable.
          logS(e);
          this.addFloatingSettingsButton();
        });
    },

    /**
     * @param {HTMLElement} target - Click target
     * @param {HTMLElement} modal - Modal element
     * @param {Record<string, unknown>} handlers - Modal handlers
     * @param {Record<string, unknown>} _context
     * @param {(key: string, params?: Record<string, string | number>) => string} translate - Translation function
     * @param {() => void} [closeModal] - Completes the modal session that owns the close event
     */
    handleModalClickActions(target, modal, handlers, _context, translate, closeModal) {
      window.YouTubePlusModalHandlers?.handleModalClickActions?.(
        target,
        modal,
        /** @type {YouTubePlusModalHandlers} */ (handlers),
        /** @type {SettingsModalContext} */ ({
          ..._context,
          settings: this.settings,
          saveSettingsBound: this.saveSettings.bind(this),
          showNotificationBound: this.showNotification.bind(this),
        }),
        translate,
        closeModal
      );
    },

    /**
     * Handles clicks on theme cards, appearance toggles, and material style buttons.
     * @param {HTMLElement} target
     * @param {HTMLElement} modal
     * @param {Record<string, unknown>} handlers
     * @param {Record<string, unknown>} context
     * @returns {boolean | undefined} true if handled
     */
    handleThemeOptionsClick_(target, modal, handlers, context) {
      return window.YouTubePlusModalHandlers?.handleThemeOptionsClick?.(
        target,
        modal,
        /** @type {YouTubePlusModalHandlers} */ (handlers),
        /** @type {SettingsModalContext} */ ({
          ...context,
          settings: this.settings,
          saveSettingsBound: this.saveSettings.bind(this),
          showNotificationBound: this.showNotification.bind(this),
        })
      );
    },

    /**
     * Wait for an element matching `selector` to appear in the DOM.
     *
     * Delegates to the DOM cache's `waitForElement` (no local
     * `setInterval` poller here). The cache implementation:
     *   - resolves immediately if the element is already in the DOM
     *     (via the same `querySelector` the rest of the cache uses),
     *   - subscribes to a single shared `MutationObserver` (one
     *     observer for the whole userscript, not one per caller),
     *   - respects `timeout` and returns `null` on expiry.
     */
    waitForElement(/** @type {string | null | undefined} */ selector, timeout = 5000) {
      if (!selector) return Promise.resolve(null);
      const cache = window.YouTubePlusDOMCache;
      return cache && typeof cache.waitForElement === 'function'
        ? cache.waitForElement(selector, timeout)
        : Promise.resolve(
            typeof document !== 'undefined' ? document.querySelector(selector) : null
          );
    },

    addCustomButtons() {
      // Active-surface-only mount: in the Vision variant the Vision Dock owns
      // the player buttons, so the Classic ones are removed (with their
      // listeners) instead of left hidden for CSS to cover.
      const variant = window.YouTubePlusDesignSystem?.getThemeVariant?.();
      if (variant === 'vision') {
        this.removeClassicButtons();
        window.YouTubePlusVisionDockHost?.mount?.();
        this.handleFullscreenChange();
        return;
      }

      window.YouTubePlusVisionDockHost?.unmount?.();
      const controls = this.getElement('.ytp-right-controls');
      if (!controls) return;

      if (!window.YouTubeUtils?.$('.yp-screenshot-button', controls))
        this.addScreenshotButton(controls);
      if (!window.YouTubeUtils?.$('.yp-download-button', controls))
        this.addDownloadButton(controls);
      if (!window.YouTubeUtils?.$('.speed-control-btn', controls))
        this.addSpeedControlButton(controls);
      if (!window.YouTubeUtils?.$('.yp-loop-button', controls)) {
        window.YouTubePlusTimeLoop?.addClassicLoopButton?.(/** @type {HTMLElement} */ (controls));
      }

      this.handleFullscreenChange();
    },

    /** Release the Classic player-control buttons and their listeners when
     *  the Vision dock takes over. Each owner module keeps its own button, so
     *  the listeners are removed with it. */
    removeClassicButtons() {
      window.YouTubePlusScreenshot?.removeClassicButton?.();
      window.YouTubePlusDownloadButton?.removeClassicButtons?.();
      window.YouTubePlusSpeedControl?.removeClassicButton?.();
      window.YouTubePlusTimeLoop?.removeClassicLoopButton?.();
    },

    addScreenshotButton(/** @type {Element} */ controls) {
      if (window.YouTubePlusDesignSystem?.getThemeVariant?.() === 'vision') return;
      const screenshotApi = window.YouTubePlusScreenshot;
      if (screenshotApi && typeof screenshotApi.addButton === 'function') {
        screenshotApi.addButton(this, controls);
      }
    },

    addDownloadButton(/** @type {Element} */ controls) {
      if (window.YouTubePlusDesignSystem?.getThemeVariant?.() === 'vision') return;
      this.createDownloadManagerForThis_()?.addDownloadButton(
        /** @type {HTMLElement} */ (controls)
      );
    },

    addSpeedControlButton(/** @type {Element} */ controls) {
      if (window.YouTubePlusDesignSystem?.getThemeVariant?.() === 'vision') return;
      const speedApi = window.YouTubePlusSpeedControl;
      if (speedApi && typeof speedApi.addButton === 'function') {
        speedApi.addButton(this, controls);
      }
    },

    showNotification(/** @type {string} */ message, duration = 2000) {
      YouTubeUtils.NotificationManager.show(message, {
        duration,
        type: 'info',
      });
    },

    handleFullscreenChange() {
      window.YouTubeUtils?.$$('.yp-screenshot-button').forEach(button => {
        /** @type {HTMLElement} */ (button).style.bottom = '0px';
      });
    },

    /** Install the SPA navigation listeners; a second call does nothing. */
    setupNavigationObserver() {
      if (this._navigationObserverStarted) return;
      this._navigationObserverStarted = true;

      let lastUrl = location.href;

      if (!this._onFullscreenChange_) {
        this._onFullscreenChange_ = this.handleFullscreenChange.bind(this);
      }
      // These registrations are session-scoped: their lifetime is the whole page
      // session, not a single SPA navigation. The per-navigation
      // cleanupManager.cleanup() sweep would otherwise detach them after the
      // first navigation while `_navigationObserverStarted` stayed true, leaving
      // Basic dead on every later navigation.
      YouTubeUtils.cleanupManager.registerListener(
        document,
        'fullscreenchange',
        this._onFullscreenChange_,
        undefined,
        'session'
      );

      if (!this._onNavigateFinish_) {
        this._onNavigateFinish_ = () => {
          this.insertStyles();
          if (this.isVideoAddress_()) this.setupCurrentPage();
          this.addSettingsButtonToHeader();
        };
      }

      // Navigation reactions come from the single source in utils.js: the
      // 'finish' phase replaces the popstate fallback, the 'start' phase the
      // URL-change sweep. The 500ms debounce timer is registered with the
      // cleanupManager so it cannot fire after the page is torn down.
      const checkUrlChange = () => {
        if (lastUrl !== location.href) {
          lastUrl = location.href;
          if (this.isVideoAddress_()) {
            const setup = () => this.setupCurrentPage();
            YouTubeUtils.cleanupManager?.timeout?.(setup, 500);
          }
          this.addSettingsButtonToHeader();
        }
      };
      YouTubeUtils.onNavigate?.(checkUrlChange, { phase: 'start', scope: 'session' });
      YouTubeUtils.onNavigate?.(this._onNavigateFinish_, { phase: 'finish', scope: 'session' });
    },
  };

  // Save reference to init function BEFORE IIFE closes (critical for DOMContentLoaded)
  const initFunction = YouTubeEnhancer.init.bind(YouTubeEnhancer);

  // Expose a small public API for programmatic control of the settings modal.
  // This is the supported entry-point for opening/closing the settings UI from
  // bookmarklets, tests, and integrations.
  window.YouTubePlus = window.YouTubePlus || /** @type {YouTubePlusPublicApi} */ ({});
  window.YouTubePlus.openSettings = (/** @type {{section?: string} | undefined} */ opts) => {
    try {
      if (opts && typeof opts.section === 'string') {
        // The modal owns modal-UI session state; Basic forwards
        // the hint through its facade.
        window.YouTubePlusSettingsModal?.basicUiState?.lastOpenSection?.write?.(opts.section);
      }
      YouTubeEnhancer.openSettingsModal();
      return true;
    } catch (e) {
      logS(e);
      window.YouTubePlusLogger?.warn?.('Basic', 'openSettings failed', e);
      return false;
    }
  };
  window.YouTubePlus.closeSettings = () => {
    try {
      // route through the modal's ONE lifecycle session so the
      // external API releases the same disposal as Escape/backdrop/re-open
      // instead of a raw modal.remove() that leaked the session listeners.
      const modalApi = window.YouTubePlusSettingsModal;
      if (modalApi && typeof modalApi.close === 'function' && modalApi.close()) {
        return true;
      }
      const domCache = window.YouTubePlusDOMCache;
      const existing =
        domCache?.querySelector?.('.yp-settings-modal', document, true) ||
        (typeof document !== 'undefined' ? document.querySelector('.yp-settings-modal') : null);
      if (existing) {
        // A modal without a session of ours is released directly.
        document.dispatchEvent(
          new CustomEvent('youtube-plus-settings-modal-closed', {
            bubbles: true,
          })
        );
        existing.remove();
        return true;
      }
      return false;
    } catch (e) {
      logS(e);
      window.YouTubePlusLogger?.warn?.('Basic', 'closeSettings failed', e);
      return false;
    }
  };

  // Public facade export
  const basicAPI = {
    YouTubeEnhancer,
    createEnhancer: () => YouTubeEnhancer,
    openSettings: window.YouTubePlus?.openSettings || (() => YouTubeEnhancer.openSettingsModal()),
    closeSettings: window.YouTubePlus?.closeSettings || (() => false),
  };
  window.YouTubePlusBasic = basicAPI;

  // Prevent duplicate listeners when the userscript is injected twice.
  /** @type {boolean} */
  const basicInitGuard = (() => {
    if (typeof window === 'undefined') return true;
    if (window.__ytpBasicInitDone__) return false;
    window.__ytpBasicInitDone__ = true;
    return true;
  })();

  if (basicInitGuard) {
    // Initialize immediately or on DOMContentLoaded
    if (document.readyState === 'loading') {
      window.YouTubePlusCleanupManager?.registerListener?.(
        document,
        'DOMContentLoaded',
        initFunction,
        undefined,
        true
      );
    } else {
      initFunction();
    }
  }
})();

// Tabview boot: injects the page-realm Tabview core (src/tabview.js, inlined as
// text by build.js) on watch pages and exposes window.YouTubePlusMain.
(async () => {
  const styles = {
    get main() {
      return window.YouTubePlusDesignSystem?.getStyle?.('tabview') || '';
    },
  };

  /**
   * The page-realm Tabview core as the text to inject. build.js inlines
   * src/tabview.js into this global as a string (see
   * scripts/tabview-source.js), so the sandbox bundle never compiles
   * page-realm code; the test harness seeds the same global from the same file.
   * @returns {string}
   */
  const resolveTabviewCoreSource = () =>
    typeof window !== 'undefined' && typeof window.__YTP_TABVIEW_CORE_SOURCE__ === 'string'
      ? window.__YTP_TABVIEW_CORE_SOURCE__
      : '';

  const logS = window.YouTubePlusMakeLogS('Main');
  if (typeof window !== 'undefined' && window.__ytpMainBootDone__) {
    return;
  }
  if (typeof window !== 'undefined') {
    window.__ytpMainBootDone__ = true;
    // Sandbox-side tabview API
    // Feature modules must go through this surface instead of poking tabview
    // DOM internals. Reads are answered straight from the DOM (attributes are
    // shared between realms); writes are forwarded to the page context over the
    // command bridge, which applies them under the core's lock protocol.
    /** @type {Map<string, Set<(...args: unknown[]) => void>>} */
    const tabviewSubscribers = new Map();
    let tabviewBridgeAttached = false;

    const sendTabviewCmd = (/** @type {string} */ cmd, /** @type {unknown} */ args = undefined) => {
      try {
        document.dispatchEvent(
          new CustomEvent(`yp-tabview-cmd::${communicationKey}`, {
            detail: { cmd, args },
          })
        );
        return true;
      } catch (_e) {
        logS(_e);
        return false;
      }
    };

    const attachTabviewBridge = () => {
      if (tabviewBridgeAttached) return;
      tabviewBridgeAttached = true;
      window.YouTubePlusCleanupManager?.registerListener?.(
        document,
        `yp-tabview-evt::${communicationKey}`,
        (/** @type {Event} */ ev) => {
          const detail = /** @type {CustomEvent<{ evt?: string; detail?: unknown }>} */ (ev).detail;
          const evt = detail?.evt;
          const set = evt ? tabviewSubscribers.get(evt) : null;
          if (!set) return;
          for (const cb of set) {
            try {
              cb(detail.detail);
            } catch (_e) {
              logS(_e);
            }
          }
        },
        undefined,
        true
      );
    };

    const onTabviewEvent = (
      /** @type {string} */ evt,
      /** @type {(detail: unknown) => void} */ cb
    ) => {
      if (typeof cb !== 'function') return () => {};
      attachTabviewBridge();
      if (!tabviewSubscribers.has(evt)) tabviewSubscribers.set(evt, new Set());
      tabviewSubscribers.get(evt)?.add(cb);
      return () => {
        tabviewSubscribers.get(evt)?.delete(cb);
      };
    };

    window.YouTubePlusMain = {
      /** Expand the live chat frame (page-context Polymer path). */
      expandLiveChat: () => sendTabviewCmd('expandChat'),

      /** Open the playlist, or the engagement panel this page last showed. */
      openSide: kind => sendTabviewCmd('openSide', { kind }),

      /**
       * Render the comments tab once so YouTube loads it, then restore the
       * prior tab. Runs under the core's keep-comments-scroller lock; callers
       * must not set that attribute themselves.
       */
      preloadComments: () => sendTabviewCmd('preloadComments'),
    };

    // @test-only:start
    /**
     * Remaining tabview surface, reached by tests and the command bridge only.
     * build.js drops this region from both release bundles.
     */
    window.YouTubeUtils?.exposeTestHooks?.('YouTubePlusMain', {
      communicationKey: () => communicationKey,
      isEnabled: () => window.YouTubeUtils?.loadFeatureEnabled?.('enableTabview') !== false,

      /** True once the tabview overlay has been mounted for this page. */
      isReady: () =>
        typeof document !== 'undefined' &&
        !!document.documentElement?.hasAttribute?.('tabview-loaded'),

      /** Currently selected tab, e.g. '#tab-comments', or null. */
      getActiveTab: () =>
        document.querySelector('ytd-watch-flexy')?.getAttribute('tyt-tab') || null,

      /** The tab ids this build ships. */
      getTabs: () => ['#tab-info', '#tab-comments', '#tab-videos'],

      /** Select a tab. @param {string} tab e.g. '#tab-comments' */
      switchToTab: (/** @type {string} */ tab) => sendTabviewCmd('switchTab', { tab }),

      /** Release the keep-comments-scroller lock taken by preloadComments(). */
      releaseCommentsScroller: () => sendTabviewCmd('releaseCommentsScroller'),

      collapseLiveChat: () => sendTabviewCmd('collapseChat'),

      /**
       * Subscribe to tab switches. Replaces observing class mutations on
       * .tab-content-cld and intercepting .tab-btn clicks.
       * @param {(detail: { tab: string | null }) => void} cb
       * @returns {() => void} unsubscribe
       */
      onTabChange: cb => onTabviewEvent('tabchange', /** @type {(detail: unknown) => void} */ (cb)),

      /**
       * Fires once the page-context core has installed its command bridge.
       * @param {(detail: { tabs: string[] }) => void} cb
       * @returns {() => void} unsubscribe
       */
      onReady: cb => onTabviewEvent('ready', /** @type {(detail: unknown) => void} */ (cb)),
    });
    // @test-only:end
  }

  const _ds =
    typeof window !== 'undefined' && window.YouTubePlusDesignSystem
      ? window.YouTubePlusDesignSystem
      : null;

  const communicationKey = `ck-${Date.now()}-${Math.floor(Math.random() * 314159265359 + 314159265359).toString(36)}`;

  /** @type {PromiseConstructor} */
  const Promise = /** @type {PromiseConstructor} */ ((async () => {})().constructor); // YouTube hacks Promise in WaterFox Classic and "Promise.resolve(0)" nevers resolve.

  if (!document.documentElement) {
    await new Promise(
      /** @param {(value?: unknown) => void} resolve */
      resolve => {
        const check = () => {
          if (document.documentElement) {
            resolve();
            return;
          }
          setTimeout(check, 0);
        };
        check();
      }
    );
  }
  const sourceURL = 'debug://tabview-youtube/tabview.execution.js';
  const tabviewEnabledOnLoad = window.YouTubeUtils?.loadFeatureEnabled?.('enableTabview') !== false;
  /**
   * The injected page-realm script: the build-inlined core wrapped as a call.
   * An empty core text yields an empty string so the caller skips injection.
   * @param {boolean} enabled
   * @returns {string}
   */
  const buildCoreScriptText = (/** @type {boolean} */ enabled) => {
    const core = resolveTabviewCoreSource();
    if (!core) return '';
    // The text is the motion engine followed by the core declaration. An IIFE
    // keeps both functions off the page's global object.
    return `(() => {\n${core}\nreturn _ytpTabviewCore(${JSON.stringify(communicationKey)}, ${JSON.stringify(
      { enabled }
    )});\n})();${'\n\n'}//# sourceURL=${sourceURL}${'\n'}`;
  };

  /** @type {boolean} */
  let _tabviewCoreInjected = false;

  /**
   * Inject the page-realm core exactly once per page. Late injection is
   * safe: the core resolves custom elements through whenDefined, so it
   * picks up elements YouTube already upgraded. When the build did not inline
   * a core (a harness that never seeded it) nothing is injected and the guard
   * stays open.
   * @param {boolean} enabled activation flag passed to the core
   * @returns {void}
   */
  const injectTabviewCore = (/** @type {boolean} */ enabled) => {
    if (_tabviewCoreInjected) return;
    const _scriptParent = document.head || document.documentElement;
    const scriptText = buildCoreScriptText(enabled);
    if (!scriptText) {
      window.YouTubePlusLogger?.debug?.(
        'Main',
        'Tabview core source unavailable; skipping injection'
      );
      return;
    }
    _tabviewCoreInjected = true;
    if (typeof GM_addElement === 'function') {
      GM_addElement(_scriptParent, 'script', {
        textContent: scriptText,
      });
    } else if (_scriptParent) {
      const _s = document.createElement('script');
      if (typeof window.trustedTypes === 'undefined') {
        // No Trusted Types: a plain string is a legal script sink.
        _s.textContent = scriptText;
      } else {
        const trustedScript = window.YouTubeSafeDOM?.createTrustedScript?.(scriptText) ?? null;
        if (!trustedScript) {
          window.YouTubePlusLogger?.debug?.(
            'Main',
            'Tabview core not injected: Trusted Types policy unavailable'
          );
          return;
        }
        _s.textContent = trustedScript;
      }
      _scriptParent.appendChild(_s);
    }
  };

  /**
   * True when the tabview overlay can bind on the current page: a watch route,
   * or the watch-page root already present in the DOM. Home, search, channel
   * and every other page kind are skipped, so neither the core script nor its
   * rules are paid for there.
   * @returns {boolean}
   */
  const isTabviewPage = () => {
    const path = window.location.pathname;
    if (path === '/watch' || path.startsWith('/watch/')) return true;
    return !!document.querySelector('ytd-watch-flexy');
  };

  const addTabviewStyles = () => {
    if (_ds?.StyleManager && typeof _ds.StyleManager.add === 'function') {
      _ds.StyleManager.add('tabview', styles.main);
    }
  };

  const removeTabviewStyles = () => {
    if (_ds?.StyleManager && typeof _ds.StyleManager.remove === 'function') {
      _ds.StyleManager.remove('tabview');
    }
  };

  /**
   * Activate tabview for the current page. The core is session-once; the rules
   * are applied idempotently. A no-op while the feature is off or the page is
   * not a watch page.
   * @returns {void}
   */
  const ensureTabview = () => {
    if (window.YouTubeUtils?.loadFeatureEnabled?.('enableTabview') === false) return;
    if (!isTabviewPage()) return;
    addTabviewStyles();
    injectTabviewCore(true);
  };

  if (tabviewEnabledOnLoad && isTabviewPage()) {
    // The page-realm core is injected only when tabview is on and the page can
    // host the overlay, so neither a disabled feature nor a non-watch page
    // pays for the core or its rules.
    addTabviewStyles();
    injectTabviewCore(true);
  }

  // A watch page is reachable through YouTube's SPA router long after boot.
  // Activate the overlay when a navigation lands on one; leaving a watch page
  // drops the rules (the session-once core stays injected, and the next watch
  // navigation re-activates it).
  const _onTabviewNavigate = () => {
    if (isTabviewPage()) ensureTabview();
    else removeTabviewStyles();
  };

  const _onSettingsUpdated = (/** @type {Event} */ e) => {
    try {
      const ce = /** @type {CustomEvent} */ (e);
      const tabviewEnabled = ce?.detail?.enableTabview !== false;
      if (tabviewEnabled) {
        // Enabling mid-session: if the core never ran (Tabview was off at
        // boot), inject it now with activation on; the core resolves
        // already-upgraded custom elements via whenDefined. When the core
        // already ran at boot it stays session-once and only styles are
        // (re)applied. A non-watch page defers activation to its next watch
        // navigation.
        ensureTabview();
      } else {
        removeTabviewStyles();
      }
    } catch (_e) {
      logS(_e);
      // StyleManager can be unavailable or a host style may reject removal.
    }
  };
  if (window.YouTubePlusCleanupManager?.registerListener) {
    window.YouTubePlusCleanupManager.registerListener(
      window,
      'youtube-plus-settings-updated',
      _onSettingsUpdated,
      undefined,
      true
    );
    window.YouTubePlusCleanupManager.registerListener(
      document,
      'yt-navigate-finish',
      _onTabviewNavigate,
      undefined,
      true
    );
  } else {
    window.addEventListener('youtube-plus-settings-updated', _onSettingsUpdated); // lint:custom:ignore
    // Session lifetime: the SPA router keeps firing after boot, so this must
    // outlive the per-navigation cleanup sweep.
    document.addEventListener('yt-navigate-finish', _onTabviewNavigate); // lint:custom:ignore
  }
})();
