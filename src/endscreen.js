// Hides end-screen cards and overlays while the `endscreen` setting and the Hide
// group (`enableHide`) are on; `endscreenParts` picks which parts go.
(function () {
  const U = window.YouTubeUtils;
  const { $, $$ } = U || {};
  const logS = window.YouTubePlusMakeLogS('Endscreen');

  /** @typedef {'videos' | 'channel' | 'links' | 'cards' | 'watermark'} EndscreenPart */

  /**
   * Selectors per part of the end screen. The end-screen elements share
   * `.ytp-ce-element`; each kind carries its own class.
   * @type {Readonly<Record<EndscreenPart, string>>}
   */
  const PARTS = Object.freeze({
    videos: '.ytp-ce-element.ytp-ce-video,.ytp-ce-element.ytp-ce-playlist',
    channel: '.ytp-ce-element.ytp-ce-channel',
    links: '.ytp-ce-element.ytp-ce-website,.ytp-ce-element.ytp-ce-merchandise',
    // Includes the `.teaser-carousel` variant alongside the other card overlays.
    cards:
      '.ytp-cards-teaser,.teaser-carousel,.ytp-cards-button,.iv-drawer,.video-annotations,.ytp-cards-teaser-text',
    watermark: '.iv-branding',
  });
  /** With every end-screen kind on, the generic classes also catch kinds without a part. */
  const ALL_ELEMENTS =
    '.ytp-ce-element-show,.ytp-ce-element,.ytp-endscreen-element,.ytp-ce-covering-overlay';
  const PART_KEYS = /** @type {Array<EndscreenPart>} */ (Object.keys(PARTS));

  const CONFIG = {
    debounceMs: 32,
    batchSize: 20,
  };
  const STYLE_ID = 'end-screen-remover';
  const SETTINGS_KEY = 'endscreen';
  const PARTS_KEY = 'endscreenParts';
  const store = () => window.YouTubePlusSettingsStore;

  /** @returns {Record<EndscreenPart, boolean>} */
  const readParts = () => {
    const raw =
      /** @type {Partial<Record<EndscreenPart, boolean>> | undefined} */ (
        store()?.get?.(PARTS_KEY)
      ) || {};
    return /** @type {Record<EndscreenPart, boolean>} */ (
      Object.fromEntries(PART_KEYS.map(k => [k, raw[k] !== false]))
    );
  };

  /**
   * The selector list for the parts that are on; empty when none is.
   * @param {Record<EndscreenPart, boolean>} parts
   * @returns {string}
   */
  const selectorsFor = parts => {
    const list = PART_KEYS.filter(k => parts[k]).map(k => PARTS[k]);
    if (parts.videos && parts.channel && parts.links) list.unshift(ALL_ELEMENTS);
    return list.join(',');
  };

  /** Current selector list; set when the feature starts. */
  let activeSelectors = '';

  const state = {
    removeCount: 0,
    lastCheck: 0,
  };

  /** @type {YouTubePlusFeatureContext | null} */
  let endCtx = null;

  /**
   * @param {HTMLElement[]} elements
   */
  const fastRemove = elements => {
    const len = Math.min(elements.length, CONFIG.batchSize);
    for (let i = 0; i < len; i++) {
      const el = elements[i];
      if (el?.isConnected) {
        el.style.display = 'none';
        el.style.visibility = 'hidden';
        try {
          el.remove();
          state.removeCount++;
        } catch (_e) {
          logS(_e);
        }
      }
    }
  };

  /**
   * Remove end-screen elements from the DOM while the feature runs.
   * @param {{ force?: boolean }} [opts] - `force` bypasses the debounce guard
   *   (the initial pass in start and programmatic calls).
   */
  const removeEndScreens = opts => {
    if (!endCtx) return;
    if (!opts?.force) {
      const now = performance.now();
      if (now - state.lastCheck < CONFIG.debounceMs) return;
      state.lastCheck = now;
    }

    if (!activeSelectors) return;
    const elements = $$(activeSelectors);
    if (elements.length) fastRemove(/** @type {HTMLElement[]} */ (elements));
  };

  /**
   * The DOM exposes `className` as a string on HTML elements and as an
   * `SVGAnimatedString` on SVG elements. In Firefox some nodes have
   * `className === undefined`.
   * @param {{ className?: string | SVGAnimatedString }} node
   * @returns {string}
   */
  const getClassNameValue = node => {
    const className = node?.className;
    if (typeof className === 'string') return className;
    if (className && typeof className === 'object' && 'baseVal' in className) {
      return className.baseVal || '';
    }
    return '';
  };

  /**
   * Check if node is relevant for end screen removal
   * @param {Node} node - DOM node to check
   * @returns {boolean} True if relevant
   */
  const isRelevantNode = node => {
    if (!(node instanceof Element)) return false;

    const classNameValue = getClassNameValue(node);
    return Boolean(classNameValue.includes('ytp-') || node.querySelector?.('.ytp-ce-element'));
  };

  /**
   * Check if mutations contain relevant changes
   * @param {MutationRecord[]} mutations
   * @returns {boolean} True if has relevant changes
   */
  const hasRelevantChanges = mutations => {
    for (const { addedNodes } of mutations) {
      for (const node of addedNodes) {
        if (isRelevantNode(node)) return true;
      }
    }
    return false;
  };

  /**
   * Watch the player for new end-screen elements; owned by the feature.
   * @param {YouTubePlusFeatureContext} ctx
   */
  const watchPlayer = ctx => {
    const coordinator = window.YouTubePlusMutationCoordinator;
    if (!coordinator?.subscribeRoot) return;

    /** @type {(() => void) | null} */
    let pending = null;
    const scheduleRemove = () => {
      if (pending) return;
      pending = ctx.timeout(() => {
        pending = null;
        removeEndScreens();
      }, CONFIG.debounceMs);
    };

    const subId = 'endscreen::observer';
    coordinator.subscribeRoot(
      subId,
      /** @param {MutationRecord[]} mutations */ mutations => {
        if (hasRelevantChanges(mutations)) scheduleRemove();
      },
      {
        selector:
          '#movie_player, .ytp-ce-element, .ytp-endscreen-element, .ytp-cards-teaser, .ytp-cards-button, .iv-drawer, .iv-branding, .video-annotations',
        childList: true,
        attributes: false,
        subtree: true,
      }
    );
    ctx.onDispose(() => coordinator.unsubscribe?.(subId));
    ctx.onNavigate(scheduleRemove);
  };

  const endscreenFeature = window.YouTubePlusFeatureRegistry?.FeatureLifecycle?.define?.({
    id: 'endscreen',
    settingsKey: SETTINGS_KEY,
    // End-screen overlays render inside the watch page's player only.
    routes: ['watch'],
    // The Hide group's master switch turns this off too.
    when: () => store()?.get?.('enableHide') !== false,
    start(/** @type {YouTubePlusFeatureContext} */ ctx) {
      activeSelectors = selectorsFor(readParts());
      if (!activeSelectors) return;
      endCtx = ctx;
      ctx.style(
        STYLE_ID,
        `${activeSelectors}{display:none!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important;transform:scale(0)!important}`
      );
      removeEndScreens({ force: true });
      watchPlayer(ctx);
    },
    stop() {
      endCtx = null;
      activeSelectors = '';
    },
  });

  // A changed part list rebuilds the stylesheet; the Hide master re-evaluates `when`.
  store()?.subscribe?.(PARTS_KEY, () => endscreenFeature?.restart());
  store()?.subscribe?.('enableHide', () => endscreenFeature?.sync());

  // Settings UI (works while the feature is off)

  /**
   * The end-screen switch and its parts, rendered into the Hide group's slot.
   * The checkboxes carry `data-setting`, so the settings window saves them
   * with the rest of its working copy.
   */
  const addSettingsUI = () => {
    const host = $('.endscreen-settings-slot');
    if (!host) return;

    const t = (/** @type {string} */ k) => YouTubeUtils.t(k);
    const esc = window.YouTubeSafeDOM.escapeHTML;
    const enabled = store()?.get?.(SETTINGS_KEY) !== false;
    const parts = readParts();
    /** @type {Record<EndscreenPart, [string, string]>} */
    const labels = {
      videos: [t('endscreenVideosLabel'), t('endscreenVideosDesc')],
      channel: [t('endscreenChannelLabel'), t('endscreenChannelDesc')],
      links: [t('endscreenLinksLabel'), t('endscreenLinksDesc')],
      cards: [t('endscreenCardsLabel'), t('endscreenCardsDesc')],
      watermark: [t('endscreenWatermarkLabel'), t('endscreenWatermarkDesc')],
    };
    const removed = state.removeCount
      ? ` ${t('removedSuffix').replace('{n}', String(state.removeCount))}`
      : '';
    const rows = PART_KEYS.map(
      k => `
            <div class="yp-settings-item">
              <div>
                <label class="yp-settings-item-label">${esc(labels[k][0])}</label>
                <div class="yp-settings-item-description">${esc(labels[k][1])}</div>
              </div>
              <input type="checkbox" class="yp-settings-checkbox" data-setting="${PARTS_KEY}.${k}" ${parts[k] ? 'checked' : ''}>
            </div>`
    ).join('');
    const container = document.createElement('div');
    container.className = 'endscreen-settings';
    U.renderTemplateClone(
      container,
      `
        <div class="yp-settings-item yp-settings-item--with-submenu">
          <div>
            <label class="yp-settings-item-label">${esc(t('endscreenHideLabel'))}</label>
            <div class="yp-settings-item-description">${esc(t('endscreenHideDesc') + removed)}</div>
          </div>
          <div class="yp-settings-item-actions">
            <button type="button" class="yp-submenu-toggle" data-submenu="endscreen" aria-label="${esc(t('toggleSubmenu'))}" aria-expanded="${enabled}" ${enabled ? '' : 'disabled'} style="display:${enabled ? 'inline-flex' : 'none'};">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </button>
            <input type="checkbox" class="yp-settings-checkbox" data-setting="${SETTINGS_KEY}" ${enabled ? 'checked' : ''}>
          </div>
        </div>
        <div class="endscreen-submenu" data-submenu="endscreen" style="display:${enabled ? 'block' : 'none'};">
          <div class="glass-card yp-settings-submenu-card">${rows}
          </div>
        </div>
      `
    );
    host.replaceWith(container);
  };

  const cm = window.YouTubePlusCleanupManager;
  /** @param {() => void} fn @param {number} ms */
  const later = (fn, ms) => cm.timeout(fn, ms);

  cm.registerListener(
    document,
    'youtube-plus-settings-modal-opened',
    () => later(addSettingsUI, 25),
    undefined,
    true
  );
  window.YouTubePlusEndscreen = {};
  // Test-only surface: internal entry points and state accessors live here,
  // not on the facade root.
  // @test-only:start
  U?.exposeTestHooks?.('YouTubePlusEndscreen', {
    CONFIG,
    PARTS,
    selectorsFor,
    state,
    removeEndScreens,
    isRelevantNode,
    getClassNameValue,
    fastRemove,
  });
  // @test-only:end

  U.onDomReady(() => endscreenFeature?.sync());
})();
