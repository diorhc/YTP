// Search bar and bulk-delete mode for playlists on /watch and /playlist.
(function () {
  // The feature runs under the FeatureLifecycle contract (feature-registry.js):
  // `psCtx` exists only while its setting is on. `uiScope` owns one search-bar
  // instance (rebuilt per navigation); `deleteScope` owns one delete-mode
  // checkbox round.
  /** @type {YouTubePlusFeatureContext | null} */
  let psCtx = null;
  /** @type {YouTubePlusFeatureContext | null} */
  let uiScope = null;
  /** @type {YouTubePlusFeatureContext | null} */
  let deleteScope = null;
  /** @type {(() => void) | null} */
  let frameRelease = null;

  // Shared DOM helper from YouTubeUtils
  const U = window.YouTubeUtils;
  const logS = window.YouTubePlusMakeLogS('PlaylistSearch');

  const { $: qs, t, logger: playlistLogger } = U?.helpers ?? {};

  // This module targets playlist content on both /watch and /playlist pages.
  const shouldRunOnThisPage = () => {
    return U.isYouTubeDomain() && (U.isWatchRoute() || window.location.pathname === '/playlist');
  };

  const isPlaylistPage = () => window.location.pathname === '/playlist';

  const isRelevantRoute = () => {
    if (!shouldRunOnThisPage()) return false;
    const params = new URLSearchParams(window.location.search);
    return params.has('list');
  };

  // Shared debounce from YouTubeUtils
  const debounce = U.debounce;

  const config = {
    searchDebounceMs: 150, // Optimized debounce for better responsiveness
    maxPlaylistItems: 10000, // Increased limit for large playlists
    maxQueryLength: 300, // Increased for more flexible search
    deleteDelay: 250, // Delay between sequential delete actions
  };

  /**
   * @typedef {{
   * element: Element,
   * videoId: string,
   * titleOriginal: string,
   * channelOriginal: string,
   * title: string,
   * channel: string
   * }} PlaylistItemData
   */

  /** @type {{
   * searchInput: HTMLInputElement|null,
   * searchResults: HTMLElement|null,
   * originalItems: PlaylistItemData[],
   * currentPlaylistId: string|null,
   * itemsContainer: Element|HTMLElement|null,
   * itemSelector: string|null,
   * itemTagName: string|null,
   * playlistPanel: Element|HTMLElement|null,
   * isPlaylistPage: boolean,
   * isDeleting: boolean,
   * deleteMode: boolean,
   * selectedItems: Map<Element, string>,
   * rootSubId: string|null
   * }} */
  const state = {
    searchInput: null,
    searchResults: null,
    originalItems: [],
    currentPlaylistId: null,
    itemsContainer: null,
    itemSelector: null,
    itemTagName: null,
    playlistPanel: null,
    isPlaylistPage: false,
    // Deletion state
    isDeleting: false,
    deleteMode: false,
    selectedItems: new Map(),
    rootSubId: null,
  };

  // batch-deletion cancel flag - set by the Stop button or navigation.
  let deleteCancelled = false;
  // monotonic operation id. Every per-item removal allocates an id; a
  // cancel records the id active at that moment. An operation whose id was
  // already covered by a cancel must never issue a new destructive click,
  // while a later operation (higher id) starts clean, so stale cancellation
  // cannot poison the next run.
  let deleteOperationEpoch = 0;
  let cancelledAtEpoch = -1;

  /**
   * One-shot timer for the deletion flow. A batch must always reach its
   * report, so its polls are not swept by navigation; each poll checks the
   * cancel epoch and the timer leaves the manager when it fires.
   * @param {() => void} fn
   * @param {number} ms
   */
  const deleteTimeout = (fn, ms) =>
    window.YouTubePlusCleanupManager.timeout(fn, ms, { scope: 'session' });

  /** Batch one repaint after the next frame; owned by the search bar. */
  const scheduleFrame = (/** @type {() => void} */ worker) => {
    if (!uiScope) return;
    frameRelease?.();
    frameRelease = uiScope.frame(() => {
      frameRelease = null;
      worker();
    });
  };

  /**
   * Cancel a running batch deletion. Safe to call anytime.
   * @returns {void}
   */
  const cancelBatchDeletion = () => {
    deleteCancelled = true;
    cancelledAtEpoch = deleteOperationEpoch;
  };

  const inputDebouncers = new WeakMap();
  /**
   * Attach focus/input delegations for the search bar, owned by its group.
   * @param {YouTubePlusFeatureContext} owner
   */
  const setupInputDelegation = owner => {
    const handleFocus = (/** @type {HTMLInputElement} */ input) => {
      input.classList.add('is-focused');
    };

    const handleBlur = (/** @type {HTMLInputElement} */ input) => {
      input.classList.remove('is-focused');
    };

    const handleInput = (/** @type {HTMLInputElement} */ input) => {
      let debounced = inputDebouncers.get(input);
      if (!debounced) {
        debounced = debounce((/** @type {string} */ value) => {
          if (value.length > config.maxQueryLength) {
            const truncated = value.substring(0, config.maxQueryLength);
            input.value = truncated;
            filterPlaylistItems(truncated);
            return;
          }
          filterPlaylistItems(value);
        }, config.searchDebounceMs);
        inputDebouncers.set(input, debounced);
      }
      debounced(input.value || '');
    };

    // Owned by the feature: the delegations are released when it stops
    // (and with each rebuilt UI instance).
    owner.delegate(
      document,
      'focusin',
      '.yp-playlist-search-input',
      (/** @type {Event} */ _ev, /** @type {Element} */ target) => {
        if (target instanceof HTMLInputElement) handleFocus(target);
      }
    );
    owner.delegate(
      document,
      'focusout',
      '.yp-playlist-search-input',
      (/** @type {Event} */ _ev, /** @type {Element} */ target) => {
        if (target instanceof HTMLInputElement) handleBlur(target);
      }
    );
    owner.delegate(
      document,
      'input',
      '.yp-playlist-search-input',
      (/** @type {Event} */ _ev, /** @type {Element} */ target) => {
        if (target instanceof HTMLInputElement) handleInput(target);
      }
    );
  };

  /** @returns {string|null} Valid playlist ID or null */
  const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]+$/;
  const getCurrentPlaylistId = () => {
    const urlParams = new URLSearchParams(window.location.search);
    const listId = urlParams.get('list');

    // Validate playlist ID format (alphanumeric, dashes, underscores)
    if (listId && PLAYLIST_ID_RE.test(listId)) {
      return listId;
    }
    // A queue started mid-video ("Add to queue") shows the panel before the
    // URL gains `list=`; the panel's own data carries the id.
    if (U?.isWatchPage?.() === true) {
      const panel = /** @type {(Element & { data?: { playlistId?: unknown } }) | null} */ (
        qs('ytd-playlist-panel-renderer:not([hidden])')
      );
      const panelId = panel?.data?.playlistId;
      if (typeof panelId === 'string' && PLAYLIST_ID_RE.test(panelId)) return panelId;
    }
    return null;
  };

  /**
   * Try to obtain a display name for the current playlist from DOM
   * @param {Element|HTMLElement} playlistPanel
   * @param {string} listId - Playlist ID
   * @returns {string} Playlist display name
   */
  const getPlaylistDisplayName = (playlistPanel, listId) => {
    // Common places for title: .title, h3 a, #header-title, #title
    const sel = [
      'ytd-playlist-header-renderer #title',
      'ytd-playlist-header-renderer .title',
      '.title',
      'h3 a',
      '#header-title',
      '#title',
      '.playlist-title',
      'h1.title',
    ];
    for (const s of sel) {
      const el = playlistPanel?.querySelector(s) || qs(s);
      if (el?.textContent?.trim()) {
        // Sanitize and limit length
        const title = el.textContent.trim();
        return title.length > 100 ? `${title.substring(0, 100)}...` : title;
      }
    }

    // Fallback to meta or channel-specific metadata
    const meta = /** @type {HTMLMetaElement | null} */ (
      qs('meta[name="title"]') || qs('meta[property="og:title"]')
    );
    if (meta?.content) {
      const title = meta.content.trim();
      return title.length > 100 ? `${title.substring(0, 100)}...` : title;
    }

    // Default to sanitized id if nothing else
    if (listId && typeof listId === 'string') {
      return listId.substring(0, 50); // Limit length
    }

    return 'playlist';
  };

  /** The video a row shows; the queue panel's rows name it only in their link. */
  const videoIdOf = (/** @type {Element} */ item) => {
    const own = item.getAttribute('video-id');
    if (own) return own;
    const href =
      item.querySelector('a[href*="/watch?"], a[href*="/shorts/"]')?.getAttribute('href') || '';
    return /(?:[?&]v=|\/shorts\/)([\w-]+)/.exec(href)?.[1] ?? null;
  };

  /** The items container's own child holding `item` (lockups sit in a wrapper). */
  const rowOf = (/** @type {Element} */ item) => {
    let row = item;
    while (row.parentElement && row.parentElement !== state.itemsContainer) row = row.parentElement;
    return row.parentElement ? row : item;
  };

  /**
   * The /playlist layouts built from view models: a list of videos and a grid
   * of Shorts (a Shorts playlist, or the Shorts chip of a mixed one).
   */
  const VIEW_MODEL_LAYOUTS = [
    { tag: 'yt-lockup-view-model', panel: 'yt-item-section-renderer' },
    { tag: 'ytm-shorts-lockup-view-model-v2', panel: 'ytd-rich-grid-renderer' },
  ];
  const VIEW_MODEL_ITEM = VIEW_MODEL_LAYOUTS.map(
    ({ tag }) => `ytd-browse[page-subtype="playlist"] ${tag}`
  ).join(', ');

  const getViewModelContext = () => {
    const first = qs(VIEW_MODEL_ITEM);
    const layout = VIEW_MODEL_LAYOUTS.find(({ tag }) => first?.matches(tag));
    const panel = layout && first?.closest(layout.panel);
    if (!panel) return null;
    return {
      panel,
      itemsContainer: panel.querySelector('#contents'),
      itemSelector: layout.tag,
      itemTagName: layout.tag.toUpperCase(),
      isPlaylistPage: true,
    };
  };

  const getPlaylistContext = () => {
    if (isPlaylistPage()) {
      const panel = qs('ytd-playlist-video-list-renderer');
      if (!panel) return getViewModelContext();
      const itemsContainer =
        panel.querySelector('#contents') ||
        panel.querySelector('ytd-playlist-video-list-renderer #contents');
      return {
        panel,
        itemsContainer,
        itemSelector: 'ytd-playlist-video-renderer',
        itemTagName: 'YTD-PLAYLIST-VIDEO-RENDERER',
        isPlaylistPage: true,
      };
    }

    if (U?.isWatchPage?.() === true) {
      const panel = qs('ytd-playlist-panel-renderer');
      if (!panel) return null;
      const itemsContainer =
        panel.querySelector('#items') ||
        panel.querySelector('.playlist-items.style-scope.ytd-playlist-panel-renderer') ||
        panel.querySelector('.playlist-items');
      return {
        panel,
        itemsContainer,
        itemSelector: 'ytd-playlist-panel-video-renderer',
        itemTagName: 'YTD-PLAYLIST-PANEL-VIDEO-RENDERER',
        isPlaylistPage: false,
      };
    }

    return null;
  };

  // Add search UI to playlist panel
  const addSearchUI = () => {
    if (!(psCtx && shouldRunOnThisPage())) return;

    const playlistId = getCurrentPlaylistId();
    if (!playlistId) return;

    const context = getPlaylistContext();
    if (!context) return;
    const { panel: playlistPanel, itemsContainer, itemSelector, itemTagName } = context;

    // Don't add search UI twice
    if (playlistPanel.querySelector('.yp-playlist-search')) return;

    // One scope per search-bar instance: stale-bar resources are released
    // here, so a rebuilt UI never doubles its listeners.
    uiScope?.dispose();
    uiScope = psCtx.scope();

    state.currentPlaylistId = playlistId;
    state.itemsContainer = itemsContainer || null;
    state.itemSelector = itemSelector;
    state.itemTagName = itemTagName;
    state.playlistPanel = playlistPanel;
    state.isPlaylistPage = context.isPlaylistPage;

    // Create search container
    const searchContainer = document.createElement('div');
    searchContainer.className = 'yp-playlist-search';

    // Make search (and delete bar inside it) sticky within the playlist area.
    // We try to use `position: sticky` when possible; if the DOM structure
    // prevents sticky from working, fall back to `position: fixed` anchored
    // to the playlist panel so the UI remains visible while scrolling.
    /** Watch-page search sits inside the right-hand panel: plain sticky. */
    const applyStickyForWatch_ = () => {
      Object.assign(searchContainer.style, {
        position: 'sticky',
        top: '0',
      });
    };

    /** First ancestor (up to body) that actually scrolls. */
    const findScrollAncestor_ = (/** @type {Element|HTMLElement|null} */ panel) => {
      let scrollAncestor = panel;
      while (scrollAncestor && scrollAncestor !== document.body) {
        const style = window.getComputedStyle(scrollAncestor);
        if (
          (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
          scrollAncestor.scrollHeight > scrollAncestor.clientHeight
        ) {
          break;
        }
        scrollAncestor = scrollAncestor.parentElement;
      }
      return scrollAncestor;
    };

    /**
     * YouTube starts the list a little under the playlist's own side panel;
     * the bar must not cover that panel. 0 when the panel is above the list.
     */
    const sidebarEdge = (/** @type {DOMRect} */ list) => {
      // The page keeps unused, zero-sized panels next to the shown one.
      const panels = document.querySelectorAll(
        'ytd-browse[page-subtype="playlist"] :is(ytd-playlist-header-renderer, yt-page-header-renderer)'
      );
      const right = Math.max(0, ...Array.from(panels, el => el.getBoundingClientRect().right));
      return right < list.left + list.width / 2 ? right : 0;
    };

    /** Moves the checkboxes out from under the side panel, by the hidden width. */
    const insetRows = (/** @type {number} */ visibleLeft) => {
      const rows = state.itemsContainer;
      if (!(rows instanceof HTMLElement)) return;
      const padding = Number.parseFloat(window.getComputedStyle(rows).paddingLeft) || 0;
      const hidden = visibleLeft - rows.getBoundingClientRect().left - padding;
      rows.style.setProperty('--yp-row-inset', `${Math.max(0, hidden)}px`);
    };

    /**
     * /playlist sticky positioning: prefer a scrolling ancestor, then a
     * panel-anchored fixed bar, then plain sticky with the panel offset.
     * @param {Element|HTMLElement|null} panel
     */
    const applyStickyForPlaylist_ = panel => {
      // Prefer small top offset on watch page (inside right panel), larger
      // offset on playlist page to account for header/thumbnail column.
      const topOffset = state.isPlaylistPage ? 84 : 8;
      const scrollAncestor = findScrollAncestor_(panel);

      if (scrollAncestor && scrollAncestor !== document.body) {
        // If a scrollable ancestor exists, use sticky
        Object.assign(searchContainer.style, {
          position: 'sticky',
          top: `${topOffset}px`,
          boxShadow: 'var(--yp-shadow-1)',
        });
      } else if (panel) {
        // The page itself scrolls. A slot keeps the bar's place in the list, so
        // the bar covers no row; it pins to the top once the slot scrolls away.
        const slot = document.createElement('div');
        // The grid of Shorts centres its children; without this the slot is 0 wide.
        slot.style.alignSelf = 'stretch';
        slot.style.marginBottom = '8px';
        uiScope?.own(slot);
        const rows = state.itemsContainer;
        uiScope?.onDispose(() => {
          if (rows instanceof HTMLElement) rows.style.removeProperty('--yp-row-inset');
        });
        searchContainer.before(slot);
        Object.assign(searchContainer.style, {
          position: 'fixed',
          boxShadow: '0 6px 20px rgba(0,0,0,0.4)',
          zIndex: '9999',
        });
        const place = () => {
          slot.style.height = `${searchContainer.offsetHeight}px`;
          const rect = slot.getBoundingClientRect();
          const left = Math.max(rect.left, sidebarEdge(rect));
          Object.assign(searchContainer.style, {
            top: `${Math.max(topOffset, rect.top)}px`,
            left: `${left}px`,
            width: `${rect.right - left}px`,
          });
          insetRows(left);
        };
        place();
        // Owned by the UI instance; released together with the rebuilt bar.
        uiScope?.listen(window, 'resize', place, { passive: true });
        uiScope?.listen(window, 'scroll', place, { passive: true });
        // The side guide and YouTube's own breakpoints change the list's width
        // without a window resize, or after it.
        uiScope?.observe(new ResizeObserver(place)).observe(slot); // lint:custom:ignore owned by uiScope
        // The delete mode changes the height of the bar.
        uiScope?.listen(searchContainer, 'click', place);
      } else {
        // Last fallback: simple sticky at top
        searchContainer.style.position = 'sticky';
        searchContainer.style.top = `${topOffset}px`;
      }
    };

    const ensureSticky = () => {
      // If we're on the /watch page, use the simple sticky style
      // to avoid changing the look/positioning inside the right-hand panel.
      if (!state.isPlaylistPage) {
        applyStickyForWatch_();
        return;
      }
      applyStickyForPlaylist_(
        /** @type {Element|HTMLElement|null} */ (
          state.playlistPanel || getPlaylistContext()?.panel || null
        )
      );
    };

    // Ensure sticky after insertion as DOM layout may change
    uiScope.timeout(ensureSticky, 100);

    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    const playlistName = getPlaylistDisplayName(playlistPanel, playlistId);
    const placeholderKey = state.isPlaylistPage
      ? 'searchPlaceholderPlaylistPage'
      : 'searchPlaceholder';
    searchInput.placeholder = t(placeholderKey, { playlist: playlistName });
    searchInput.className = 'yp-playlist-search-input';

    setupInputDelegation(uiScope);

    searchContainer.appendChild(searchInput);
    state.searchInput = searchInput;

    // Mount the search bar as a sibling BEFORE the sortable items container
    // (#items on /watch, #contents on /playlist), never inside it. YouTube's
    // drag-and-drop reorder indexes #items/#contents children against its item
    // rect list; any foreign child shifts indices and crashes handleDragMove_.
    if (itemsContainer?.parentElement && playlistPanel.contains(itemsContainer.parentElement)) {
      itemsContainer.parentElement.insertBefore(searchContainer, itemsContainer);
    } else if (playlistPanel.firstChild) {
      playlistPanel.insertBefore(searchContainer, playlistPanel.firstChild);
    } else {
      playlistPanel.appendChild(searchContainer);
    }

    // Feature-owned: removed with the UI scope when the bar is torn down.
    uiScope.own(searchContainer);

    // Store original items
    collectOriginalItems();

    // Add delete UI (toggle button + action bar)
    addDeleteUI(searchContainer);

    // Setup MutationObserver to watch for new playlist items
    setupPlaylistObserver();
  };

  /**
   * True when the node list contains a playlist item renderer element.
   * @param {NodeList} nodes
   * @param {string} tagName
   * @returns {boolean}
   */
  const nodesContainItemRenderer = (nodes, tagName) => {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!(node instanceof Element)) continue;
      if (node.tagName === tagName || node.querySelector(tagName)) return true;
    }
    return false;
  };

  // Setup MutationObserver for dynamic playlist updates
  const setupPlaylistObserver = () => {
    // Disconnect existing watcher if any
    if (state.rootSubId && window.YouTubePlusMutationCoordinator?.unsubscribe) {
      window.YouTubePlusMutationCoordinator.unsubscribe(state.rootSubId);
      state.rootSubId = null;
    }
    const playlistPanel = state.playlistPanel || getPlaylistContext()?.panel;
    if (!(playlistPanel && state.itemTagName && state.itemSelector)) return;

    let lastUpdateCount = state.originalItems.length;
    let updateScheduled = false;
    const itemTagName = state.itemTagName;
    const itemSelector = state.itemSelector;
    const itemsRoot = state.itemsContainer || playlistPanel;

    const syncRows = () => {
      updateScheduled = false;
      const count = itemsRoot.querySelectorAll(itemSelector).length;
      if (count === lastUpdateCount) return;
      lastUpdateCount = count;
      collectOriginalItems();
      if (state.searchInput?.value) filterPlaylistItems(state.searchInput.value);
      // A running batch rebuilds the checkboxes itself when it ends.
      if (state.deleteMode && !state.isDeleting) addCheckboxesToItems();
    };

    // One update per frame. Not throttled: a dropped batch would leave the rows
    // it brought unfiltered until the next one.
    const handleMutations = (/** @type {MutationRecord[]} */ mutations) => {
      if (updateScheduled) return;
      const hasRelevantChange = mutations.some(
        mutation =>
          mutation.type === 'childList' &&
          (nodesContainItemRenderer(mutation.addedNodes, itemTagName) ||
            nodesContainItemRenderer(mutation.removedNodes, itemTagName))
      );
      if (!hasRelevantChange) return;
      updateScheduled = true;
      // Its own frame: the shared one is cancelled by the next typed letter.
      uiScope?.frame(syncRows);
    };

    const coordinator = window.YouTubePlusMutationCoordinator;
    const subId = coordinator.subscribeRoot('playlist-search-items', handleMutations, {
      selector: itemSelector,
    });
    state.rootSubId = subId;
    // Released with the search bar.
    uiScope?.onDispose(() => {
      coordinator.unsubscribe(subId);
      if (state.rootSubId === subId) state.rootSubId = null;
    });
  };

  /**
   * Collect all playlist items for filtering with limit and improved caching
   */
  const collectOriginalItems = () => {
    const itemsRoot = state.itemsContainer || state.playlistPanel;
    if (!(itemsRoot && state.itemSelector)) return;
    const items = itemsRoot.querySelectorAll(state.itemSelector);

    // Limit number of items to prevent performance issues
    if (items.length > config.maxPlaylistItems) {
      playlistLogger?.warn?.(
        'Playlist Search',
        `Playlist has ${items.length} items, limiting to ${config.maxPlaylistItems}`
      );
    }

    const itemsArray = Array.from(items).slice(0, config.maxPlaylistItems);

    // Rows are recycled for other videos, so their text is read afresh each time.
    state.originalItems = itemsArray.map((item, index) => {
      const titleEl = item.querySelector('#video-title, h3');
      const bylineEl =
        item.querySelector('#byline') ||
        item.querySelector('#channel-name') ||
        item.querySelector('ytd-channel-name a, yt-content-metadata-view-model');

      const title = titleEl?.textContent || '';
      const channel = bylineEl?.textContent || '';

      return {
        element: rowOf(item),
        videoId: videoIdOf(item) || `item-${index}`,
        // Store original text and lowercased version separately for better performance
        titleOriginal: title,
        channelOriginal: channel,
        title: title.trim().toLowerCase(),
        channel: channel.trim().toLowerCase(),
      };
    });
  };

  /**
   * Filter playlist items based on search query with validation
   * @param {string} query - Search query
   */
  const filterPlaylistItems = query => {
    // Cancel any pending frame
    frameRelease?.();
    frameRelease = null;

    // Validate and sanitize query
    if (query && typeof query !== 'string') {
      playlistLogger?.warn?.('Playlist Search', 'Invalid query type');
      return;
    }

    // Limit query length to prevent performance issues
    if (query && query.length > config.maxQueryLength) {
      query = query.substring(0, config.maxQueryLength);
    }

    if (!query || query.trim() === '') {
      // Show all items using RAF for smooth update
      scheduleFrame(() => {
        state.originalItems.forEach(item => {
          if (item.element instanceof HTMLElement) {
            item.element.style.display = '';
          }
        });
      });
      return;
    }

    const searchTerm = query.toLowerCase().trim();
    let visibleCount = 0;

    // Batch DOM updates using RAF
    scheduleFrame(() => {
      // Use document fragment approach - collect changes first
      /** @type {{ element: HTMLElement, display: string }[]} */
      const updates = [];

      state.originalItems.forEach(item => {
        const matches = item.title.includes(searchTerm) || item.channel.includes(searchTerm);

        if (item.element instanceof HTMLElement) {
          if (matches) {
            if (item.element.style.display === 'none') {
              updates.push({ element: item.element, display: '' });
            }
            visibleCount++;
          } else {
            if (item.element.style.display !== 'none') {
              updates.push({ element: item.element, display: 'none' });
            }
          }
        }
      });

      // Apply all updates in one batch to minimize reflows
      updates.forEach(update => {
        update.element.style.display = update.display;
      });

      // Update results count indicator if needed
      updateResultsCount(visibleCount, state.originalItems.length);
    });
  };

  // Update results count (optional visual feedback)
  const updateResultsCount = (/** @type {number} */ visible, /** @type {number} */ total) => {
    // Could add a results counter here if desired
    U?.logger?.debug?.(`[Playlist Search] Showing ${visible} of ${total} videos`);
  };

  // ── Video Deletion Feature ──

  /** Shared error-boundary wrapper for this module's flows. */
  const withErrorBoundary = U.createWithErrorBoundary('PlaylistSearch');

  /**
   * Toggle delete mode: show or hide checkboxes on playlist items
   */
  const toggleDeleteMode = withErrorBoundary(() => {
    state.deleteMode = !state.deleteMode;
    state.selectedItems.clear();

    const container = state.playlistPanel || getPlaylistContext()?.panel;
    if (!container) return;

    const toggleBtn = container.querySelector('.yp-playlist-delete-toggle');
    const deleteBar = container.querySelector('.yp-playlist-delete-bar');

    if (state.deleteMode) {
      if (toggleBtn instanceof HTMLElement) {
        toggleBtn.classList.add('active');
        toggleBtn.setAttribute('aria-pressed', 'true');
        toggleBtn.setAttribute('data-yp-tip', t('playlistDeleteModeExit'));
      }
      if (deleteBar instanceof HTMLElement) {
        deleteBar.hidden = false;
        deleteBar.classList.add('is-visible');
      }
      addCheckboxesToItems();
    } else {
      if (toggleBtn instanceof HTMLElement) {
        toggleBtn.classList.remove('active');
        toggleBtn.setAttribute('aria-pressed', 'false');
        toggleBtn.setAttribute('data-yp-tip', t('playlistDeleteMode'));
      }
      if (deleteBar instanceof HTMLElement) {
        deleteBar.hidden = true;
        deleteBar.classList.remove('is-visible');
      }
      removeCheckboxesFromItems();
    }
    updateDeleteBarState();
  }, 'toggleDeleteMode');

  /**
   * Add selection checkboxes to each playlist video item
   */
  const addCheckboxesToItems = withErrorBoundary(() => {
    const itemsRoot = state.itemsContainer || state.playlistPanel;
    if (!(itemsRoot && state.itemSelector)) return;

    const items = itemsRoot.querySelectorAll(state.itemSelector);

    // One scope per delete-mode round: the last round's checkbox
    // listeners and elements are released here.
    if (!uiScope) return;
    deleteScope?.dispose();
    const roundScope = uiScope.scope();
    deleteScope = roundScope;

    items.forEach((item, idx) => {
      if (item.querySelector('.yp-playlist-item-checkbox')) return;

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'yp-playlist-item-checkbox';
      checkbox.setAttribute('aria-label', t('playlistSelectVideo'));
      checkbox.dataset.index = String(idx);
      // Rows that load later rebuild the round; the selection survives it.
      checkbox.checked = state.selectedItems.has(item);

      const onSelectionChange = () => {
        // the selection unit is the playlist occurrence: this exact renderer
        // element plus its video-id at selection time. Duplicate renderers of
        // the same video are independent selection units; a staleness check at
        // delete time keeps a recycled element from dragging a different video
        // into the batch.
        if (checkbox.checked) {
          state.selectedItems.set(item, videoIdOf(item) || `item-${idx}`);
        } else {
          state.selectedItems.delete(item);
        }
        updateDeleteBarState();
      };

      // Owned by the delete-mode round: released with it.
      roundScope.listen(checkbox, 'change', onSelectionChange);
      roundScope.listen(checkbox, 'click', (/** @type {Event} */ e) => e.stopPropagation());

      // The item needs relative positioning for the checkbox; the round
      // gives it back together with the checkbox.
      const itemStyle = /** @type {HTMLElement} */ (item).style;
      const previousPosition = itemStyle.position;
      itemStyle.position = 'relative';
      item.insertBefore(checkbox, item.firstChild);
      roundScope.own(checkbox);
      roundScope.onDispose(() => {
        itemStyle.position = previousPosition;
      });
    });
  }, 'addCheckboxesToItems');

  /**
   * Remove all checkboxes from playlist items
   */
  const removeCheckboxesFromItems = withErrorBoundary(() => {
    // The round owns its checkboxes, their listeners and the item styling.
    deleteScope?.dispose();
    deleteScope = null;
    state.selectedItems.clear();
  }, 'removeCheckboxesFromItems');

  /**
   * Update delete action bar button state
   */
  const updateDeleteBarState = withErrorBoundary(() => {
    const container = state.playlistPanel || getPlaylistContext()?.panel;
    if (!container) return;

    const deleteBtn = container.querySelector('.yp-playlist-delete-selected');
    const countSpan = container.querySelector('.yp-playlist-selected-count');

    if (deleteBtn instanceof HTMLButtonElement) {
      deleteBtn.disabled = state.selectedItems.size === 0;
    }
    if (countSpan instanceof HTMLElement) {
      countSpan.textContent = t('playlistSelectedCount', {
        count: state.selectedItems.size,
      });
    }
  }, 'updateDeleteBarState');

  /**
   * Select all visible playlist items
   */
  const selectAllItems = withErrorBoundary(() => {
    const itemsRoot = state.itemsContainer || state.playlistPanel;
    if (!(itemsRoot && state.itemSelector)) return;
    const itemSelector = state.itemSelector;

    itemsRoot.querySelectorAll('.yp-playlist-item-checkbox').forEach(node => {
      if (!(node instanceof HTMLInputElement)) return;
      const item = node.closest(itemSelector);
      if (item && /** @type {HTMLElement} */ (rowOf(item)).style.display !== 'none') {
        node.checked = true;
        state.selectedItems.set(item, videoIdOf(item) || `item-${node.dataset.index}`);
      }
    });
    updateDeleteBarState();
  }, 'selectAllItems');

  /**
   * Clear all checkbox selections
   */
  const clearAllItems = withErrorBoundary(() => {
    const itemsRoot = state.itemsContainer || state.playlistPanel;
    if (!itemsRoot) return;

    itemsRoot.querySelectorAll('.yp-playlist-item-checkbox').forEach(node => {
      if (node instanceof HTMLInputElement) {
        node.checked = false;
      }
    });
    state.selectedItems.clear();
    updateDeleteBarState();
  }, 'clearAllItems');

  /**
   * selection token pinned to ONE queued occurrence. Virtualization
   * can recycle the renderer element between batch steps (the slot starts
   * displaying a DIFFERENT video); every destructive decision re-checks this
   * token, so a recycled renderer is never clicked.
   * @typedef {{
   *   item: Element,
   *   videoId: string,
   *   itemsRoot: Element,
   *   unique: boolean
   * }} PlaylistOccurrenceToken
   */

  const VIEW_MODEL_MENU_BUTTON =
    '.ytLockupMetadataViewModelMenuButton button, .shortsLockupViewModelHostOutsideMetadataMenu button';
  const MENU_ENTRY_SELECTOR = 'ytd-menu-service-item-renderer, yt-list-item-view-model';
  /** YouTube's trash icon; the same outline in both menu generations. */
  const TRASH_ICON_SELECTOR = 'path[d^="M19 3h-4V2a1 1 0 00-1-1h-4a1 1 0 00-1 1v1H5"]';

  /**
   * an occurrence token stays valid only while the SAME renderer keeps
   * showing the SAME recorded video inside the SAME playlist root.
   * @param {PlaylistOccurrenceToken} token
   * @returns {boolean}
   */
  const isOccurrenceValid = token =>
    !!token &&
    !!token.itemsRoot &&
    token.itemsRoot.contains(token.item) &&
    videoIdOf(token.item) === token.videoId;

  /**
   * Outcome contract for playlist item removal:
   *   - 'unconfirmed': the destructive click was sent and the DOM showed a
   *                    settled detach, but DOM evidence alone cannot prove the
   *                    server accepted the deletion because a recycled
   *                    renderer looks identical. Reported honestly, not as a
   *                    success.
   *   - 'not_removed': the click was sent but the item is still there
   *                    (backend did not accept it);
   *   - 'cancelled': refused before the destructive click (batch/Stop cancel,
   *                    stale context, or a recycled occurrence), so no click
   *                    was sent;
   *   - 'unknown': a click was sent but the evidence is inconsistent (item
   *                    re-appeared, context churn); not a success.
   * @typedef {{status: 'unconfirmed'|'not_removed'|'cancelled'|'unknown', clicked: boolean, detail: string}} PlaylistRemovalOutcome
   */

  /**
   * Find and click the native "Remove from playlist" menu option for a given
   * item. YouTube provides a three-dot menu on each playlist item; we click the
   * menu button, wait for the popup, then click the remove option.
   *
   * Contract:
   *   - the caller's cancellation predicate is honored at every await/poll and
   *     immediately before the destructive click; a popup that appears after
   *     the cancel is never clicked;
   *   - popup ownership: a popup qualifies as ours only if it became visible
   *     after our click (a fresh element, or a reused YouTube popup that was
   *     hidden before) and no foreign gesture was observed while we waited; an
   *     already-open foreign menu stays foreign;
   *   - completion evidence: our element must be gone from an unchanged
   *     playlist context whose container shrank. A DOM-only detach is identical
   *     for a real removal and a recycled renderer, so that evidence is
   *     reported as 'unconfirmed', never as a confirmed server success;
   *   - identity: when the caller passes an occurrence token, it is re-verified
   *     before the menu is opened, after the popup appears and immediately
   *     before the destructive click; a recycled renderer is refused without
   *     any click.
   *   - an already-sent remove click is observed to its real outcome; only
   *     not-yet-sent clicks are forbidden after a cancel.
   *
   * @param {Element} item - playlist video renderer element
   * @param {{ isCancelled?: () => boolean, token?: PlaylistOccurrenceToken }} [opts]
   *   - extra cancellation token (e.g. a batch-level predicate) and the
   *   occurrence identity token; combined with the operation-id based Stop flag
   * @returns {Promise<PlaylistRemovalOutcome>} The removal outcome (see the
   *   contract above; DOM evidence is never claimed as server success)
   */
  const removeItemViaMenu = (item, opts = {}) => {
    const opId = ++deleteOperationEpoch;
    const isCancelled =
      typeof opts?.isCancelled === 'function'
        ? () => (opts.isCancelled ? opts.isCancelled() : false) || opId <= cancelledAtEpoch
        : () => opId <= cancelledAtEpoch;
    return new Promise(resolve => {
      try {
        // Find the three-dot menu button (?)
        const menuBtn =
          item.querySelector('button#button[aria-label]') ||
          item.querySelector('yt-icon-button#button') ||
          item.querySelector('ytd-menu-renderer button') ||
          item.querySelector(VIEW_MODEL_MENU_BUTTON) ||
          item.querySelector('[aria-haspopup="menu"]') ||
          item.querySelector('button.yt-icon-button');

        if (!menuBtn) {
          playlistLogger?.warn?.('Playlist Search', 'Could not find menu button for item');
          resolve({
            status: 'unknown',
            clicked: false,
            detail: 'no menu button',
          });
          return;
        }

        // refuse BEFORE opening any menu when the recorded occurrence no
        // longer matches (virtualization recycled this renderer into another
        // video, or the playlist root was replaced). No destructive click.
        if (opts.token && !isOccurrenceValid(opts.token)) {
          playlistLogger?.warn?.(
            'Playlist Search',
            'Selected occurrence no longer matches its recorded video (recycled) — no click'
          );
          resolve({
            status: 'cancelled',
            clicked: false,
            detail: 'selected occurrence recycled',
          });
          return;
        }

        const POPUP_SELECTOR = 'tp-yt-paper-listbox, ytd-menu-popup-renderer, tp-yt-iron-dropdown';

        // Identity snapshot: completion is proven against this context.
        const routeAtStart = location.href;
        const parentAtStart = rowOf(item).parentElement;
        // Count only playlist-item-like siblings (elements showing a
        // video) so unrelated nodes (e.g. menu popups attached to the
        // same container) cannot mask the removal.
        const countItemLikeSiblings = () =>
          parentAtStart ? Array.from(parentAtStart.children).filter(c => videoIdOf(c)).length : -1;
        const siblingsAtStart = countItemLikeSiblings();

        /**
         * Visible in the layout sense: attached, not hidden, not display:none.
         * @param {Element} el
         * @returns {boolean}
         */
        const isPopupVisible = el => {
          if (!el?.isConnected) return false;
          if (el.hasAttribute?.('hidden')) return false;
          const style = document.defaultView?.getComputedStyle?.(el);
          if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
          return true;
        };

        // Ownership: snapshot popups visible BEFORE our click so we only
        // ever scan a popup that THIS click opened - never a foreign menu
        // that happened to be open (e.g. a popup from another UI surface).
        const visibleBefore = new Set(
          Array.from(document.querySelectorAll(POPUP_SELECTOR)).filter(isPopupVisible)
        );

        // bind the popup to our gesture. While we wait, any click on an
        // element outside our item means another surface opened a menu, so the
        // next fresh popup is foreign for this item and must never be acted
        // on. Our own menuBtn.click() has already finished dispatching by the
        // time this watcher registers (element.click() is synchronous).
        let foreignClickObserved = false;
        /**
         * @param {Event} e
         */
        const onForeignClick = e => {
          if (e.target instanceof Node && !item.contains(e.target)) foreignClickObserved = true;
        };
        const cm = window.YouTubePlusCleanupManager;
        const watcherKey = cm.registerListener(document, 'click', onForeignClick, true, true);
        const stopForeignWatcher = () => {
          if (watcherKey) cm.unregisterListener?.(watcherKey);
        };

        // every refusal path closes our popup, stops the foreign
        // watcher and reports the outcome WITHOUT any destructive click.
        const refuse = (
          /** @type {'cancelled'|'unknown'} */ status,
          /** @type {string} */ detail,
          /** @type {string} */ warnText
        ) => {
          stopForeignWatcher();
          document.body.click();
          if (warnText) playlistLogger?.warn?.('Playlist Search', warnText);
          resolve({ status, clicked: false, detail });
        };

        // The popup is stale when a cancel arrived, another surface
        // clicked meanwhile, the popup vanished, the renderer is detached OR
        // displays a different video (recycled), or the route
        // changed. Such a context must never receive a destructive click.
        const isStaleContext = /** @type {(ourPopup: Element) => boolean} */ (
          ourPopup =>
            isCancelled() ||
            foreignClickObserved ||
            !isPopupVisible(ourPopup) ||
            !document.contains(item) ||
            (opts.token && !isOccurrenceValid(opts.token)) ||
            location.href !== routeAtStart
        );

        // The removal action is the one entry with YouTube's trash icon. Its
        // label carries the playlist's own name ("Remove from <name>") in the
        // language of the page, so the text cannot identify it. No icon, or
        // more than one, means no click: a wrong action is worse than none.
        const findPlaylistRemoveAction = (/** @type {Element} */ ourPopup) => {
          const icons = Array.from(ourPopup.querySelectorAll(TRASH_ICON_SELECTOR));
          const entries = new Set(icons.map(icon => icon.closest(MENU_ENTRY_SELECTOR)));
          const [entry] = entries;
          if (entries.size !== 1 || !entry || !isPopupVisible(entry)) return null;
          // View-model entries listen on their inner button.
          return entry.querySelector('button[role="menuitem"]') || entry;
        };

        /**
         * Outcome contract (see the typedef above):
         *   - 'unconfirmed': click sent, DOM showed a settled detach; DOM
         *                    evidence alone cannot prove server acceptance;
         *   - 'not_removed': the click was sent but the item is still there;
         *   - 'cancelled': refused before the destructive click (no click
         *                    sent);
         *   - 'unknown': a click was sent but the evidence is inconsistent;
         *                    not a success.
         */

        // the option click only counts as success once THIS item is
        // actually detached AND stays detached in an unchanged playlist
        // context whose container shrank (two consecutive polls ≥250ms
        // apart). Navigation/virtualization removals are not claimed as
        // success, and a re-attached renderer resets the evidence.
        const confirmRemoval = () => {
          if (location.href !== routeAtStart) return false;
          // YouTube may keep the element and show the next video in it.
          const movedOn = !!opts.token && videoIdOf(item) !== opts.token.videoId;
          if (document.contains(item) && !movedOn) return false;
          if (!parentAtStart?.isConnected) return false;
          return countItemLikeSiblings() < siblingsAtStart;
        };
        const waitForRemoval = (
          /** @type {number} */ deadlineMs,
          /** @type {(outcome: PlaylistRemovalOutcome) => void} */ onDone
        ) => {
          const started = Date.now();
          // the settle-state machine tracks whether the removal evidence
          // (detach + shrink) held for the full window; churn resets it.
          let firstConfirmedAt = -1;
          const observeEvidence = () => {
            if (confirmRemoval()) {
              if (firstConfirmedAt < 0) {
                firstConfirmedAt = Date.now();
                return 'pending';
              }
              return Date.now() - firstConfirmedAt >= 250 ? 'settled' : 'pending';
            }
            // The renderer re-appeared (virtualization churn) or the context
            // changed mid-confirmation, so the evidence is inconsistent.
            if (firstConfirmedAt >= 0) firstConfirmedAt = -1;
            return 'unsettled';
          };
          const finish = (
            /** @type {'unconfirmed'|'not_removed'|'unknown'} */ status,
            /** @type {string} */ detail
          ) => {
            stopForeignWatcher();
            onDone({ status, clicked: true, detail });
          };
          const poll = () => {
            // An already-sent click is observed to its real outcome even
            // after a cancel; only new clicks are refused.
            if (observeEvidence() === 'settled') {
              // DOM-only evidence (detach + shrink) is identical for a real
              // server removal and a recycled renderer, so it is reported as
              // unconfirmed, never as a confirmed server deletion.
              finish('unconfirmed', 'removal observed in DOM; server acceptance unverified');
              return;
            }
            if (Date.now() - started >= deadlineMs) {
              if (firstConfirmedAt >= 0) {
                finish('unknown', 'removal evidence never settled');
              } else {
                finish('not_removed', 'item still attached after deadline');
              }
              return;
            }
            deleteTimeout(poll, 100);
          };
          poll();
        };

        // Click the menu button to open popup
        /** @type {HTMLElement} */ (menuBtn).click();

        // Ownership: poll for a popup that became visible after our click, a
        // fresh element or a reused YouTube popup that was hidden before. An
        // already-open foreign menu stays foreign; a popup that appears after
        // a foreign gesture is never scanned for this item.
        /** @typedef {Element | { cancelled: boolean } | null} PopupResult */
        const POPUP_WAIT_MS = 2000;
        const MENU_RENDER_MS = 600;
        const popupPollStarted = Date.now();
        let popupSeenAt = -1;
        /** @type {Element | null} */
        let lastAction = null;
        const findOurPopup = () =>
          Array.from(document.querySelectorAll(POPUP_SELECTOR)).find(
            p => isPopupVisible(p) && !visibleBefore.has(p)
          ) || null;
        // The sheet opens before its entries render: it is ready once the
        // removal entry is there and is still the same one a poll later.
        const isMenuReady = (/** @type {Element} */ popup) => {
          const action = findPlaylistRemoveAction(popup);
          const settled = action !== null && action === lastAction;
          lastAction = action;
          if (popupSeenAt < 0) popupSeenAt = Date.now();
          return settled || Date.now() - popupSeenAt >= MENU_RENDER_MS;
        };
        const waitForOurPopup = (/** @type {(popup: PopupResult) => void} */ onDone) => {
          const poll = () => {
            // honor the cancellation at every poll.
            if (isCancelled()) {
              onDone({ cancelled: true });
              return;
            }
            const popup = findOurPopup();
            if (popup && isMenuReady(popup)) {
              onDone(popup);
              return;
            }
            if (Date.now() - popupPollStarted >= POPUP_WAIT_MS) {
              onDone(null);
              return;
            }
            deleteTimeout(poll, 100);
          };
          poll();
        };

        /**
         * Handle the settled popup result. Every refusal path closes our menu
         * and reports WITHOUT a destructive click; the destructive click is
         * the LAST step, behind the second identity gate.
         * @param {PopupResult} ourPopup
         */
        const handlePopupOutcome = ourPopup => {
          if (ourPopup && 'cancelled' in ourPopup && ourPopup.cancelled) {
            // cancelled while waiting: close any menu that appeared and
            // report failure without any destructive click.
            refuse(
              'cancelled',
              'cancelled before popup',
              'Item removal cancelled while waiting for the menu'
            );
            return;
          }
          if (!(ourPopup instanceof Element)) {
            refuse(
              'unknown',
              'no popup appeared',
              'Could not open item menu (slow popup or foreign menu open)'
            );
            return;
          }

          // Re-check context identity immediately before the destructive
          // click: the popup may be stale by now (item recycled by
          // virtualization, foreign gesture, a cancel that arrived while the
          // popup was being detected, or a mismatched occurrence token).
          if (isStaleContext(ourPopup)) {
            refuse(
              'cancelled',
              'stale context',
              'Menu context stale (cancel, foreign gesture, or item recycled) — no destructive click'
            );
            return;
          }

          const removeOption = findPlaylistRemoveAction(ourPopup);
          if (!removeOption) {
            // No exact playlist-removal action in OUR popup: close it, no
            // destructive click (wrong action is worse than none).
            refuse(
              'unknown',
              'no exact playlist remove action',
              'No single removal action in the menu — refusing to guess'
            );
            return;
          }
          // the last identity gate, directly before the destructive click.
          // Nothing between here and .click() may act on a renderer that now
          // displays another video. The same stale predicate is re-run
          // (cancel, foreign gesture, popup visibility, recycled occurrence,
          // route).
          if (isStaleContext(ourPopup)) {
            refuse(
              'cancelled',
              'occurrence recycled before destructive click',
              'Occurrence recycled or cancelled just before the destructive click — refusing'
            );
            return;
          }
          /** @type {HTMLElement} */ (removeOption).click();
          // The remove click is now SENT: cancellation cannot un-send it.
          // We keep observing the real outcome; only new clicks are
          // forbidden, and the foreign watcher is not needed now.
          stopForeignWatcher();

          // A settled DOM detach is reported honestly as
          // unconfirmed (never a confirmed server success); any other
          // outcome closes our popup and is reported as-is.
          const reportOutcome = /** @type {(outcome: PlaylistRemovalOutcome) => void} */ (
            outcome => {
              if (outcome.status === 'unconfirmed') {
                resolve(outcome);
                return;
              }
              document.body.click();
              playlistLogger?.warn?.(
                'Playlist Search',
                `Remove option clicked but item was not confirmed removed (${outcome.status})`
              );
              resolve(outcome);
            }
          );
          waitForRemoval(2000, reportOutcome);
        };

        waitForOurPopup(ourPopup => {
          try {
            handlePopupOutcome(ourPopup);
          } catch (err) {
            window.YouTubePlusErrorBoundary.logError(
              err instanceof Error ? err : new Error(String(err)),
              { context: 'removeItemViaMenu:findOption' }
            );
            logS(err);
            refuse('unknown', 'error', '');
          }
        });
      } catch (err) {
        window.YouTubePlusErrorBoundary.logError(
          err instanceof Error ? err : new Error(String(err)),
          { context: 'removeItemViaMenu' }
        );
        logS(err);
        resolve({ status: 'unknown', clicked: false, detail: 'error' });
      }
    });
  };

  const rowsShowing = (/** @type {Element} */ itemsRoot, /** @type {string} */ videoId) =>
    Array.from(itemsRoot.querySelectorAll(state.itemSelector || '')).filter(
      row => videoIdOf(row) === videoId
    );

  /**
   * After a removal YouTube can reuse the row elements, so each selected video
   * moves one element up. Follow it only when it was the one row of its video
   * at the start and still is: of two copies nobody could tell which moved.
   * @param {PlaylistOccurrenceToken} token
   * @returns {PlaylistOccurrenceToken | null}
   */
  const locateOccurrence = token => {
    if (isOccurrenceValid(token)) return token;
    const rows = token.unique ? rowsShowing(token.itemsRoot, token.videoId) : [];
    return rows.length === 1 ? { ...token, item: rows[0] } : null;
  };

  /**
   * Run the sequential removal batch over OCCURRENCE TOKENS. Each
   * step re-checks the recorded identity before opening any menu; a recycled
   * renderer is skipped WITHOUT any click. Only clicks that were actually
   * sent are counted; a settled DOM detach is reported as unconfirmed, never
   * as a confirmed server deletion.
   * @param {PlaylistOccurrenceToken[]} toDelete
   * @returns {Promise<{unconfirmedCount: number, failCount: number, unknownCount: number, refusedCount: number}>}
   */
  const runRemovalBatch = async toDelete => {
    let unconfirmedCount = 0;
    let failCount = 0;
    let unknownCount = 0;
    let refusedCount = 0;
    for (const selected of toDelete) {
      // stop the batch when navigation or the Stop button cancelled it.
      if (deleteCancelled) break;
      // the recorded occurrence must still match before any menu is opened;
      // a mid-batch recycle is skipped without a destructive click.
      const token = locateOccurrence(selected);
      if (!token) {
        refusedCount++;
        playlistLogger?.warn?.(
          'Playlist Search',
          'Selected occurrence changed mid-batch — skipped without clicking'
        );
        continue;
      }
      const outcome = await removeItemViaMenu(token.item, { token });
      if (outcome.status === 'unconfirmed') {
        unconfirmedCount++;
      } else if (outcome.status === 'unknown') {
        unknownCount++;
      } else if (outcome.status === 'cancelled') {
        // Refused before the destructive click (cancel, stale context or a
        // mid-operation recycle), so nothing was deleted by this step.
        refusedCount++;
      } else {
        failCount++;
      }
      // Delay between actions to let YouTube process
      await new Promise(r => deleteTimeout(() => r(undefined), config.deleteDelay));
    }
    return { unconfirmedCount, failCount, unknownCount, refusedCount };
  };

  /**
   * resolve the selected occurrences to delete. Each queue entry carries its
   * identity token (element + recorded videoId + items root); an entry is
   * skipped without any click when its renderer vanished or was recycled by
   * virtualization (its current video-id differs from the recorded one).
   * Clicking it would act on whatever now occupies that slot.
   * @param {Element} itemsRoot
   * @returns {{toDelete: PlaylistOccurrenceToken[], staleCount: number}}
   */
  const resolveSelectedOccurrences = itemsRoot => {
    const toDelete = [];
    let staleCount = 0;
    for (const [item, videoIdAtSelection] of state.selectedItems) {
      if (!itemsRoot.contains(item) || videoIdOf(item) !== videoIdAtSelection) {
        staleCount++;
        continue;
      }
      const unique = rowsShowing(itemsRoot, videoIdAtSelection).length === 1;
      toDelete.push({ item, videoId: videoIdAtSelection, itemsRoot, unique });
    }
    if (staleCount > 0) {
      playlistLogger?.warn?.(
        'Playlist Search',
        `${staleCount} selected occurrence(s) no longer match their recorded video — skipped without clicking`
      );
    }
    return { toDelete, staleCount };
  };

  /**
   * Delete selected videos from the playlist sequentially
   */
  const deleteSelectedItems = withErrorBoundary(async () => {
    if (state.isDeleting || state.selectedItems.size === 0) return;

    const count = state.selectedItems.size;
    // own focus-trapped dialog instead of the page-blocking
    // native confirm; the message goes through the dictionary interpolation.
    const confirmed = await U.confirmDialog({
      message: t('playlistDeleteConfirm', { count }),
      confirmLabel: t('confirm'),
      cancelLabel: t('cancel'),
    });
    if (!confirmed) return;

    // the per-item operations already honor the Stop flag via
    // their operation ids (cancelBatchDeletion pins cancelledAtEpoch).
    deleteCancelled = false;
    state.isDeleting = true;
    const stopBtn = qs('.yp-playlist-delete-cancel');
    if (stopBtn instanceof HTMLElement) stopBtn.hidden = false;
    const itemsRoot = state.itemsContainer || state.playlistPanel;
    if (!(itemsRoot && state.itemSelector)) {
      state.isDeleting = false;
      if (stopBtn) /** @type {HTMLElement} */ (stopBtn).hidden = true;
      return;
    }

    const { toDelete, staleCount } = resolveSelectedOccurrences(itemsRoot);

    const { unconfirmedCount, failCount, unknownCount, refusedCount } =
      await runRemovalBatch(toDelete);

    state.isDeleting = false;
    deleteCancelled = false;
    if (stopBtn) /** @type {HTMLElement} */ (stopBtn).hidden = true;
    state.selectedItems.clear();

    // Re-collect items after deletion
    uiScope?.timeout(() => {
      collectOriginalItems();
      if (state.deleteMode) {
        addCheckboxesToItems();
      }
      updateDeleteBarState();
    }, 500);

    // Notify user.
    // A settled DOM detach cannot prove server acceptance, so the batch never
    // reports confirmed removals; every sent click lands in the
    // unconfirmed/failed buckets and is visible in the log line below.
    const unconfirmedTotal = unconfirmedCount + unknownCount + refusedCount + staleCount;
    const msg =
      failCount > 0 || unconfirmedTotal > 0
        ? t('playlistDeletePartial', {
            success: 0,
            fail: failCount + unconfirmedTotal,
          })
        : t('playlistDeleteSuccess', { count: 0 });
    // The rows that went away speak for themselves; say when some stayed.
    const kept = failCount + unknownCount + refusedCount + staleCount;
    if (kept > 0) {
      U.NotificationManager?.show?.(
        t('playlistDeletePartial', { success: unconfirmedCount, fail: kept }),
        { type: 'error' }
      );
    }
    // unconfirmed outcomes are visible in the log, not hidden in "failed".
    U?.logger?.debug?.(
      `[Playlist Search] ${msg}${unconfirmedTotal ? ` (unconfirmed: ${unconfirmedTotal})` : ''}`
    );
  }, 'deleteSelectedItems');

  /**
   * Whether YouTube shows this playlist as someone else's: signed out, an
   * endless mix, or one with a button that saves it to the library. Unknown
   * page data counts as the user's own, so deleting is never hidden by mistake.
   * @returns {boolean}
   */
  const isForeignPlaylist = () => {
    const page = /** @type {{ ytcfg?: { get?: (key: string) => unknown } }} */ (
      /** @type {unknown} */ (U.getPageWindow())
    );
    if (page.ytcfg?.get?.('LOGGED_IN') === false) return true;
    const host = /** @type {(Element & { data?: Record<string, unknown> }) | null | undefined} */ (
      state.isPlaylistPage ? state.playlistPanel?.closest('ytd-browse') : state.playlistPanel
    );
    const data = host?.data;
    if (!data) return false;
    if (data.isInfinite === true) return true;
    const savesThis = (/** @type {unknown} */ node) => {
      if (!node || typeof node !== 'object') return false;
      const { likeEndpoint } =
        /** @type {{ likeEndpoint?: { target?: { playlistId?: string } } }} */ (node);
      if (likeEndpoint?.target?.playlistId === state.currentPlaylistId) return true;
      return Object.values(node).some(savesThis);
    };
    return [data.header, data.sidebar, data.menu, data.playlistButtons].some(savesThis);
  };

  /**
   * Add delete mode toggle button and action bar to the search UI
   * @param {HTMLElement} searchContainer - The .yp-playlist-search container
   */
  const addDeleteUI = (/** @type {HTMLElement} */ searchContainer) => {
    if (!searchContainer) return;
    if (!uiScope) return;
    if (searchContainer.querySelector('.yp-playlist-delete-toggle')) return;
    if (isForeignPlaylist()) return;
    const scope = uiScope;

    // Toggle button (trash icon) next to the search input
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'yp-playlist-delete-toggle';
    toggleBtn.setAttribute('aria-pressed', 'false');
    toggleBtn.setAttribute('aria-label', t('playlistDeleteMode'));
    toggleBtn.setAttribute('data-yp-tip', t('playlistDeleteMode'));
    U.renderTemplateClone(
      toggleBtn,
      `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
           stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="3 6 5 6 21 6"/>
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
        <line x1="10" y1="11" x2="10" y2="17"/>
        <line x1="14" y1="11" x2="14" y2="17"/>
      </svg>
    `
    );
    // Owned by the UI instance; released together with the rebuilt bar.
    scope.listen(toggleBtn, 'click', toggleDeleteMode);

    // Wrap search input and toggle in a flex container
    const inputWrapper = document.createElement('div');
    inputWrapper.className = 'yp-playlist-input-row';
    const searchInput = searchContainer.querySelector('.yp-playlist-search-input');
    if (searchInput) {
      if (searchInput.parentNode) {
        searchInput.parentNode.insertBefore(inputWrapper, searchInput);
      }
      inputWrapper.appendChild(searchInput);
      inputWrapper.appendChild(toggleBtn);
    }

    // Action bar (hidden initially)
    const deleteBar = document.createElement('div');
    deleteBar.className = 'yp-playlist-delete-bar';
    deleteBar.hidden = true;

    const countSpan = document.createElement('span');
    countSpan.className = 'yp-playlist-selected-count';
    countSpan.textContent = t('playlistSelectedCount', { count: 0 });

    const createBtn = (
      /** @type {string} */ label,
      /** @type {string} */ cls,
      /** @type {(ev: Event) => void} */ onClick
    ) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      btn.className = `yp-playlist-delete-action ${cls}`;
      // Owned by the UI instance; released together with the rebuilt bar.
      scope.listen(btn, 'click', onClick);
      return btn;
    };

    const selectAllBtn = createBtn(t('selectAll'), 'yp-playlist-select-all', selectAllItems);
    const clearAllBtn = createBtn(t('clearAll'), 'yp-playlist-clear-all', clearAllItems);
    const deleteBtn = createBtn(
      t('deleteSelected'),
      'yp-playlist-delete-selected',
      deleteSelectedItems
    );
    deleteBtn.disabled = true;

    // Stop button - visible only while a batch deletion is running.
    const stopBtn = createBtn(t('cancel'), 'yp-playlist-delete-cancel', () => {
      cancelBatchDeletion();
    });
    stopBtn.hidden = true;

    deleteBar.append(countSpan, selectAllBtn, clearAllBtn, deleteBtn, stopBtn);
    searchContainer.appendChild(deleteBar);
  };

  // Clean up search UI
  const cleanup = () => {
    // navigation away or unload cancels a running batch.
    cancelBatchDeletion();
    // Items hidden by the filter belong to YouTube; show them again.
    for (const item of state.originalItems) {
      /** @type {HTMLElement} */ (item.element).style.display = '';
    }
    state.isDeleting = false;
    state.deleteMode = false;
    state.selectedItems.clear();

    // The search bar group owns the bar, its listeners, the delete round and
    // the item watch.
    uiScope?.dispose();
    uiScope = null;
    deleteScope = null;
    frameRelease = null;
    state.rootSubId = null;

    state.searchInput = null;
    state.originalItems = [];
    state.currentPlaylistId = null;
    state.itemsContainer = null;
    state.itemSelector = null;
    state.itemTagName = null;
    state.playlistPanel = null;
    state.isPlaylistPage = false;
  };

  // Rebuild or remove the search bar for the current route. Single source
  // for navigation events and the initial feature start.
  const syncToRoute = () => {
    const ctx = psCtx;
    if (!(ctx && shouldRunOnThisPage())) {
      cleanup();
      return;
    }
    const newPlaylistId = getCurrentPlaylistId();

    // If playlist hasn't changed and UI exists, no action needed
    if (newPlaylistId === state.currentPlaylistId && qs('.yp-playlist-search')) {
      return;
    }

    cleanup();
    if (!newPlaylistId) return;

    const targetSelector = isPlaylistPage()
      ? `ytd-playlist-video-list-renderer #contents, ${VIEW_MODEL_ITEM}`
      : 'ytd-playlist-panel-renderer #items';
    U.waitForElement(targetSelector, 1500).finally(() => {
      // A stop or restart between the wait and the build must not build.
      if (ctx.active && ctx === psCtx) addSearchUI();
    });
  };

  // Navigation settles before the playlist panel renders; one rebuild per burst.
  /** @type {(() => void) | null} */
  let navigationRelease = null;
  const handleNavigation = () => {
    navigationRelease?.();
    navigationRelease =
      psCtx?.timeout(() => {
        navigationRelease = null;
        syncToRoute();
      }, 250) || null;
  };

  // Feature start/stop under the FeatureLifecycle contract.
  /** @param {YouTubePlusFeatureContext} ctx */
  const start = ctx => {
    psCtx = ctx;
    // The search/delete style bundle lives only while the feature runs.
    ctx.style(
      'playlist-delete',
      window.YouTubePlusDesignSystem?.getStyle?.('playlist-delete') || ''
    );
    ctx.onNavigate(handleNavigation);
    // The queue panel can appear or be re-rendered without a navigation
    // (Add to queue mid-video, a late render after the initial wait). Any
    // change inside the panel while no bar exists schedules one rebuild.
    const coordinator = window.YouTubePlusMutationCoordinator;
    const panelSubId = coordinator?.subscribeRoot?.(
      'playlist-search-panel',
      () => {
        if (ctx === psCtx && !qs('.yp-playlist-search')) handleNavigation();
      },
      { selector: `ytd-playlist-panel-renderer, ${VIEW_MODEL_ITEM}` }
    );
    if (panelSubId) ctx.onDispose(() => coordinator.unsubscribe(panelSubId));
    // Not `beforeunload`: external-app links fire it on a page that stays.
    ctx.listen(
      window,
      'pagehide',
      (/** @type {Event} */ event) => {
        if (!(/** @type {PageTransitionEvent} */ (event).persisted)) cleanup();
      },
      { passive: true }
    );
    ctx.onDispose(() => {
      navigationRelease = null;
    });
    syncToRoute();
  };

  const stop = () => {
    psCtx = null;
    cleanup();
  };

  // The routing helpers and deletion flow are internal; the entry points are
  // handed to tests out of band.
  // @test-only:start
  U?.exposeTestHooks?.('YouTubePlusPlaylistSearch', {
    isPlaylistPage,
    shouldRunOnThisPage,
    isRelevantRoute,
    getCurrentPlaylistId,
    getPlaylistDisplayName,
    getPlaylistContext,
    deleteSelectedItems,
    removeItemViaMenu,
    cancelBatchDeletion,
  });
  // @test-only:end

  const playlistSearchFeature = window.YouTubePlusFeatureRegistry?.FeatureLifecycle?.define?.({
    id: 'playlist-search',
    settingsKey: 'enablePlaylistSearch',
    start,
    stop,
  });

  // Starts the feature when its setting is on, then follows the setting.
  U.onDomReady(() => playlistSearchFeature?.sync());
})();
