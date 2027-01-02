// Tab view styles and page extras: top buttons, dislikes, immersive search,
// miniplayer and mouse-wheel controls.
const enhancedSetTimeout_ = setTimeout;
const { $, byId } = window.YouTubeUtils || {};
const onDomReady =
  window.YouTubeUtils?.onDomReady ||
  (cb => {
    if (typeof cb !== 'function') return;
    if (document.readyState === 'loading') {
      window.YouTubePlusCleanupManager?.registerListener?.(
        document,
        'DOMContentLoaded',
        cb,
        { once: true },
        true
      );
    } else {
      cb();
    }
  });
const enhancedLogger = window.YouTubeUtils?.logger || window.YouTubePlusLogger || null;
const U = window.YouTubeUtils;
const logSEnhanced = window.YouTubePlusMakeLogS('Enhanced');

// A top-level `function` declaration here would leak onto window in sloppy mode;
// a `const` binding does not, yet stays reachable from every IIFE in this file.
const isYouTubeHost_ = () => {
  const host = typeof location === 'undefined' ? '' : location.hostname;
  return Boolean(host && (/(^|\.)youtube\.com$/.test(host) || /\.youtube\.google/.test(host)));
};

const withErrorBoundary = U?.createWithErrorBoundary?.('Enhanced') || (fn => fn);

// Public surface for testable helpers. Populated by the first IIFE below.
if (!window.YouTubePlusEnhanced) {
  window.YouTubePlusEnhanced = {};
}

// Enhanced Tabviews
(function () {
  const _setSafeHTML = U.setSafeHTML;
  const _getLanguage = U.getLanguage;

  // Shared translation helper from YouTubeUtils
  const t = U?.t || ((/** @type {string} */ key) => key || '');

  // Reusable SVG icon for scroll-to-top buttons
  const SCROLL_TOP_BUTTON_SVG =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>';

  // Reusable positioning styles for panel buttons
  const PANEL_BUTTON_POSITION = {
    position: 'absolute',
    bottom: '16px',
    right: '16px',
    zIndex: '1000',
  };

  const _debounce = U.debounce;

  const isTabviewEnabled = () => U?.loadFeatureEnabled?.('enableTabview') ?? true;

  // Scroll-to-top runs as a lifecycle feature (see FeatureLifecycle in
  // feature-registry.js). `topCtx` exists only while the feature runs; every
  // button owns a child scope, so removing one button releases exactly its
  // listeners, observers and timers, and stopping the feature releases all.
  /** @type {FeatureContext | null} */
  let topCtx = null;
  /** @type {FeatureScope | null} */
  let universalScope = null;
  /** @type {FeatureScope | null} */
  let musicSideScope = null;
  /** @type {FeatureScope | null} */
  let playlistScope = null;
  /** @type {FeatureScope | null} */
  let rightTabsScope = null;
  /** @type {FeatureScope | null} */
  let rightTabsScrollScope = null;

  /**
   * Replace a button scope: dispose the current scope and open a new child of
   * the running feature. Returns null when the feature is not running.
   * @type {(scope: FeatureScope | null) => FeatureScope | null}
   */
  const renewScope = previous => {
    previous?.dispose?.();
    return topCtx ? topCtx.scope() : null;
  };

  /** @type {Window | Element | Document | null} */
  let universalScrollContainer = null;

  // Shared Music/Studio container resolver
  // Caches results for a short TTL to avoid repeated DOM queries in hot paths.
  /** @type {Element[] | null} */
  let _musicContainersCache = null;
  let _musicContainersCacheTime = 0;
  const MUSIC_CACHE_TTL = 5000;

  /**
   * Resolves the primary YouTube Music scroll containers.
   * Result is cached for MUSIC_CACHE_TTL ms.
   * @returns {Element[]}
   */
  const resolveMusicContainers = () => {
    const now = Date.now();
    if (_musicContainersCache && now - _musicContainersCacheTime < MUSIC_CACHE_TTL) {
      return _musicContainersCache;
    }
    _musicContainersCache = /** @type {Element[]} */ (
      [
        $('ytmusic-app-layout > #content'),
        $('ytmusic-app-layout #layout'),
        $('ytmusic-app-layout'),
        $('ytmusic-browse-response #contents'),
        $('ytmusic-section-list-renderer'),
      ].filter(Boolean)
    );
    _musicContainersCacheTime = now;
    return _musicContainersCache;
  };

  /** Invalidate music containers cache (call on SPA navigation) */
  const invalidateMusicContainersCache = () => {
    _musicContainersCache = null;
    _musicContainersCacheTime = 0;
  };

  const getUniversalScrollContainer = () => {
    const host = U?.getHostname?.() || '';
    const candidates = [];
    if (host === 'music.youtube.com') {
      // YouTube Music: use shared resolver + additional candidates
      const musicContainers = resolveMusicContainers();
      candidates.push(...musicContainers);
      candidates.push(
        $('ytmusic-tabbed-page #content'),
        $('ytmusic-app-layout #content'),
        $('#content'),
        $('ytmusic-app')
      );
    } else if (host === 'studio.youtube.com') {
      // YouTube Studio uses different layout containers
      candidates.push(
        $('ytcp-entity-page #scrollable-content'),
        $('ytcp-app #content'),
        $('#main-content'),
        $('#content'),
        $('#main'),
        $('ytcp-app')
      );
    }
    candidates.push(document.scrollingElement, document.documentElement, document.body);

    for (const el of candidates) {
      if (!el) continue;
      if (el.scrollHeight > el.clientHeight + 50) return el;
    }
    // Fallback: if no scrollable container found yet, return window-level
    // for music/studio since they may use window scroll
    if (host === 'music.youtube.com' || host === 'studio.youtube.com') {
      return document.scrollingElement || document.documentElement;
    }
    return document.scrollingElement || document.documentElement;
  };

  const removeUniversalButton = () => {
    universalScope?.dispose();
    universalScope = null;
    universalScrollContainer = null;
    // A stray button from an earlier page instance is not owned by any scope.
    byId('universal-top-button')?.remove();
  };

  /** @type {HTMLElement | null} */
  let musicSideScrollContainer = null;

  const isScrollable_ = (/** @type {HTMLElement | null} */ el) =>
    Boolean(el && el.scrollHeight > el.clientHeight + 30);

  const findScrollableInDirect_ = (/** @type {string[]} */ selectors) => {
    for (const sel of selectors) {
      const el = /** @type {HTMLElement | null} */ ($(sel));
      if (isScrollable_(el)) return el;
    }
    return null;
  };

  const findScrollableInRoots_ = (
    /** @type {Array<Element | null>} */ roots,
    /** @type {string[]} */ selectors
  ) => {
    for (const root of roots) {
      if (!root) continue;
      for (const sel of selectors) {
        const el = /** @type {HTMLElement | null} */ (root.querySelector(sel));
        if (isScrollable_(el)) return el;
      }
    }
    return null;
  };

  const getMusicSidePanelContainer = () => {
    if (!U?.isMusicDomain?.()) return null;

    const directSelectors = [
      'ytmusic-player-queue #contents',
      'ytmusic-player-queue',
      '#side-panel #contents',
      '#side-panel',
      'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_QUEUE"] #contents',
      'ytmusic-queue #automix-contents',
      'ytmusic-queue #contents',
    ];
    const directMatch = findScrollableInDirect_(directSelectors);
    if (directMatch) return directMatch;

    const roots = [$('ytmusic-player-page'), $('ytmusic-app-layout'), $('ytmusic-app')];
    const selectors = [
      '#side-panel',
      '#right-content',
      'ytmusic-player-queue',
      'ytmusic-queue',
      'ytmusic-tab-renderer[selected] #contents',
      '.side-panel',
    ];
    return findScrollableInRoots_(roots, selectors);
  };

  const removeMusicSideButton = () => {
    musicSideScope?.dispose();
    musicSideScope = null;
    musicSideScrollContainer = null;
    byId('music-side-top-button')?.remove();
  };

  const removeRightTabsButton = () => {
    rightTabsScrollScope?.dispose();
    rightTabsScrollScope = null;
    rightTabsScope?.dispose();
    rightTabsScope = null;
    byId('right-tabs-top-button')?.remove();
  };

  const removePlaylistPanelButton = () => {
    playlistScope?.dispose();
    playlistScope = null;
    byId('playlist-panel-top-button')?.remove();
  };

  const cleanupTopButtons = () => {
    removeRightTabsButton();
    removePlaylistPanelButton();
    removeMusicSideButton();
    removeUniversalButton();
  };

  /** @type {string | null} */
  let tabChangesObserver = null;
  let watchInitToken = 0;
  /** @type {{ stop?: () => void } | null} */
  let tabCheckTimeoutId = null;
  /** @type {{ stop?: () => void } | null} */
  let playlistPanelCheckTimeoutId = null;

  const shouldInitReturnDislike = () =>
    ((U?.isWatchPage?.() ?? false) || (U?.isShortsPage?.() ?? false)) &&
    (U?.loadFeatureEnabled?.('enableDislikes') ?? true);

  const isTopButton = (/** @type {Element | null} */ el) =>
    el &&
    (el.id === 'right-tabs-top-button' ||
      el.id === 'universal-top-button' ||
      el.id === 'playlist-panel-top-button' ||
      el.id === 'music-side-top-button');

  const smoothScrollTop = (/** @type {Element | Window} */ el) => {
    if ('scrollBehavior' in (document.documentElement.style || {})) {
      el.scrollTo({ top: 0, behavior: 'smooth' });
    } else if ('scrollTop' in el) {
      el.scrollTop = 0;
    } else {
      el.scrollTo(0, 0);
    }
  };

  const scrollRightTabsToTop = (/** @type {HTMLElement} */ button) => {
    // Use a direct DOM query here: class-based selectors may be stale in the cache.
    const activeTab = $('#right-tabs .tab-content-cld:not(.tab-content-hidden)');
    const rightTabsEl = byId('right-tabs');
    // On single-column layout #right-tabs is the actual scroll host (overflow:auto),
    // so prefer scrolling it when it already has a positive scrollTop.
    const scrollTarget =
      rightTabsEl && rightTabsEl.scrollTop > 0
        ? rightTabsEl
        : activeTab && activeTab.scrollTop > 0
          ? activeTab
          : activeTab || rightTabsEl;
    if (scrollTarget) {
      smoothScrollTop(scrollTarget);
      button.setAttribute('aria-label', t('scrolledToTop'));
      enhancedSetTimeout_(() => {
        button.setAttribute('aria-label', t('scrollToTop'));
      }, 1000);
    }
  };

  const scrollUniversalToTop = () => {
    // Always re-detect container on Music/Studio since SPA navigation changes it
    const host = U?.getHostname?.() || '';
    const isMusic = host === 'music.youtube.com';
    const isStudio = host === 'studio.youtube.com';
    /** @type {Window | Element | Document | null} */
    const target =
      isMusic || isStudio
        ? getUniversalScrollContainer()
        : universalScrollContainer || getUniversalScrollContainer();

    if (
      target === window ||
      target === document ||
      target === document.body ||
      target === document.documentElement
    ) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (target && 'scrollTo' in target && typeof target.scrollTo === 'function') {
      smoothScrollTop(target);
    }

    // For YouTube Music: also scroll window and common inner containers
    if (isMusic) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      for (const c of resolveMusicContainers()) {
        if (c && c.scrollTop > 0) {
          smoothScrollTop(c);
        }
      }
    }
  };

  const scrollPlaylistPanelToTop = () => {
    const playlistPanel = $('ytd-playlist-panel-renderer');
    const scrollContainer = playlistPanel ? $('#items', playlistPanel) : null;
    if (scrollContainer) {
      smoothScrollTop(scrollContainer);
    }
  };

  const scrollMusicSideToTop = () => {
    // Always re-detect since panel content changes with navigation
    const target = getMusicSidePanelContainer() || musicSideScrollContainer;
    if (target) {
      smoothScrollTop(target);
    }
  };

  const handleTopButtonActivate = (/** @type {HTMLElement} */ button) => {
    if (!button) return;
    if (button.id === 'right-tabs-top-button') {
      scrollRightTabsToTop(button);
      return;
    }
    if (button.id === 'universal-top-button') {
      scrollUniversalToTop();
      return;
    }
    if (button.id === 'playlist-panel-top-button') {
      scrollPlaylistPanelToTop();
      return;
    }
    if (button.id === 'music-side-top-button') {
      scrollMusicSideToTop();
    }
  };
  /** @param {Event} _ev @param {Element} target */
  const onTopButtonClick = (_ev, target) => {
    if (target instanceof HTMLElement && isTopButton(target)) handleTopButtonActivate(target);
  };
  /** @param {Event} ev @param {Element} target */
  const onTopButtonKeydown = (ev, target) => {
    if (target instanceof HTMLElement && isTopButton(target) && ev instanceof KeyboardEvent) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        handleTopButtonActivate(target);
      }
    }
  };

  /**
   * Delegated click/keyboard activation for every top button, owned by the
   * running feature.
   * @param {FeatureContext} ctx
   */
  const setupTopButtonDelegation = ctx => {
    ctx.delegate(document, 'click', '.top-button', onTopButtonClick);
    ctx.delegate(document, 'keydown', '.top-button', onTopButtonKeydown); // lint:custom:ignore local key: activates the button it is scoped to
  };

  /**
   * Adds CSS styles for scroll-to-top button and scrollbars.
   * Prefers the design-system StyleManager so this CSS shares the
   * single style host with the rest of the design system. Idempotent via
   * StyleManager.add (last write wins, no-op when css is unchanged).
   * @returns {void}
   */
  const addStyles = () => {
    const SM = U?.StyleManager;
    if (!SM || typeof SM.add !== 'function') return;
    const css = window.YouTubePlusDesignSystem?.getStyle?.('watch') || '';
    SM.add('watch', css);
  };

  /**
   * Updates button visibility based on scroll position
   * @param {HTMLElement} scrollContainer - The container being scrolled
   * @param {HTMLElement} button - The button element
   * @returns {void}
   */
  const handleScroll = (scrollContainer, button) => {
    if (!(button && scrollContainer)) return;
    setTopButtonVisible(button, scrollContainer.scrollTop > 100);
  };

  /**
   * Show or hide a top button; the transition uses the `pop` primitive.
   * @param {HTMLElement} button
   * @param {boolean} show
   */
  const setTopButtonVisible = (button, show) => {
    const motion = window.YouTubePlusMotion;
    const shown = button.classList.contains('visible') && !motion?.leaving?.(button);
    if (show === shown) return;
    if (show) {
      button.classList.add('visible');
      motion?.enter(button, 'pop');
      return;
    }
    const hide = () => button.classList.remove('visible');
    if (motion?.live?.()) void motion.exit(button, 'pop', hide);
    else hide();
  };

  /**
   * Attach a debounced scroll listener to `target` inside `scope`.
   * @param {FeatureScope} scope
   * @param {EventTarget} target
   * @param {() => void} onScroll
   */
  const listenScroll = (scope, target, onScroll) => {
    scope.listen(target, 'scroll', _debounce(onScroll, 100), { passive: true });
  };

  /**
   * (Re)attach the right-tabs scroll listener to the tab that is currently
   * visible. Runs shortly after tab switches; each run replaces the existing
   * listener scope.
   * @returns {void}
   */
  const setupScrollListener = () => {
    if (!rightTabsScope?.active) return;
    rightTabsScrollScope?.dispose();
    rightTabsScrollScope = rightTabsScope.scope();
    const scope = rightTabsScrollScope;
    scope.timeout(() => {
      // Direct query: a cached ':not(.tab-content-hidden)' result can be the
      // last active tab, which stays in the DOM but is hidden.
      const activeTab = $('#right-tabs .tab-content-cld:not(.tab-content-hidden)');
      const button = byId('right-tabs-top-button');
      if (!(activeTab && button)) return;

      // On single-column layouts #right-tabs itself scrolls (overflow:auto)
      // and the tab never gets scrollTop > 0.
      const rightTabsEl = byId('right-tabs');
      const rtIsScrollHost =
        rightTabsEl &&
        rightTabsEl !== activeTab &&
        rightTabsEl.scrollHeight > rightTabsEl.clientHeight + 10;
      const scrollTarget = /** @type {HTMLElement} */ (rtIsScrollHost ? rightTabsEl : activeTab);
      const update = () => handleScroll(scrollTarget, /** @type {HTMLElement} */ (button));
      listenScroll(scope, scrollTarget, update);
      update();
    }, 100);
  };

  /**
   * @param {string} id
   * @returns {HTMLButtonElement}
   */
  const buildTopButton = id => {
    const button = document.createElement('button');
    button.id = id;
    button.className = 'top-button yp-mat-thin';
    button.setAttribute('data-yp-tip', t('scrollToTop'));
    button.setAttribute('aria-label', t('scrollToTop'));
    _setSafeHTML(button, SCROLL_TOP_BUTTON_SVG);
    return button;
  };

  /**
   * Creates the right-tabs (Tabview) scroll-to-top button.
   * @returns {void}
   */
  const createButton = () => {
    const rightTabs = $('#right-tabs');
    if (!(rightTabs && topCtx) || byId('right-tabs-top-button')) return;

    rightTabsScope = renewScope(rightTabsScope);
    if (!rightTabsScope) return;
    const button = rightTabsScope.own(buildTopButton('right-tabs-top-button'));
    /** @type {HTMLElement} */ (rightTabs).style.position = 'relative';
    rightTabs.appendChild(button);
    setupScrollListener();
  };

  /**
   * Creates the page-level scroll-to-top button.
   * @returns {void}
   */
  const createUniversalButton = () => {
    if (!topCtx || byId('universal-top-button')) return;

    universalScope = renewScope(universalScope);
    const scope = universalScope;
    if (!scope) return;
    const rawContainer = getUniversalScrollContainer();
    const scrollContainer =
      rawContainer === document.scrollingElement ||
      rawContainer === document.documentElement ||
      rawContainer === document.body
        ? window
        : rawContainer;
    universalScrollContainer = scrollContainer;

    const button = scope.own(buildTopButton('universal-top-button'));
    // Keep the button above YouTube Music/Studio overlays.
    const host = U?.getHostname?.() || '';
    const isMusicOrStudio = host === 'music.youtube.com' || host === 'studio.youtube.com';
    if (isMusicOrStudio) {
      button.style.zIndex = '10000';
    }
    document.body.appendChild(button);

    const readOffset = () =>
      scrollContainer === window
        ? window.scrollY
        : /** @type {Element} */ (scrollContainer).scrollTop;
    listenScroll(scope, scrollContainer, () => {
      setTopButtonVisible(button, readOffset() > 100);
    });
    setTopButtonVisible(button, readOffset() > 100);

    if (!isMusicOrStudio) return;

    // Music/Studio: the scrolling container differs per page, so watch the
    // window and the known layout containers as they appear.
    const getMusicContainers = () => {
      const base = resolveMusicContainers();
      if (
        scrollContainer !== window &&
        scrollContainer instanceof Element &&
        !base.includes(/** @type {Element} */ (scrollContainer))
      ) {
        return [...base, /** @type {Element} */ (scrollContainer)];
      }
      return base;
    };
    const musicScrollCheck = _debounce(() => {
      const anyScrolled = window.scrollY > 100 || getMusicContainers().some(c => c.scrollTop > 100);
      setTopButtonVisible(button, anyScrolled);
    }, 100);
    scope.listen(window, 'scroll', musicScrollCheck, { passive: true });

    const attached = new WeakSet();
    const attachMusicScrollListeners = () => {
      for (const target of [
        $('ytmusic-app-layout > #content'),
        $('ytmusic-app-layout #layout'),
        $('ytmusic-app-layout'),
      ]) {
        if (target && !attached.has(target)) {
          attached.add(target);
          scope.listen(target, 'scroll', musicScrollCheck, { passive: true });
        }
      }
    };
    attachMusicScrollListeners();
    // Layout containers can mount after navigation.
    scope.timeout(attachMusicScrollListeners, 1000);
    scope.timeout(attachMusicScrollListeners, 3000);
  };

  /**
   * Creates the playlist panel scroll-to-top button.
   * @returns {void}
   */
  const createPlaylistPanelButton = () => {
    const playlistPanel = /** @type {HTMLElement | null} */ ($('ytd-playlist-panel-renderer'));
    if (!(playlistPanel && topCtx) || byId('playlist-panel-top-button')) return;
    const scrollContainer = /** @type {HTMLElement | null} */ ($('#items', playlistPanel));
    if (!scrollContainer) return;

    playlistScope = renewScope(playlistScope);
    const scope = playlistScope;
    if (!scope) return;
    const button = scope.own(buildTopButton('playlist-panel-top-button'));

    // Anchor the absolutely positioned button inside the panel.
    playlistPanel.style.position = playlistPanel.style.position || 'relative';
    Object.assign(button.style, PANEL_BUTTON_POSITION);
    playlistPanel.appendChild(button);

    const update = () => handleScroll(scrollContainer, button);
    listenScroll(scope, scrollContainer, update);
    update();

    // Hide the button while the panel is collapsed or hidden.
    const updateVisibility = () => {
      const collapsed =
        !playlistPanel.isConnected ||
        playlistPanel.hidden ||
        (playlistPanel.offsetParent === null && playlistPanel.style.position !== 'fixed');
      const { width, height } = playlistPanel.getBoundingClientRect();
      const empty = scrollContainer.offsetHeight === 0 || scrollContainer.scrollHeight === 0;
      button.style.display = collapsed || width < 40 || height < 40 || empty ? 'none' : '';
    };

    if (typeof ResizeObserver !== 'undefined') {
      const ro = scope.observe(new ResizeObserver(updateVisibility)); // lint:custom:ignore
      ro.observe(playlistPanel);
      ro.observe(scrollContainer);
    }

    const coordinator = window.YouTubePlusMutationCoordinator;
    if (coordinator?.watchTarget) {
      const watchId = 'enhanced::playlistPanelVisibility';
      coordinator.watchTarget(watchId, playlistPanel, updateVisibility, {
        attributes: true,
        childList: false,
        subtree: false,
        attributeFilter: ['class', 'style', 'hidden'],
      });
      scope.onDispose(() => coordinator.unwatch?.(watchId));
    }

    updateVisibility();
  };

  /**
   * Creates the YouTube Music side panel scroll-to-top button.
   * @returns {void}
   */
  const createMusicSidePanelButton = () => {
    if (!(U?.isMusicDomain?.() && topCtx) || byId('music-side-top-button')) return;

    const panel = /** @type {HTMLElement | null} */ (getMusicSidePanelContainer());
    if (!panel) {
      // YouTube Music renders the queue late; retry for a few seconds.
      const retry = U?.createRetryScheduler?.({
        check: () => {
          if (!topCtx || byId('music-side-top-button')) return true;
          if (!getMusicSidePanelContainer()) return false;
          createMusicSidePanelButton();
          return true;
        },
        maxAttempts: 8,
        interval: 500,
      });
      if (retry) topCtx.onDispose(() => retry.stop());
      return;
    }

    musicSideScope = renewScope(musicSideScope);
    const scope = musicSideScope;
    if (!scope) return;
    const button = scope.own(buildTopButton('music-side-top-button'));
    panel.style.position = panel.style.position || 'relative';
    Object.assign(button.style, PANEL_BUTTON_POSITION);
    panel.appendChild(button);

    musicSideScrollContainer = panel;
    listenScroll(scope, panel, () => {
      setTopButtonVisible(button, panel.scrollTop > 100);
    });
    setTopButtonVisible(button, panel.scrollTop > 100);
  };

  // Return YouTube Dislike integration.
  // The shared Stats service (window.YouTubePlusStats.getDislikesData) owns the
  // request, deadline and result cache. stats.js loads after enhanced.js in
  // build order, so the service is resolved lazily at call time and no local
  // copy of the transport is kept. A null result means "unknown this round"
  // (error, timeout or not-yet-loaded service), shown as an em dash, not 0.
  /** @type {MutationObserver | null} */
  let dislikeDirectObserver = null;
  /** @type {string | null} */
  let dislikePollTimer = null;
  /** @type {string | null} */
  let dislikeRemountSubId = null;
  /** @type {HTMLElement | ShadowRoot | null} */
  let observedDislikeButton = null;
  /** True between init and cleanup, so late retries and fetches stay silent. */
  let dislikeActive = false;

  /** @returns {Element | null} */
  const queryShadow = (
    /** @type {Element | ShadowRoot | null} */ element,
    /** @type {string} */ selector
  ) => {
    if (!element) return null;
    const root = element instanceof Element && element.shadowRoot ? element.shadowRoot : element;
    /** @type {Element | null} */
    const found = root.querySelector(selector);
    if (found) return found;

    // The light tree is covered above; only shadow roots can still hold a match.
    for (const child of root.querySelectorAll('*')) {
      if (!child.shadowRoot) continue;
      /** @type {Element | null} */
      const res = queryShadow(child, selector);
      if (res) return res;
    }
    return null;
  };

  const findAllInShadow = (
    /** @type {ParentNode | null} */ root,
    /** @type {string} */ selector,
    /** @type {Element[]} */ results = []
  ) => {
    if (!root) return results;
    if (typeof root.querySelectorAll === 'function') {
      const found = root.querySelectorAll(selector);
      for (const el of found) results.push(el);
    }
    const children = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('*') : [];
    for (const child of children) {
      if (child instanceof Element && child.shadowRoot) {
        findAllInShadow(child.shadowRoot, selector, results);
      }
    }
    return results;
  };

  /**
   * Compact count formatting; `null`/`undefined` is an explicit unknown,
   * rendered as an em dash so it is not confused with a real 0.
   * @param {number | string | null | undefined} number
   * @returns {string}
   */
  const formatCompactNumber = (/** @type {number | string | null | undefined} */ number) => {
    if (number === null || number === undefined) return '—';
    try {
      const formatted = new Intl.NumberFormat(_getLanguage() || 'en', {
        notation: 'compact',
        compactDisplay: 'short',
      }).format(Number(number) || 0);
      // Locale compact output uses a no-break space between the number and
      // the unit. A regular space lets the narrow column wrap the unit onto
      // its own line without splitting the word.
      return formatted.replace(/[\u00A0\u202F]/g, ' ');
    } catch (_e) {
      logSEnhanced(_e);
      // Intentional: Intl.NumberFormat may not support locale; fall back to plain string
      return String(number || 0);
    }
  };

  /**
   * Like and dislike counts for a video via the shared RYD service. Stats
   * owns the transport, deadline and bounded result cache; a `null` return
   * means unknown (failed, hung or service not ready), not a zero.
   * @param {string | null | undefined} videoId
   * @returns {Promise<{ likes: number | null; dislikes: number } | null>}
   */
  const fetchVotes = async (/** @type {string | null | undefined} */ videoId) => {
    if (!videoId) return null;
    const service = window.YouTubePlusStats?.getDislikesData;
    if (typeof service !== 'function') return null;
    try {
      const data = await service(videoId);
      if (!data || typeof data.dislikes !== 'number') return null;
      return {
        likes: typeof data.likes === 'number' ? data.likes : null,
        dislikes: data.dislikes,
      };
    } catch (e) {
      logSEnhanced(e);
      return null;
    }
  };

  const extractVideoIdFromDom_ = () => {
    const watchFlexy = $('ytd-watch-flexy');
    const flexyVid = watchFlexy?.getAttribute('video-id');
    if (flexyVid) return flexyVid;

    const moviePlayer = /** @type {YtPlayerElement | null} */ (
      byId('movie_player') || $('#movie_player')
    );
    if (moviePlayer && typeof moviePlayer.getVideoData === 'function') {
      try {
        const data = moviePlayer.getVideoData();
        if (data?.video_id) return data.video_id;
      } catch (_e) {
        // the page player API is not ready yet
        logSEnhanced(_e);
      }
    }

    const metaVideoId = $("meta[itemprop='videoId']");
    return metaVideoId?.getAttribute('content') || null;
  };

  const extractVideoIdFromLocation_ = () => {
    const fromLoc = U?.getVideoIdFromLocation?.() || U?.getVideoIdFromUrl?.(window.location.href);
    if (fromLoc) return fromLoc;

    const search = window.location.search || '';
    const vMatch = search.match(/[?&]v=([^&#]+)/);
    if (vMatch?.[1]) {
      try {
        return decodeURIComponent(vMatch[1]);
      } catch (_e) {
        logSEnhanced(_e);
        return vMatch[1];
      }
    }

    const pathname = window.location.pathname || '';
    if (pathname.startsWith('/shorts/')) return pathname.slice(8);
    if (pathname.startsWith('/clip/')) {
      const meta = $("meta[itemprop='videoId'], meta[itemprop='identifier']");
      return meta?.getAttribute('content') || null;
    }
    return null;
  };

  const getVideoIdForDislike = () => {
    const fromLocation = extractVideoIdFromLocation_();
    if (fromLocation) return fromLocation;
    // A Shorts or clip URL names its video; the page DOM may still show another one.
    const pathname = window.location.pathname || '';
    if (pathname.startsWith('/shorts/') || pathname.startsWith('/clip/')) return fromLocation;
    return extractVideoIdFromDom_();
  };

  const getButtonsContainer = () => {
    return (
      $(
        'ytd-watch-flexy:not([hidden]) ytd-menu-renderer.ytd-watch-metadata > div#top-level-buttons-computed'
      ) ||
      $('ytd-watch-flexy:not([hidden]) ytd-menu-renderer.ytd-video-primary-info-renderer > div') ||
      $('ytd-watch-flexy:not([hidden]) #menu-container #top-level-buttons-computed') ||
      $('ytd-menu-renderer.ytd-watch-metadata > div#top-level-buttons-computed') ||
      $('ytd-menu-renderer.ytd-video-primary-info-renderer > div') ||
      $('#menu-container #top-level-buttons-computed') ||
      null
    );
  };

  const findNativeDislikeButton_ = (/** @type {Element | null} */ container) => {
    if (!container) return null;
    const btn =
      container.querySelector('dislike-button-view-model') ||
      container
        .querySelector('like-button-view-model')
        ?.parentElement?.querySelector('[aria-label*="islike"]:not(.yp-shorts-dislike-btn)')
        ?.closest('button')?.parentElement ||
      container.querySelector('#dislike-button');
    return /** @type {HTMLElement | null} */ (btn);
  };

  const createOrMountCustomShortsDislike_ = (
    /** @type {Element | null} */ activeReel,
    /** @type {Element | null} */ shortsContainer
  ) => {
    const dlParent = document.querySelector('.yp-shorts-download')?.parentElement;
    const root = dlParent || activeReel || shortsContainer;
    const likeEl = root?.querySelector(
      'like-button-view-model, #like-button, button[aria-label*="Like" i]:not([aria-label*="Dislike" i]):not(.yp-shorts-dislike-btn), button[aria-label*="Нравится" i]:not([aria-label*="Не нравится" i])'
    );
    const likeAnchor =
      likeEl?.closest(
        'like-button-view-model, #like-button, reel-action-view-model, ytw-reel-action-view-model, [class*="ReelActionViewModel"]'
      ) || likeEl;
    if (!likeAnchor?.parentElement) return null;

    const existingWraps = document.querySelectorAll('#yp-shorts-dislike, .yp-shorts-dislike-wrap');
    let customWrap = /** @type {HTMLElement | null} */ (existingWraps[0] || null);
    for (let i = 1; i < existingWraps.length; i += 1) {
      existingWraps[i].remove();
    }
    if (!customWrap) {
      customWrap = document.createElement('div');
      customWrap.id = 'yp-shorts-dislike';
      customWrap.className = 'yp-shorts-dislike-wrap';
      U.setSafeHTML(
        customWrap,
        '<button type="button" class="yp-shorts-dislike-btn yp-mat-thin"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"/></svg></button><span id="yp-dislike-text" class="yp-dislike-text--shorts label" role="text" data-yp-original-text="Dislike">—</span>'
      );
      customWrap.querySelector('button')?.setAttribute('aria-label', t('dislike'));
    }
    if (likeAnchor.nextElementSibling !== customWrap) {
      likeAnchor.insertAdjacentElement('afterend', customWrap);
    }
    return customWrap;
  };

  /** @returns {HTMLElement|null} Dislike button element */
  const getDislikeButtonShorts = () => {
    const activeReel = U.getShortsReel();
    const reelBtn = findNativeDislikeButton_(activeReel);
    if (reelBtn) return reelBtn;

    // Only the native buttons: the like-button search could pick another reel's button.
    const shortsContainer = document.querySelector('ytd-shorts');
    const containerBtn =
      shortsContainer?.querySelector('dislike-button-view-model') ||
      shortsContainer?.querySelector('#dislike-button');
    if (containerBtn) return /** @type {HTMLElement} */ (containerBtn);

    const custom = createOrMountCustomShortsDislike_(activeReel, shortsContainer);
    if (custom) return custom;

    // Last resort: global search outside hidden watch page
    return /** @type {HTMLElement | null} */ (
      document.querySelector('dislike-button-view-model:not(ytd-watch-flexy *)') ||
        document.querySelector('#dislike-button:not(ytd-watch-flexy *)') ||
        null
    );
  };

  /**
   * @param {Element|null} buttons - Buttons container
   * @returns {Element|null} Dislike button element
   */
  const getDislikeButtonFromContainer = buttons => {
    if (!buttons) return null;

    // Check for segmented like/dislike button (newer YouTube layout)
    const segmented = buttons.querySelector('ytd-segmented-like-dislike-button-renderer');
    if (segmented) {
      const dislikeViewModel =
        segmented.querySelector('dislike-button-view-model') ||
        segmented.querySelector('#segmented-dislike-button') ||
        segmented.children[1];
      if (dislikeViewModel) return dislikeViewModel;
    }

    // Check for standalone dislike view-model button
    const viewModel = buttons.querySelector('dislike-button-view-model');
    if (viewModel) return viewModel;

    // Fallback: try to find by button label or position
    const dislikeBtn =
      buttons.querySelector('button[aria-label*="dislike" i]') ||
      buttons.querySelector('button[aria-label*="islike" i]') ||
      buttons.querySelector('button[aria-label*="не нравится" i]');
    if (dislikeBtn) {
      return dislikeBtn.closest('dislike-button-view-model') || dislikeBtn.parentElement;
    }

    // Last resort: second child in container
    return buttons.children?.[1] ? buttons.children[1] : null;
  };

  const getDislikeButton = () => {
    // Handle Shorts variants and main page segmented buttons
    const isShorts = window.location.pathname.startsWith('/shorts');
    if (isShorts) {
      return getDislikeButtonShorts();
    }

    const buttons = getButtonsContainer();
    const btn = getDislikeButtonFromContainer(buttons);
    if (btn) return btn;

    // Fallbacks
    return (
      $(
        'ytd-watch-flexy:not([hidden]) ytd-watch-metadata ytd-segmented-like-dislike-button-renderer dislike-button-view-model'
      ) ||
      $('ytd-watch-flexy:not([hidden]) ytd-watch-metadata dislike-button-view-model') ||
      $(
        'ytd-watch-metadata ytd-segmented-like-dislike-button-renderer dislike-button-view-model'
      ) ||
      $('ytd-watch-metadata dislike-button-view-model') ||
      $('ytd-segmented-like-dislike-button-renderer dislike-button-view-model') ||
      $('dislike-button-view-model') ||
      $('#segmented-dislike-button') ||
      null
    );
  };

  const getShortsDislikeLabel_ = (/** @type {HTMLElement} */ dislikeButton) => {
    if (!window.location.pathname.startsWith('/shorts')) return null;
    const label =
      queryShadow(dislikeButton, 'yt-formatted-string') ||
      queryShadow(dislikeButton, 'span[role="text"]') ||
      queryShadow(dislikeButton, 'span.label') ||
      queryShadow(dislikeButton, '.label');
    if (label && !label.hasAttribute('data-yp-original-text')) {
      label.setAttribute(
        'data-yp-original-text',
        /** @type {HTMLElement} */ (label).innerText || 'Dislike'
      );
    }
    return label || null;
  };

  const findOrCreateTextContainer_ = (/** @type {HTMLElement} */ buttonShape) => {
    let textContainer = queryShadow(buttonShape, '.yt-spec-button-shape-next__button-text-content');
    if (textContainer) return textContainer;

    const targetElement = buttonShape.shadowRoot || buttonShape;
    textContainer = targetElement.querySelector?.(
      '.yt-spec-button-shape-next__button-text-content'
    );
    if (textContainer) return textContainer;

    textContainer = document.createElement('div');
    textContainer.className = 'yt-spec-button-shape-next__button-text-content';
    const icon = queryShadow(buttonShape, '.ytSpecButtonShapeNextIcon');
    const parent = icon?.parentNode || buttonShape;
    parent.appendChild(textContainer);
    return textContainer;
  };

  const ensureDislikeShadowStyle_ = (/** @type {Node} */ textContainer) => {
    const rootNode = textContainer.getRootNode();
    if (rootNode instanceof ShadowRoot && !rootNode.querySelector('#yp-dislike-style')) {
      const style = document.createElement('style');
      style.id = 'yp-dislike-style';
      style.textContent = window.YouTubePlusDesignSystem?.getStyle?.('dislike') || '';
      rootNode.appendChild(style);
    }
  };

  const styleDislikeButtonWidth_ = (
    /** @type {HTMLElement} */ buttonShape,
    /** @type {HTMLElement} */ dislikeButton
  ) => {
    buttonShape.style.minWidth = 'auto';
    buttonShape.style.width = 'auto';
    dislikeButton.style.minWidth = 'auto';
  };

  const getOrCreateDislikeText = (/** @type {HTMLElement | null} */ dislikeButton) => {
    if (!dislikeButton) return null;

    const shortsLabel = getShortsDislikeLabel_(dislikeButton);
    if (shortsLabel) return shortsLabel;

    const existingCustom = queryShadow(dislikeButton, '#yp-dislike-text');
    if (existingCustom) return existingCustom;

    const buttonShape = /** @type {HTMLElement} */ (
      queryShadow(dislikeButton, 'button') ||
        dislikeButton.querySelector('button') ||
        dislikeButton.closest('button') ||
        dislikeButton
    );

    const textContainer = findOrCreateTextContainer_(buttonShape);

    const created = document.createElement('span');
    created.id = 'yp-dislike-text';
    created.setAttribute('role', 'text');
    created.className = 'yt-core-attributed-string yt-core-attributed-string--white-space-no-wrap';
    created.classList.add('yp-dislike-text--regular');
    textContainer.appendChild(created);

    ensureDislikeShadowStyle_(textContainer);
    styleDislikeButtonWidth_(buttonShape, dislikeButton);
    return created;
  };

  /** Matches YouTube's own rolling like counter. */
  const ROLL_MS = 1000;

  /**
   * Write the new count and roll the characters that changed, like YouTube's
   * like counter. The text content is the new count from the first frame; the
   * old character is drawn by CSS from `data-prev`.
   * @param {HTMLElement} container
   * @param {string} shown
   * @param {string} next
   */
  const rollDislikeText_ = (container, shown, next) => {
    const motion = window.YouTubePlusMotion;
    // A count with a unit can wrap onto two lines, where the outgoing character
    // would show over the line above, so only one-line counts roll.
    const rollable = /^\d\S*$/;
    if (!(motion && rollable.test(shown) && rollable.test(next))) {
      container.innerText = next;
      return;
    }
    const before = shown.padStart(next.length);
    const offset = before.length - next.length;
    const down = shown.length === next.length ? next < shown : next.length < shown.length;
    /** @type {HTMLElement[]} */
    const rolling = [];
    const cells = Array.from(next, (char, i) => {
      const cell = document.createElement('span');
      cell.className = 'yp-roll';
      cell.textContent = char;
      const old = before[i + offset];
      if (old !== char) {
        cell.dataset.prev = old.trim();
        cell.dataset.roll = down ? 'down' : 'up';
        rolling.push(cell);
      }
      return cell;
    });
    container.replaceChildren(...cells);
    for (const cell of rolling) {
      motion.play(
        cell,
        [{ transform: `translateY(${down ? '-100%' : '100%'})` }, { transform: 'translateY(0)' }],
        { duration: ROLL_MS, easing: 'ease' }
      );
    }
  };

  const setDislikeDisplay = (
    /** @type {HTMLElement | null} */ dislikeButton,
    /** @type {number | string | null} */ count
  ) => {
    if (!dislikeButton) return;
    const container = /** @type {HTMLElement | null} */ (getOrCreateDislikeText(dislikeButton));
    if (!container) return;

    const formatted = formatCompactNumber(count);
    const shown = container.innerText;
    if (shown !== String(formatted)) {
      if (container.id === 'yp-dislike-text') rollDislikeText_(container, shown, formatted);
      else container.innerText = String(formatted);

      // Ensure the text is visible and properly styled
      container.style.display = 'inline-block';
      container.style.visibility = 'visible';
      container.style.opacity = '1';

      // Make sure parent button container is wide enough
      const buttonShape = /** @type {HTMLElement | null} */ (
        container.closest('button') ||
          queryShadow(dislikeButton, 'button') ||
          dislikeButton.querySelector('button')
      );
      if (buttonShape && !dislikeButton.classList?.contains('yp-shorts-dislike-wrap')) {
        buttonShape.style.minWidth = 'fit-content';
        buttonShape.style.width = 'auto';
      }
    }
  };

  /**
   * @typedef {{ like: boolean; dislike: boolean }} PressedState
   * @typedef {{ likes: number | null; dislikes: number }} VoteCounts
   */

  /** Counts of the current video, as the service returned them. */
  /** @type {{ vid: string | null; counts: VoteCounts | null; settleUntil: number }} */
  let currentVotes = { vid: null, counts: null, settleUntil: 0 };

  /**
   * Button state each video had when its counts were read. The service never
   * learns about the user's vote, so the vote is the difference from this
   * state; it is kept for the session so that returning to a video keeps it.
   * @type {Map<string, PressedState>}
   */
  const voteBaselines = new Map();
  const VOTE_BASELINES_CAP = 100;
  /** YouTube reuses the buttons and may update them shortly after navigation. */
  const VOTE_SETTLE_MS = 3000;

  const VOTE_PAIR_SELECTOR =
    'segmented-like-dislike-button-view-model, ytd-segmented-like-dislike-button-renderer';
  /** How the pair shows the share of likes: `fill`, `line` or absent. */
  const LIKE_SHARE_ATTR = 'data-yp-like-share';

  /** @returns {string} the chosen look, empty when the share is not shown */
  const likeShareStyle_ = () => {
    if (!(U?.isWatchPage?.() ?? false)) return '';
    const style = window.YouTubePlusSettingsStore?.get?.('likeShareStyle', 'fill') ?? 'fill';
    return style === 'fill' || style === 'line' ? style : '';
  };

  const isPressed_ = (/** @type {Element | null | undefined} */ host) =>
    Boolean(host && queryShadow(host, 'button[aria-pressed="true"]'));

  const getLikeButton_ = (/** @type {Element} */ dislikeButton) =>
    dislikeButton.closest(VOTE_PAIR_SELECTOR)?.querySelector('like-button-view-model') ?? null;

  /** @returns {PressedState} */
  const readPressed_ = (/** @type {Element} */ dislikeButton) => ({
    like: isPressed_(getLikeButton_(dislikeButton)),
    dislike: isPressed_(dislikeButton),
  });

  const rememberBaseline_ = (/** @type {string} */ vid, /** @type {PressedState} */ state) => {
    voteBaselines.delete(vid);
    voteBaselines.set(vid, state);
    if (voteBaselines.size > VOTE_BASELINES_CAP) {
      const oldest = voteBaselines.keys().next();
      if (!oldest.done) voteBaselines.delete(oldest.value);
    }
  };

  /**
   * Show the share of likes on the like/dislike pair. Watch page only; an
   * unknown share or the `none` style removes it.
   * @param {Element} dislikeButton
   * @param {number | null} likes
   * @param {number | null} dislikes
   */
  const setLikeShare_ = (dislikeButton, likes, dislikes) => {
    const pair = /** @type {HTMLElement | null} */ (dislikeButton.closest(VOTE_PAIR_SELECTOR));
    if (!pair) return;
    const total = (likes ?? 0) + (dislikes ?? 0);
    const style = likeShareStyle_();
    if (!style || likes === null || dislikes === null || total <= 0) {
      pair.removeAttribute(LIKE_SHARE_ATTR);
      pair.style.removeProperty('--yp-like-share');
      return;
    }
    const share = `${((likes / total) * 100).toFixed(2)}%`;
    if (pair.style.getPropertyValue('--yp-like-share') !== share) {
      pair.style.setProperty('--yp-like-share', share);
    }
    if (pair.getAttribute(LIKE_SHARE_ATTR) !== style) pair.setAttribute(LIKE_SHARE_ATTR, style);
  };

  /** Show the current counts together with the user's own vote. */
  const renderVotes_ = (/** @type {HTMLElement} */ dislikeButton) => {
    const { vid, counts } = currentVotes;
    if (!(vid && counts)) {
      setDislikeDisplay(dislikeButton, null);
      setLikeShare_(dislikeButton, null, null);
      return;
    }
    const pressed = readPressed_(dislikeButton);
    const base = voteBaselines.get(vid) ?? pressed;
    const withVote = (/** @type {number} */ count, /** @type {keyof PressedState} */ key) =>
      Math.max(0, count + Number(pressed[key]) - Number(base[key]));
    const dislikes = withVote(counts.dislikes, 'dislike');
    setDislikeDisplay(dislikeButton, dislikes);
    setLikeShare_(
      dislikeButton,
      counts.likes === null ? null : withVote(counts.likes, 'like'),
      dislikes
    );
  };

  /** A click on the pair is a vote, so later button changes are not a late page update. */
  const onVoteClick_ = (/** @type {Event} */ event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('like-button-view-model, dislike-button-view-model')) {
      currentVotes.settleUntil = 0;
    }
  };

  /** Follow the settings: start or stop the counts, or restyle the share. */
  const onVoteSettings_ = () => {
    const wanted = shouldInitReturnDislike();
    if (wanted !== dislikeActive) {
      if (wanted) initReturnDislike();
      else cleanupReturnDislike();
      return;
    }
    if (!wanted) return;
    const btn = getDislikeButton();
    if (btn instanceof HTMLElement && currentVotes.vid === getVideoIdForDislike()) {
      renderVotes_(btn);
    }
  };

  /** Disconnect the dislike observer and drop it from the manager's tracking. */
  const releaseDislikeObserver = () => {
    if (!dislikeDirectObserver) return;
    dislikeDirectObserver.disconnect();
    window.YouTubePlusCleanupManager?.unregisterObserver?.(dislikeDirectObserver);
    dislikeDirectObserver = null;
  };

  const setupDislikeObserver = (/** @type {HTMLElement | null} */ dislikeButton) => {
    if (!dislikeButton || dislikeButton.id === 'yp-shorts-dislike') return;
    const innerBtn =
      queryShadow(dislikeButton, 'button') ||
      dislikeButton.querySelector('button') ||
      dislikeButton;
    const rootNode = innerBtn.getRootNode();
    const targetNode = rootNode instanceof ShadowRoot ? rootNode : dislikeButton;
    if (dislikeDirectObserver && observedDislikeButton === targetNode) {
      return; // Already observing this exact targetNode (ShadowRoot or element)
    }
    if (dislikeDirectObserver) {
      releaseDislikeObserver();
    }

    observedDislikeButton = targetNode;
    try {
      // lint:custom:ignore
      const rawDislikeObserver = new MutationObserver(() => {
        // On any mutation, re-display the counts of the current video: YouTube
        // rewrote the label, or the user voted and `aria-pressed` changed.
        const vid = getVideoIdForDislike();
        if (!(vid && currentVotes.vid === vid)) return;
        const btn = getDislikeButton();
        if (!(btn instanceof HTMLElement)) return;
        if (Date.now() < currentVotes.settleUntil) rememberBaseline_(vid, readPressed_(btn));
        renderVotes_(btn);
      });
      dislikeDirectObserver =
        window.YouTubePlusCleanupManager?.registerObserver?.(rawDislikeObserver, null) ||
        rawDislikeObserver;
      dislikeDirectObserver.observe(targetNode, {
        childList: true,
        subtree: true,
        attributes: true,
      });
      const likeButton = getLikeButton_(dislikeButton);
      if (likeButton) {
        dislikeDirectObserver.observe(likeButton, {
          subtree: true,
          attributes: true,
          attributeFilter: ['aria-pressed'],
        });
      }
    } catch (e) {
      logSEnhanced(e);
      enhancedLogger?.warn?.('Enhanced', 'Failed to create dislike direct observer', e);
    }
  };

  /**
   * Check if the dislike button inner element is upgraded and ready.
   * @param {Element} btn
   * @param {boolean} isShorts
   * @returns {boolean}
   */
  const isDislikeButtonReady_ = (btn, isShorts) => {
    if (isShorts) return true;
    const innerBtn =
      queryShadow(btn, 'button') ||
      btn.querySelector('button') ||
      (btn.tagName === 'BUTTON' ? btn : null);
    return Boolean(innerBtn);
  };

  /**
   * Check if the dislike count is already properly rendered for the given video ID.
   * @param {Element} btn
   * @param {string} vid
   * @param {boolean} isShorts
   * @returns {boolean}
   */
  const isDislikeAlreadyRendered_ = (btn, vid, isShorts) => {
    if (btn.getAttribute('data-yp-video-id') !== vid) return false;

    const existingText = /** @type {HTMLElement | null} */ (
      isShorts
        ? queryShadow(btn, 'yt-formatted-string, span[role="text"], span.label, .label')
        : queryShadow(btn, '#yp-dislike-text')
    );

    if (!existingText) return false;

    if (isShorts) {
      const originalText = existingText.getAttribute('data-yp-original-text');
      return Boolean(originalText && existingText.innerText !== originalText);
    }

    const text = existingText.innerText;
    // An em dash marks an unknown count, so treat it as not rendered and let
    // the next consumer action retry after a transient RYD failure.
    if (text === '—') return false;
    return Boolean(text && text.trim() !== '');
  };

  /**
   * Read the counts of a video and show them on its button.
   * @param {HTMLElement} btn
   * @param {string} vid
   */
  const loadVotes_ = async (btn, vid) => {
    const counts = await fetchVotes(vid);
    if (!dislikeActive) return;
    const known = voteBaselines.has(vid);
    if (counts && !known) rememberBaseline_(vid, readPressed_(btn));
    currentVotes = { vid, counts, settleUntil: known ? 0 : Date.now() + VOTE_SETTLE_MS };
    renderVotes_(btn);
    btn.setAttribute('data-yp-video-id', vid);
    setupDislikeObserver(btn);
  };

  const initReturnDislike = async () => {
    dislikeActive = true;
    try {
      if (dislikeRemountSubId) {
        window.YouTubePlusMutationCoordinator?.unsubscribe?.(dislikeRemountSubId);
        dislikeRemountSubId = null;
      }
      if (dislikePollTimer) {
        window.YouTubePlusMutationCoordinator?.unsubscribe?.(dislikePollTimer);
        dislikePollTimer = null;
      }

      let checkInFlight = false;
      // Use MutationObserver instead of setInterval for better performance
      const checkButton = async () => {
        if (!dislikeActive) return true;
        if (checkInFlight) return false;
        const btn = getDislikeButton();
        if (!(btn instanceof HTMLElement)) return false;

        const isShorts = window.location.pathname.startsWith('/shorts');
        if (!isDislikeButtonReady_(btn, isShorts)) return false;

        const vid = getVideoIdForDislike();
        if (!vid) return false;

        if (isDislikeAlreadyRendered_(btn, vid, isShorts)) return true;

        checkInFlight = true;
        try {
          await loadVotes_(btn, vid);
          return true;
        } finally {
          checkInFlight = false;
        }
      };

      // Helper for retrying checkButton
      const runCheckWithRetry = async (retryCount = 0) => {
        try {
          const success = await checkButton();
          if (!success && retryCount < 15) {
            enhancedSetTimeout_(() => runCheckWithRetry(retryCount + 1), 100 + retryCount * 100);
          }
        } catch (_e) {
          logSEnhanced(_e);
          // ignore
        }
      };

      // Check immediately
      await runCheckWithRetry();

      // Set up coordinator subscription for button appearance
      const isShorts = window.location.pathname.startsWith('/shorts');
      const maxTime = 20000; // 20 seconds timeout
      const startTime = Date.now();

      const coordinator = window.YouTubePlusMutationCoordinator;
      if (coordinator?.subscribeRoot) {
        const pollSelector = isShorts
          ? '#shorts-container, ytd-shorts'
          : 'ytd-watch-flexy, #page-manager, #below';
        dislikePollTimer = 'enhanced::dislikePoll';
        coordinator.subscribeRoot(
          dislikePollTimer,
          async () => {
            if (Date.now() - startTime > maxTime) {
              if (dislikePollTimer) {
                coordinator.unsubscribe(dislikePollTimer);
              }
              dislikePollTimer = null;
              return;
            }
            await runCheckWithRetry();
          },
          {
            selector: pollSelector,
            childList: true,
            attributes: false,
            subtree: true,
          }
        );
      }

      // After the 20 s fast path, a remount of the like/dislike buttons
      // (YouTube re-renders them on its own) is caught by a subscription
      // scoped to those buttons, not by a timer.
      if (coordinator?.subscribeRoot) {
        dislikeRemountSubId = 'enhanced::dislikeRemount';
        coordinator.subscribeRoot(
          dislikeRemountSubId,
          () => {
            if (!shouldInitReturnDislike()) return;
            checkButton().catch(logSEnhanced);
          },
          {
            selector:
              'dislike-button-view-model, ytd-segmented-like-dislike-button-renderer, like-button-view-model',
            childList: true,
            attributes: false,
            subtree: true,
          }
        );
      }
    } catch (e) {
      logSEnhanced(e);
      enhancedLogger?.warn?.('Enhanced', 'Failed to initialize Return YouTube Dislike', e);
    }
  };

  const cleanupReturnDislike = () => {
    dislikeActive = false;
    if (dislikePollTimer) {
      window.YouTubePlusMutationCoordinator?.unsubscribe?.(dislikePollTimer);
      dislikePollTimer = null;
    }
    if (dislikeRemountSubId) {
      window.YouTubePlusMutationCoordinator?.unsubscribe?.(dislikeRemountSubId);
      dislikeRemountSubId = null;
    }
    releaseDislikeObserver();
    observedDislikeButton = null;
    byId('yp-shorts-dislike')?.remove();
    for (const pair of document.querySelectorAll(`[${LIKE_SHARE_ATTR}]`)) {
      pair.removeAttribute(LIKE_SHARE_ATTR);
      /** @type {HTMLElement} */ (pair).style.removeProperty('--yp-like-share');
    }
    // One walk over the page and its shadow roots finds every mark left behind.
    const marked = findAllInShadow(
      document.body,
      '#yp-dislike-text, [data-yp-video-id], [data-yp-original-text]'
    );
    for (const el of marked) {
      el.removeAttribute('data-yp-video-id');
      if (el.id === 'yp-dislike-text') {
        el.remove();
      } else if (el.hasAttribute('data-yp-original-text')) {
        /** @type {HTMLElement} */ (el).innerText = el.getAttribute('data-yp-original-text') || '';
        el.removeAttribute('data-yp-original-text');
      }
    }
  };

  window.YouTubePlusEnhanced = window.YouTubePlusEnhanced || {};
  window.YouTubePlusEnhanced.getVideoIdForDislike = getVideoIdForDislike;
  window.YouTubePlusEnhanced.formatCompactNumber = formatCompactNumber;
  window.YouTubePlusEnhanced.isDislikeButtonReady = isDislikeButtonReady_;
  window.YouTubePlusEnhanced.isDislikeAlreadyRendered = isDislikeAlreadyRendered_;
  window.YouTubePlusEnhanced.getDislikeButton = getDislikeButton;
  window.YouTubePlusEnhanced.setDislikeDisplay = setDislikeDisplay;

  /**
   * Observes DOM changes to detect tab switches
   * @returns {string|null} Subscription id or null on error
   */
  const observeTabChanges = () => {
    const coordinator = window.YouTubePlusMutationCoordinator;
    if (!coordinator?.subscribeRoot) return null;

    const observerId = 'enhanced::tabChanges';
    coordinator.subscribeRoot(
      observerId,
      (/** @type {MutationRecord[]} */ mutations) => {
        if (
          mutations.some(
            (/** @type {MutationRecord} */ m) =>
              m.type === 'attributes' &&
              m.attributeName === 'class' &&
              m.target instanceof Element &&
              m.target.classList.contains('tab-content-cld')
          )
        ) {
          setupScrollListener();
        }
      },
      {
        selector: '#right-tabs .tab-content-cld',
        attributes: true,
        childList: false,
        subtree: true,
        attributeFilter: ['class'],
      }
    );

    const rightTabs = $('#right-tabs');
    if (rightTabs) {
      return observerId;
    }
    // No target found, unsubscribe.
    coordinator.unsubscribe(observerId);
    return null;
  };

  /**
   * Check if current page needs universal button
   * @returns {boolean}
   */
  const needsUniversalButton = () => {
    const host = U?.getHostname?.() || '';
    // Always show on Music and Studio
    if (host === 'music.youtube.com' || host === 'studio.youtube.com') return true;

    if ((U?.isWatchPage?.() ?? false) || (U?.isShortsPage?.() ?? false)) {
      return !isTabviewEnabled();
    }

    const path = window.location.pathname;
    const { search } = window.location;

    // Search results page
    if (path === '/results' && search.includes('search_query=')) return true;

    // Playlist page
    if (path === '/playlist' && search.includes('list=')) return true;

    // Home/Feed pages
    if (path === '/' || path === '/feed/subscriptions') return true;

    return true;
  };

  /**
   * Tab switches in Tabview move the scroll host; re-attach the right-tabs
   * scroll listener after each switch.
   * @param {FeatureContext} ctx
   */
  const setupEvents = ctx => {
    ctx.delegate(document, 'click', '.tab-btn[tyt-tab-content]', () => setupScrollListener(), {
      capture: true,
    });
  };

  /** Stop the watch-page top-button schedulers and the tab observer. */
  const stopTopButtonWatch = () => {
    watchInitToken++;
    tabCheckTimeoutId?.stop?.();
    tabCheckTimeoutId = null;
    playlistPanelCheckTimeoutId?.stop?.();
    playlistPanelCheckTimeoutId = null;
    if (tabChangesObserver) {
      window.YouTubePlusMutationCoordinator?.unsubscribe?.(tabChangesObserver);
    }
    tabChangesObserver = null;
  };

  const stopWatchEnhancements = () => {
    stopTopButtonWatch();
    cleanupReturnDislike();
  };

  /** Watch-page buttons: Tabview right tabs and the playlist panel. */
  const startWatchEnhancements = () => {
    if (!topCtx) return;
    if (!(U?.isWatchPage?.() ?? false)) return;

    const token = ++watchInitToken;
    const isCurrent = () =>
      token === watchInitToken && Boolean(topCtx) && (U?.isWatchPage?.() ?? false);

    tabCheckTimeoutId =
      U?.createRetryScheduler?.({
        check: () => {
          if (!isCurrent()) return true;
          if (!$('#right-tabs')) return false;
          createButton();
          if (tabChangesObserver) {
            window.YouTubePlusMutationCoordinator?.unsubscribe?.(tabChangesObserver);
          }
          tabChangesObserver = observeTabChanges();
          return true;
        },
        maxAttempts: 40,
        interval: 250,
      }) || null;

    playlistPanelCheckTimeoutId =
      U?.createRetryScheduler?.({
        check: () => {
          if (!isCurrent()) return true;
          if (!$('ytd-playlist-panel-renderer')) return false;
          createPlaylistPanelButton();
          return true;
        },
        maxAttempts: 30,
        interval: 300,
      }) || null;
  };

  const createPageButtons = () => {
    if (!topCtx) return;
    if (needsUniversalButton()) createUniversalButton();
    if (U?.isMusicDomain?.()) createMusicSidePanelButton();
  };

  /** Rebuild every button, e.g. after Tabview was switched on or off. */
  const rebuildTopButtons = () => {
    stopTopButtonWatch();
    cleanupTopButtons();
    createPageButtons();
    startWatchEnhancements();
  };

  const TOP_BUTTON_STYLE_ID = 'top-button';

  const scrollToTopFeature = window.YouTubePlusFeatureRegistry?.FeatureLifecycle?.define?.({
    id: 'scrollToTop',
    settingsKey: 'enableScrollToTopButton',
    start(/** @type {FeatureContext} */ ctx) {
      topCtx = ctx;
      ctx.style(
        TOP_BUTTON_STYLE_ID,
        window.YouTubePlusDesignSystem?.getStyle?.(TOP_BUTTON_STYLE_ID) || ''
      );
      setupTopButtonDelegation(ctx);
      setupEvents(ctx);
      ctx.onDispose(
        window.YouTubePlusSettingsHost?.onChange?.('enableTabview', () => rebuildTopButtons()) ||
          (() => {})
      );
      createPageButtons();
      startWatchEnhancements();
    },
    stop() {
      stopTopButtonWatch();
      cleanupTopButtons();
      topCtx = null;
    },
  });

  /**
   * Initialize the enhanced module: shared styles, Return YouTube Dislike and
   * the scroll-to-top feature.
   * @returns {void}
   */
  const init = () => {
    try {
      if (window.YouTubePlusSettingsStore?.get?.('enableEnhanced') !== false) addStyles();

      const onNavigate = () => {
        stopWatchEnhancements();
        invalidateMusicContainersCache();
        createPageButtons();

        if (shouldInitReturnDislike()) {
          initReturnDislike();
        }

        // Watch-specific UI only initializes on /watch
        startWatchEnhancements();
      };

      // Starts the feature when its setting is on, then follows the setting.
      scrollToTopFeature?.sync();
      onNavigate();

      window.YouTubePlusCleanupManager?.registerListener?.(
        document,
        'click',
        onVoteClick_,
        true,
        true
      );
      window.YouTubePlusCleanupManager?.registerListener?.(
        window,
        'youtube-plus-settings-updated',
        onVoteSettings_,
        undefined,
        true
      );

      U?.onNavigate?.(() => enhancedSetTimeout_(onNavigate, 200), {
        phase: 'finish',
        scope: 'session',
      });

      if (U?.isMusicDomain?.()) {
        const coordinator = window.YouTubePlusMutationCoordinator;
        if (coordinator?.subscribeRoot) {
          coordinator.subscribeRoot(
            'enhanced::musicSidePanel',
            () => createMusicSidePanelButton(),
            {
              selector: 'ytmusic-player-page, ytmusic-app-layout, ytmusic-app, #layout',
              childList: true,
              attributes: false,
              subtree: true,
            }
          );
        }
      }
    } catch (error) {
      logSEnhanced(error);
      enhancedLogger?.error?.('Enhanced', 'Error in initialization', error);
    }
  };

  const scheduleInit = () => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(init, { timeout: 4000 });
    } else {
      enhancedSetTimeout_(init, 0);
    }
  };

  // Expose deterministic helpers for real-API testing.
  Object.assign(window.YouTubePlusEnhanced, {
    isTabviewEnabled,
    resolveMusicContainers,
    invalidateMusicContainersCache,
    getUniversalScrollContainer,
  });

  // Prevent multiple runtime initializations while keeping the public API available.
  if (!window._enhancedInitialized) {
    window._enhancedInitialized = true;
    onDomReady(scheduleInit);
  }
})();

// Remember Manual Playback Quality
(function () {
  const APPLY_ATTEMPTS = 16;
  const APPLY_INTERVAL_MS = 350;

  const QUALITY_RANKING = [
    'highres',
    'hd2160',
    'hd1440',
    'hd1080',
    'hd720',
    'large',
    'medium',
    'small',
    'tiny',
    'auto',
  ];

  /** @type {Array<ReturnType<typeof setTimeout>>} */
  let pendingApplyTimeouts = [];
  let lastAppliedVideoId = '';

  const isVideoPage = () => {
    const path = window.location.pathname || '';
    return path === '/watch' || path.startsWith('/shorts/') || Boolean(U?.isLiveWatchRoute?.());
  };

  const normalizeQuality = (/** @type {unknown} */ value) => {
    const normalized = String(value || '')
      .trim()
      .toLowerCase();
    return normalized && normalized !== 'unknown' ? normalized : '';
  };

  /** Module namespace in the shared settings blob. */
  const MODULE_NAME = 'enhanced';

  /** @returns {YouTubePlusSettingsStore | null} the store when the blob bridge is active */
  const bridgedStore = () => window.YouTubePlusSettingsStore?.moduleBridge?.() ?? null;

  const getPlayer = () => /** @type {YtPlayerElement | null} */ (byId('movie_player'));

  const clearPendingApplyTimeouts = () => {
    pendingApplyTimeouts.forEach(timeoutId => clearTimeout(timeoutId));
    pendingApplyTimeouts = [];
  };

  /** @returns {string} the remembered quality from the legacy key */
  const readLegacyQuality = () => {
    try {
      const key = U.migrations?.keyOf?.('quality');
      return normalizeQuality(key ? U.storage?.getItem(key) : '');
    } catch (_e) {
      logSEnhanced(_e);
      return '';
    }
  };

  const getStoredQuality = () => {
    const store = bridgedStore();
    if (store) {
      const mod = store.getModuleSettings(MODULE_NAME);
      if (mod && Object.hasOwn(mod, 'playbackQuality')) {
        return normalizeQuality(mod.playbackQuality);
      }
      // Migrate a legacy value once, then read only from the blob. An empty
      // legacy value equals the default, so persisting it would be a no-op
      // write on every fresh profile.
      const legacy = readLegacyQuality();
      if (legacy) store.updateModuleSettings(MODULE_NAME, { playbackQuality: legacy });
      return legacy;
    }
    return readLegacyQuality();
  };

  const storeQuality = (/** @type {string} */ quality) => {
    const normalized = normalizeQuality(quality);
    const store = bridgedStore();
    if (store) {
      store.updateModuleSettings(MODULE_NAME, {
        playbackQuality: !normalized || normalized === 'auto' ? '' : normalized,
      });
      return;
    }
    try {
      const key = U.migrations?.keyOf?.('quality');
      if (!key) return;
      if (!normalized || normalized === 'auto') {
        U.storage?.removeItem(key);
        return;
      }
      U.storage?.setItem(key, normalized);
    } catch (_e) {
      logSEnhanced(_e);
    }
  };

  const resolveTargetQuality_ = (
    /** @type {string} */ preferredQuality,
    /** @type {string[]} */ availableQualityLevels
  ) => {
    if (availableQualityLevels.includes(preferredQuality)) return preferredQuality;
    const prefIdx = QUALITY_RANKING.indexOf(preferredQuality);
    if (prefIdx !== -1) {
      return QUALITY_RANKING.slice(prefIdx).find(q => availableQualityLevels.includes(q)) || 'auto';
    }
    return 'auto';
  };

  const persistPlayerQuality_ = (/** @type {string} */ targetQuality) => {
    try {
      U.storage?.setItem(
        'yt-player-quality',
        JSON.stringify({
          data: targetQuality,
          expiration: Date.now() + 1000 * 60 * 60 * 24 * 30,
          creation: Date.now(),
        })
      );
    } catch (_err) {
      logSEnhanced(_err);
    }
  };

  const applyStoredQualityOnce = () => {
    if (!(U?.loadFeatureEnabled?.('enableRememberManualQuality') ?? true)) {
      return true;
    }
    if (!isVideoPage()) return true;

    const preferredQuality = getStoredQuality();
    if (!preferredQuality) return true;

    const player = getPlayer();
    if (!player) return false;

    const currentVideoId = U?.getVideoIdFromLocation?.() || '';
    const currentQuality = normalizeQuality(player?.getPlaybackQuality?.());
    if (
      currentVideoId &&
      lastAppliedVideoId === currentVideoId &&
      currentQuality === preferredQuality
    ) {
      return true;
    }

    try {
      const availableQualityLevels =
        typeof player.getAvailableQualityLevels === 'function'
          ? player.getAvailableQualityLevels().map(normalizeQuality).filter(Boolean)
          : [];

      // Player metadata can arrive later on initial load; keep retrying until levels are known.
      if (
        !availableQualityLevels.length ||
        (availableQualityLevels.length === 1 && availableQualityLevels[0] === 'auto')
      ) {
        return false;
      }

      const targetQuality = resolveTargetQuality_(preferredQuality, availableQualityLevels);

      if (typeof player.setPlaybackQualityRange === 'function') {
        player.setPlaybackQualityRange(targetQuality, targetQuality);
      }
      if (typeof player.setPlaybackQuality === 'function') {
        player.setPlaybackQuality(targetQuality);
      }

      persistPlayerQuality_(targetQuality);

      lastAppliedVideoId = currentVideoId;
      return true;
    } catch (_e) {
      logSEnhanced(_e);
      return false;
    }
  };

  const scheduleApplyStoredQuality = () => {
    clearPendingApplyTimeouts();
    if (!(U?.loadFeatureEnabled?.('enableRememberManualQuality') ?? true)) {
      return;
    }
    if (!isVideoPage()) return;

    for (let attempt = 0; attempt < APPLY_ATTEMPTS; attempt += 1) {
      const timeoutId = enhancedSetTimeout_(() => {
        if (applyStoredQualityOnce()) {
          clearPendingApplyTimeouts();
        }
      }, attempt * APPLY_INTERVAL_MS);
      pendingApplyTimeouts.push(timeoutId);
    }
  };

  const QUALITY_LABEL_TOKENS = [
    ['2160p', 'hd2160'],
    ['4k', 'hd2160'],
    ['2160', 'hd2160'],
    ['1440p', 'hd1440'],
    ['2k', 'hd1440'],
    ['1440', 'hd1440'],
    ['1080p', 'hd1080'],
    ['1080', 'hd1080'],
    ['720p', 'hd720'],
    ['720', 'hd720'],
    ['480p', 'large'],
    ['480', 'large'],
    ['360p', 'medium'],
    ['360', 'medium'],
    ['240p', 'small'],
    ['240', 'small'],
    ['144p', 'tiny'],
    ['144', 'tiny'],
    ['auto', 'auto'],
    ['авто', 'auto'],
  ];

  const QUALITY_VALUE_TOKENS = [
    ['2160', 'hd2160'],
    ['1440', 'hd1440'],
    ['1080', 'hd1080'],
    ['720', 'hd720'],
    ['480', 'large'],
    ['360', 'medium'],
    ['240', 'small'],
    ['144', 'tiny'],
    ['auto', 'auto'],
  ];

  /**
   * Find the first matching token in text
   * @param {string} text - Text to search
   * @param {string[][]} tokens - [token, quality] pairs
   * @returns {string|null} Matched quality or null
   */
  const matchQualityToken = (text, tokens) => {
    for (const [token, quality] of tokens) {
      if (text.includes(token)) return quality;
    }
    return null;
  };

  const parseQualityFromLabelOrValue = (
    /** @type {string} */ label,
    /** @type {string} */ value
  ) => {
    const val = normalizeQuality(value);
    // If it's already a recognized YouTube quality identifier, use it
    if (
      [
        'highres',
        'hd2160',
        'hd1440',
        'hd1080',
        'hd720',
        'large',
        'medium',
        'small',
        'tiny',
        'auto',
      ].includes(val)
    ) {
      return val;
    }

    // Fallback: parse from label, then from the normalized value
    const lbl = String(label || '').toLowerCase();
    return (
      matchQualityToken(lbl, QUALITY_LABEL_TOKENS) ||
      matchQualityToken(val, QUALITY_VALUE_TOKENS) ||
      val
    );
  };

  const handleQualityMenuInteraction = (/** @type {Event} */ event) => {
    const target = /** @type {HTMLElement | null} */ (
      event.target instanceof HTMLElement ? event.target : null
    );
    const menuItem = target?.closest?.(
      '.ytp-quality-menu .ytp-menuitem, .ytp-panel-menu .ytp-menuitem'
    );
    if (!menuItem) return;

    const label = String(menuItem.textContent || '')
      .trim()
      .toLowerCase();
    const menuValue = String(
      menuItem.getAttribute('data-value') ||
        (menuItem instanceof HTMLElement ? menuItem.dataset?.value : '') ||
        ''
    ).trim();

    if (!(label || menuValue)) return;
    if (!(menuValue || /(\bauto\b|авто|\d{3,4}p|\bhd\b|\b4k\b|\b8k\b)/.test(label))) return;

    const parsedQuality = parseQualityFromLabelOrValue(label, menuValue);
    if (parsedQuality) {
      if (!(U?.loadFeatureEnabled?.('enableRememberManualQuality') ?? true)) {
        return;
      }
      storeQuality(parsedQuality);
      enhancedSetTimeout_(() => {
        scheduleApplyStoredQuality();
      }, 50);
    } else {
      // Fallback: wait and query player
      enhancedSetTimeout_(() => {
        if (!(U?.loadFeatureEnabled?.('enableRememberManualQuality') ?? true)) {
          return;
        }

        if (menuValue === 'auto' || /\bauto\b|авто/.test(label)) {
          storeQuality('auto');
          return;
        }

        const currentQuality = normalizeQuality(getPlayer()?.getPlaybackQuality?.());
        if (currentQuality) {
          storeQuality(currentQuality);
        }
        scheduleApplyStoredQuality();
      }, 150);
    }
  };

  const handleNavigation = () => {
    lastAppliedVideoId = '';
    scheduleApplyStoredQuality();
  };

  window.YouTubePlusCleanupManager?.registerListener?.(
    document,
    'click',
    handleQualityMenuInteraction,
    true,
    true
  );
  window.YouTubePlusCleanupManager?.registerListener?.(
    document,
    'loadedmetadata',
    event => {
      const target = /** @type {EventTarget | null} */ (event.target);
      if (target instanceof HTMLElement && target.tagName === 'VIDEO') {
        scheduleApplyStoredQuality();
      }
    },
    true,
    true
  );

  window.YouTubePlusCleanupManager?.registerListener?.(
    window,
    'youtube-plus-settings-updated',
    (/** @type {CustomEvent & { changedKeys?: string[] }} */ e) => {
      // A main-settings toggle of the feature must re-apply the remembered
      // quality, so it counts as a change here alongside the module namespace.
      const affectsQuality = window.YouTubePlusSettingsStore?.affectsModule?.(e, MODULE_NAME, [
        'enableRememberManualQuality',
      ]);
      if (affectsQuality === false) return;
      lastAppliedVideoId = '';
      scheduleApplyStoredQuality();
    },
    undefined,
    true
  );

  U?.onNavigate?.(handleNavigation, { phase: 'finish', scope: 'session' });
  onDomReady(scheduleApplyStoredQuality);
})();

// Styles
(function () {
  try {
    if (!isYouTubeHost_()) return;

    const SETTINGS_KEY = U?.SETTINGS_KEY || 'youtube_plus_settings';
    const STYLE_ELEMENT_ID = 'yp-features';
    const NON_CRITICAL_STYLE_ID = 'yp-features-noncritical';
    const STYLE_MANAGER_KEY = 'style-features';
    const NON_CRITICAL_STYLE_MANAGER_KEY = 'style-features-noncritical';
    // Hide/declutter toggles: their own bundle, independent of enableStyles.
    const DECLUTTER_STYLE_MANAGER_KEY = 'style-declutter';

    const DEFAULTS = {
      enableStyles: true,
      // legacy (kept for backward compat)
      hideSideGuide: false,
      styles: {
        themeVariant: 'vision',
        themeStyle: 'glass',
        thumbnailHover: true,
        immersiveSearch: true,
        hideVoiceSearch: true,
        hideTicketShelf: false,
        hideMerchShelf: false,
        hideShopButton: false,
        hideThanksButton: false,
        hidePlayerProducts: false,
        hideSideGuide: true,
        cleanSideGuide: false,
        fixFeedLayout: true,
        sideVideosColumnsEnabled: false,
        sideVideosColumns: 0,
        compactFeed: true,
        betterCaptions: true,
        playerBlur: true,
        theaterEnhancements: true,
        adaptiveAccent: false,
        hideShorts: false,
        hideShortsShelves: true,
        hideShortsInFeeds: true,
        hideShortsGuide: true,
        hideShortsChannelTab: true,
      },
    };

    const loadSettings = () => {
      /** @type {Record<string, unknown> | null} */
      let parsed = null;
      try {
        const store = /** @type {{ load?: () => unknown } | undefined} */ (
          window.YouTubePlusSettingsStore
        );
        if (store && typeof store.load === 'function') {
          parsed = /** @type {Record<string, unknown> | null} */ (store.load());
        } else {
          const raw = U.storage?.getItem(SETTINGS_KEY);
          if (raw) parsed = JSON.parse(raw);
        }
      } catch (e) {
        logSEnhanced(e);
        enhancedLogger?.warn?.('Enhanced', 'Styles settings parse error', e);
      }

      const merged = {
        ...DEFAULTS,
        ...(parsed && typeof parsed === 'object' ? parsed : null),
      };

      merged.styles = {
        ...DEFAULTS.styles,
        ...(merged.styles && typeof merged.styles === 'object' ? merged.styles : null),
      };

      // Backward compat: if legacy hideSideGuide is set, also enable the style flag.
      if (merged.hideSideGuide === true && merged.styles.hideSideGuide !== true) {
        merged.styles.hideSideGuide = true;
      }

      const styleCfg = /** @type {Record<string, unknown>} */ (merged.styles);
      // Backward compat: migrate old boolean sideVideosTwoColumns → sideVideosColumns number
      if (
        styleCfg.sideVideosTwoColumns === true &&
        (styleCfg.sideVideosColumns === undefined ||
          styleCfg.sideVideosColumns === null ||
          styleCfg.sideVideosColumns === '')
      ) {
        styleCfg.sideVideosColumns = 2;
      }
      if (styleCfg.sideVideosTwoColumns === true) {
        styleCfg.sideVideosColumnsEnabled = true;
      }
      const parsedSideCols = Number(styleCfg.sideVideosColumns);
      if (!Number.isFinite(parsedSideCols) || parsedSideCols < 0) {
        styleCfg.sideVideosColumns = 0;
      } else {
        styleCfg.sideVideosColumns = parsedSideCols;
      }
      styleCfg.sideVideosColumns = Math.min(2, Number(styleCfg.sideVideosColumns));
      if (typeof styleCfg.sideVideosColumnsEnabled !== 'boolean') {
        styleCfg.sideVideosColumnsEnabled = Number(styleCfg.sideVideosColumns) > 0;
      }

      return merged;
    };

    const CSS_BLOCKS = {
      get thumbnailHover() {
        return window.YouTubePlusDesignSystem?.getStyle?.('thumbnail-hover') || '';
      },
      get cardHover() {
        return window.YouTubePlusDesignSystem?.getStyle?.('card-hover') || '';
      },
      get skeleton() {
        return window.YouTubePlusDesignSystem?.getStyle?.('skeleton') || '';
      },
      get scrollbar() {
        return window.YouTubePlusDesignSystem?.getStyle?.('scrollbar') || '';
      },
      get immersiveSearch() {
        return window.YouTubePlusDesignSystem?.getStyle?.('immersive-search') || '';
      },
      get fixFeedLayout() {
        return window.YouTubePlusDesignSystem?.getStyle?.('feed-fix') || '';
      },
      // sideVideosColumns CSS is generated dynamically in buildNonCriticalCss
      get betterCaptions() {
        return window.YouTubePlusDesignSystem?.getStyle?.('captions') || '';
      },
      get playerBlur() {
        return window.YouTubePlusDesignSystem?.getStyle?.('player-blur') || '';
      },
      get theaterEnhancements() {
        return window.YouTubePlusDesignSystem?.getStyle?.('theater') || '';
      },
      get compactFeed() {
        return window.YouTubePlusDesignSystem?.getStyle?.('compact-feed') || '';
      },
      // CLS Prevention styles - always loaded to reserve space for dynamic elements
      get clsPrevention() {
        return window.YouTubePlusDesignSystem?.getStyle?.('cls') || '';
      },
    };

    const buildCriticalCss = (/** @type {Record<string, unknown>} */ settings) => {
      const z = /** @type {Record<string, unknown>} */ (settings?.styles || {});
      let css = CSS_BLOCKS.clsPrevention + CSS_BLOCKS.skeleton + CSS_BLOCKS.scrollbar; // Always included
      if (z.fixFeedLayout) css += CSS_BLOCKS.fixFeedLayout;
      // theaterEnhancements in critical so overlay CSS applies immediately on
      // DOMContentLoaded (waiting for a non-critical pass could delay it by ~5s
      // on theater mode switch).
      if (z.theaterEnhancements) css += CSS_BLOCKS.theaterEnhancements;
      return css.trim();
    };

    /**
     * Apply the side-videos column count and return the design-system grid
     * bundle ('' when the grid is off).
     * @param {Record<string, unknown>} z
     */
    const buildSideVideosGridCss_ = z => {
      const sideColsRaw = Number(z?.sideVideosColumns);
      const sideCols = Number.isFinite(sideColsRaw) ? Math.max(0, Math.min(2, sideColsRaw)) : 0;
      const root = document.documentElement;
      if (!root) return '';
      if (!z?.sideVideosColumnsEnabled || sideCols <= 0) {
        root.style.removeProperty('--yp-side-cols');
        return '';
      }
      root.style.setProperty('--yp-side-cols', String(sideCols));
      return window.YouTubePlusDesignSystem?.getStyle?.('side-grid') || '';
    };

    /** The Hide section: settings flag and its style bundle. */
    const DECLUTTER_STYLES = [
      ['hideSideGuide', 'hide-side-guide'],
      ['hideVoiceSearch', 'hide-voice-search'],
      ['hideTicketShelf', 'hide-ticket-shelf'],
      ['hideMerchShelf', 'hide-merch-shelf'],
      ['hideShopButton', 'hide-shop-button'],
      ['hideThanksButton', 'hide-thanks-button'],
      ['hidePlayerProducts', 'hide-player-products'],
    ];
    // Applied only while the sidebar group's own switch (styles.cleanSideGuide) is on.
    const GUIDE_STYLES = [
      ['cleanGuideYou', 'clean-guide-you'],
      ['cleanGuideChannels', 'clean-guide-channels'],
      ['cleanGuideTopics', 'clean-guide-topics'],
      ['cleanGuidePremium', 'clean-guide-premium'],
      ['cleanGuideMusic', 'clean-guide-music'],
      ['cleanGuideKids', 'clean-guide-kids'],
      ['cleanGuideLabs', 'clean-guide-labs'],
      ['cleanGuidePlayables', 'clean-guide-playables'],
      ['cleanGuideMemberships', 'clean-guide-memberships'],
      ['cleanGuideFooter', 'clean-guide-footer'],
    ];
    // A heading goes once every entry under it is hidden.
    const GUIDE_PRODUCTS = ['cleanGuidePremium', 'cleanGuideMusic', 'cleanGuideKids'];
    const GUIDE_MORE = [
      ...GUIDE_PRODUCTS,
      'cleanGuideTopics',
      'cleanGuideLabs',
      'cleanGuidePlayables',
      'cleanGuideMemberships',
    ];
    // Applied only while the Shorts group's own switch (styles.hideShorts) is on.
    const SHORTS_STYLES = [
      ['hideShortsShelves', 'hide-shorts-shelves'],
      ['hideShortsInFeeds', 'hide-shorts-feeds'],
      ['hideShortsGuide', 'hide-shorts-guide'],
      ['hideShortsChannelTab', 'hide-shorts-channel-tab'],
    ];

    /**
     * The Hide section removes parts of YouTube; it is not a visual style, so
     * it applies whether or not the Styles master toggle is on. Its own master
     * switch (enableHide) turns every part off; the sidebar and Shorts parts also
     * need the switch of their group.
     * @param {Record<string, unknown>} settings
     */
    const buildDeclutterCss = settings => {
      if (settings?.enableHide === false) return '';
      const z = /** @type {Record<string, unknown>} */ (settings?.styles || {});
      const ids = [
        ...DECLUTTER_STYLES,
        ...(z.cleanSideGuide ? GUIDE_STYLES : []),
        ...(z.hideShorts ? SHORTS_STYLES : []),
      ]
        .filter(([flag]) => z[flag])
        .map(([, id]) => id);
      if (z.cleanSideGuide) {
        ids.push('clean-side-guide');
        if (GUIDE_PRODUCTS.every(flag => z[flag])) ids.push('clean-guide-products');
        if (GUIDE_MORE.every(flag => z[flag])) ids.push('clean-guide-more');
      }
      return ids
        .map(id => window.YouTubePlusDesignSystem?.getStyle?.(id) || '')
        .join('')
        .trim();
    };

    /** @param {Record<string, unknown>} settings */
    const applyDeclutter = settings => {
      const SM = U?.StyleManager;
      const css = buildDeclutterCss(settings);
      if (css) SM?.add?.(DECLUTTER_STYLE_MANAGER_KEY, css);
      else SM?.remove?.(DECLUTTER_STYLE_MANAGER_KEY);
    };

    const buildNonCriticalCss = (/** @type {Record<string, unknown>} */ settings) => {
      const z = /** @type {Record<string, unknown>} */ (settings?.styles || {});
      let css = '';
      if (z.thumbnailHover) css += CSS_BLOCKS.cardHover + CSS_BLOCKS.thumbnailHover;
      if (z.immersiveSearch) css += CSS_BLOCKS.immersiveSearch;
      css += buildSideVideosGridCss_(z);
      if (z.betterCaptions) css += CSS_BLOCKS.betterCaptions;
      if (z.playerBlur) css += CSS_BLOCKS.playerBlur;
      if (z.compactFeed) css += CSS_BLOCKS.compactFeed;
      return css.trim();
    };

    const PREVIEW_BOX_SELECTOR =
      ':is(#video-preview-container,ytd-video-preview > div):has(#inline-preview-player)';
    // Room for the spring overshoot, so the zoom never adds a page scrollbar.
    const PREVIEW_EDGE_MARGIN = 12;
    const MINI_PAUSE_DELAY_MS = 350;
    const MINI_WAKE_DELAY_MS = 80;
    const MINI_RETRY_DELAY_MS = 220;
    const MINI_RETRY_ENTER_DELAY_MS = 40;
    const MINI_RESUME_DELAY_MS = 180;
    const MINI_THUMB_TARGET_SELECTOR =
      'yt-thumbnail-view-model,ytd-thumbnail,a.ytLockupViewModelContentImage,a#thumbnail';
    const MINI_PREVIEW_CARD_SELECTOR =
      'ytd-rich-item-renderer,ytd-video-renderer,ytd-grid-video-renderer,ytd-compact-video-renderer';
    const MINI_PLAYER_EXPLICIT_SELECTOR =
      'ytd-miniplayer[active],ytd-miniplayer[enabled],ytd-app:is([miniplayer-is-active],[miniplayer-is-active_]) ytd-miniplayer';
    const MINI_SHORTS_SHELF_SELECTOR =
      'ytd-rich-shelf-renderer[is-shorts],ytd-reel-shelf-renderer,ytm-shorts-lockup-view-model,ytm-shorts-lockup-view-model-v2,ytd-reel-item-renderer';
    const noop_ = () => undefined;
    /** @type {Array<symbol | null> | null} */
    let previewFitListeners = null;
    /** @type {HTMLElement | null} */
    let fittedPreviewBox = null;
    /** @type {HTMLElement | null} */
    let zoomedPreviewBox = null;
    /** @type {HTMLVideoElement | null} */
    let pausedMiniVideo = null;
    /** @type {{ pauseVideo?: () => void, playVideo?: () => void } | null} */
    let pausedMiniPlayer = null;
    /** @type {Element | null} */
    let miniHoverCard = null;
    /** @type {Element | null} */
    let miniHoverTarget = null;
    let miniHoverX = 0;
    let miniHoverY = 0;
    let miniHoverScreenX = 0;
    let miniHoverScreenY = 0;
    let lastMiniPointer = '';
    let wakingPreview = false;
    /** @type {ReturnType<typeof setTimeout> | number | null} */
    let miniPauseTimer = null;
    /** @type {ReturnType<typeof setTimeout> | number | null} */
    let miniWakeTimer = null;
    /** @type {ReturnType<typeof setTimeout> | number | null} */
    let miniRetryTimer = null;
    /** @type {ReturnType<typeof setTimeout> | number | null} */
    let miniResumeTimer = null;
    const PREVIEW_EASE_OUT = 'cubic-bezier(.16,1,.3,1)';
    const PREVIEW_ZOOMED_CLASS = 'yp-preview-zoomed';

    /** @type {{ card: Element, image: HTMLImageElement, row: Element | null } | null} */
    let litCard = null;
    /** @type {{ glow: HTMLImageElement, dim: HTMLElement, sweep: HTMLElement } | null} */
    let cardLayers = null;
    const getCardLayers_ = () => {
      if (cardLayers) return cardLayers;
      const glow = document.createElement('img');
      glow.className = 'yp-card-glow';
      glow.alt = '';
      const dim = document.createElement('div');
      dim.className = 'yp-card-dim';
      const sweep = document.createElement('div');
      sweep.className = 'yp-card-sweep';
      cardLayers = { glow, dim, sweep };
      return cardLayers;
    };

    /** Fade the shared dim out and take it off the page once nothing needs it. */
    const fadeDimOut_ = () => {
      const motion = window.YouTubePlusMotion;
      const { dim, glow } = getCardLayers_();
      motion.stop(dim);
      const fade = motion.play(dim, [{ opacity: 1 }, { opacity: 0 }], {
        duration: 450,
        hold: true,
      });
      const settled = () => {
        // A held frame outlives removal and would hide the layer on its next use.
        fade.cancel();
        if (litCard || zoomedPreviewBox) return;
        motion.stop(glow);
        glow.remove();
        dim.remove();
      };
      return fade.finished.then(settled, settled);
    };

    /**
     * Slow push-in over the shared dim. The state is a class, not `:hover`: YouTube
     * hides the preview with `display: none`, which leaves hover-based styles stale.
     * @param {HTMLElement} box
     * @param {number} zoom
     */
    const zoomPreviewIn_ = (box, zoom) => {
      const motion = window.YouTubePlusMotion;
      const { dim } = getCardLayers_();
      zoomedPreviewBox = box;
      box.classList.add(PREVIEW_ZOOMED_CLASS);
      motion.stop(box);
      motion.play(box, [{ scale: 1 }, { scale: zoom }], {
        delay: 500,
        duration: 1100,
        easing: PREVIEW_EASE_OUT,
        backwards: true,
      });
      // A card lit under the preview has already brought the dim in.
      if (dim.isConnected && !litCard) motion.stop(dim);
      else if (dim.isConnected) return;
      $('#page-manager')?.prepend(dim);
      motion.play(dim, [{ opacity: 0 }, { opacity: 1 }], {
        delay: 500,
        duration: 1100,
        easing: PREVIEW_EASE_OUT,
        backwards: true,
      });
    };

    const zoomPreviewOut_ = () => {
      if (!zoomedPreviewBox) return;
      const motion = window.YouTubePlusMotion;
      const box = zoomedPreviewBox;
      zoomedPreviewBox = null;
      const zoom = getComputedStyle(box).scale;
      box.classList.remove(PREVIEW_ZOOMED_CLASS);
      motion.stop(box);
      motion.play(box, [{ scale: zoom === 'none' ? 1 : zoom }, { scale: 1 }], {
        duration: 500,
        easing: PREVIEW_EASE_OUT,
      });
      if (!litCard) fadeDimOut_();
    };

    /**
     * Scale origin along one axis that keeps the enlarged box between min and
     * max: centered when it fits, shifted toward the edge it would cross.
     * @param {number} start
     * @param {number} size
     * @param {number} min
     * @param {number} max
     * @param {number} zoom
     */
    const fitPreviewOrigin_ = (start, size, min, max, zoom) => {
      const grow = zoom - 1;
      const lowest = size - (max - (start + size)) / grow;
      const highest = (start - min) / grow;
      return Math.max(0, Math.min(size, Math.max(lowest, Math.min(highest, size / 2))));
    };

    /** @param {Event} e */
    const fitPreviewZoom_ = e => {
      const box = e.target instanceof Element ? e.target.closest(PREVIEW_BOX_SELECTOR) : null;
      if (box !== zoomedPreviewBox) zoomPreviewOut_();
      if (!(box instanceof HTMLElement && box.offsetParent) || box === zoomedPreviewBox) return;
      const zoom = Number.parseFloat(getComputedStyle(box).getPropertyValue('--yp-preview-zoom'));
      if (!(zoom > 1)) return;
      // offset* ignore the box's own `scale`, so a running zoom cannot skew this.
      const parent = box.offsetParent.getBoundingClientRect();
      const root = document.documentElement;
      const masthead = $('#masthead-container')?.getBoundingClientRect().bottom ?? 0;
      const x = fitPreviewOrigin_(
        parent.left + box.offsetLeft,
        box.offsetWidth,
        PREVIEW_EDGE_MARGIN,
        root.clientWidth - PREVIEW_EDGE_MARGIN,
        zoom
      );
      const y = fitPreviewOrigin_(
        parent.top + box.offsetTop,
        box.offsetHeight,
        masthead + PREVIEW_EDGE_MARGIN,
        root.clientHeight - PREVIEW_EDGE_MARGIN,
        zoom
      );
      box.style.transformOrigin = `${x}px ${y}px`;
      fittedPreviewBox = box;
      zoomPreviewIn_(box, zoom);
    };

    /**
     * @param {() => void} fn
     * @param {number} ms
     * @returns {ReturnType<typeof setTimeout> | number}
     */
    const scheduleMiniTimer_ = (fn, ms) => {
      const cleanup = window.YouTubePlusCleanupManager;
      if (typeof cleanup?.timeout === 'function') {
        return cleanup.timeout(fn, ms, { scope: 'session' });
      }
      const id = enhancedSetTimeout_(() => {
        cleanup?.unregisterTimeout?.(id);
        fn();
      }, ms);
      cleanup?.registerTimeout?.(id, { scope: 'session' });
      return id;
    };

    /** @param {ReturnType<typeof setTimeout> | number | null} id */
    const clearMiniTimer_ = id => {
      if (id === null) return;
      const cleanup = window.YouTubePlusCleanupManager;
      if (typeof cleanup?.clearTimeout === 'function') {
        cleanup.clearTimeout(id);
        return;
      }
      cleanup?.unregisterTimeout?.(id);
      clearTimeout(/** @type {ReturnType<typeof setTimeout>} */ (id));
    };

    const clearAllMiniTimers_ = () => {
      clearMiniTimer_(miniPauseTimer);
      miniPauseTimer = null;
      clearMiniTimer_(miniWakeTimer);
      miniWakeTimer = null;
      clearMiniTimer_(miniRetryTimer);
      miniRetryTimer = null;
      clearMiniTimer_(miniResumeTimer);
      miniResumeTimer = null;
    };

    const isMiniRouteBlocked_ = () => {
      const path = window.location.pathname;
      return (
        path.startsWith('/watch') || path.startsWith('/shorts') || Boolean(U?.isLiveWatchRoute?.())
      );
    };

    /**
     * @param {Element} mini
     * @param {Element | null} explicitMini
     * @returns {HTMLVideoElement | null}
     */
    const findMiniplayerVideo_ = (mini, explicitMini) => {
      const direct = mini.querySelector('video');
      if (direct instanceof HTMLVideoElement && direct.isConnected) return direct;
      if (!explicitMini) return null;
      for (const candidate of document.querySelectorAll('#movie_player video')) {
        if (
          candidate instanceof HTMLVideoElement &&
          candidate.isConnected &&
          !candidate.closest('ytd-video-preview,#video-preview,ytd-watch-flexy:not([hidden])')
        ) {
          return candidate;
        }
      }
      return null;
    };

    /**
     * Find a playing/active miniplayer `<video>` and its optional YouTube player API.
     * @returns {{ mini: Element, video: HTMLVideoElement, player: { pauseVideo?: () => void, playVideo?: () => void } | null } | null}
     */
    const getActiveMiniplayer_ = () => {
      if (isMiniRouteBlocked_()) return null;
      const explicitMini = document.querySelector(MINI_PLAYER_EXPLICIT_SELECTOR);
      const mini = explicitMini || document.querySelector('ytd-miniplayer:not([hidden])');
      if (!mini || mini.hasAttribute('hidden')) return null;
      const style = getComputedStyle(mini);
      if (style.display === 'none' || style.visibility === 'hidden') return null;

      const video = findMiniplayerVideo_(mini, explicitMini);
      if (!video) return null;
      if (!explicitMini && (video.paused || video.ended) && video !== pausedMiniVideo) return null;

      const playerEl =
        video.closest('#movie_player,.html5-video-player') ||
        mini.querySelector('#movie_player,.html5-video-player');
      const player =
        playerEl && typeof playerEl === 'object'
          ? /** @type {{ pauseVideo?: () => void, playVideo?: () => void }} */ (playerEl)
          : null;
      return { mini, video, player };
    };

    /** @param {Element} el @returns {Element | null} */
    const isMiniPreviewCard_ = el => {
      const card = el.closest(MINI_PREVIEW_CARD_SELECTOR) || el.closest('yt-lockup-view-model');
      if (
        !card ||
        card.closest(MINI_SHORTS_SHELF_SELECTOR) ||
        card.closest('ytd-miniplayer') ||
        card.querySelector('a[href^="/shorts/"]')
      ) {
        return null;
      }
      return card;
    };

    const isInlinePreviewVisible_ = () => {
      const preview = document.querySelector('#inline-preview-player');
      return preview instanceof HTMLElement && preview.offsetParent !== null;
    };

    /**
     * Build the element chain from the deepest thumbnail target up to `card` so
     * non-bubbling enter/leave events reach both inner Wiz tags and card hosts.
     * @param {Element} card
     * @param {Element | null} fallbackTarget
     * @returns {{ leaf: Element, chain: Element[] } | null}
     */
    const getWakeChain_ = (card, fallbackTarget) => {
      const anchor = card.querySelector('a.ytLockupViewModelContentImage,a#thumbnail');
      const innerThumb =
        anchor?.querySelector('yt-thumbnail-view-model,ytd-thumbnail') ||
        card.querySelector('yt-thumbnail-view-model,ytd-thumbnail');
      const leaf =
        (innerThumb && anchor?.contains(innerThumb) ? innerThumb : anchor) ||
        (fallbackTarget?.isConnected && card.contains(fallbackTarget) ? fallbackTarget : null) ||
        innerThumb ||
        card.querySelector(MINI_THUMB_TARGET_SELECTOR) ||
        card;
      if (!(leaf instanceof Element && leaf.isConnected)) return null;
      /** @type {Element[]} */
      const chain = [];
      /** @type {Element | null} */
      let node = leaf;
      while (node) {
        chain.push(node);
        if (node === card) break;
        node = node.parentElement;
      }
      return { leaf, chain };
    };

    /**
     * @param {string} type
     * @param {boolean} bubbles
     * @param {boolean} isPointer
     */
    const makeHoverEvent_ = (type, bubbles, isPointer) => {
      const init = {
        bubbles,
        cancelable: false,
        clientX: miniHoverX,
        clientY: miniHoverY,
        screenX: miniHoverScreenX,
        screenY: miniHoverScreenY,
        relatedTarget: document.body,
        view: window,
      };
      if (isPointer && typeof PointerEvent === 'function') {
        return new PointerEvent(type, { ...init, pointerType: 'mouse', isPrimary: true });
      }
      return new MouseEvent(type, init);
    };

    /**
     * Dispatch a leave or enter hover phase across the card hierarchy without recursion.
     * @param {Element} card
     * @param {Element | null} fallbackTarget
     * @param {'leave' | 'enter'} phase
     */
    const dispatchCardHoverPhase_ = (card, fallbackTarget, phase) => {
      const targetInfo = getWakeChain_(card, fallbackTarget);
      if (!targetInfo) return;
      const { leaf, chain } = targetInfo;
      wakingPreview = true;
      try {
        if (phase === 'leave') {
          leaf.dispatchEvent(makeHoverEvent_('pointerout', true, true));
          leaf.dispatchEvent(makeHoverEvent_('mouseout', true, false));
          for (const el of chain) {
            el.dispatchEvent(makeHoverEvent_('pointerleave', false, true));
            el.dispatchEvent(makeHoverEvent_('mouseleave', false, false));
          }
          return;
        }
        leaf.dispatchEvent(makeHoverEvent_('pointerover', true, true));
        leaf.dispatchEvent(makeHoverEvent_('mouseover', true, false));
        for (const el of chain) {
          el.dispatchEvent(makeHoverEvent_('pointerenter', false, true));
          el.dispatchEvent(makeHoverEvent_('mouseenter', false, false));
        }
        leaf.dispatchEvent(makeHoverEvent_('pointermove', true, true));
        leaf.dispatchEvent(makeHoverEvent_('mousemove', true, false));
      } finally {
        wakingPreview = false;
      }
    };

    const resumeMiniplayer_ = () => {
      const video = pausedMiniVideo;
      const player = pausedMiniPlayer;
      const active = video ? getActiveMiniplayer_() : null;
      pausedMiniVideo = null;
      pausedMiniPlayer = null;
      if (!(video?.isConnected && video.paused) || video.ended) return;
      if (active?.video !== video) return;
      if (typeof player?.playVideo === 'function') player.playVideo();
      if (!video.paused) return;
      const playResult = video.play();
      if (playResult && typeof playResult.catch === 'function') playResult.catch(noop_);
    };

    /** @param {boolean} shouldResume */
    const cancelMiniPause_ = shouldResume => {
      clearAllMiniTimers_();
      miniHoverCard = null;
      miniHoverTarget = null;
      if (shouldResume) resumeMiniplayer_();
      else {
        pausedMiniVideo = null;
        pausedMiniPlayer = null;
      }
    };

    const scheduleMiniResume_ = () => {
      clearMiniTimer_(miniPauseTimer);
      miniPauseTimer = null;
      clearMiniTimer_(miniWakeTimer);
      miniWakeTimer = null;
      clearMiniTimer_(miniRetryTimer);
      miniRetryTimer = null;
      miniHoverCard = null;
      miniHoverTarget = null;
      if (!pausedMiniVideo || miniResumeTimer !== null) return;
      miniResumeTimer = scheduleMiniTimer_(() => {
        miniResumeTimer = null;
        resumeMiniplayer_();
      }, MINI_RESUME_DELAY_MS);
    };

    const scheduleMiniRetry_ = () => {
      clearMiniTimer_(miniRetryTimer);
      miniRetryTimer = scheduleMiniTimer_(() => {
        miniRetryTimer = null;
        if (!(pausedMiniVideo && miniHoverCard?.isConnected) || isInlinePreviewVisible_()) return;
        dispatchCardHoverPhase_(miniHoverCard, miniHoverTarget, 'leave');
        clearMiniTimer_(miniWakeTimer);
        miniWakeTimer = scheduleMiniTimer_(() => {
          miniWakeTimer = null;
          if (pausedMiniVideo && miniHoverCard?.isConnected && !isInlinePreviewVisible_()) {
            dispatchCardHoverPhase_(miniHoverCard, miniHoverTarget, 'enter');
          }
        }, MINI_RETRY_ENTER_DELAY_MS);
      }, MINI_RETRY_DELAY_MS);
    };

    const triggerMiniPause_ = () => {
      miniPauseTimer = null;
      if (!miniHoverCard?.isConnected) return;
      const active = getActiveMiniplayer_();
      if (!active || active.video.paused || active.video.ended) return;
      pausedMiniVideo = active.video;
      pausedMiniPlayer = active.player;
      if (typeof active.player?.pauseVideo === 'function') active.player.pauseVideo();
      if (!active.video.paused) active.video.pause();
      dispatchCardHoverPhase_(miniHoverCard, miniHoverTarget, 'leave');
      clearMiniTimer_(miniWakeTimer);
      miniWakeTimer = scheduleMiniTimer_(() => {
        miniWakeTimer = null;
        if (pausedMiniVideo && miniHoverCard?.isConnected) {
          dispatchCardHoverPhase_(miniHoverCard, miniHoverTarget, 'enter');
          scheduleMiniRetry_();
        }
      }, MINI_WAKE_DELAY_MS);
    };

    /** @param {Event} e */
    const handleMiniPreviewOver_ = e => {
      const pointer = /** @type {PointerEvent} */ (e);
      if (pointer.pointerType === 'touch') return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('ytd-video-preview,#video-preview')) {
        clearMiniTimer_(miniResumeTimer);
        miniResumeTimer = null;
        return;
      }
      const pos = `${pointer.screenX},${pointer.screenY}`;
      const card = isMiniPreviewCard_(target);
      if (!card) {
        lastMiniPointer = pos;
        scheduleMiniResume_();
        return;
      }
      if (pos === lastMiniPointer && card !== miniHoverCard) return;
      lastMiniPointer = pos;
      miniHoverX = pointer.clientX;
      miniHoverY = pointer.clientY;
      miniHoverScreenX = pointer.screenX;
      miniHoverScreenY = pointer.screenY;
      miniHoverTarget = target;
      clearMiniTimer_(miniResumeTimer);
      miniResumeTimer = null;
      if (card === miniHoverCard && (pausedMiniVideo || miniPauseTimer !== null)) return;
      miniHoverCard = card;
      clearMiniTimer_(miniPauseTimer);
      miniPauseTimer = null;
      clearMiniTimer_(miniWakeTimer);
      miniWakeTimer = null;
      clearMiniTimer_(miniRetryTimer);
      miniRetryTimer = null;
      if (pausedMiniVideo) return;
      const active = getActiveMiniplayer_();
      if (!active || active.video.paused || active.video.ended) return;
      miniPauseTimer = scheduleMiniTimer_(triggerMiniPause_, MINI_PAUSE_DELAY_MS);
    };

    /** @param {Event} e */
    const onPreviewPointerOver_ = e => {
      if (wakingPreview) return;
      fitPreviewZoom_(e);
      handleMiniPreviewOver_(e);
    };

    const onPreviewPointerLeave_ = () => {
      scheduleMiniResume_();
    };

    /** @param {Event} e */
    const onPreviewClick_ = e => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('ytd-video-preview,#video-preview') || isMiniPreviewCard_(target)) {
        cancelMiniPause_(false);
      }
    };

    /** @param {boolean} enabled */
    const syncPreviewFit_ = enabled => {
      const cleanup = window.YouTubePlusCleanupManager;
      if (enabled) {
        previewFitListeners ??= [
          cleanup?.registerListener?.(
            document,
            'pointerover',
            onPreviewPointerOver_,
            { passive: true },
            'session'
          ) ?? null,
          cleanup?.registerListener?.(
            document.documentElement,
            'pointerleave',
            onPreviewPointerLeave_,
            { passive: true },
            'session'
          ) ?? null,
          cleanup?.registerListener?.(
            document,
            'click',
            onPreviewClick_,
            { capture: true, passive: true },
            'session'
          ) ?? null,
        ];
        return;
      }
      for (const key of previewFitListeners || []) {
        if (key) cleanup?.unregisterListener?.(key);
      }
      previewFitListeners = null;
      cancelMiniPause_(true);
      zoomPreviewOut_();
      fittedPreviewBox?.style.removeProperty('transform-origin');
      fittedPreviewBox = null;
    };

    const CARD_HOVER_SELECTOR = 'ytd-rich-item-renderer,ytd-video-renderer,ytd-grid-video-renderer';
    const CARD_IMAGE_SELECTOR = 'yt-thumbnail-view-model img,ytd-thumbnail img';
    const CARD_EASE_OUT = PREVIEW_EASE_OUT;
    const CARD_EASE_FILM = 'cubic-bezier(.65,0,.35,1)';
    /** @type {Array<symbol | null> | null} */
    let cardHoverListeners = null;
    let lastCardPointer = '';

    const releaseCard_ = () => {
      if (!(litCard && cardLayers)) return;
      const { card, image, row } = litCard;
      const { glow, sweep } = cardLayers;
      const motion = window.YouTubePlusMotion;
      litCard = null;
      card.classList.remove('yp-card-lit');
      row?.classList.remove('yp-card-lit-row');
      sweep.remove();
      const zoom = getComputedStyle(image).scale;
      motion.stop(image);
      motion.play(image, [{ scale: zoom === 'none' ? 1 : zoom }, { scale: 1 }], { duration: 900 });
      motion.stop(glow);
      motion.play(glow, [{ opacity: 0.85 }, { opacity: 0, scale: 0.92 }], {
        duration: 450,
        hold: true,
      });
      if (!zoomedPreviewBox) fadeDimOut_();
    };

    /**
     * @param {Element} card
     * @param {HTMLImageElement} image
     */
    const lightCard_ = (card, image) => {
      const { glow, dim, sweep } = getCardLayers_();
      const motion = window.YouTubePlusMotion;
      const thumb = image.closest('yt-thumbnail-view-model,ytd-thumbnail') || image.parentElement;
      if (!thumb) return;
      // A shelf row is transformed: the dim could not sit between its cards.
      const row = card.closest('ytd-rich-shelf-renderer') ? card.parentElement : null;
      litCard = { card, image, row };
      const cardBox = card.getBoundingClientRect();
      const thumbBox = thumb.getBoundingClientRect();
      glow.src = image.currentSrc;
      glow.style.left = `${thumbBox.left - cardBox.left}px`;
      glow.style.top = `${thumbBox.top - cardBox.top}px`;
      glow.style.width = `${thumbBox.width}px`;
      glow.style.height = `${thumbBox.height}px`;
      card.classList.add('yp-card-lit');
      card.prepend(glow);
      motion.stop(glow);
      motion.stop(dim);
      motion.play(glow, [{ opacity: 0, scale: 0.92 }, { opacity: 0.85 }], {
        duration: 700,
        easing: CARD_EASE_OUT,
      });
      row?.classList.add('yp-card-lit-row');
      (card.closest('ytd-browse,ytd-search') || card.parentElement)?.prepend(dim);
      motion.play(dim, [{ opacity: 0 }, { opacity: 1 }], {
        duration: 900,
        delay: 260,
        easing: CARD_EASE_OUT,
        backwards: true,
      });
      motion.stop(image);
      motion.play(image, [{ scale: 1 }, { scale: 1.075 }], {
        duration: 7000,
        easing: 'cubic-bezier(.2,.5,.3,1)',
        hold: true,
      });
      if (!motion.live()) return;
      thumb.append(sweep);
      motion.play(sweep, [{ translate: '-110% 0' }, { translate: '110% 0' }], {
        duration: 1200,
        delay: 120,
        easing: CARD_EASE_FILM,
      });
    };

    /** @param {Event} e */
    const onCardPointerOver_ = e => {
      if (wakingPreview) return;
      if (/** @type {PointerEvent} */ (e).pointerType === 'touch') return;
      const target = e.target;
      // YouTube's inline preview opens over the card: the pointer is still on it.
      if (!(target instanceof Element) || target.closest('ytd-video-preview,#video-preview'))
        return;
      // Scrolling under a resting pointer also fires this; no card lights up then.
      const pointer = /** @type {PointerEvent} */ (e);
      const position = `${pointer.screenX},${pointer.screenY}`;
      const hovered = target.closest(CARD_HOVER_SELECTOR);
      if (position === lastCardPointer) {
        // YouTube also re-fires it over the same card when its preview loads.
        if (hovered !== litCard?.card) releaseCard_();
        return;
      }
      lastCardPointer = position;
      // Other cards get YouTube's inline preview, which has a zoom of its own.
      const card = hovered?.closest('ytd-rich-shelf-renderer') ? hovered : null;
      if (card === (litCard?.card ?? null)) return;
      releaseCard_();
      const image = card?.querySelector(CARD_IMAGE_SELECTOR);
      if (card && image instanceof HTMLImageElement && image.currentSrc) lightCard_(card, image);
    };

    /** @param {boolean} enabled */
    const syncCardHover_ = enabled => {
      const cleanup = window.YouTubePlusCleanupManager;
      releaseCard_();
      if (enabled) {
        cardHoverListeners ??= [
          cleanup?.registerListener?.(
            document,
            'pointerover',
            onCardPointerOver_,
            { passive: true },
            'session'
          ) ?? null,
          cleanup?.registerListener?.(
            document.documentElement,
            'pointerleave',
            releaseCard_,
            { passive: true },
            'session'
          ) ?? null,
        ];
        return;
      }
      for (const key of cardHoverListeners || []) {
        if (key) cleanup?.unregisterListener?.(key);
      }
      cardHoverListeners = null;
      if (cardLayers) {
        cardLayers.glow.remove();
        cardLayers.dim.remove();
        cardLayers.sweep.remove();
      }
      cardLayers = null;
    };

    const CHAT_SCROLLBAR_ID = 'yp-chat-scrollbar';
    /**
     * The chat is its own document: our stylesheets do not reach it.
     * @param {Element | null} frame
     */
    const styleChatScrollbar_ = frame => {
      if (!(frame instanceof HTMLIFrameElement)) return;
      const chat = frame.contentDocument;
      if (!chat?.head || chat.getElementById(CHAT_SCROLLBAR_ID)) return;
      const style = chat.createElement('style');
      style.id = CHAT_SCROLLBAR_ID;
      style.textContent = CSS_BLOCKS.scrollbar;
      chat.head.append(style);
    };
    /** @param {Event} e */
    const onFrameLoad_ = e => {
      const frame = e.target;
      if (frame instanceof Element && frame.id === 'chatframe') styleChatScrollbar_(frame);
    };

    /** @type {Array<symbol | null> | null} */
    let searchListeners = null;
    /** @type {HTMLElement | null} */
    let searchDim = null;
    let searchOpen = false;
    /** The box is still open and the page it asked for is on its way. */
    let searchSubmitted = false;
    /** @type {(() => void) | null | undefined} */
    let stopSearchNavigation = null;
    let searchOpenTop = 0;

    /**
     * Slide the search box from where it was to where the new state puts it.
     * @param {Element} box
     * @param {number} fromY
     */
    const slideSearchbox_ = (box, fromY) => {
      const offset = fromY - box.getBoundingClientRect().top;
      if (Math.abs(offset) < 1) return;
      const motion = window.YouTubePlusMotion;
      motion.stop(box);
      motion.play(box, [{ translate: `0 ${offset}px` }, { translate: '0 0' }], {
        duration: 600,
        easing: PREVIEW_EASE_OUT,
      });
    };

    /**
     * @param {Element} box
     * @param {boolean} open
     */
    const fadeSearchDim_ = (box, open) => {
      const motion = window.YouTubePlusMotion;
      searchDim ??= document.createElement('div');
      const dim = searchDim;
      dim.className = 'yp-search-dim';
      motion.stop(dim);
      if (open) {
        box.closest('#center')?.prepend(dim);
        motion.play(dim, [{ opacity: 0 }, { opacity: 1 }], {
          duration: 600,
          easing: PREVIEW_EASE_OUT,
        });
        return;
      }
      const fade = motion.play(dim, [{ opacity: 1 }, { opacity: 0 }], {
        duration: 400,
        easing: PREVIEW_EASE_OUT,
        hold: true,
      });
      const settled = () => {
        // A held frame outlives removal and would hide the layer on its next use.
        fade.cancel();
        if (!searchOpen) dim.remove();
      };
      fade.finished.then(settled, settled);
    };

    /**
     * The focus event has already moved the box by the time this runs. Closed, the
     * box sits centred in the masthead; open, its position is noted for the way back.
     * @param {Event} e
     */
    const onSearchFocusChange_ = e => {
      const box = e.target instanceof Element ? e.target.closest('yt-searchbox') : null;
      if (!box) return;
      // The event decides: YouTube may set its focus class only after this frame.
      const related = /** @type {FocusEvent} */ (e).relatedTarget;
      const open = e.type === 'focusin' || (related instanceof Node && box.contains(related));
      // After a search YouTube focuses the field again and keeps it focused until
      // the results arrive; the box would hang over the page for all that time.
      if (searchSubmitted && e.type === 'focusin' && !related) {
        searchSubmitted = false;
        /** @type {HTMLElement} */ (e.target).blur();
        return;
      }
      window.YouTubePlusCleanupManager?.requestFrame?.(
        () => {
          if (open === searchOpen || !searchListeners) return;
          searchOpen = open;
          fadeSearchDim_(box, open);
          const boxRect = box.getBoundingClientRect();
          const bar = $('#masthead-container')?.getBoundingClientRect();
          const closedTop = bar ? bar.top + (bar.height - boxRect.height) / 2 : boxRect.top;
          slideSearchbox_(box, open ? closedTop : searchOpenTop);
          if (open) searchOpenTop = boxRect.top;
        },
        { scope: 'session' }
      );
    };

    /** @param {YouTubePlusNavigateDetail} detail */
    const noteSearchSubmit_ = ({ phase }) => {
      searchSubmitted = searchOpen && phase === 'start';
    };

    /** @param {boolean} enabled */
    const syncImmersiveSearch_ = enabled => {
      const cleanup = window.YouTubePlusCleanupManager;
      if (enabled) {
        searchListeners ??= /** @type {Array<[string, (e: Event) => void]>} */ ([
          ['focusin', onSearchFocusChange_],
          ['focusout', onSearchFocusChange_],
        ]).map(
          ([type, handler]) =>
            cleanup?.registerListener?.(
              document,
              type,
              handler,
              { passive: true, capture: true },
              'session'
            ) ?? null
        );
        stopSearchNavigation ??= U?.onNavigate?.(noteSearchSubmit_, {
          phase: 'all',
          scope: 'session',
        });
        return;
      }
      stopSearchNavigation?.();
      stopSearchNavigation = null;
      for (const key of searchListeners || []) {
        if (key) cleanup?.unregisterListener?.(key);
      }
      searchListeners = null;
      searchOpen = false;
      searchSubmitted = false;
      searchDim?.remove();
      searchDim = null;
    };

    const removeStyles = () => {
      if (U?.StyleManager?.remove) {
        U.StyleManager.remove(STYLE_MANAGER_KEY);
        U.StyleManager.remove(NON_CRITICAL_STYLE_MANAGER_KEY);
      }

      byId(STYLE_ELEMENT_ID)?.remove();
      byId(NON_CRITICAL_STYLE_ID)?.remove();
      document.documentElement?.style.removeProperty('--yp-side-cols');
    };

    const applyNonCriticalStyles = (/** @type {string} */ css) => {
      const SM = U?.StyleManager;
      if (SM && typeof SM.add === 'function') {
        SM.add(NON_CRITICAL_STYLE_MANAGER_KEY, css || '');
        const legacy = byId(NON_CRITICAL_STYLE_ID);
        if (legacy) legacy.remove();
      }
    };

    /** Every caller applies the non-critical bundle in the same turn; there is
     * no deferred pass to cancel. */
    const applyStyles = (/** @type {Record<string, unknown>} */ settings) => {
      applyDeclutter(settings);
      const enabled = settings?.enableStyles !== false;
      const styleFlags = /** @type {Record<string, unknown>} */ (settings?.styles || {});
      const previewHover = enabled && Boolean(styleFlags.thumbnailHover);
      syncPreviewFit_(previewHover);
      syncCardHover_(previewHover);
      syncImmersiveSearch_(enabled && Boolean(styleFlags.immersiveSearch));
      if (!enabled) {
        removeStyles();
        return;
      }

      const criticalCss = buildCriticalCss(settings);
      const nonCriticalCss = buildNonCriticalCss(settings);
      if (!(criticalCss || nonCriticalCss)) {
        removeStyles();
        return;
      }

      if (U?.StyleManager?.add) {
        U.StyleManager.add(STYLE_MANAGER_KEY, criticalCss || '');
        byId(STYLE_ELEMENT_ID)?.remove();
        applyNonCriticalStyles(nonCriticalCss);
      }
    };

    const applyFromStorage = () => applyStyles(loadSettings());

    // Initial apply
    applyFromStorage();
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'load',
      onFrameLoad_,
      { capture: true, passive: true },
      'session'
    );
    styleChatScrollbar_(document.getElementById('chatframe'));

    // Live updates
    // Dynamic will-change for yt-searchbox: only active during focus to avoid constant GPU layers
    const _applySearchboxWillChange = () => {
      const sb = $('yt-searchbox');
      if (sb instanceof HTMLElement) sb.style.willChange = 'transform';
    };
    const _clearSearchboxWillChange = () => {
      const sb = $('yt-searchbox');
      if (sb instanceof HTMLElement) sb.style.willChange = '';
    };
    /** @param {Event} e */
    const _focusinHandler = e => {
      if (e.target instanceof Element && e.target.closest('yt-searchbox')) {
        _applySearchboxWillChange();
      }
    };
    /** @param {Event} e */
    const _focusoutHandler = e => {
      if (e.target instanceof Element && e.target.closest('yt-searchbox')) {
        _clearSearchboxWillChange();
      }
    };
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'focusin',
      _focusinHandler,
      { passive: true, capture: true },
      true
    );
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'focusout',
      _focusoutHandler,
      { passive: true, capture: true },
      true
    );

    window.YouTubePlusCleanupManager?.registerListener?.(
      window,
      'youtube-plus-settings-updated',
      (/** @type {CustomEvent<{ [key: string]: unknown }> | Event} */ e) => {
        const detail = 'detail' in e ? e.detail : null;
        applyStyles(detail || loadSettings());
      },
      undefined,
      true
    );

    // YouTube SPA re-mounts layout containers on navigation; re-apply from
    // storage to keep the global interface styles (e.g. hover preview, compact feed)
    // active on all pages, not only the initial route.
    U?.onNavigate?.(
      () => {
        cancelMiniPause_(false);
        applyFromStorage();
      },
      { phase: 'finish', scope: 'session' }
    );
  } catch (err) {
    logSEnhanced(err);
    enhancedLogger?.error?.('Enhanced', 'youtube-styles injection failed', err);
  }
})();

// Theater overlay runtime fixes
// 1) Auto-expand live chat in theater overlay (avoid "Show chat" placeholder)
// 2) Preload comments content so the floating comments panel is not empty
// 3) Switch the floating panel between the tabs, the playlist, YouTube's own
//    panels (transcript, chapters) and the chat
(function () {
  if (!isYouTubeHost_()) return;

  const SETTINGS_KEY = U?.SETTINGS_KEY || 'youtube_plus_settings';

  const readSettings = () => {
    try {
      const store = /** @type {{ load?: () => unknown } | undefined} */ (
        window.YouTubePlusSettingsStore
      );
      if (store && typeof store.load === 'function') {
        return store.load();
      }
      const raw = U.storage?.getItem(SETTINGS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_e) {
      logSEnhanced(_e);
      return null;
    }
  };

  const isTheaterEnhancementEnabled = () => {
    const settings = readSettings();
    if (!settings) return true;
    if (settings.enableStyles === false) return false;
    if (settings.styles && settings.styles.theaterEnhancements === false) return false;
    return true;
  };

  const SWITCH_ID = 'yp-theater-switch';
  const PANEL_ATTR = 'data-yp-theater-panel';
  /** What stays in view after YouTube opened it, until the pointer has left it. */
  const PINNED_ATTR = 'data-yp-theater-pinned';
  const SINGLE_ATTR = 'data-yp-theater-single';
  const KEY_FOCUS_ATTR = 'data-yp-key-focus';
  /** YouTube opens this one by itself, for the length of an ad. */
  const OPEN_AD_PANEL =
    '#panels > [target-id="engagement-panel-ads"][visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]';
  const TABS = '#material-tabs';
  /** Every panel and its tab in the tabview bar. */
  const PANEL_TABS = {
    info: '#tab-info',
    comments: '#tab-comments',
    videos: '#tab-videos',
    playlist: 'side:playlist',
    panel: 'side:panel',
    chat: 'side:chat',
  };
  /** @typedef {keyof typeof PANEL_TABS} Panel */
  const PANELS = /** @type {Panel[]} */ (Object.keys(PANEL_TABS));

  /** @param {Panel} panel */
  const tabOf_ = panel =>
    document.querySelector(`${TABS} a[tyt-tab-content="${PANEL_TABS[panel]}"]`);

  /**
   * The panels this page can show: chosen in the settings and present. Tabview
   * hides the tab of what a page does not have.
   * @returns {Panel[]}
   */
  const offeredPanels_ = () => {
    const chosen = window.YouTubePlusSettingsStore?.get?.('theaterPanels', null);
    const shown = (/** @type {Panel} */ panel) =>
      tabOf_(panel)?.classList.contains('tab-btn-hidden') === false;
    /** @type {Partial<Record<Panel, boolean>>} */
    const present = {
      comments: !tabOf_('comments')?.classList.contains('tab-btn-hidden'),
      playlist: shown('playlist'),
      panel: shown('panel') && !document.querySelector(OPEN_AD_PANEL),
      chat: Boolean(document.querySelector('ytd-live-chat-frame#chat')),
    };
    return PANELS.filter(panel => chosen?.[panel] !== false && present[panel] !== false);
  };

  /**
   * Videos with a chat and videos of a playlist remember their own choice, so
   * picking a panel there does not change ordinary videos.
   * @param {Panel[]} offered
   * @returns {{ key: string, fallback: Panel }}
   */
  const choiceOf_ = offered => {
    if (offered.includes('chat')) return { key: 'theaterLivePanel', fallback: 'chat' };
    if (offered.includes('playlist')) return { key: 'theaterListPanel', fallback: 'playlist' };
    return { key: 'theaterPanel', fallback: 'comments' };
  };

  /** A panel of YouTube's names itself on its tab. @param {Panel} panel */
  const labelOf_ = panel =>
    (panel === 'panel' && tabOf_(panel)?.querySelector('span')?.textContent) ||
    (U?.t?.(panel === 'panel' ? 'transcriptAndChapters' : panel) ?? '');

  /** YouTube's panel is shown instead of the remembered choice, never saved. */
  let visitingPanel = false;
  let panelWasOpen = false;

  /**
   * Follow a panel that YouTube opens or closes itself.
   * @param {Element} flexy
   */
  const followPanel_ = flexy => {
    const open = flexy.hasAttribute('tyt-egm-panel_') && !flexy.querySelector(OPEN_AD_PANEL);
    if (open === panelWasOpen) return;
    panelWasOpen = open;
    visitingPanel = open;
    flexy.toggleAttribute(PINNED_ATTR, open && flexy.hasAttribute('theater'));
  };

  /**
   * Show the chosen panel on the page and on the switch. The tabview tabs stay
   * untouched: selecting one of them in theater mode leaves theater mode.
   * @param {HTMLElement} bar
   * @param {Panel | 'none'} panel
   */
  const showPanel_ = (bar, panel) => {
    const flexy = $('ytd-watch-flexy');
    flexy?.setAttribute(PANEL_ATTR, panel);
    // Tabview keeps both closed while another tab is in use.
    if ((panel === 'playlist' || panel === 'panel') && flexy?.hasAttribute('theater')) {
      window.YouTubePlusMain?.openSide?.(panel);
    }
    for (const btn of /** @type {NodeListOf<HTMLElement>} */ (bar.querySelectorAll('button'))) {
      const on = btn.dataset.panel === panel;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
      const text = labelOf_(/** @type {Panel} */ (btn.dataset.panel));
      const label = btn.querySelector('span');
      if (label && label.textContent !== text) label.textContent = text;
      btn.setAttribute('aria-label', text);
      btn.setAttribute('data-yp-tip', text);
    }
  };

  /** @param {Event} e */
  const onSwitchClick_ = e => {
    const bar = /** @type {HTMLElement} */ (e.currentTarget);
    const btn = /** @type {HTMLElement | null} */ (
      e.target instanceof Element ? e.target.closest('button') : null
    );
    const panel = /** @type {Panel | undefined} */ (btn?.dataset.panel);
    if (!(btn && panel) || btn.classList.contains('active')) return;
    const from = bar.querySelector('.active > .yp-tab-pill');
    visitingPanel = panel === 'panel';
    showPanel_(bar, panel);
    // A focused button keeps the panel open; after a mouse click hovering does.
    if (/** @type {MouseEvent} */ (e).detail > 0) btn.blur();
    window.YouTubePlusMotion?.slidePill?.(from, btn.querySelector('.yp-tab-pill'));
    if (!visitingPanel) {
      window.YouTubePlusSettingsStore?.set?.(choiceOf_(offeredPanels_()).key, panel);
    }
  };

  /**
   * Keyboard focus on the switch keeps the panel open, as hovering does.
   * @param {Event} e
   */
  const onSwitchFocus_ = e => {
    const on = e.type === 'focusin' && /** @type {Element} */ (e.target).matches(':focus-visible');
    $('#secondary-inner')?.toggleAttribute(KEY_FOCUS_ATTR, on);
  };

  /** @returns {HTMLElement} the switch, hidden wherever theater.css is absent */
  const createSwitch_ = () => {
    const bar = document.createElement('div');
    bar.id = SWITCH_ID;
    bar.hidden = true;
    bar.setAttribute('role', 'group');
    const group = document.createElement('div');
    for (const panel of PANELS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.panel = panel;
      const pill = document.createElement('i');
      pill.className = 'yp-tab-pill';
      pill.setAttribute('aria-hidden', 'true');
      btn.append(pill, document.createElement('span'));
      group.append(btn);
    }
    bar.append(group);
    const cm = window.YouTubePlusCleanupManager;
    cm?.registerListener?.(bar, 'click', onSwitchClick_, undefined, true);
    cm?.registerListener?.(bar, 'focusin', onSwitchFocus_, undefined, true);
    cm?.registerListener?.(bar, 'focusout', onSwitchFocus_, undefined, true);
    return bar;
  };

  /**
   * Give the buttons the icons of the tabs, once tabview has built them.
   * @param {HTMLElement} bar
   */
  const syncIcons_ = bar => {
    for (const btn of /** @type {NodeListOf<HTMLElement>} */ (bar.querySelectorAll('button'))) {
      if (btn.querySelector('svg')) continue;
      const icon = tabOf_(/** @type {Panel} */ (btn.dataset.panel))?.querySelector('svg');
      if (icon) btn.querySelector('span')?.before(icon.cloneNode(true));
    }
  };

  /** One switch per session: it moves along when the tabs are rebuilt.
   * @type {HTMLElement | null} */
  let switchBar = null;

  /**
   * Mark the page with the shown panel and keep the switch in the tabs. The
   * mark comes first and does not wait for the tabs: tabview reads it to leave
   * the chat of a theater page alone.
   */
  const syncSwitch_ = () => {
    const flexy = $('ytd-watch-flexy');
    const managed =
      isTheaterEnhancementEnabled() && (U?.loadFeatureEnabled?.('enableTabview') ?? true);
    if (!(flexy && managed)) {
      switchBar?.remove();
      flexy?.removeAttribute(PANEL_ATTR);
      flexy?.removeAttribute(PINNED_ATTR);
      flexy?.removeAttribute(SINGLE_ATTR);
      return;
    }
    switchBar ??= createSwitch_();
    const offered = offeredPanels_();
    for (const btn of /** @type {NodeListOf<HTMLElement>} */ (
      switchBar.querySelectorAll('button')
    )) {
      btn.hidden = !offered.includes(/** @type {Panel} */ (btn.dataset.panel));
    }
    syncIcons_(switchBar);
    // The width holds four short labels; YouTube's panels have long ones.
    const crowded = offered.length > 4 || offered.includes('panel');
    switchBar.toggleAttribute('data-crowded', crowded);
    // One panel needs no switch; the panel then takes its place.
    switchBar.toggleAttribute('data-single', offered.length < 2);
    flexy.toggleAttribute(SINGLE_ATTR, offered.length < 2);
    followPanel_(flexy);
    const { key, fallback } = choiceOf_(offered);
    const saved = /** @type {Panel} */ (
      window.YouTubePlusSettingsStore?.get?.(key, fallback) ?? fallback
    );
    const wanted = visitingPanel ? 'panel' : saved;
    showPanel_(switchBar, offered.includes(wanted) ? wanted : (offered[0] ?? 'none'));
    // Not through the DOM cache: it remembers for a second that the tabs are
    // missing, and no later event brings the switch back.
    const tabs = document.querySelector('#right-tabs');
    if (tabs && switchBar.parentElement !== tabs) tabs.append(switchBar);
  };

  const CHAT_GLASS = 'yp-chat-glass';
  const CHAT_GLASS_ROOT = `html[${CHAT_GLASS}][${CHAT_GLASS}]`;
  // No fills, no inner lines and the 16px edge of the other tabs.
  const CHAT_GLASS_CSS = `${CHAT_GLASS_ROOT} { --yt-live-chat-header-bottom-border: 0; }
  ${CHAT_GLASS_ROOT} :is(
    yt-live-chat-renderer,
    yt-live-chat-header-renderer,
    yt-live-chat-ticker-renderer,
    yt-live-chat-message-input-renderer,
    yt-live-chat-message-input-renderer #container,
    yt-live-chat-restricted-participation-renderer,
    yt-live-chat-restricted-participation-renderer #container,
    #separator,
    #panel-pages
  ) { background: transparent; border-color: transparent; }
  ${CHAT_GLASS_ROOT} yt-live-chat-header-renderer #primary-content { margin-left: 8px; }
  ${CHAT_GLASS_ROOT} :is(
    yt-live-chat-text-message-renderer,
    yt-live-chat-message-input-renderer
  ) { padding-left: 16px; padding-right: 16px; }`;

  const CHAT_POPUPS = 'yp-chat-popups';
  const CHAT_POPUP_TOKENS = [
    '--yp-mat-bg',
    '--yp-mat-line',
    '--yp-mat-blur',
    '--yp-mat-shadow',
    '--yp-mat-thin-line',
    '--yp-mat-thin-blur',
    '--yp-mat-thick-bg',
    '--yp-mat-thick-line',
    '--yp-mat-thick-blur',
    '--yp-mat-thick-shadow',
    '--yp-text-1',
    '--yp-info',
  ];

  const CHAT_BACKING = 'yp-chat-backing';

  /**
   * The chat document is transparent, and so is a blurred copy of it: the sharp
   * messages would show through a menu. This filter puts the page colour under
   * the blur.
   * @param {Document} chat
   */
  const addChatBacking_ = chat => {
    if (chat.getElementById(CHAT_BACKING) || !chat.body) return;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = chat.createElementNS(ns, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute';
    const filter = chat.createElementNS(ns, 'filter');
    filter.id = CHAT_BACKING;
    for (const [name, value] of [
      ['x', '0'],
      ['y', '0'],
      ['width', '100%'],
      ['height', '100%'],
      ['color-interpolation-filters', 'sRGB'],
    ]) {
      filter.setAttribute(name, value);
    }
    const flood = chat.createElementNS(ns, 'feFlood');
    flood.setAttribute('result', 'page');
    flood.style.setProperty('flood-color', 'var(--yt-sys-color-baseline--base-background)');
    const merge = chat.createElementNS(ns, 'feComposite');
    merge.setAttribute('in', 'SourceGraphic');
    merge.setAttribute('in2', 'page');
    filter.append(flood, merge);
    svg.append(filter);
    chat.body.append(svg);
  };

  /**
   * Menus, dialogs and tooltips of the chat follow the page's material.
   * @param {Document} chat
   */
  const styleChatPopups_ = chat => {
    let style = chat.getElementById(CHAT_POPUPS);
    if (!style) {
      style = chat.createElement('style');
      style.id = CHAT_POPUPS;
      chat.head.append(style);
    }
    // The stylesheets can arrive after the chat did.
    const css = window.YouTubePlusDesignSystem?.getStyle?.('popups') || '';
    if (style.textContent !== css) style.textContent = css;
    addChatBacking_(chat);
    const page = document.documentElement;
    const tokens = getComputedStyle(page);
    // The page resolves its theme; the chat document only receives the result.
    for (const name of CHAT_POPUP_TOKENS) {
      let value = tokens.getPropertyValue(name).trim();
      if (name.endsWith('-blur') && value && value !== 'none') value += ` url(#${CHAT_BACKING})`;
      chat.documentElement.style.setProperty(name, value);
    }
    chat.documentElement.setAttribute('data-yp-style', page.getAttribute('data-yp-style') || '');
  };

  /**
   * The chat is its own document with opaque layers over the panel's glass.
   * Clear them while the theater panel or a tab of the rail holds it.
   */
  const syncChatGlass_ = () => {
    const frame = document.querySelector('iframe#chatframe');
    const chat = frame instanceof HTMLIFrameElement ? frame.contentDocument : null;
    if (!chat?.head) return;
    styleChatPopups_(chat);
    const glass = Boolean(
      frame?.closest(
        `ytd-watch-flexy[${PANEL_ATTR}]:is([theater], [full-bleed-player]:not([is-single-column])):not([fullscreen]),
        ytd-watch-flexy:not([theater], [fullscreen]) secondary-wrapper`
      )
    );
    if (glass && !chat.getElementById(CHAT_GLASS)) {
      const style = chat.createElement('style');
      style.id = CHAT_GLASS;
      style.textContent = CHAT_GLASS_CSS;
      chat.head.append(style);
    }
    chat.documentElement.toggleAttribute(CHAT_GLASS, glass);
  };

  /** Follow elements YouTube creates late or replaces. */
  let attachOverlayObservers_ = () => {};

  const runOverlayFixes = () => {
    if (!(U?.isWatchPage?.() ?? false)) return;
    attachOverlayObservers_();
    syncSwitch_();
    syncChatGlass_();
    if (!isTheaterEnhancementEnabled()) return;

    const flexy = $('ytd-watch-flexy');
    if (!flexy || flexy.hasAttribute('fullscreen')) return;
    const isTheaterLike =
      flexy.hasAttribute('theater') ||
      // A narrow window stretches the player too, but keeps its page below it.
      flexy.matches('[full-bleed-player]:not([is-single-column])') ||
      flexy.hasAttribute('theater-requested_');
    if (!isTheaterLike) return;

    // Both operations are owned by the tabview core (page context): it holds the
    // Polymer handles for the chat frame and the lock that guards
    // keep-comments-scroller. Calling them from here would bypass that lock and
    // could strand the attribute, permanently disabling comment pre-loading.
    if (flexy.getAttribute(PANEL_ATTR) === 'chat' || !flexy.hasAttribute(PANEL_ATTR)) {
      window.YouTubePlusMain?.expandLiveChat?.();
    }
    window.YouTubePlusMain?.preloadComments?.();
  };

  /** @type {ReturnType<typeof setTimeout> | null} */
  let debounceTimer = null;
  const scheduleRun =
    U?.debounce && typeof U.debounce === 'function'
      ? U.debounce(runOverlayFixes, 150)
      : () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = enhancedSetTimeout_(runOverlayFixes, 150);
        };

  // Observer targets exclude the document.body subtree, which fires hundreds of times during page parse.
  const setupOverlayObservers = () => {
    const coordinator = window.YouTubePlusMutationCoordinator;
    if (!coordinator?.watchTarget) return;

    // Observer 1: watch ytd-watch-flexy for theater / fullscreen attribute changes
    const flexyObserverId = 'enhanced::overlayFlexy';
    /** @type {Element | null} */
    let observedFlexy = null;

    const attachFlexyObserver = () => {
      const flexy = $('ytd-watch-flexy');
      if (flexy && flexy !== observedFlexy) {
        observedFlexy = flexy;
        coordinator.watchTarget(flexyObserverId, flexy, scheduleRun, {
          attributes: true,
          childList: false,
          subtree: false,
          attributeFilter: [
            'theater',
            'full-bleed-player',
            'is-single-column',
            'theater-requested_',
            'fullscreen',
            // Tabview touches these once its tabs are in place.
            'attr-7qlsy',
            'tyt-tab',
            'tyt-chat',
            'tyt-egm-panel_',
            'should-stamp-chat',
            'live-chat-present-and-expanded',
          ],
        });
      }
    };

    // Observer 2: watch #chat for [collapsed] changes
    // (CSS handles display; observer just schedules overlay fixes like comment preloading)
    const chatObserverId = 'enhanced::overlayChat';
    /** @type {Element | null} */
    let observedChat = null;

    const attachChatObserver = () => {
      const chat = $('ytd-live-chat-frame#chat');
      if (chat && chat !== observedChat) {
        observedChat = chat;
        coordinator.watchTarget(chatObserverId, chat, scheduleRun, {
          attributes: true,
          childList: false,
          subtree: false,
          attributeFilter: ['collapsed'],
        });
      }
    };

    // Observer 3: tabview shows, hides and names its tabs once it knows what
    // the video has.
    const tabsObserverId = 'enhanced::overlayTabs';
    /** @type {Element | null} */
    let observedTabs = null;

    const attachTabsObserver = () => {
      const tabs = $(TABS);
      if (tabs && tabs !== observedTabs) {
        observedTabs = tabs;
        coordinator.watchTarget(tabsObserverId, tabs, scheduleRun, {
          attributes: true,
          childList: false,
          subtree: true,
          attributeFilter: ['class', 'aria-label'],
        });
      }
    };

    attachOverlayObservers_ = () => {
      attachFlexyObserver();
      attachChatObserver();
      attachTabsObserver();
    };
    attachOverlayObservers_();

    // Re-attach after SPA navigation (new flexy/chat elements are created)
    const _navFinishHandler = () => {
      if (U?.isWatchPage?.() ?? false) syncSwitch_();
      enhancedSetTimeout_(scheduleRun, 180);
    };
    U?.onNavigate?.(_navFinishHandler, { phase: 'finish', scope: 'session' });
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'pointerout',
      (/** @type {Event} */ e) => {
        const flexy = $('ytd-watch-flexy');
        if (!flexy?.hasAttribute(PINNED_ATTR)) return;
        const { target, relatedTarget } = /** @type {PointerEvent} */ (e);
        const side = target instanceof Element ? target.closest('#secondary-inner') : null;
        if (side && !(relatedTarget instanceof Node && side.contains(relatedTarget))) {
          flexy.removeAttribute(PINNED_ATTR);
        }
      },
      { capture: true, passive: true },
      true
    );
    // The chat frame loads on its own and again for every stream.
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'load',
      (/** @type {Event} */ e) => {
        if (e.target instanceof Element && e.target.id === 'chatframe') syncChatGlass_();
      },
      { capture: true, passive: true },
      true
    );
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'yp-theme-variant-changed',
      scheduleRun,
      undefined,
      true
    );
    for (const type of ['youtube-plus-settings-updated', 'youtube-plus-language-changed']) {
      window.YouTubePlusCleanupManager?.registerListener?.(
        window,
        type,
        scheduleRun,
        undefined,
        true
      );
    }

    // YouTube keeps these elements from video to video, and so must the watchers.
    U?.cleanupManager?.register?.(
      () => {
        coordinator.unwatch(flexyObserverId);
        coordinator.unwatch(chatObserverId);
        coordinator.unwatch(tabsObserverId);
      },
      { scope: 'session' }
    );
  };

  // Defer observer setup to after DOMContentLoaded so it does NOT fire during page parse
  // (observing document.documentElement at document-start fires hundreds of times and hurts LCP)
  const _bootstrapEnhanced = withErrorBoundary(() => {
    scheduleRun();
    setupOverlayObservers();
  }, 'bootstrap');
  if (document.readyState === 'loading') {
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'DOMContentLoaded',
      _bootstrapEnhanced,
      { once: true },
      true
    );
  } else {
    _bootstrapEnhanced();
  }
})();

// Mouse scroll controls: adjust volume, seek progress, step speed, and cycle dropdowns on wheel
(function () {
  /**
   * @typedef {Object} MouseScrollConfig
   * @property {boolean} volume
   * @property {number} volumeStep
   * @property {boolean} progress
   * @property {number} seekStep
   * @property {boolean} speed
   * @property {boolean} dropdown
   * @property {boolean} showHud
   *
   * @typedef {HTMLElement & {
   *   getVolume?: () => number,
   *   setVolume?: (volume: number) => void,
   *   isMuted?: () => boolean,
   *   mute?: () => void,
   *   unMute?: () => void,
   *   getDuration?: () => number,
   *   getCurrentTime?: () => number,
   *   seekTo?: (seconds: number, allowSeekAhead?: boolean) => void
   * }} MouseScrollPlayer
   *
   * @typedef {{ type: 'glass' | 'select' | 'playerMenu', el: HTMLElement }} DropdownScrollMatch
   */

  const STYLE_ID = 'mouse-scroll';
  const HUD_ID = 'yp-scroll-hud';
  const HUD_HIDE_MS = 900;
  const AVAILABLE_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  const THROTTLE_MS = { volume: 35, progress: 40, speed: 80, dropdown: 90 };

  const VOLUME_SEL =
    '.ytp-volume-area, .ytp-mute-button, .ytp-volume-panel, .ytp-volume-slider, .ytp-volume-slider-handle, #volume-slider, ytmusic-player-bar .volume-slider';
  const PROGRESS_SEL =
    '.ytp-progress-bar-container, .ytp-progress-bar, .ytp-scrubber-container, #progress-bar';
  const SPEED_SEL = '.speed-control-btn, #yp-vision-speed-btn, .speed-options, .yp-speed-control';

  /** @type {Record<'volume' | 'volumeMute' | 'seek' | 'speed' | 'dropdown', string>} */
  const HUD_ICONS = {
    volume:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volumeMute:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
    seek: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    speed:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 14l4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>',
    dropdown:
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="7 15 12 20 17 15"/><polyline points="7 9 12 4 17 9"/></svg>',
  };

  /** @type {FeatureContext | null} */
  let scrollCtx = null;
  /** @type {HTMLElement | null} */
  let hudEl = null;
  /** @type {(() => void) | null} */
  let hideHudRelease = null;
  /** @type {Record<'volume' | 'progress' | 'speed' | 'dropdown', number>} */
  const lastTick = { volume: 0, progress: 0, speed: 0, dropdown: 0 };

  /**
   * Clamp a numeric value into `[min, max]`.
   * @param {number} val
   * @param {number} min
   * @param {number} max
   * @returns {number}
   */
  const clamp_ = (val, min, max) => Math.min(Math.max(val, min), max);

  /**
   * Read normalized mouse scroll configuration from the store.
   * @returns {MouseScrollConfig}
   */
  const readScrollConfig_ = () => {
    const raw = /** @type {Record<string, unknown>} */ (
      window.YouTubePlusSettingsStore?.get?.('mouseScroll') || {}
    );
    const vStep = Number(raw.volumeStep);
    const sStep = Number(raw.seekStep);
    return {
      volume: raw.volume !== false,
      volumeStep: Number.isFinite(vStep) && vStep > 0 ? clamp_(vStep, 1, 50) : 5,
      progress: raw.progress !== false,
      seekStep: Number.isFinite(sStep) && sStep > 0 ? clamp_(sStep, 1, 120) : 5,
      speed: raw.speed !== false,
      dropdown: raw.dropdown !== false,
      showHud: raw.showHud !== false,
    };
  };

  /**
   * Resolve the player container and main `<video>` element.
   * @param {Element} target
   * @returns {{ player: MouseScrollPlayer | null, video: HTMLVideoElement | null }}
   */
  const resolvePlayer_ = target => {
    const found = target.closest('#movie_player, .html5-video-player') || byId('movie_player');
    const player = found instanceof HTMLElement ? /** @type {MouseScrollPlayer} */ (found) : null;
    const video = /** @type {HTMLVideoElement | null} */ (
      (player || document).querySelector('video.html5-main-video, video')
    );
    return { player, video };
  };

  /**
   * Throttle wheel ticks per control category.
   * @param {'volume' | 'progress' | 'speed' | 'dropdown'} kind
   * @returns {boolean}
   */
  const isThrottled_ = kind => {
    const now = Date.now();
    if (now - lastTick[kind] < THROTTLE_MS[kind]) return true;
    lastTick[kind] = now;
    return false;
  };

  /**
   * Format playback seconds for the seek HUD (`M:SS` or `H:MM:SS`).
   * @param {number} seconds
   * @returns {string}
   */
  const formatHudTime_ = seconds => {
    const whole = Math.max(0, Math.floor(seconds));
    const h = Math.floor(whole / 3600);
    const m = Math.floor((whole % 3600) / 60);
    const s = whole % 60;
    const ss = String(s).padStart(2, '0');
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
    return `${m}:${ss}`;
  };

  /**
   * Create or attach `#yp-scroll-hud` inside the active player.
   * @param {HTMLElement | null} player
   * @returns {HTMLElement | null}
   */
  const ensureHud_ = player => {
    if (!(scrollCtx && player)) return null;
    if (hudEl && !hudEl.isConnected) hudEl = null;
    if (!hudEl) {
      const existing = document.getElementById(HUD_ID);
      if (existing instanceof HTMLElement && existing.querySelector('.yp-scroll-hud-fill')) {
        hudEl = scrollCtx.own(existing);
      } else {
        existing?.remove();
        const hud = scrollCtx.own(document.createElement('div'));
        hud.id = HUD_ID;
        hud.setAttribute('role', 'status');
        hud.setAttribute('aria-live', 'polite');

        const row = document.createElement('div');
        row.className = 'yp-scroll-hud-row';
        const iconSpan = document.createElement('span');
        iconSpan.className = 'yp-scroll-hud-icon';
        const labelSpan = document.createElement('span');
        labelSpan.className = 'yp-scroll-hud-label';
        row.append(iconSpan, labelSpan);

        const bar = document.createElement('div');
        bar.className = 'yp-scroll-hud-bar';
        const fill = document.createElement('div');
        fill.className = 'yp-scroll-hud-fill';
        bar.appendChild(fill);

        hud.append(row, bar);
        hudEl = hud;
      }
    }
    if (hudEl.parentElement !== player) player.appendChild(hudEl);
    return hudEl;
  };

  /**
   * Render and temporarily reveal the scroll HUD indicator.
   * @param {HTMLElement | null} player
   * @param {'volume' | 'volumeMute' | 'seek' | 'speed' | 'dropdown'} iconKey
   * @param {string} label
   * @param {number | null} ratio
   */
  const showHud_ = (player, iconKey, label, ratio) => {
    const hud = ensureHud_(player);
    if (!hud) return;
    const ctx = /** @type {FeatureContext} */ (scrollCtx);
    const iconSpan = /** @type {HTMLElement} */ (hud.querySelector('.yp-scroll-hud-icon'));
    const labelSpan = /** @type {HTMLElement} */ (hud.querySelector('.yp-scroll-hud-label'));
    const bar = /** @type {HTMLElement} */ (hud.querySelector('.yp-scroll-hud-bar'));
    const fill = /** @type {HTMLElement} */ (hud.querySelector('.yp-scroll-hud-fill'));
    const svg = HUD_ICONS[iconKey];
    if (typeof U?.setSafeHTML === 'function') U.setSafeHTML(iconSpan, svg, false);
    else window.YouTubeSafeDOM?.setHTML?.(iconSpan, svg, { sanitize: false });
    labelSpan.textContent = label;
    const showBar = typeof ratio === 'number';
    bar.classList.toggle('is-hidden', !showBar);
    if (showBar) fill.style.width = `${clamp_(Math.round(ratio * 100), 0, 100)}%`;
    hud.classList.add('is-visible');
    hideHudRelease?.();
    hideHudRelease = ctx.timeout(() => {
      hud.classList.remove('is-visible');
      hideHudRelease = null;
    }, HUD_HIDE_MS);
  };

  /**
   * Read current volume (0–100) and muted state from player API or `<video>`.
   * @param {MouseScrollPlayer | null} player
   * @param {HTMLVideoElement | null} video
   * @returns {{ volume: number, muted: boolean, hasPlayerApi: boolean } | null}
   */
  const readVolumeState_ = (player, video) => {
    if (typeof player?.getVolume === 'function' && typeof player.setVolume === 'function') {
      return {
        volume: Number(player.getVolume()),
        muted: Boolean(player.isMuted?.()),
        hasPlayerApi: true,
      };
    }
    if (video) {
      return {
        volume: Math.round(video.volume * 100),
        muted: video.muted,
        hasPlayerApi: false,
      };
    }
    return null;
  };

  /**
   * Write target volume (0–100) back to the player API or `<video>`.
   * @param {MouseScrollPlayer | null} player
   * @param {HTMLVideoElement | null} video
   * @param {number} next
   * @param {boolean} wasMuted
   * @param {boolean} hasPlayerApi
   */
  const writeVolumeState_ = (player, video, next, wasMuted, hasPlayerApi) => {
    if (hasPlayerApi) {
      const p = /** @type {MouseScrollPlayer & { setVolume: (v: number) => void }} */ (player);
      if (next > 0 && wasMuted) p.unMute?.();
      p.setVolume(next);
      if (next === 0) p.mute?.();
      return;
    }
    const v = /** @type {HTMLVideoElement} */ (video);
    v.volume = next / 100;
    v.muted = next === 0;
  };

  /**
   * Adjust player volume by `dir * cfg.volumeStep` and show HUD if enabled.
   * @param {Element} target
   * @param {number} dir
   * @param {MouseScrollConfig} cfg
   */
  const handleVolumeScroll_ = (target, dir, cfg) => {
    const { player, video } = resolvePlayer_(target);
    const state = readVolumeState_(player, video);
    if (!state) return;
    const base = state.muted && dir > 0 ? 0 : clamp_(Math.round(state.volume), 0, 100);
    const next = clamp_(base + dir * cfg.volumeStep, 0, 100);
    writeVolumeState_(player, video, next, state.muted, state.hasPlayerApi);
    if (cfg.showHud) showHud_(player, next === 0 ? 'volumeMute' : 'volume', `${next}%`, next / 100);
  };

  /**
   * Read finite positive player duration or `null`.
   * @param {MouseScrollPlayer | null} player
   * @param {HTMLVideoElement | null} video
   * @returns {number | null}
   */
  const resolveDuration_ = (player, video) => {
    const raw =
      typeof player?.getDuration === 'function'
        ? Number(player.getDuration())
        : Number(video?.duration);
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  };

  /**
   * Seek playback position by `dir * cfg.seekStep` and update HUD if enabled.
   * @param {Element} target
   * @param {number} dir
   * @param {MouseScrollConfig} cfg
   * @param {number} duration
   */
  const handleProgressScroll_ = (target, dir, cfg, duration) => {
    const { player, video } = resolvePlayer_(target);
    const cur =
      Number(
        typeof player?.getCurrentTime === 'function'
          ? player.getCurrentTime()
          : video?.currentTime || 0
      ) || 0;
    const next = clamp_(cur + dir * cfg.seekStep, 0, duration);
    if (typeof player?.seekTo === 'function') player.seekTo(next, true);
    else if (video) video.currentTime = next;
    if (cfg.showHud) {
      const sign = dir > 0 ? '+' : '-';
      showHud_(
        player,
        'seek',
        `${sign}${cfg.seekStep}s · ${formatHudTime_(next)}`,
        next / duration
      );
    }
  };

  /**
   * Step playback rate using SpeedControl or direct `<video>` fallback.
   * @param {Element} target
   * @param {number} dir
   * @param {MouseScrollConfig} cfg
   */
  const handleSpeedScroll_ = (target, dir, cfg) => {
    const { player, video } = resolvePlayer_(target);
    const sc = window.YouTubePlusSpeedControl;
    /** @type {number | null} */
    let nextSpeed = null;
    if (typeof sc?.adjustSpeedByStep === 'function') {
      const shim = {
        speedControl: {
          currentSpeed: video?.playbackRate || 1,
          availableSpeeds: AVAILABLE_SPEEDS,
        },
      };
      const updated = sc.adjustSpeedByStep(shim, dir, { silentIndicator: cfg.showHud });
      if (typeof updated === 'number') nextSpeed = updated;
    } else if (video) {
      let best = 0;
      let bestDiff = Number.POSITIVE_INFINITY;
      for (let i = 0; i < AVAILABLE_SPEEDS.length; i++) {
        const diff = Math.abs(AVAILABLE_SPEEDS[i] - video.playbackRate);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = i;
        }
      }
      nextSpeed = AVAILABLE_SPEEDS[clamp_(best + dir, 0, AVAILABLE_SPEEDS.length - 1)];
      video.playbackRate = nextSpeed;
    }
    if (cfg.showHud && nextSpeed !== null) showHud_(player, 'speed', `${nextSpeed}x`, null);
  };

  /**
   * Sync backing `<select>` and visible label for a custom `.glass-dropdown`.
   * @param {HTMLElement} dd
   * @param {HTMLElement} nextItem
   */
  const commitGlassDropdownItem_ = (dd, nextItem) => {
    const items = dd.querySelectorAll('.glass-dropdown__item');
    items.forEach(item => item.removeAttribute('aria-selected'));
    nextItem.setAttribute('aria-selected', 'true');
    const val = nextItem.dataset.value ?? '';
    const labelEl = dd.querySelector('.glass-dropdown__label');
    if (labelEl) {
      const nextText = nextItem.textContent ?? '';
      if (window.YouTubePlusMotion?.live?.()) window.YouTubePlusMotion.roll(labelEl, nextText);
      else labelEl.textContent = nextText;
    }
    const baseId = dd.id.endsWith('-dropdown') ? dd.id.slice(0, -9) : '';
    const select =
      (baseId && document.getElementById(baseId)) || dd.parentElement?.querySelector('select');
    if (select instanceof HTMLSelectElement) {
      select.value = val;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };

  /**
   * Step the selected option inside a `.glass-dropdown`.
   * @param {HTMLElement} dd
   * @param {number} step
   */
  const cycleGlassDropdown_ = (dd, step) => {
    const items = Array.from(dd.querySelectorAll('.glass-dropdown__item'));
    const currentIdx = items.findIndex(item => item.getAttribute('aria-selected') === 'true');
    const safeIdx = currentIdx >= 0 ? currentIdx : 0;
    const nextIdx = clamp_(safeIdx + step, 0, items.length - 1);
    if (nextIdx === safeIdx) return;
    commitGlassDropdownItem_(dd, /** @type {HTMLElement} */ (items[nextIdx]));
  };

  /**
   * Step the selected option inside a visible native `<select>`.
   * @param {HTMLSelectElement} sel
   * @param {number} step
   */
  const cycleNativeSelect_ = (sel, step) => {
    const opts = Array.from(sel.options);
    let idx = clamp_(sel.selectedIndex + step, 0, opts.length - 1);
    while (idx >= 0 && idx < opts.length && opts[idx].disabled) idx += step;
    if (idx < 0 || idx >= opts.length || idx === sel.selectedIndex) return;
    sel.selectedIndex = idx;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  };

  /**
   * Step the checked radio option inside a YouTube `.ytp-settings-menu` panel.
   * @param {HTMLElement} menu
   * @param {number} step
   * @param {MouseScrollConfig} cfg
   */
  const cyclePlayerMenu_ = (menu, step, cfg) => {
    const items = Array.from(menu.querySelectorAll('.ytp-menuitem[role="menuitemradio"]'));
    const activeIdx = items.findIndex(item => item.getAttribute('aria-checked') === 'true');
    const safeIdx = activeIdx >= 0 ? activeIdx : 0;
    const nextIdx = clamp_(safeIdx + step, 0, items.length - 1);
    if (nextIdx === safeIdx) return;
    const nextItem = /** @type {HTMLElement} */ (items[nextIdx]);
    nextItem.click();
    nextItem.scrollIntoView?.({ block: 'nearest' });
    if (cfg.showHud) {
      const { player } = resolvePlayer_(menu);
      const textEl = nextItem.querySelector('.ytp-menuitem-label') || nextItem;
      const text = (textEl.textContent || '').trim();
      if (text) showHud_(player, 'dropdown', text, null);
    }
  };

  /**
   * Determine whether a `.glass-dropdown` can handle wheel cycling right now.
   * @param {HTMLElement} dd
   * @returns {boolean}
   */
  const isGlassDropdownReady_ = dd => {
    if (dd.getAttribute('aria-disabled') === 'true') return false;
    const toggle = dd.querySelector('.glass-dropdown__toggle');
    if (toggle?.getAttribute('aria-disabled') === 'true') return false;
    const list = dd.querySelector('.glass-dropdown__list');
    if (list?.classList.contains('is-open') && list.scrollHeight > list.clientHeight + 2) {
      return false;
    }
    return dd.querySelectorAll('.glass-dropdown__item').length > 1;
  };

  /**
   * Match a scrollable dropdown / select / YouTube player radio menu target.
   * @param {Element} target
   * @returns {DropdownScrollMatch | null}
   */
  const matchDropdownTarget_ = target => {
    const glass = target.closest('.glass-dropdown');
    if (glass instanceof HTMLElement && isGlassDropdownReady_(glass)) {
      return { type: 'glass', el: glass };
    }
    const sel = target.closest('select');
    if (
      sel instanceof HTMLSelectElement &&
      !sel.disabled &&
      !sel.multiple &&
      sel.options.length > 1 &&
      getComputedStyle(sel).display !== 'none'
    ) {
      return { type: 'select', el: sel };
    }
    const panel = target.closest('.ytp-settings-menu .ytp-panel-menu');
    const host = panel?.closest('.ytp-settings-menu');
    if (
      panel instanceof HTMLElement &&
      host instanceof HTMLElement &&
      getComputedStyle(host).display !== 'none' &&
      panel.scrollHeight <= panel.clientHeight + 2 &&
      panel.querySelectorAll('.ytp-menuitem[role="menuitemradio"]').length > 1
    ) {
      return { type: 'playerMenu', el: panel };
    }
    return null;
  };

  /**
   * Match the wheel event target against enabled mouse scroll controls.
   * @param {Element} target
   * @param {MouseScrollConfig} cfg
   * @returns {{ kind: 'volume' | 'progress' | 'speed' | 'dropdown', duration: number, dropdownMatch: DropdownScrollMatch | null } | null}
   */
  const resolveScrollMatch_ = (target, cfg) => {
    if (cfg.volume && target.closest(VOLUME_SEL)) {
      return { kind: 'volume', duration: 0, dropdownMatch: null };
    }
    if (cfg.progress && target.closest(PROGRESS_SEL)) {
      const { player, video } = resolvePlayer_(target);
      const duration = resolveDuration_(player, video);
      if (duration) return { kind: 'progress', duration, dropdownMatch: null };
    }
    if (cfg.speed && target.closest(SPEED_SEL)) {
      return { kind: 'speed', duration: 0, dropdownMatch: null };
    }
    if (cfg.dropdown) {
      const dropdownMatch = matchDropdownTarget_(target);
      if (dropdownMatch) return { kind: 'dropdown', duration: 0, dropdownMatch };
    }
    return null;
  };

  /**
   * Execute the matched wheel control action.
   * @param {'volume' | 'progress' | 'speed' | 'dropdown'} kind
   * @param {Element} target
   * @param {number} dir
   * @param {MouseScrollConfig} cfg
   * @param {number} duration
   * @param {DropdownScrollMatch | null} dropdownMatch
   */
  const dispatchScrollAction_ = (kind, target, dir, cfg, duration, dropdownMatch) => {
    if (kind === 'volume') {
      handleVolumeScroll_(target, dir, cfg);
      return;
    }
    if (kind === 'progress') {
      handleProgressScroll_(target, dir, cfg, duration);
      return;
    }
    if (kind === 'speed') {
      handleSpeedScroll_(target, dir, cfg);
      return;
    }
    const step = -dir;
    const dm = /** @type {DropdownScrollMatch} */ (dropdownMatch);
    if (dm.type === 'glass') cycleGlassDropdown_(dm.el, step);
    else if (dm.type === 'select') {
      cycleNativeSelect_(/** @type {HTMLSelectElement} */ (dm.el), step);
    } else cyclePlayerMenu_(dm.el, step, cfg);
  };

  /**
   * Handle wheel events on matching controls without interfering with modifiers or page scroll.
   * @param {Event} rawEvent
   */
  const onWheel_ = rawEvent => {
    const ev = /** @type {WheelEvent} */ (rawEvent);
    if (ev.deltaY === 0 || ev.shiftKey || ev.ctrlKey || ev.metaKey) return;
    if (!(ev.target instanceof Element)) return;
    const cfg = readScrollConfig_();
    const match = resolveScrollMatch_(ev.target, cfg);
    if (!match) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (isThrottled_(match.kind)) return;
    const dir = ev.deltaY < 0 ? 1 : -1;
    dispatchScrollAction_(match.kind, ev.target, dir, cfg, match.duration, match.dropdownMatch);
  };

  const mouseScrollFeature = window.YouTubePlusFeatureRegistry?.FeatureLifecycle?.define?.({
    id: 'mouseScroll',
    settingsKey: 'enableMouseScroll',
    when: () =>
      isYouTubeHost_() && window.YouTubePlusSettingsStore?.get?.('enableEnhanced') !== false,
    start(/** @type {FeatureContext} */ ctx) {
      scrollCtx = ctx;
      ctx.style(STYLE_ID, window.YouTubePlusDesignSystem?.getStyle?.(STYLE_ID) || '');
      ctx.listen(document, 'wheel', onWheel_, { passive: false, capture: true });
    },
    stop() {
      hideHudRelease = null;
      hudEl = null;
      scrollCtx = null;
    },
  });

  window.YouTubePlusFeatureRegistry?.SettingsHost?.onChange?.('enableEnhanced', () => {
    mouseScrollFeature?.sync();
  });
  mouseScrollFeature?.sync();
})();
