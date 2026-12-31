// `window.YouTubeUtils`: aliases for the modules that own the logic, helpers
// without a better home (debounce, storage, formatting) and the page-wide
// navigation events. Shared logic belongs in the owner module, not here.

// @ts-check
(function () {
  if (typeof window === 'undefined') return;

  // User configuration: YouTubePlusConfig
  // Provides a stable, frozen config object that users can override by
  // setting window.YouTubePlusConfig before the script loads. Read by
  // zoom.js and createLogger below.
  if (!window.YouTubePlusConfig) {
    window.YouTubePlusConfig = Object.freeze({
      enabled: true,
      debug: false,
      communityWritesEnabled: true,
    });
  }

  // Scroll Manager: centralized debounced scroll listener registry
  // Provides addScrollListener / removeAllListeners so modules don't
  // each create their own debounced scroll handlers on the same element.
  // Kept off `window`: it is an internal helper with no module consumer, and a
  // standalone global would also be inherited by the foreign host.
  // @test-only:start
  /** @type {Map<Element, { handler: EventListener, cleanup: Function }[]>} */
  const scrollListeners = new Map();
  /**
   * @typedef {Object} ScrollManagerAPI
   * @property {(target: Element, callback: Function, opts?: { debounce?: number, runInitial?: boolean }) => () => void} addScrollListener - Add a debounced scroll listener
   * @property {(target: Element) => void} removeAllListeners - Remove all scroll listeners for a target
   * @property {() => number} size - Diagnostic count of live registrations
   */
  /** @type {ScrollManagerAPI} */
  const scrollManager = {
    /**
     * Add a debounced scroll listener to an element.
     * @param {Element} target - DOM element to listen on
     * @param {Function} callback - Scroll handler
     * @param {{ debounce?: number, runInitial?: boolean }} [opts={}]
     * @returns {() => void} Cleanup function to remove the listener
     */
    addScrollListener(
      /** @type {Element} */ target,
      /** @type {Function} */ callback,
      /** @type {Record<string, unknown>} */ opts = {}
    ) {
      const debounceMs = /** @type {number} */ (opts.debounce) || 100;
      /** @type {ReturnType<typeof setTimeout>|null} */
      let timer = null;
      const handler = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => callback(), debounceMs);
      };
      // Keep the managed registration key: the returned disposer must
      // release BOTH bookkeepings (CleanupManager entry AND the Map entry
      // below), otherwise detached DOM targets linger in the registry.
      const managedKey = /** @type {symbol | null} */ (
        registerListenerSafe(target, 'scroll', handler, { passive: true })
      );
      if (!scrollListeners.has(target)) scrollListeners.set(target, []);
      /** @type {{ handler: EventListener, cleanup: Function }[]} */ (scrollListeners.get(target));
      const bucket = /** @type {{ handler: EventListener, cleanup: Function }[]} */ (
        scrollListeners.get(target)
      );
      const entry = {
        handler,
        cleanup: () => {
          target.removeEventListener('scroll', handler);
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          if (managedKey && window.YouTubePlusCleanupManager?.unregisterListener) {
            window.YouTubePlusCleanupManager.unregisterListener(managedKey);
          }
          // Remove this entry and drop the empty bucket: a detached
          // root must not linger in the registry.
          const list = scrollListeners.get(target);
          if (list) {
            const idx = list.indexOf(entry);
            if (idx !== -1) list.splice(idx, 1);
            if (list.length === 0) scrollListeners.delete(target);
          }
        },
      };
      bucket.push(entry);
      if (opts.runInitial) callback();
      return entry.cleanup;
    },
    /**
     * Remove all scroll listeners for a given element.
     * @param {Element} target - DOM element to clean up
     */
    removeAllListeners(/** @type {Element} */ target) {
      const entries = scrollListeners.get(target);
      if (!entries) return;
      // Iterate a snapshot: each cleanup() splices its own entry out
      // of the live bucket (single-handler cleanup never removes neighbours,
      // and mutation during iteration must not skip elements).
      for (const e of [...entries]) e.cleanup();
    },
    /**
     * Diagnostic count of live scroll registrations (test/audit support).
     * @returns {number}
     */
    size() {
      let n = 0;
      for (const list of scrollListeners.values()) n += list.length;
      return n;
    },
  };
  // @test-only:end

  // Settings modal detection: shared across modules
  if (typeof window.YouTubeUtils === 'undefined')
    window.YouTubeUtils = /** @type {YouTubeUtils} */ ({});
  const _U = window.YouTubeUtils;
  // @test-only:start
  _U.ScrollManager = scrollManager;
  // @test-only:end
  _U.isSettingsModalOpen = () => Boolean(document.querySelector('.yp-settings-modal'));

  // Route-matching primitives: shared across modules
  _U.isYouTubeDomain = () => {
    const host = window.location.hostname || '';
    return /(^|\.)youtube\.com$/.test(host) && host !== 'music.youtube.com';
  };
  const LIVE_VIDEO_PATH = /^\/live\/[\w-]{11}(?:\/|$)/;
  const CHANNEL_LIVE_PATH = /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)\/live\/?$/;

  /**
   * `/@channel/live` plays the channel's current stream and keeps its address.
   * With no stream on air the same address shows the channel, so only the watch
   * page in front can tell, and it also holds the video id.
   * @returns {string} the id, or '' when the page is not such a stream
   */
  const getChannelLiveVideoId = () => {
    if (!CHANNEL_LIVE_PATH.test(window.location.pathname || '')) return '';
    const watch = document.querySelector('ytd-watch-flexy[video-id]:not([hidden])');
    const id = watch?.getAttribute('video-id') || '';
    return /^[\w-]{11}$/.test(id) ? id : '';
  };

  /**
   * A watch page whose address is not `/watch`.
   * @returns {boolean}
   */
  _U.isLiveWatchRoute = () =>
    LIVE_VIDEO_PATH.test(window.location.pathname || '') || Boolean(getChannelLiveVideoId());
  _U.isWatchRoute = () => window.location.pathname === '/watch' || _U.isLiveWatchRoute();
  _U.isShortsRoute = () => window.location.pathname.startsWith('/shorts');
  /**
   * The player of the Shorts page. YouTube keeps the hidden watch player in the
   * page there, and it comes first in document order.
   * @returns {HTMLElement | null} null on every other route
   */
  _U.getShortsPlayer = () => (_U.isShortsRoute() ? document.getElementById('shorts-player') : null);
  /**
   * The short on screen: the one the player sits in. YouTube marks it with
   * `is-active` only in some versions of the page, and one version has no
   * element per short: there it is the whole Shorts page.
   * @returns {Element | null} null on every other route
   */
  _U.getShortsReel = () =>
    _U.isShortsRoute()
      ? _U.getShortsPlayer()?.closest('ytd-reel-video-renderer') ||
        document.querySelector('ytd-reel-video-renderer[is-active]') ||
        document.querySelector('ytd-shorts')
      : null;
  _U.isChannelRoute = () => {
    if (_U.isLiveWatchRoute()) return false;
    const p = window.location.pathname || '';
    return (
      p.startsWith('/channel/') ||
      p.startsWith('/@') ||
      p.startsWith('/c/') ||
      p.startsWith('/user/')
    );
  };
  _U.getHostname = () => window.location.hostname || '';
  _U.isMusicDomain = () => _U.getHostname() === 'music.youtube.com';
  _U.isStudioDomain = () => _U.getHostname() === 'studio.youtube.com';

  /**
   * The kind of page the browser is on. YouTube Music and Studio are their
   * own routes whatever their path, so `watch` never matches music.youtube.com.
   * @returns {YouTubePlusRoute}
   */
  _U.getRoute = () => {
    if (_U.isMusicDomain()) return 'music';
    if (_U.isStudioDomain()) return 'studio';
    const p = window.location.pathname || '/';
    if (_U.isWatchRoute()) return 'watch';
    if (p.startsWith('/shorts')) return 'shorts';
    if (p === '/') return 'home';
    if (p === '/results') return 'search';
    if (p === '/playlist') return 'playlist';
    if (p.startsWith('/feed/')) return 'feed';
    if (_U.isChannelRoute()) return 'channel';
    return 'other';
  };

  // Route-matching factory: replaces per-module isRelevantRoute() duplicates
  /**
   * Creates a route-checking function based on the provided route flags.
   * @param {{ watch?: boolean, shorts?: boolean, channel?: boolean, domain?: boolean, settingsModal?: boolean }} options
   * @returns {() => boolean}
   */
  _U.createIsRelevantRoute = (options = {}) => {
    const {
      watch = false,
      shorts = false,
      channel = false,
      domain = false,
      settingsModal = false,
    } = options;
    return () => {
      if (settingsModal && _U.isSettingsModalOpen()) return true;
      if (domain && !_U.isYouTubeDomain()) return false;
      return (
        (_U.isWatchRoute() && watch) ||
        (_U.isShortsRoute() && shorts) ||
        (_U.isChannelRoute() && channel)
      );
    };
  };

  // Shared withErrorBoundary shim: replaces per-module duplication
  /**
   * Returns a withErrorBoundary wrapper bound to the given module name.
   * Falls back to a try/catch shim when the error boundary isn't loaded.
   * @param {string} moduleName
   * @param {(context: string, error: unknown) => void} [logErrorFn] - optional custom error logger
   * @returns {<T extends (...args: never[]) => unknown>(fn: T, context?: string) => T}
   */
  _U.createWithErrorBoundary = (moduleName, logErrorFn) => {
    /**
     * @template {(...args: never[]) => unknown} T
     * @param {T} fn
     * @param {string} [context]
     * @returns {T}
     */
    const wrapper = (fn, context) => {
      const ctx = context || moduleName;
      if (window.YouTubePlusErrorBoundary?.withErrorBoundary) {
        return /** @type {T} */ (
          /** @type {unknown} */ (
            window.YouTubePlusErrorBoundary.withErrorBoundary(
              /** @type {(...args: unknown[]) => unknown} */ (/** @type {unknown} */ (fn)),
              moduleName
            )
          )
        );
      }
      const callable = /** @type {(...args: unknown[]) => unknown} */ (/** @type {unknown} */ (fn));
      const fallback = /** @param {...unknown} args */ (...args) => {
        try {
          return callable(...args);
        } catch (e) {
          if (logErrorFn) {
            logErrorFn(ctx, e);
          } else {
            const eb = window.YouTubePlusErrorBoundary;
            if (eb?.logError) {
              const err = e instanceof Error ? e : new Error(String(e));
              eb.logError(err, { module: ctx });
            }
          }
          return null;
        }
      };
      return /** @type {T} */ (/** @type {unknown} */ (fallback));
    };
    return wrapper;
  };

  // Non-critical error logging: replaces bare "Non-critical, suppressed" catches
  /**
   * Normalizes any suppressed value into a real Error, keeping Error
   * identity strings/objects/undefined become Errors with a
   * meaningful message instead of String(undefined) sentinels.
   * @param {unknown} error
   * @returns {Error}
   */
  _U.normalizeSuppressedError = error => {
    if (error instanceof Error) return error;
    const msg =
      error &&
      typeof error === 'object' &&
      typeof (/** @type {{ message?: unknown }} */ (error).message) === 'string'
        ? String(/** @type {{ message?: unknown }} */ (error).message)
        : error === undefined || error === null || error === ''
          ? 'suppressed error'
          : String(error);
    return new Error(msg);
  };

  /**
   * Logs a non-critical error to the error boundary. Use in catch blocks
   * that intentionally swallow errors but should still be tracked.
   * @param {unknown} error
   * @param {string} module
   * @param {string} [message]
   */
  _U.logSuppressed = (error, module, message) => {
    const eb = window.YouTubePlusErrorBoundary;
    if (eb?.logError) {
      const err = _U.normalizeSuppressedError(error);
      eb.logError(err, {
        module,
        message: message || 'Non-critical, suppressed',
        // Expected errors are routine; the boundary logs them at debug level.
        level: 'debug',
      });
    }
  };

  /**
   * Builds the `(error, label?)` suppressor bound to a module name. Modules
   * take their `logS` from here instead of re-implementing the wrapper, so
   * the original Error still reaches the boundary unchanged. The sink is
   * resolved per call, and the window alias keeps it reachable when a caller
   * holds a trimmed `YouTubeUtils` replacement.
   * @param {string} moduleName
   * @returns {(error: unknown, label?: string) => void}
   */
  const makeLogS = moduleName => {
    const defaultLabel = moduleName || 'Utils';
    return (error, label) => {
      window.YouTubeUtils?.logSuppressed?.(error, label || defaultLabel);
    };
  };
  _U.makeLogS = makeLogS;
  window.YouTubePlusMakeLogS = makeLogS;

  // YouTubePlus* naming aliases: backward-compat bridges
  // New code should use the YouTubePlus* names; the short names are kept as
  // aliases so existing consumers keep working during the migration.
  if (typeof window !== 'undefined') {
    if (!window.YouTubePlusUtils) window.YouTubePlusUtils = window.YouTubeUtils;
  }

  // Log and error routing: owner logger.js
  // All log calls go through YouTubePlusLogger. utils.js does not own
  // any logging policy of its own.

  /**
   * @param {'debug'|'info'|'warn'|'error'} level
   * @param {string} module
   * @param {string} message
   * @param {unknown} [data]
   */
  const emitCoreLog = (level, module, message, data) => {
    const sink = window.YouTubePlusLogger;
    if (!sink || typeof sink[level] !== 'function') return;
    if (data === undefined) sink[level](module, message);
    else sink[level](module, message, data);
  };

  /**
   * Logs an error with structured context. Convention used by every
   * module: YouTubeUtils.logError(module, message, error).
   * @param {string} module
   * @param {string} message
   * @param {unknown} error
   */
  const logError = (module, message, error) => {
    const errorDetails = {
      module,
      message,
      error:
        error instanceof Error
          ? { name: error.name, message: error.message, stack: error.stack }
          : error,
      timestamp: new Date().toISOString(),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      url: typeof window !== 'undefined' ? window.location.href : 'unknown',
    };
    emitCoreLog('error', module, message, error);
    emitCoreLog('warn', module, 'Error details', errorDetails);
  };

  // Thin proxies to the owner modules
  // Each proxy below is a small wrapper that defers to its owner
  // module. The wrapper exists so the global is defined even if that
  // module is not yet loaded (utils.js loads first in build order);
  // the wrapper falls through to a tiny built-in fallback if the owner
  // is missing.

  // -- DOM (owner: dom-cache.js) -----------------------------------------
  /** @param {string} sel @param {Element|Document} [ctx] */
  const $ = (sel, ctx) => {
    const cache = window.YouTubePlusDOMCache;
    if (cache && typeof cache.querySelector === 'function') return cache.querySelector(sel, ctx);
    if (cache && typeof cache.get === 'function' && !ctx) return cache.get(sel);
    return (ctx || document).querySelector(sel);
  };
  /** @param {string} sel @param {Element|Document} [ctx] */
  const $$ = (sel, ctx) => {
    const cache = window.YouTubePlusDOMCache;
    if (cache && typeof cache.querySelectorAll === 'function') {
      return cache.querySelectorAll(sel, ctx);
    }
    if (cache && typeof cache.getAll === 'function' && !ctx) return cache.getAll(sel);
    return Array.from((ctx || document).querySelectorAll(sel));
  };
  /** @param {string} id */
  const byId = id => {
    const cache = window.YouTubePlusDOMCache;
    if (cache && typeof cache.getElementById === 'function') return cache.getElementById(id);
    return /** @type {Element|null} */ (document.getElementById(id));
  };
  /**
   * DOMContentLoaded wrapper. Runs the callback
   * synchronously when the document is already past `loading`, so
   * module init can call it unconditionally.
   * @param {() => void} cb
   * @returns {void}
   */
  const onDomReady = cb => {
    if (document.readyState === 'loading') {
      registerListenerSafe(document, 'DOMContentLoaded', cb, { once: true });
    } else {
      cb();
    }
  };
  /**
   * @param {string} selector
   * @param {number} [timeout=5000]
   * @param {Element|Document} [parent=document]
   * @returns {Promise<Element|null>}
   */
  const waitForElement = (selector, timeout = 5000, parent = document) => {
    const cache = window.YouTubePlusDOMCache;
    return cache?.waitForElement
      ? cache.waitForElement(selector, timeout, parent)
      : Promise.resolve(parent?.querySelector(selector) ?? null);
  };

  // -- i18n (owner: i18n.js) ----------------------------------------------
  /**
   * @param {string} key
   * @param {Record<string, string|number>} [params]
   * @returns {string}
   */
  const t = (key, params = {}) => {
    if (window.YouTubePlusI18n?.t) return window.YouTubePlusI18n.t(key, params);
    if (!key) return '';
    let result = String(key);
    for (const [k, v] of Object.entries(params || {})) {
      const token = `{${k}}`;
      result = result.split(token).join(String(v));
    }
    return result;
  };
  /** @returns {string} */
  const getLanguage = () => {
    if (window.YouTubePlusI18n?.getLanguage) return window.YouTubePlusI18n.getLanguage();
    const htmlLang = document.documentElement?.lang || navigator.language || 'en';
    return String(htmlLang).toLowerCase();
  };

  // -- Safe HTML (owner: safe-dom.js) -------------------------------------
  /**
   * Escape plain text for an HTML context when safe-dom is unavailable, instead
   * of handing back an unescaped string that a caller may insert as markup.
   * @param {string} html
   * @returns {string}
   */
  const createHTML = html => {
    if (window.YouTubeSafeDOM?.createHTML) return window.YouTubeSafeDOM.createHTML(html);
    return escapeHTML(html);
  };
  /**
   * @param {Element} element
   * @param {string} html
   * @param {boolean} [sanitize=true]
   */
  const setSafeHTML = (element, html, sanitize = true) => {
    if (!(element instanceof HTMLElement)) return;
    if (window.YouTubeSafeDOM?.setHTML) {
      window.YouTubeSafeDOM.setHTML(element, html, { sanitize });
      return;
    }
    element.replaceChildren(document.createTextNode(String(html || '')));
  };
  /** @param {string} html */
  const sanitizeHTML = html => {
    if (typeof html !== 'string') return '';
    return window.YouTubeSafeDOM?.sanitizeHTML?.(html) ?? '';
  };
  /**
   * Escape plain text for an HTML or quoted-attribute context. Prefers
   * `YouTubeSafeDOM.escapeHTML`; the inline escaper keeps the quote entities
   * consumer templates rely on when safe-dom is unavailable.
   * @param {unknown} input
   * @returns {string}
   */
  const escapeHTML = input => {
    if (typeof input !== 'string') return '';
    const dom = window.YouTubeSafeDOM;
    if (dom?.escapeHTML) return dom.escapeHTML(input);
    return input
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  // -- Shared SVG icon set -------------------------------------------------
  // One stroke family for glyph-free UI: 16px, 2px stroke (the project
  // majority), currentColor, aria-hidden. Screen readers read the owning
  // control's aria-label. `heart` is filled so the accent colour reads.
  const ICON_PATHS = Object.freeze({
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    comment:
      '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5Z"/>',
    chevronLeft: '<path d="m15 18-6-6 6-6"/>',
    chevronRight: '<path d="m9 18 6-6-6-6"/>',
    arrowLeft: '<path d="M20 12H4M10 6l-6 6 6 6"/>',
    arrowRight: '<path d="M4 12h16M14 6l6 6-6 6"/>',
    arrowUp: '<path d="M12 20V4M6 10l6-6 6 6"/>',
    arrowDown: '<path d="M12 4v16M6 14l6 6 6-6"/>',
    volumeOff: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m22 9-6 6M16 9l6 6"/>',
    volumeOn:
      '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
    heart:
      '<path fill="currentColor" stroke="none" d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z"/>',
  });

  /**
   * Render one icon from the shared set as inline SVG markup.
   * @param {keyof typeof ICON_PATHS | string} name
   * @param {number} [size]
   * @returns {string}
   */
  const renderIcon = (name, size = 16) => {
    const body = ICON_PATHS[/** @type {keyof typeof ICON_PATHS} */ (name)];
    if (!body) return '';
    const px = Number.isFinite(size) ? size : 16;
    return `<svg class="yp-icon yp-icon-${name}" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  };

  // -- Confirm dialog replacement for native confirm() ----
  // A modal <dialog>: the browser owns the top layer, Escape, inertness and
  // focus restoration, so none of that is re-implemented here. The message is
  // set through textContent, never interpolated into HTML.
  const CONFIRM_DIALOG_CSS = `
    dialog.yp-confirm-dialog{border:0;background:transparent;padding:0;width:100%;max-width:340px;color:var(--yp-text-1);font-family:Roboto,Arial,sans-serif;font-size:var(--yp-fs-md);line-height:1.4;}
    dialog.yp-confirm-dialog::backdrop{background:var(--yp-scrim);}
    .yp-confirm-surface{padding:var(--yp-s-5);border-radius:var(--yp-r-lg);}
    .yp-confirm-message{margin:0 0 var(--yp-s-4);white-space:pre-line;word-break:break-word;}
    .yp-confirm-actions{display:flex;gap:var(--yp-s-3);justify-content:flex-end;}
    .yp-confirm-actions button{min-width:88px;padding:var(--yp-s-2) var(--yp-s-4);border-radius:var(--yp-r-pill);border:1px solid var(--yp-line-2);background:var(--yp-fill-2);color:inherit;font:inherit;cursor:pointer;}
    .yp-confirm-actions .yp-confirm-confirm{background:var(--yp-text-1);color:var(--yp-mat-thick-bg);border-color:transparent;}
  `;

  const ensureConfirmDialogStyles = () => {
    if (document.getElementById('yp-confirm-styles')) return;
    const style = document.createElement('style');
    style.id = 'yp-confirm-styles';
    style.textContent = CONFIRM_DIALOG_CSS;
    document.head.appendChild(style);
  };

  /**
   * Ask the user a destructive-action question. Resolves `true` only when the
   * user activates the confirm button; Escape, the backdrop and the cancel
   * button resolve `false`. The browser restores focus to the trigger.
   * @param {{ message: string, confirmLabel?: string, cancelLabel?: string }} [options]
   * @returns {Promise<boolean>}
   */
  const confirmDialog = (
    /** @type {{ message?: string, confirmLabel?: string, cancelLabel?: string }} */ options = {}
  ) =>
    new Promise(resolve => {
      ensureConfirmDialogStyles();

      const labelOf = (
        /** @type {string|undefined} */ value,
        /** @type {string} */ key,
        /** @type {string} */ fallback
      ) => {
        if (value) return String(value);
        const translated = t(key);
        return translated && translated !== key ? translated : fallback;
      };

      const dialog = document.createElement('dialog');
      dialog.className = 'yp-confirm-dialog';

      const messageEl = document.createElement('p');
      messageEl.className = 'yp-confirm-message';
      messageEl.textContent = String(options.message ?? '');
      const actions = document.createElement('div');
      actions.className = 'yp-confirm-actions';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'yp-confirm-cancel';
      cancelBtn.textContent = labelOf(options.cancelLabel, 'cancel', 'Cancel');
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'yp-confirm-confirm';
      confirmBtn.textContent = labelOf(options.confirmLabel, 'confirm', 'Confirm');
      actions.appendChild(cancelBtn);
      actions.appendChild(confirmBtn);
      // The dialog is padding-free so a click on ::backdrop has target === dialog.
      // Padding lives on this surface, which also owns the material.
      const surface = document.createElement('div');
      surface.className = 'yp-mat-thick yp-confirm-surface';
      surface.appendChild(messageEl);
      surface.appendChild(actions);
      dialog.appendChild(surface);
      document.body.appendChild(dialog);

      /** @type {boolean} */
      let confirmed = false;
      // Escape and the backdrop both close the dialog; `close` is the single
      // exit, so the promise cannot settle twice.
      dialog.addEventListener(
        'close',
        () => {
          dialog.remove();
          resolve(confirmed);
        },
        { once: true }
      );
      const dismiss = () => {
        const motion = window.YouTubePlusMotion;
        if (motion?.dismiss) motion.dismiss(dialog);
        else dialog.close();
      };
      dialog.addEventListener('cancel', e => window.YouTubePlusMotion?.dismiss?.(dialog, e));
      cancelBtn.addEventListener('click', dismiss);
      confirmBtn.addEventListener('click', () => {
        confirmed = true;
        dismiss();
      });
      // A click that lands on the dialog element itself is a click on ::backdrop.
      dialog.addEventListener('click', e => {
        if (e.target === dialog) dismiss();
      });

      dialog.showModal();
      window.YouTubePlusMotion?.enter(dialog, 'modal');
      cancelBtn.focus();
    });

  // The browser closes a modal dialog on Escape after the key event. YouTube
  // listens for the same key further out and would close its miniplayer too, so
  // the event ends here: past the dialog, short of the document.
  /** @param {Event} e */
  const keepEscapeInDialog = e => {
    if (/** @type {KeyboardEvent} */ (e).key !== 'Escape') return;
    if (document.querySelector('dialog[open][class*="yp-"]')) {
      e.stopPropagation();
    }
  };
  const listenForDialogEscape = () => {
    window.YouTubePlusCleanupManager?.registerListener?.(
      document.documentElement,
      'keydown',
      keepEscapeInDialog,
      undefined,
      true
    );
  };
  // At document start the root element is not yet the one that stays.
  if (document.readyState === 'loading') {
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'DOMContentLoaded',
      listenForDialogEscape,
      { once: true },
      true
    );
  } else {
    listenForDialogEscape();
  }

  // -- Settings (owner: settings-helpers.js) ------------------------------
  // SETTINGS_KEY is the storage key. It is exposed for the
  // handful of modules that read the raw shape; new code should go
  // through `YouTubePlusSettingsStore` instead.
  /** @type {string} */
  const SETTINGS_KEY = 'youtube_plus_settings';

  /**
   * Thin compat wrapper around YouTubePlusSettingsStore that returns
   * `true` unless the feature is explicitly set to `false`. Falls
   * back to a direct storage read of the main settings key when the
   * store has not yet installed itself (utils.js loads first).
   * @param {string} featureKey
   * @param {boolean} [defaultValue=true]
   * @returns {boolean}
   */
  const loadFeatureEnabled = (featureKey, defaultValue = true) => {
    const store = window.YouTubePlusSettingsStore;
    if (store && typeof store.get === 'function') {
      const v = store.get(featureKey, defaultValue);
      return v === undefined ? defaultValue : v !== false;
    }
    try {
      const settings = localStorage.getItem(SETTINGS_KEY); // lint:custom:ignore boot-order fallback: store not installed yet
      if (settings) {
        const parsed = JSON.parse(settings);
        return parsed[featureKey] !== false;
      }
    } catch (_e) {
      U.logSuppressed(_e, 'Utils');
    }
    return defaultValue;
  };

  // -- Logger facade (owner: logger.js) -----------------------------------
  // A small wrapper that respects a `YouTubePlusConfig.debug` /
  // `window.YTP_DEBUG` flag for dev output. warn/error are always
  // emitted through YouTubePlusLogger.
  const createLogger = () => {
    const isDebugEnabled = (() => {
      if (typeof window === 'undefined') return false;
      const cfg = window.YouTubePlusConfig;
      if (cfg?.debug) return true;
      if (typeof window.YTP_DEBUG !== 'undefined') {
        return !!window.YTP_DEBUG;
      }
      return false;
    })();
    return {
      debug: function (/** @type {unknown[]} */ ...args) {
        if (isDebugEnabled)
          /** @type {(...a: unknown[]) => void} */ (emitCoreLog)('debug', ...args);
      },
      info: function (/** @type {unknown[]} */ ...args) {
        if (isDebugEnabled) /** @type {(...a: unknown[]) => void} */ (emitCoreLog)('info', ...args);
      },
      warn: function (/** @type {unknown[]} */ ...args) {
        /** @type {(...a: unknown[]) => void} */ (emitCoreLog)('warn', ...args);
      },
      error: function (/** @type {unknown[]} */ ...args) {
        /** @type {(...a: unknown[]) => void} */ (emitCoreLog)('error', ...args);
      },
    };
  };

  // -- Retry scheduler (owner: mutation-coordinator.js) ------------------
  /**
   * @param {{ check: () => boolean, maxAttempts?: number, interval?: number, onGiveUp?: () => void, label?: string }} opts
   * @returns {{ stop: () => void } | null}
   */
  const createRetryScheduler = opts => {
    const coordinator = window.YouTubePlusMutationCoordinator;
    if (coordinator?.createRetryScheduler) return coordinator.createRetryScheduler(opts);
    return null;
  };

  // Local compat shims
  // Kept here because no owner module defines them and existing modules
  // capture references at load time. They are NOT a destination for new
  // shared logic - promote them to an owner module if they grow.

  /**
   * @template {(...args: never[]) => unknown} T
   * @param {T} fn
   * @param {number} ms
   * @param {{ leading?: boolean }} [options={}]
   * @returns {T & { cancel: () => void, destroy: () => void }}
   */
  const debounce = (fn, ms, options = {}) => {
    const callable = /** @type {(...a: unknown[]) => unknown} */ (/** @type {unknown} */ (fn));
    /** @type {ReturnType<typeof setTimeout>|null} */
    let timeout = null;
    /** @type {unknown[]|null} */
    let lastArgs = null;
    /** @type {unknown} */
    let lastThis = null;
    let isDestroyed = false;

    /** @this {unknown} */
    const debounced = function (/** @type {unknown[]} */ ...args) {
      if (isDestroyed) return;
      lastArgs = args;
      lastThis = this;
      if (timeout !== null) clearTimeout(timeout);
      if (options.leading && timeout === null) {
        try {
          callable.apply(this, args);
        } catch (e) {
          emitCoreLog('error', 'Utils', 'Debounced function error', e);
        }
      }
      timeout = setTimeout(() => {
        if (!(isDestroyed || options.leading)) {
          try {
            callable.apply(lastThis, lastArgs ?? []);
          } catch (e) {
            emitCoreLog('error', 'Utils', 'Debounced function error', e);
          }
        }
        timeout = null;
        lastArgs = null;
        lastThis = null;
      }, ms);
    };

    debounced.cancel = () => {
      if (timeout !== null) clearTimeout(timeout);
      timeout = null;
      lastArgs = null;
      lastThis = null;
    };
    debounced.destroy = () => {
      debounced.cancel();
      isDestroyed = true;
    };
    return /** @type {T & { cancel: () => void, destroy: () => void }} */ (
      /** @type {unknown} */ (debounced)
    );
  };

  /**
   * @template {(...args: never[]) => unknown} T
   * @param {T} fn
   * @param {number} limit
   * @returns {T}
   */
  const throttle = (fn, limit) => {
    const callable = /** @type {(...a: unknown[]) => unknown} */ (/** @type {unknown} */ (fn));
    let inThrottle = false;
    /** @type {unknown} */
    let lastResult;
    /** @this {unknown} */
    const throttled = function (/** @type {unknown[]} */ ...args) {
      if (!inThrottle) {
        lastResult = callable.apply(this, args);
        inThrottle = true;
        setTimeout(() => (inThrottle = false), limit);
      }
      return lastResult;
    };
    return /** @type {T} */ (/** @type {unknown} */ (throttled));
  };

  /**
   * @param {string} [urlLike]
   * @returns {boolean}
   */
  const isWatchPage = urlLike => {
    try {
      const url = new URL(urlLike || window.location.href);
      if (url.href === window.location.href && _U.isLiveWatchRoute()) return true;
      return (
        url.pathname === '/watch' ||
        url.pathname.startsWith('/watch/') ||
        LIVE_VIDEO_PATH.test(url.pathname)
      );
    } catch (_e) {
      // malformed URL
      return false;
    }
  };

  /**
   * @param {string} [urlLike]
   * @returns {boolean}
   */
  const isShortsPage = urlLike => {
    try {
      const url = new URL(urlLike || window.location.href);
      return url.pathname.startsWith('/shorts/');
    } catch (_e) {
      // malformed URL
      return false;
    }
  };

  /**
   * @param {string} [urlLike]
   * @returns {boolean}
   */
  const isChannelPage = urlLike => {
    try {
      const url = new URL(urlLike || window.location.href);
      if (url.href === window.location.href && _U.isLiveWatchRoute()) return false;
      const path = url.pathname || '';
      return (
        path.startsWith('/@') ||
        path.startsWith('/channel/') ||
        path.startsWith('/c/') ||
        path.startsWith('/user/')
      );
    } catch (_e) {
      // malformed URL
      return false;
    }
  };

  /**
   * @returns {boolean}
   */
  const isStudioPage = () => _U.isStudioDomain?.() ?? false;

  /**
   * Secure object merge - guards against prototype pollution.
   * @param {Record<string, unknown>} target
   * @param {Record<string, unknown>} source
   * @returns {Record<string, unknown>}
   */
  const safeMerge = (target, source) => {
    if (!source || typeof source !== 'object') return target;
    if (!target || typeof target !== 'object') return target;
    const dangerousKeys = ['__proto__', 'constructor', 'prototype'];
    for (const key in source) {
      if (!Object.hasOwn(source, key)) continue;
      if (dangerousKeys.includes(key)) {
        emitCoreLog('warn', 'Security', `Blocked attempt to set dangerous key: ${key}`);
        continue;
      }
      const value = source[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        target[key] = safeMerge(
          /** @type {Record<string, unknown>} */ (target[key] || {}),
          /** @type {Record<string, unknown>} */ (value)
        );
      } else {
        target[key] = value;
      }
    }
    return target;
  };

  // Non-settings storage wrapper. NOT the settings store - that is
  // `YouTubePlusSettingsStore` (settings-store.js). This helper validates
  // keys and caps serialized value size, but does not coordinate with any
  // other module. All raw IO delegates to the store's sanctioned primitives
  // (readRaw/writeRaw/removeRaw): utils.js never touches storage directly
  // directly, keeping SettingsStore the single storage boundary.
  /** @returns {YouTubePlusSettingsStore | null} store with raw IO, or null before settings-store.js loads */
  const getRawStore = () => window.YouTubePlusSettingsStore;
  const storage = {
    /**
     * @template [T=unknown]
     * @param {string} key
     * @param {T | null} [def]
     * @returns {T}
     */
    get(key, def = null) {
      if (typeof key !== 'string' || !/^[a-zA-Z0-9_\-.]+$/.test(key)) {
        logError('storage', 'Invalid key format', new Error(`Invalid key: ${key}`));
        return /** @type {T} */ (def);
      }
      try {
        const v = getRawStore()?.readRaw?.(key) ?? null;
        if (v === null) return /** @type {T} */ (def);
        if (v.length > 5 * 1024 * 1024) {
          logError('storage', 'Stored value too large', new Error(`Key: ${key}`));
          return /** @type {T} */ (def);
        }
        return JSON.parse(v);
      } catch (e) {
        logError('storage', 'Failed to parse stored value', e);
        return /** @type {T} */ (def);
      }
    },
    /**
     * @param {string} key
     * @param {unknown} val
     * @returns {boolean}
     */
    set(key, val) {
      if (typeof key !== 'string' || !/^[a-zA-Z0-9_\-.]+$/.test(key)) {
        logError('storage', 'Invalid key format', new Error(`Invalid key: ${key}`));
        return false;
      }
      try {
        const serialized = JSON.stringify(val);
        if (serialized.length > 5 * 1024 * 1024) {
          logError('storage', 'Value too large to store', new Error(`Key: ${key}`));
          return false;
        }
        return getRawStore()?.writeRaw?.(key, serialized) ?? false;
      } catch (e) {
        logError('storage', 'Failed to store value', e);
        return false;
      }
    },
    /** @param {string} key */
    remove(key) {
      getRawStore()?.removeRaw?.(key);
    },
    clear() {
      getRawStore()?.clearRaw?.(['youtube_plus_', 'youtube_', 'ytp-', 'youtube-plus-']);
    },
    /** @param {string} key @returns {boolean} */
    has(key) {
      return (getRawStore()?.readRaw?.(key) ?? null) !== null;
    },
    /** Raw string getItem, no JSON parse. @param {string} k @param {string|null} [def] */
    getItem(k, def = null) {
      return getRawStore()?.readRaw?.(k) ?? def;
    },
    /** Raw string setItem, no JSON stringify. @param {string} k @param {string} v */
    setItem(k, v) {
      return getRawStore()?.writeRaw?.(k, v) ?? false;
    },
    /** @param {string} k */
    removeItem(k) {
      getRawStore()?.removeRaw?.(k);
    },
  };

  // Navigation: the single source of SPA lifecycle events
  // YouTube spreads a page transition across several events (yt-navigate-start,
  // yt-navigate-finish, yt-page-data-updated, popstate, Navigation API). Only
  // this module subscribes to them; everything else reads the single
  // 'yp-navigate' event it re-emits with
  //   { phase: 'start' | 'finish', route, href, videoId }
  // 'finish' is emitted from a render-complete signal (yt-navigate-finish or
  // yt-page-data-updated); popstate and the Navigation API only arm a fallback
  // timer, because they fire before YouTube has drawn the new page.
  // 'yp-history-navigate' stays as the compatibility alias for 'finish'.
  // Installed once per page session.
  const NAV_EVENT = 'yp-navigate';
  const HISTORY_EVENT = 'yp-history-navigate';
  const HISTORY_KEYS_SYM = Symbol.for('ytp_history_keys');

  const installHistoryNavigation = () => {
    window.__ytp_history_wrapped = true;

    const host =
      /** @type {Record<symbol, Array<[EventTarget, string, EventListener]> | undefined>} */ (
        /** @type {unknown} */ (window)
      );
    if (Array.isArray(host[HISTORY_KEYS_SYM])) {
      for (const [target, type, fn] of host[HISTORY_KEYS_SYM]) {
        target.removeEventListener(type, fn);
      }
    }

    /** @type {Array<[EventTarget, string, EventListener]>} */
    const registered = [];
    host[HISTORY_KEYS_SYM] = registered;

    // One transition emits at most one 'start' and one 'finish', however many
    // source events YouTube fires for it.
    let started = false;
    let lastFinishPage = '';
    /** @type {ReturnType<typeof setTimeout> | number | null} */
    let finishFallbackTimer = null;

    /**
     * @param {'start' | 'finish'} phase
     */
    const emit = phase => {
      const href = typeof location !== 'undefined' ? location.href : '';
      /** @type {YouTubePlusNavigateDetail} */
      const detail = { phase, route: _U.getRoute(), href, videoId: _U.getVideoIdFromLocation() };
      window.dispatchEvent(new CustomEvent(NAV_EVENT, { detail }));
    };

    /** @param {'navigate' | 'popstate'} type */
    const emitHistory = type => {
      window.dispatchEvent(new CustomEvent(HISTORY_EVENT, { detail: { type, phase: 'finish' } }));
    };

    // The player of `/@channel/live` can get its video after the last lifecycle
    // event, and nothing else would announce the watch page then.
    /** @type {MutationObserver | null} */
    let liveWatchObserver = null;
    const stopLiveWatchWait = () => {
      liveWatchObserver?.disconnect();
      liveWatchObserver = null;
    };
    const waitForLiveWatch = () => {
      stopLiveWatchWait();
      if (!CHANNEL_LIVE_PATH.test(window.location.pathname) || _U.isWatchRoute()) return;
      liveWatchObserver = new MutationObserver(() => {
        if (_U.isWatchRoute()) onFinish('navigate');
      });
      liveWatchObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['video-id', 'hidden'],
        subtree: true,
      });
    };

    const clearFinishFallback = () => {
      if (finishFallbackTimer !== null) {
        _U.cleanupManager?.clearTimeout?.(finishFallbackTimer);
        finishFallbackTimer = null;
      }
    };

    const onStart = () => {
      // The guard runs before the sweep: a bubbling start must not clean the
      // manager twice, and only the first start of a transition may sweep.
      if (started) return;
      started = true;
      clearFinishFallback();
      stopLiveWatchWait();
      _U.cleanupManager?.cleanup?.();
      // A transition begins: its finish must be emitted even when the URL is
      // the one that was already shown (a re-navigation to the same video).
      lastFinishPage = '';
      emit('start');
    };

    /** @param {'navigate' | 'popstate'} [type] */
    const onFinish = (type = 'navigate') => {
      // A real lifecycle event for this transition cancels the fallback so it
      // cannot emit a second finish.
      clearFinishFallback();
      const href = typeof location !== 'undefined' ? location.href : '';
      // The route is part of the key: `/@channel/live` becomes a watch page only
      // once the player has its video.
      const page = `${_U.getRoute()} ${href}`;
      if (href && page === lastFinishPage) return;
      lastFinishPage = page;
      started = false;
      emit('finish');
      emitHistory(type);
      waitForLiveWatch();
    };

    /**
     * Fallback finish for sources that signal a URL change before YouTube has
     * drawn the page (popstate, Navigation API). Mounting features now would
     * target a stale DOM, so wait briefly for a real lifecycle event and finish
     * only if none arrives for this transition.
     * @param {'navigate' | 'popstate'} type
     */
    const scheduleFinishFallback = (/** @type {'navigate' | 'popstate'} */ type) => {
      clearFinishFallback();
      finishFallbackTimer =
        _U.cleanupManager?.timeout?.(() => {
          finishFallbackTimer = null;
          onFinish(type);
        }, 1500) ?? null;
    };

    /**
     * Attached natively, not through the CleanupManager: the dispatcher is
     * boot-layer infrastructure that must survive the per-navigation sweep and
     * cannot depend on the manager being installed when utils.js loads.
     * @param {EventTarget} target
     * @param {string} type
     * @param {EventListener} fn
     */
    const listen = (target, type, fn) => {
      target.addEventListener(type, fn, { passive: true });
      registered.push([target, type, fn]);
    };

    // YouTube lifecycle events bubble to document, so a document listener is
    // enough; the start guard keeps a bubbling start from sweeping twice, and
    // the window listener is kept for sources that only reach the window.
    listen(document, 'yt-navigate-start', () => onStart());
    listen(window, 'yt-navigate-start', () => onStart());
    listen(document, 'yt-navigate-finish', () => onFinish('navigate'));
    listen(window, 'yt-navigate-finish', () => onFinish('navigate'));
    listen(document, 'yt-page-data-updated', () => onFinish('navigate'));
    listen(window, 'popstate', () => scheduleFinishFallback('popstate'));
    if (typeof window !== 'undefined' && 'navigation' in window && window.navigation) {
      listen(/** @type {EventTarget} */ (window.navigation), 'navigatesuccess', () =>
        scheduleFinishFallback('navigate')
      );
    }
  };

  if (!window.__ytp_history_wrapped) installHistoryNavigation();

  /**
   * Phase-filtered listener for the 'yp-navigate' event, shared by
   * `U.onNavigate` and the feature-scope `ctx.onNavigate`. `phase: 'all'`
   * passes every phase.
   * @param {(detail: YouTubePlusNavigateDetail) => void} fn
   * @param {string} phase
   * @returns {EventListener}
   */
  _U.navListener = (fn, phase) =>
    /** @type {EventListener} */ (
      event => {
        const detail = /** @type {YouTubePlusNavigateDetail | undefined} */ (
          /** @type {CustomEvent} */ (event).detail
        );
        if (phase !== 'all' && detail?.phase !== phase) return;
        fn(/** @type {YouTubePlusNavigateDetail} */ (detail));
      }
    );

  /**
   * Subscribe to SPA navigation phases. `phase` is 'start' (the page is being
   * left, the URL may not have changed yet) or 'finish' (the URL changed and
   * the page data is ready), and defaults to 'finish'. `scope: 'session'`
   * keeps the subscription for the page lifetime instead of one navigation.
   * Returns an idempotent unsubscribe.
   * @param {(detail: YouTubePlusNavigateDetail) => void} fn
   * @param {{ phase?: 'start' | 'finish' | 'all', scope?: 'page' | 'session' }} [opts]
   * @returns {() => void}
   */
  _U.onNavigate = (fn, opts = {}) => {
    if (typeof fn !== 'function') return () => {};
    const key = _U.cleanupManager?.registerListener?.(
      window,
      NAV_EVENT,
      _U.navListener(fn, opts.phase || 'finish'),
      { passive: true },
      opts.scope === 'session'
    );
    if (!key) return () => {};
    return () => U.cleanupManager?.unregisterListener?.(key);
  };

  /**
   * Format seconds as `H:MM:SS` / `M:SS` for display.
   * @param {number} secs
   * @returns {string}
   */
  const formatTime = secs => {
    const safe = Number.isFinite(secs) && secs > 0 ? secs : 0;
    const s = Math.floor(safe % 60)
      .toString()
      .padStart(2, '0');
    const m = Math.floor((safe / 60) % 60).toString();
    const h = Math.floor(safe / 3600);
    return h ? `${h}:${m.padStart(2, '0')}:${s}` : `${m}:${s}`;
  };

  /**
   * True if the keyboard event target is an editable element.
   * Shared helper; speed/time hotkey paths use it.
   * @param {EventTarget | null | undefined} target
   * @returns {boolean}
   */
  const isEditableTarget = target => {
    // Single implementation lives with the hotkey dispatcher; this stays as the
    // fallback for a partial realm where feature-registry has not loaded.
    const registry = window.YouTubePlusFeatureRegistry;
    if (registry && typeof registry.isEditableTarget === 'function') {
      return registry.isEditableTarget(target);
    }
    const active = /** @type {HTMLElement | null | undefined} */ (target);
    if (!active) return false;
    const tag = (active.tagName || '').toLowerCase();
    return (
      tag === 'input' || tag === 'textarea' || tag === 'select' || active.isContentEditable === true
    );
  };

  /**
   * Register a DOM listener via the cleanup manager when available, falling
   * back to raw addEventListener. Shared helper.
   * @param {EventTarget} target
   * @param {string} type
   * @param {EventListenerOrEventListenerObject} handler
   * @param {AddEventListenerOptions | boolean} [opts]
   * @returns {unknown}
   */
  const registerListenerSafe = (target, type, handler, opts) => {
    // Listeners on global targets (window/document/body) are session-scoped:
    // they are registered once at boot and must survive every SPA navigation.
    // Element-scoped listeners default to page scope so the per-navigation
    // cleanup() sweep reclaims them together with the UI that owns them.
    const globalTarget =
      target === window ||
      target === document ||
      target === document.body ||
      target === document.documentElement ||
      target === document.head;
    if (window.YouTubePlusCleanupManager?.registerListener) {
      return window.YouTubePlusCleanupManager.registerListener(
        target,
        type,
        /** @type {EventListener} */ (/** @type {unknown} */ (handler)),
        opts,
        globalTarget
      );
    }
    target.addEventListener(type, handler, opts);
    return null;
  };

  // YouTubeUtils surface
  // Back-compat surface: properties modules may capture by reference at
  // module load time.
  if (!window.YouTubeUtils)
    window.YouTubeUtils = /** @type {YouTubeUtils} */ (/** @type {unknown} */ ({}));
  const U = window.YouTubeUtils;

  // -- Lazy getters (resolve at call time to current state) ----------------
  if (!Object.getOwnPropertyDescriptor(U, 'StyleManager')) {
    Object.defineProperty(U, 'StyleManager', {
      configurable: true,
      enumerable: true,
      get() {
        return window.YouTubePlusDesignSystem?.StyleManager || null;
      },
    });
  }
  if (!Object.getOwnPropertyDescriptor(U, 'cleanupManager')) {
    Object.defineProperty(U, 'cleanupManager', {
      configurable: true,
      enumerable: true,
      get() {
        return window.YouTubePlusCleanupManager || null;
      },
    });
  }
  if (!Object.getOwnPropertyDescriptor(U, 'throttle')) {
    Object.defineProperty(U, 'throttle', {
      configurable: false,
      enumerable: true,
      get() {
        return throttle;
      },
      set() {},
    });
  }

  /**
   * Visibility-aware interval: pauses when the tab is hidden,
   * registers with cleanupManager for SPA navigation cleanup.
   *
   * `resume()` re-creates the interval after `pause()`.
   * @param {() => void} callback
   * @param {number} delay
   * @returns {{ stop: () => void; pause: () => void; resume: () => void; active: boolean }}
   */
  const createVisibilityAwareInterval = (callback, delay) => {
    /** @type {ReturnType<typeof setInterval> | null} */
    let id = null;
    /** @type {ReturnType<typeof setInterval> | null} */
    /** @type {ReturnType<typeof setInterval> | number | null} */
    let cmHandle = null;
    let paused = false;
    const cm = window.YouTubeUtils?.cleanupManager || window.YouTubePlusCleanupManager;
    const start = () => {
      if (id !== null) return;
      id = setInterval(() => {
        if (!document.hidden) callback();
      }, delay);
      if (cm && typeof cm.registerInterval === 'function') {
        cmHandle = cm.registerInterval(id);
      }
    };
    start();
    return {
      stop() {
        if (id !== null) {
          clearInterval(id);
          id = null;
        }
        if (cm && cmHandle !== null && typeof cm.unregisterInterval === 'function') {
          cm.unregisterInterval(cmHandle);
          cmHandle = null;
        }
      },
      pause() {
        if (id !== null) {
          clearInterval(id);
          id = null;
        }
        paused = true;
      },
      resume() {
        if (id === null && paused) {
          paused = false;
          start();
        }
      },
      get active() {
        return id !== null;
      },
    };
  };

  /**
   * Open an external URL in a new tab, enforcing HTTPS scheme (or
   * loopback/localhost for local tools like YTDL). Returns whether the URL was
   * allowed and the tab requested; the `noopener` window handle is always null
   * by spec, so it is not returned.
   * @param {string} rawUrl
   * @param {string} [target='_blank']
   * @returns {boolean}
   */
  const openSafe = (rawUrl, target = '_blank') => {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
      const parsed = new URL(rawUrl.trim(), window.location.href);
      const isHttps = parsed.protocol === 'https:';
      const isLocal =
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' ||
          parsed.hostname === '127.0.0.1' ||
          parsed.hostname === '::1');
      if (!(isHttps || isLocal)) {
        emitCoreLog('warn', 'Security', 'Blocked unsafe navigation scheme:', parsed.protocol);
        return false;
      }
      window.open(parsed.href, target, 'noopener,noreferrer');
      return true;
    } catch (_e) {
      emitCoreLog('warn', 'Security', 'Invalid URL passed to openSafe:', rawUrl);
      return false;
    }
  };

  // Test-only surface gate: feature modules hand their internal entry
  // points here instead of attaching a testHooks bag to the facade root.
  // Everything here is removed from the release bundles by build.js.
  // @test-only:start
  const exposeTestHooks = (
    /** @type {string} */ facadeName,
    /** @type {Record<string, unknown>} */ hooks
  ) => {
    if (window.__YTP_TEST_HOOKS__ !== true || !hooks || typeof facadeName !== 'string') return;
    const registry = /** @type {Record<string, Record<string, unknown>>} */ (
      /** @type {unknown} */ (window)
    );
    const facade = (registry[facadeName] ||= {});
    // The bag is the documented surface; the direct merge keeps the members
    // reachable under their own names for the module's existing tests.
    /** @type {{ testHooks?: unknown }} */ (facade).testHooks = hooks;
    Object.assign(facade, hooks);
  };
  U.exposeTestHooks = exposeTestHooks;
  // @test-only:end

  // Host policy: the single implementation lives in src/host-policy.js, which
  // the build inlines into the bundle prologue (with the manifest table).
  // Consumers read `window.YouTubePlusHostPolicy` directly; there is no
  // second copy on the utils facade.

  // -- Plain property assignments (compat surface) --------------------------
  U.openSafe = openSafe;
  U.logError = logError;
  U.debounce = debounce;
  U.waitForElement = waitForElement;
  U.storage = storage;
  /**
   * Full page load of a URL, for flows YouTube's in-page router cannot take.
   * @param {string} url
   */
  U.navigateTo = url => {
    window.location.assign(url);
  };
  /**
   * Full page load that replaces the current history entry, so Back skips
   * the page being left (a redirect must not trap the Back button).
   * @param {string} url
   */
  U.navigateReplace = url => {
    window.location.replace(url);
  };
  U.sanitizeHTML = sanitizeHTML;
  U.escapeHTML = escapeHTML;
  U.renderIcon = renderIcon;
  U.safeMerge = safeMerge;
  U.renderTemplateClone =
    U.renderTemplateClone ||
    ((/** @type {Element} */ el, /** @type {string} */ html) =>
      window.YouTubeSafeDOM?.renderTemplateClone?.(el, html));
  U.logger = createLogger();
  if (typeof U.createRetryScheduler !== 'function') {
    U.createRetryScheduler = createRetryScheduler;
  }
  U.$ = $;
  U.$$ = $$;
  U.byId = byId;
  U.t = t;
  U.createHTML = createHTML;
  U.getLanguage = getLanguage;
  U.setSafeHTML = setSafeHTML;
  U.confirmDialog = confirmDialog;
  U.loadFeatureEnabled = loadFeatureEnabled;
  U.SETTINGS_KEY = SETTINGS_KEY;
  U.isWatchPage = isWatchPage;
  U.isShortsPage = isShortsPage;
  U.isChannelPage = isChannelPage;
  U.isStudioPage = isStudioPage;
  U.onDomReady = onDomReady;
  U.formatTime = formatTime;
  U.isEditableTarget = isEditableTarget;
  U.registerListenerSafe = /** @type {typeof U.registerListenerSafe} */ (
    /** @type {unknown} */ (registerListenerSafe)
  );
  U.createVisibilityAwareInterval =
    U.createVisibilityAwareInterval || createVisibilityAwareInterval;

  // -- Cleanup-tracked timer helpers ---------------------------------------
  // Explicit opt-in for modules that want their timers cleared on SPA
  // navigation. We deliberately do NOT wrap `window.setTimeout` globally
  // See the SPA-navigation section below.
  // These helpers are no-ops when `YouTubePlusCleanupManager` is not yet
  // available (during a partial bootstrap).
  if (typeof U.safeRequestAnimationFrame !== 'function') {
    U.safeRequestAnimationFrame = function (/** @type {FrameRequestCallback} */ cb) {
      const cm = U.cleanupManager;
      // The manager drops the id when the frame fires; a bare fallback keeps
      // working when no manager is installed yet.
      if (cm?.requestFrame) return cm.requestFrame(cb);
      const id = requestAnimationFrame(cb);
      cm?.registerAnimationFrame?.(id);
      return id;
    };
  }

  // -- Helpers shorthand ---------------------------------------------------
  // Modules destructure this for the 6-line preamble. `setTimeout_`
  // is intentionally the NATIVE `window.setTimeout` (no global wrap),
  // so SPA navigation cleanup does not touch unrelated timers. Modules
  // that want tracked timers should use `cleanupManager.register*` APIs.
  U.helpers = /** @type {typeof U.helpers} */ (
    /** @type {unknown} */ ({
      $: U.$,
      $$: U.$$,
      byId: U.byId,
      t: U.t,
      logger: U.logger || null,
      createHTML: U.createHTML,
      debounce: U.debounce,
      setTimeout_: setTimeout.bind(window),
      onDomReady: U.onDomReady,
    })
  );

  // -- Runtime activation helpers -----------------------------------------
  // `whenRelevant` / `onSectionActive` live in mutation-coordinator.js,
  // which loads after utils.js in build order, so they are proxied below
  // via lazy getters. By the time either is called (all consumers are
  // feature files that load later), the target is resolved.
  if (!Object.getOwnPropertyDescriptor(U, 'whenRelevant')) {
    Object.defineProperty(U, 'whenRelevant', {
      configurable: true,
      enumerable: true,
      get() {
        return window.YouTubePlusMutationCoordinator?.whenRelevant;
      },
    });
  }
  if (!Object.getOwnPropertyDescriptor(U, 'onSectionActive')) {
    Object.defineProperty(U, 'onSectionActive', {
      configurable: true,
      enumerable: true,
      get() {
        return window.YouTubePlusMutationCoordinator?.onSectionActive;
      },
    });
  }

  // -- Global hotkeys ------------------------------------------------------
  // The dispatcher lives in feature-registry.js (it owns the single keydown
  // listener); these proxies let non-feature code register session-lifetime
  // shortcuts and let the settings window ask who owns a combination.
  for (const helper of ['hotkey', 'hotkeyOwners', 'getHotkeyConflicts']) {
    if (Object.getOwnPropertyDescriptor(U, helper)) continue;
    Object.defineProperty(U, helper, {
      configurable: true,
      enumerable: true,
      get() {
        const registry = /** @type {Record<string, unknown> | undefined} */ (
          /** @type {unknown} */ (window.YouTubePlusFeatureRegistry)
        );
        return registry?.[helper];
      },
    });
  }

  /**
   * Tell the user that the combination they just configured is already handled
   * by another function. `ownerLabel` names the function being edited, so its own
   * registration does not count as a conflict.
   * @param {YouTubePlusHotkeyCombo | null | undefined} combo
   * @param {string} ownerLabel
   */
  U.warnHotkeyConflict = (combo, ownerLabel) => {
    const owners = U.hotkeyOwners?.(combo, ownerLabel);
    if (!owners || owners.length === 0) return;
    const message = U.t?.('hotkeyConflict', { functions: owners.join(', ') });
    if (!message) return;
    U.NotificationManager?.show?.(message, { duration: 5000 });
  };

  // Video ID extraction helpers: shared across download, time, playall
  /**
   * Extract video ID from a URL string. The current address also resolves
   * when it is a channel's `/live` page, which has no id of its own.
   * @param {string} url
   * @returns {string|null}
   */
  const getVideoIdFromUrl = url =>
    parseVideoId(url) || (url === window.location.href && getChannelLiveVideoId()) || null;

  /**
   * @param {string} url
   * @returns {string|null}
   */
  const parseVideoId = url => {
    if (!url || typeof url !== 'string') return null;
    const trimmed = url.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    try {
      // Handle relative URLs by supplying base
      const parsed = new URL(trimmed, 'https://www.youtube.com');
      const fromQuery = parsed.searchParams.get('v');
      if (fromQuery && /^[a-zA-Z0-9_-]{11}$/.test(fromQuery)) return fromQuery;

      const path = parsed.pathname;
      const pathMatch = path.match(/\/(?:shorts|live|embed|v|e)\/([a-zA-Z0-9_-]{11})/);
      if (pathMatch?.[1]) return pathMatch[1];

      if (parsed.hostname === 'youtu.be') {
        const id = path.replace(/^\/+/, '').split('/')[0];
        if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
      }
    } catch (_e) {
      // Regex fallback if URL parsing throws
      const queryMatch = trimmed.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
      if (queryMatch?.[1]) return queryMatch[1];
      const pathMatch = trimmed.match(
        /(?:\/shorts\/|\/live\/|\/embed\/|youtu\.be\/|\/v\/)([a-zA-Z0-9_-]{11})/
      );
      if (pathMatch?.[1]) return pathMatch[1];
    }
    return null;
  };
  /**
   * Running script version from the userscript manager's metadata. The
   * header's @version is written from package.json at build time, so this
   * is the only runtime source, never a hardcoded literal. 'dev' when no
   * manager is present (tests, raw source).
   * @returns {string}
   */
  const getScriptVersion = () => {
    try {
      const info =
        typeof GM_info !== 'undefined'
          ? GM_info
          : /** @type {{ GM_info?: typeof GM_info }} */ (globalThis).GM_info;
      const version = info?.script?.version;
      return typeof version === 'string' && version ? version : 'dev';
    } catch (_e) {
      // no userscript manager
      return 'dev';
    }
  };
  U.getScriptVersion = getScriptVersion;

  /**
   * Resolve the page-realm window. Firefox userscripts expose it as
   * `unsafeWindow`; unwrap the Xray wrapper when `wrappedJSObject` is present.
   * @returns {Window & typeof globalThis}
   */
  const getPageWindow = () => {
    if (typeof unsafeWindow === 'undefined')
      return /** @type {Window & typeof globalThis} */ (window);
    const uw = /** @type {{ wrappedJSObject?: unknown }} */ (unsafeWindow);
    const unwrapped = uw.wrappedJSObject;
    if (unwrapped && typeof unwrapped === 'object') {
      return /** @type {Window & typeof globalThis} */ (unwrapped);
    }
    return unsafeWindow;
  };
  U.getPageWindow = getPageWindow;

  /**
   * Extract video ID from the current page location.
   * Checks: query `v`, /shorts/, /live/, youtu.be paths, a channel's live page.
   * @returns {string|null}
   */
  const getVideoIdFromLocation = () => {
    try {
      const params = new URLSearchParams(window.location.search || '');
      const fromQuery = params.get('v');
      if (fromQuery) return fromQuery;
      const path = window.location.pathname || '';
      const shortsMatch = path.match(/^\/shorts\/([a-zA-Z0-9_-]{11})/);
      if (shortsMatch?.[1]) return shortsMatch[1];
      const liveMatch = path.match(/^\/live\/([a-zA-Z0-9_-]{11})/);
      if (liveMatch?.[1]) return liveMatch[1];
      const youtuBeMatch = (window.location.href || '').match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
      if (youtuBeMatch?.[1]) return youtuBeMatch[1];
      return getChannelLiveVideoId() || null;
    } catch (_e) {
      // non-critical
    }
    return null;
  };
  U.getVideoIdFromUrl = getVideoIdFromUrl;
  U.getVideoIdFromLocation = getVideoIdFromLocation;

  /**
   * Build a YouTube InnerTube endpoint URL. Callers own the client context
   * they post; the helper only assembles the base, the optional API key and
   * the prettyPrint flag.
   * @param {string} endpoint e.g. 'player' or 'browse'
   * @param {{ key?: string | null, prettyPrint?: boolean }} [options]
   * @returns {string}
   */
  U.buildInnerTubeUrl = (endpoint, options = {}) => {
    const query = [];
    if (options.key) query.push(`key=${encodeURIComponent(options.key)}`);
    if (options.prettyPrint !== false) query.push('prettyPrint=false');
    const base = `https://www.youtube.com/youtubei/v1/${endpoint}`;
    return query.length ? `${base}?${query.join('&')}` : base;
  };

  // `window.setTimeout`, `window.setInterval` and `window.requestAnimationFrame`
  // are NOT wrapped globally: a global wrap also clears timers scheduled by the
  // page or by other userscripts, and modules that captured the native function
  // at load time would not see it. Modules that want their timers cleared on SPA
  // navigation use the explicit `YouTubePlusCleanupManager` registration APIs;
  // the navigation dispatcher above owns the per-navigation sweep.
})();
