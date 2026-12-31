// Cached DOM queries and `waitForElement`, so modules need no caches, intervals
// or observers of their own.

(function () {
  const U = window.YouTubeUtils;
  /**
   * @param {unknown} err
   * @param {string} [label]
   */
  const logS = window.YouTubePlusMakeLogS('DOMCache');
  /**
   * DOM query service with single-element caching.
   *
   * Single-element results (`querySelector` / `getElementById`) are
   * cached with a TTL and validated on read (still connected AND
   * still matching the selector/id). List results
   * (`querySelectorAll`) are always queried fresh: a list cache
   * cannot be validated cheaply (middle removal, reordering and
   * insertions all leave first/last intact) and its benefit was
   * never measured.
   */
  /** @type {WeakMap<DOMCache, Set<() => boolean>>} */
  const observerCallbacksByCache = new WeakMap();

  /**
   * @param {DOMCache} cache
   * @returns {Set<() => boolean>}
   */
  const observerCallbacksOf = cache => {
    let set = observerCallbacksByCache.get(cache);
    if (!set) {
      set = new Set();
      observerCallbacksByCache.set(cache, set);
    }
    return set;
  };

  class DOMCache {
    #contextUids = new WeakMap();
    #uidCounter = 0;
    /** @type {string | null} */
    #sharedObserverSubId = null;
    #sharedObserverPending = false;

    constructor() {
      /** @type {Map<string, {element: Element|null, selector?: string, context?: Element|Document|ShadowRoot, timestamp: number}>} */
      this.cache = new Map();
      this.maxAge = 5000; // Cache TTL for found elements: 5 s.
      this.nullMaxAge = 1000; // Cache TTL for null/empty results: 1 s.
      // Most modules react to DOM changes via MutationObserver or the shared
      // navigation event, so a 1-second stale window for "not found" entries is
      // safe and cuts repeated querySelector calls by ~75 % for elements absent
      // from the page.
      this.maxSize = 500; // Hard cap on cache entries (LRU eviction).
      this.enabled = true;

      // Statistics
      this.stats = { hits: 0, misses: 0, evictions: 0 };

      // AbortControllers for in-flight waitForElement calls.
      // Cleared on SPA navigation so pending promises resolve early
      // and the garbage collector can reclaim their closures.
      /** @type {Set<AbortController>} */
      this.pendingWaits = new Set();
    }

    /**
     * Remove all cached "not found" entries. Called aggressively on the 'start'
     * navigation phase so lookups on the freshly rendered page are not blocked
     * by stale null results.
     */
    clearNull() {
      for (const [key, value] of this.cache.entries()) {
        if (!value.element) this.cache.delete(key);
      }
    }

    /**
     * Abort every pending waitForElement promise and drop it from
     * the tracking set. Used on SPA navigation.
     */
    abortAllWaits() {
      for (const controller of this.pendingWaits) {
        try {
          controller.abort();
        } catch (_e) {
          logS(_e);
          // ignore
        }
      }
      this.pendingWaits.clear();
    }

    /**
     * @param {Element|Document} ctx
     * @returns {string|number}
     */
    getContextUid(ctx) {
      if (ctx === document) return 'doc';
      let uid = this.#contextUids.get(ctx);
      if (!uid) {
        uid = ++this.#uidCounter;
        this.#contextUids.set(ctx, uid);
      }
      return uid;
    }

    /**
     * Read a cache entry, checking TTL, DOM presence, and (for elements)
     * whether the element still satisfies `verify`. isConnected alone is
     * not sufficient: an element that changed its class (or id) is still
     * connected yet fails the lookup.
     * Increments stats.hits on successful hit. Returns { hit: true, value: Element|null }
     * if the cache entry is valid, or { hit: false } if invalid or missing.
     * @param {string} cacheKey
     * @param {(element: Element) => boolean} [verify]
     * @returns {{ hit: true, value: Element|null } | { hit: false }}
     */
    /**
     * Context membership check that also works for ShadowRoot /
     * DocumentFragment contexts (no `.contains`): root-node identity.
     * @param {Element} element
     * @param {Element|Document|ShadowRoot} ctx
     * @returns {boolean}
     */
    _isInContext(element, ctx) {
      if (!(element && ctx)) return false;
      if (typeof ctx.contains === 'function') return ctx.contains(element);
      return element.getRootNode?.() === ctx;
    }

    /**
     * Read a cache entry, checking TTL, DOM presence, (for elements)
     * whether the element still satisfies `verify`, and whether it is still
     * inside the context it was queried for. A node
     * moved to another container must never be served for its prior context.
     * A stale entry is evicted here: freshness is enforced when the value is
     * read, without a page-wide attribute observer.
     * Increments stats.hits on successful hit. Returns { hit: true, value: Element|null }
     * if the cache entry is valid, or { hit: false } if invalid or missing.
     * @param {string} cacheKey
     * @param {(element: Element) => boolean} [verify]
     * @returns {{ hit: true, value: Element|null } | { hit: false }}
     */
    _readCached(cacheKey, verify) {
      const cached = this.cache.get(cacheKey);
      if (!cached) return { hit: false };
      const ttl = cached.element ? this.maxAge : this.nullMaxAge;
      if (Date.now() - cached.timestamp >= ttl) {
        this.cache.delete(cacheKey);
        return { hit: false };
      }
      if (cached.element) {
        if (!this.isElementInDOM(cached.element)) {
          this.cache.delete(cacheKey);
          return { hit: false };
        }
        if (cached.context && !this._isInContext(cached.element, cached.context)) {
          this.cache.delete(cacheKey);
          return { hit: false };
        }
        if (verify && !verify(cached.element)) {
          this.cache.delete(cacheKey);
          return { hit: false };
        }
      }
      this.stats.hits++;
      return { hit: true, value: cached.element ?? null };
    }

    /**
     * Get single element with caching.
     * @param {string} selector
     * @param {Element|Document} [context=document]
     * @param {boolean} [skipCache=false]
     * @returns {Element|null}
     */
    querySelector(selector, context = document, skipCache = false) {
      if (!this.enabled || skipCache) {
        return context.querySelector(selector);
      }

      const cacheKey = `${selector}::${this.getContextUid(context)}`;
      const readResult = this._readCached(cacheKey, el => el.matches(selector));
      if (readResult.hit) return readResult.value;

      this.stats.misses++;

      // LRU eviction if cache too large.
      if (this.cache.size >= this.maxSize) {
        const firstKey = this.cache.keys().next().value;
        if (firstKey !== undefined) this.cache.delete(firstKey);
        this.stats.evictions++;
      }

      const element = context.querySelector(selector);
      // Remember what was queried and where so a later read can validate the
      // entry against the same question.
      this.cache.set(cacheKey, {
        element,
        selector,
        context,
        timestamp: Date.now(),
      });
      return element;
    }

    /**
     * Get multiple elements with caching.
     * @param {string} selector
     * @param {Element|Document} [context=document]
     * @param {boolean} [skipCache=false]
     * @returns {Element[]}
     */
    querySelectorAll(selector, context = document, skipCache = false) {
      // ponytail: always a direct query. A multi-cache
      // validated only first/last connectivity, so middle removal,
      // reordering, insertions, and attr changes all returned stale
      // lists; the cache's benefit was never measured, so a fresh
      // query is the correct and simplest behavior.
      void skipCache;
      return Array.from(context.querySelectorAll(selector));
    }

    /**
     * @param {string} id
     * @returns {Element|null}
     */
    getElementById(id) {
      if (!this.enabled) {
        return /** @type {Element|null} */ (document.getElementById(id));
      }

      const cacheKey = `ID::${id}`;
      const readResult = this._readCached(cacheKey, el => el.id === id);
      if (readResult.hit) return readResult.value;

      const element = /** @type {Element|null} */ (document.getElementById(id));
      if (this.cache.size >= this.maxSize) {
        const firstKey = this.cache.keys().next().value;
        if (firstKey !== undefined) {
          this.cache.delete(firstKey);
          this.stats.evictions++;
        }
      }
      this.cache.set(cacheKey, {
        element,
        selector: `#${id}`,
        context: document,
        timestamp: Date.now(),
      });
      return element;
    }

    // Aliases: same behavior, shorter or alternative names.
    // These are real methods on the class so the runtime instance
    // and the typed `YouTubePlusDOMCacheAPI` surface stay in lockstep.

    /**
     * Alias of `querySelector`.
     * @param {string} selector
     * @param {Element|Document} [context]
     * @returns {Element|null}
     */
    query(selector, context) {
      return this.querySelector(selector, context);
    }

    /**
     * Alias of `querySelectorAll`.
     * @param {string} selector
     * @param {Element|Document} [context]
     * @returns {Element[]}
     */
    queryAll(selector, context) {
      return this.querySelectorAll(selector, context);
    }

    /**
     * Alias of `getElementById`.
     * @param {string} id
     * @returns {Element|null}
     */
    byId(id) {
      return this.getElementById(id);
    }

    /**
     * Short alias of `querySelector` with no context.
     * @param {string} selector
     * @returns {Element|null}
     */
    get(selector) {
      return this.querySelector(selector);
    }

    /**
     * Legacy alias of `querySelectorAll` with no context.
     * @param {string} selector
     * @returns {Element[]}
     */
    getAll(selector) {
      return this.querySelectorAll(selector);
    }

    /**
     * Wait for an element to appear in the DOM. Delegates to
     * the module-level implementation. Exposed as a class
     * method so `window.YouTubePlusDOMCache.waitForElement(...)` is
     * a real method on the typed `YouTubePlusDOMCacheAPI` surface.
     * @param {string} selector
     * @param {number} [timeout]
     * @param {Element|Document} [context] - Root to search within; defaults to `document`
     * @param {AbortSignal} [signal]
     * @returns {Promise<Element|null>}
     */
    waitForElement(selector, timeout, context, signal) {
      return waitForElementImpl(selector, timeout, context ?? document, signal);
    }

    /**
     * Check if element is still in DOM.
     * @param {Element|null|undefined} element
     * @returns {boolean}
     */
    isElementInDOM(element) {
      return !!(element && document.contains(element));
    }

    /**
     * Invalidate cache for a specific selector (substring match)
     * or the entire cache when no selector is given.
     * @param {string} [selector]
     */
    invalidate(selector) {
      if (selector) {
        for (const key of this.cache.keys()) {
          if (key.includes(selector)) this.cache.delete(key);
        }
      } else {
        this.clear();
      }
    }

    /**
     * Clear the entire cache.
     */
    clear() {
      this.cache.clear();
    }

    /**
     * Drop cached results and stop pending waiters.
     */
    destroy() {
      this.clear();
      this.abortAllWaits();
      if (this.#sharedObserverSubId && window.YouTubePlusMutationCoordinator?.unsubscribe) {
        window.YouTubePlusMutationCoordinator.unsubscribe(this.#sharedObserverSubId);
        this.#sharedObserverSubId = null;
      }
      observerCallbacksOf(this).clear();
    }

    /**
     * Get cache statistics.
     * @returns {{size: number, enabled: boolean}}
     */
    getStats() {
      return {
        size: this.cache.size,
        enabled: this.enabled,
      };
    }

    /**
     * Initialize the shared observer used by `waitForElement`
     * for the document / body context. The observer is a
     * MutationCoordinator subscription so the entire codebase
     * shares a single underlying MutationObserver.
     */
    initSharedObserver() {
      if (this.#sharedObserverSubId) return;

      const coordinator = window.YouTubePlusMutationCoordinator;
      if (!coordinator?.subscribeRoot) return;

      this.#sharedObserverSubId = coordinator.subscribeRoot(
        'dom-cache::waitForElementShared',
        () => {
          if (observerCallbacksOf(this).size === 0) return;
          if (this.#sharedObserverPending) return;

          this.#sharedObserverPending = true;
          const flush = () => {
            this.#sharedObserverPending = false;
            for (const callback of observerCallbacksOf(this)) {
              try {
                callback();
              } catch (e) {
                logS(e);
                if (typeof window !== 'undefined' && U?.logError) {
                  U.logError('DOMCache', 'Observer callback error', e);
                }
              }
            }
          };

          if (typeof requestAnimationFrame === 'function') {
            const cm = window.YouTubePlusCleanupManager;
            if (cm?.requestFrame) {
              // Self-unregistering frame: the session set must not grow per batch.
              cm.requestFrame(flush, { scope: 'session' });
            } else {
              setTimeout(flush, 0);
            }
          } else {
            setTimeout(flush, 0);
          }
        }
      );
    }
  }

  // Module-level `waitForElement` implementation.
  //
  // Kept as a module-level function (not a class method) so the
  // class method can call it without recursing into itself, and
  // so the `window.waitForElement` global can be exported as a
  // plain function rather than a bound class method.

  /**
   * Poll a check function on a fixed interval until it returns
   * true or the timeout expires. Used for contexts where
   * MutationObserver is too expensive (heavy playlist pages)
   * or when the shared observer / retry scheduler is not
   * available. Tracks the interval with the cleanup manager.
   * @param {() => boolean} check
   * @param {number} timeout
   * @param {number} interval
   * @param {() => void} onTimeout
   * @param {AbortSignal} [signal]
   */
  function pollUntil(check, timeout, interval, onTimeout, signal) {
    const start = Date.now();
    const cm = window.YouTubePlusCleanupManager;
    /** @type {ReturnType<typeof setInterval> | null} */
    let id = null;
    // Clear through the manager so its bookkeeping drops the id too; the
    // global clearInterval is not patched.
    const stop = () => {
      if (id !== null) cm?.clearInterval?.(id);
    };
    id = setInterval(() => {
      if (signal?.aborted) {
        stop();
        return;
      }
      if (check()) {
        stop();
        return;
      }
      if (Date.now() - start >= timeout) {
        stop();
        onTimeout();
      }
    }, interval);
    cm?.registerInterval?.(id, {
      scope: 'session',
    });
    if (signal) {
      cm?.registerListener?.(signal, 'abort', () => stop(), { once: true }, false);
    }
    if (typeof window !== 'undefined' && U?.cleanupManager?.registerInterval) {
      U.cleanupManager.registerInterval(id);
    }
  }

  /**
   * Create the abortable wait state shared by all waitForElement
   * strategies. Returns an AbortController registered with the cache
   * and a `finish` resolver that cleans it up. If `signal` is already
   * aborted, the returned `aborted` flag is true and `finish(null)`
   * has been called.
   * @param {(value: Element|null) => void} resolve
   * @param {DOMCache|null} cache
   * @param {AbortSignal|null} signal
   * @returns {{ controller: AbortController, finish: (value: Element|null) => void, aborted: boolean }}
   */
  function createWaitState(resolve, cache, signal) {
    const controller = new AbortController();
    if (cache) cache.pendingWaits.add(controller);

    let settled = false;
    /**
     * @param {Element|null} value
     */
    const finish = value => {
      if (settled) return;
      settled = true;
      if (cache) cache.pendingWaits.delete(controller);
      controller.abort();
      resolve(value);
    };

    window.YouTubePlusCleanupManager?.registerListener?.(
      controller.signal,
      'abort',
      () => finish(null),
      { once: true },
      false
    );

    if (signal) {
      if (signal.aborted) {
        finish(null);
        return { controller, finish, aborted: true };
      }
      window.YouTubePlusCleanupManager?.registerListener?.(
        signal,
        'abort',
        () => controller.abort(),
        { once: true },
        false
      );
    }

    return { controller, finish, aborted: false };
  }

  /**
   * Run a retry scheduler factory for a scoped wait and wire abort.
   * @param {(opts: { check: () => boolean; maxAttempts?: number; interval?: number; onGiveUp?: () => void; label?: string }) => { stop: () => void } | null} factory
   * @param {() => boolean} check
   * @param {number} timeout
   * @param {AbortController} controller
   * @param {(value: Element|null) => void} finish
   */
  function runRetryScheduler(factory, check, timeout, controller, finish) {
    const retry = factory({
      interval: 120,
      maxAttempts: Math.max(1, Math.ceil(timeout / 120)),
      check,
      onGiveUp: () => finish(null),
    });
    window.YouTubePlusCleanupManager?.registerListener?.(
      controller.signal,
      'abort',
      () => {
        if (retry && typeof retry.stop === 'function') retry.stop();
        finish(null);
      },
      { once: true },
      false
    );
  }

  /**
   * True on the /playlist route. A MutationObserver over the whole playlist
   * subtree is prohibitively expensive there, so the root wait polls instead.
   * @returns {boolean}
   */
  function isPlaylistRootPage() {
    return (
      typeof window !== 'undefined' &&
      window.location &&
      typeof window.location.pathname === 'string' &&
      window.location.pathname === '/playlist'
    );
  }

  /**
   * Root-context wait through the shared MutationCoordinator observer: one
   * subscription shared by every caller, plus one timeout for this call.
   * @param {DOMCache|null} cache
   * @param {() => boolean} check
   * @param {number} timeout
   * @param {AbortController} controller
   * @param {(value: Element|null) => void} finish
   */
  function waitRootViaSharedObserver(cache, check, timeout, controller, finish) {
    if (!cache) return;
    cache.initSharedObserver();
    observerCallbacksOf(cache).add(check);
    const cleanup = () => {
      observerCallbacksOf(cache).delete(check);
    };
    window.YouTubePlusCleanupManager?.registerListener?.(
      controller.signal,
      'abort',
      cleanup,
      { once: true },
      false
    );
    const giveUp = () => {
      cleanup();
      finish(null);
    };
    if (U?.cleanupManager?.timeout) U.cleanupManager.timeout(giveUp, timeout);
    else setTimeout(giveUp, timeout);
  }

  /**
   * Retry factory for a scoped wait: the shared `U.createRetryScheduler` when
   * available, otherwise the coordinator's managed-timer scheduler.
   * @returns {((opts: { check: () => boolean; maxAttempts?: number; interval?: number; onGiveUp?: () => void; label?: string }) => { stop: () => void } | null) | null}
   */
  function resolveRetryFactory() {
    if (typeof U?.createRetryScheduler === 'function') return U.createRetryScheduler;
    const coordinator =
      typeof window !== 'undefined' ? window.YouTubePlusMutationCoordinator : null;
    if (coordinator && typeof coordinator.createRetryScheduler === 'function') {
      return opts => coordinator.createRetryScheduler(opts);
    }
    return null;
  }

  /**
   * Wait for an element matching `selector` to appear in `context`. Resolves as
   * soon as the element appears, or with null on timeout or abort. Strategy
   * depends on the context: the element may already exist (fast path); a root
   * context polls on /playlist and uses the shared observer elsewhere; a scoped
   * context uses the retry scheduler, falling back to polling.
   *
   * @param {string} selector
   * @param {number} [timeout=5000]
   * @param {Element|Document} [context=document]
   * @param {AbortSignal|null} [signal]
   * @returns {Promise<Element|null>}
   */
  function waitForElementImpl(selector, timeout = 5000, context = document, signal = null) {
    return new Promise(resolve => {
      if (signal?.aborted) {
        resolve(null);
        return;
      }

      const existing = context.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }

      const cache = /** @type {DOMCache} */ (/** @type {unknown} */ (window.YouTubePlusDOMCache));
      const { controller, finish, aborted } = createWaitState(resolve, cache, signal);
      if (aborted) return;

      // Resolves the promise and returns true on the first hit.
      const check = () => {
        if (controller.signal.aborted) return true;
        const element = context.querySelector(selector);
        if (element) {
          finish(element);
          return true;
        }
        return false;
      };

      const isRoot = context === document || context === document.body;
      if (isRoot && isPlaylistRootPage()) {
        pollUntil(check, timeout, 250, () => finish(null), controller.signal);
        return;
      }
      if (isRoot) {
        waitRootViaSharedObserver(cache, check, timeout, controller, finish);
        return;
      }

      const retryFactory = resolveRetryFactory();
      if (retryFactory) {
        runRetryScheduler(retryFactory, check, timeout, controller, finish);
        return;
      }

      pollUntil(check, timeout, 120, () => finish(null), controller.signal);
    });
  }

  // Create the singleton cache instance.
  const globalCache = new DOMCache();

  // Export to global namespace.
  if (typeof window !== 'undefined') {
    window.YouTubePlusDOMCache = globalCache;
    /**
     * @type {(selector: string, timeout?: number, signal?: AbortSignal) => Promise<Element | null>}
     */
    const waitForElementGlobal = (selector, timeout, signal) =>
      waitForElementImpl(selector, timeout, document, signal);
    window.waitForElement = waitForElementGlobal;

    // Also add to YouTubeUtils for the legacy adapter surface.
    if (U) {
      U.domCache = globalCache;
      Object.defineProperty(U, 'waitForElement', {
        configurable: false,
        enumerable: true,
        get() {
          return (
            /** @type {string} */ selector,
            /** @type {number} */ timeout,
            /** @type {AbortSignal} */ signal
          ) => waitForElementImpl(selector, timeout, document, signal);
        },
        set() {},
      });
    }
  }

  // Invalidate the cache on navigation. The 'start' phase aggressively drops
  // stale "not found" entries so new-page lookups are fresh; 'finish' clears
  // the rest. Both phases come from the single navigation source in utils.js.
  if (typeof window !== 'undefined' && window.YouTubePlusCleanupManager) {
    window.YouTubeUtils?.onNavigate?.(
      () => {
        globalCache.clearNull();
        globalCache.abortAllWaits();
      },
      { phase: 'start', scope: 'session' }
    );
    window.YouTubeUtils?.onNavigate?.(() => globalCache.invalidate(), {
      phase: 'finish',
      scope: 'session',
    });
    window.YouTubePlusCleanupManager?.registerListener?.(
      window,
      'spfdone',
      () => {
        globalCache.invalidate();
      },
      undefined,
      true
    );
  }

  // Cleanup on unload so the MutationCoordinator subscription
  // does not leak across hot-reload boundaries.
  if (typeof window !== 'undefined' && window.YouTubePlusCleanupManager) {
    window.YouTubePlusCleanupManager?.registerListener?.(
      window,
      'pagehide',
      (/** @type {PageTransitionEvent} */ event) => {
        // Not `beforeunload`: external-app links fire it on a page that stays.
        if (event?.persisted) return;
        globalCache.destroy();
      },
      undefined,
      true
    );
  }
})();
