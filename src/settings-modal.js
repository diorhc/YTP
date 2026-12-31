/** Builds and opens the settings dialog and restores its last section. */
(function () {
  const logS = window.YouTubePlusMakeLogS('SettingsModal');
  const escapeHTML = window.YouTubeSafeDOM.escapeHTML;

  /**
   * Factory: create a storage read/write pair with unified error handling.
   * @param {string} key - storage key
   * @returns {{
   *   read: () => string,
   *   write: (value: string) => void
   * }}
   */
  function createLocalStorageFlag_(key) {
    return {
      read: () => window.YouTubeUtils?.storage?.getItem(key) || '',
      write: value => {
        window.YouTubeUtils?.storage?.setItem(key, value);
      },
    };
  }

  /**
   * Modal UI session-state helpers.
   *
   * These are NOT settings. They are per-session UI affordances
   * (which submenus are open, which settings tab was last viewed,
   * which settings section a bookmarklet wants to open). They use
   * a dedicated keyspace so they never collide with the settings
   * object in `youtube_plus_settings`.
   *
   * `modal-handlers.js` and `pip.js` share the same keys, so the
   * helper centralizes read/write and documents the boundary.
   * @type {{
   *   submenuStates: { read: () => Record<string, boolean>, write: (next: Record<string, boolean>) => void },
   *   activeNavSection: { read: () => string, write: (id: string) => void },
   *   lastOpenSection: { read: () => string, write: (id: string) => void },
   * }}
   */
  const basicUiState_ = {
    submenuStates: {
      read() {
        // Storage may be unavailable or hold corrupt JSON.
        try {
          const raw = window.YouTubeUtils?.storage?.getItem('ytp-plus-submenu-states');
          const parsed = raw ? JSON.parse(raw) : {};
          return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (e) {
          logS(e);
          YouTubePlusLogger?.warn?.('SettingsModal', 'Submenu state read failed', e);
          return {};
        }
      },
      write(/** @type {Record<string, boolean>} */ next) {
        try {
          window.YouTubeUtils?.storage?.setItem(
            'ytp-plus-submenu-states',
            JSON.stringify(next || {})
          );
        } catch (e) {
          logS(e);
          YouTubePlusLogger?.warn?.('SettingsModal', 'Submenu state write failed', e);
        }
      },
    },
    activeNavSection: createLocalStorageFlag_('ytp-plus-active-nav-section'),
    lastOpenSection: createLocalStorageFlag_('youtube_plus_last_active_section'),
  };

  /**
   * Submenu selector resolver.
   *
   * Both the click-toggle path (handleModalClick → submenu toggle) and
   * the restore-on-open path (createSettingsModal → submenu state
   * restoration) need to find the panel-relative element for a given
   * `data-submenu` key. One shared map keeps the two paths in
   * lockstep and makes future submenus a one-line addition.
   *
   * Unknown keys fall back to a generic `[data-submenu="…"]` selector
   * so feature modules can ship their own submenu cards without
   * needing a basic.js change.
   */
  const basicSubmenuSelector_ = (/** @type {string} */ key) => {
    switch (key) {
      case 'music':
        return `.music-submenu[data-submenu="${key}"]`;
      case 'download':
        return `.download-submenu[data-submenu="${key}"]`;
      case 'style':
        return `.style-submenu[data-submenu="${key}"]`;
      case 'speed':
        return `.speed-submenu[data-submenu="${key}"]`;
      case 'loop':
        return `.loop-submenu[data-submenu="${key}"]`;
      case 'pip':
        return `.pip-submenu[data-submenu="${key}"]`;
      case 'timecode':
        return `.timecode-submenu[data-submenu="${key}"]`;
      case 'enhanced':
        return `.enhanced-submenu[data-submenu="${key}"]`;
      case 'screenshot':
        return `.screenshot-submenu[data-submenu="${key}"]`;
      default:
        // The toggle button carries the same data-submenu and precedes the
        // submenu in the DOM, so a bare attribute selector matches the button
        // and the toggle would hide itself. Exclude the toggle button.
        return `[data-submenu="${key}"]:not(.yp-submenu-toggle)`;
    }
  };

  /** Clamp a single hotkey value to a single lowercase character. */
  const basicNormalizeSingleHotkey_ = (
    /** @type {unknown} */ value,
    /** @type {string} */ fallback
  ) => {
    const candidate = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (candidate) return candidate.slice(0, 1);
    return (
      String(fallback || '')
        .trim()
        .toLowerCase()
        .slice(0, 1) || 'g'
    );
  };

  const t = (
    /** @type {string} */ key,
    /** @type {Record<string, string | number> | undefined} */ params = undefined
  ) => window.YouTubeUtils?.t?.(key, params) || key;

  /** Safe HTML assignment routed through the sanitizer. @param {HTMLElement} el @param {string} html */
  const setSafeHTML = (el, html) => {
    if (typeof window.YouTubeUtils?.setSafeHTML === 'function') {
      window.YouTubeUtils.setSafeHTML(el, html);
    } else {
      window.YouTubeSafeDOM?.setHTML?.(el, html);
    }
  };

  /**
   * Remove listener key or invoke cleanup function safely.
   * @param {symbol | (() => void) | null | undefined} cleanupKeyOrFn
   */
  function removeModalListener_(cleanupKeyOrFn) {
    if (typeof cleanupKeyOrFn === 'function') {
      // One broken disposer must not stop the remaining disposers.
      try {
        cleanupKeyOrFn();
      } catch (_e) {
        logS(_e);
      }
    } else if (cleanupKeyOrFn) {
      window.YouTubePlusCleanupManager?.unregisterListener?.(cleanupKeyOrFn);
    }
  }

  // ONE lifecycle session for the modal. Every close path (re-open,
  // Escape, close button, backdrop, external API) completes THIS
  // session, never a raw modal.remove() that bypasses the disposal.
  /** @type {{ modal: HTMLElement, close: () => void, focusTimer: ReturnType<typeof setTimeout> | null, warmTimer: ReturnType<typeof setTimeout> | null, activationTimer: ReturnType<typeof setTimeout> | null, isDisposed: () => boolean } | null} */
  let activeModalSession = null;

  /**
   * Dispose the active modal session (idempotent). Returns true when a
   * session existed and was completed.
   * @returns {boolean}
   */
  function closeActiveModal() {
    const session = activeModalSession;
    if (!session) return false;
    session.close();
    if (activeModalSession === session) activeModalSession = null;
    return true;
  }

  /**
   * Announce that the settings modal is closing. Subscribers run before the
   * dialog subtree is released, so an owner can move a long-lived element out
   * of the dialog (and keep its listeners) instead of losing it on removal.
   */
  function dispatchModalClosedEvent_() {
    document.dispatchEvent(
      new CustomEvent('youtube-plus-settings-modal-closed', {
        bubbles: true,
      })
    );
  }

  /**
   * Helper to cancel a modal timer safely without throwing.
   * @param {ReturnType<typeof setTimeout> | null | undefined} timer
   * @returns {null}
   */
  function clearModalTimer_(timer) {
    if (timer) clearTimeout(timer);
    return null;
  }

  /**
   * Release all modal dismissal listeners and disconnect elements.
   * @param {Array<symbol | (() => void)>} disposers
   * @param {HTMLElement} modal
   */
  function cleanupModalDisposers_(disposers, modal) {
    for (const cleanup of disposers) {
      removeModalListener_(cleanup);
    }
    disposers.length = 0;
    // The dialog's subtree is discarded: release every listener other
    // modules attached inside it (section widgets, dropdowns, buttons).
    window.YouTubePlusCleanupManager?.disconnectSubtree?.(modal);
  }

  /**
   * Setup dismissal handlers (backdrop/button click, Escape key), focus containment, and focus return.
   * @param {HTMLElement} modal
   * @param {HTMLElement|null} previousActiveElement
   * @param {(() => void)|null} [i18nRefreshHandler=null] Invoked once when
   *   translations become ready, so an already-open modal never keeps raw keys.
   * @param {Array<() => void>|null} [extraDisposers=null] Surface handlers to
   *   release with the modal (e.g. the section-rail hover highlight).
   * @returns {() => void} closeModal function
   */
  function setupModalDismissal_(
    modal,
    previousActiveElement,
    i18nRefreshHandler = null,
    extraDisposers = null
  ) {
    void previousActiveElement;
    let isClosed = false;
    /** @type {Array<symbol | (() => void)>} */
    const cleanupDisposers = [];
    /** @type {{ modal: HTMLElement, close: () => void, focusTimer: ReturnType<typeof setTimeout> | null, warmTimer: ReturnType<typeof setTimeout> | null, activationTimer: ReturnType<typeof setTimeout> | null, isDisposed: () => boolean }} */
    const session = {
      modal,
      close: () => {},
      focusTimer: null,
      warmTimer: null,
      activationTimer: null,
      isDisposed: () => isClosed,
    };

    // Fields save on change and blur. Leaving the field while the listeners
    // still run saves an edit that Escape or a navigation would cut short.
    const commitFocusedField = () => {
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && modal.contains(field)) field.blur();
    };

    /** Idempotent single dispose for this modal instance. */
    const closeModal = () => {
      if (isClosed) return;
      commitFocusedField();
      isClosed = true;
      // The dialog may stay on screen for its exit animation. It is already
      // torn down, so it takes no more input.
      modal.inert = true;
      session.focusTimer = clearModalTimer_(session.focusTimer);
      session.warmTimer = clearModalTimer_(session.warmTimer);
      session.activationTimer = clearModalTimer_(session.activationTimer);
      if (activeModalSession === session) activeModalSession = null;
      // Announce first: owners of long-lived children move them out of the
      // dialog while their listeners are still registered. The subtree
      // sweep that follows then only sees what is actually going away.
      dispatchModalClosedEvent_();
      cleanupModalDisposers_(cleanupDisposers, modal);
      extraDisposers?.forEach(/** @param {() => void} fn */ fn => fn());
      const dialog = /** @type {HTMLDialogElement} */ (modal);
      const remove = () => {
        if (dialog.open) dialog.close();
        modal.remove();
      };
      // Animated only while the motion layer runs; with the feature off
      // this removes in the same turn.
      if (window.YouTubePlusMotion?.live?.())
        void window.YouTubePlusMotion.exit(modal, 'modal', remove);
      else remove();
    };
    session.close = closeModal;
    activeModalSession = session;

    const addDismissalListener = (
      /** @type {EventTarget} */ target,
      /** @type {string} */ event,
      /** @type {EventListener} */ handler
    ) => {
      const keyOrFn =
        window.YouTubeUtils?.registerListenerSafe?.(target, event, handler) ||
        window.YouTubePlusCleanupManager?.registerListener?.(target, event, handler) ||
        null;
      if (keyOrFn !== null && (typeof keyOrFn === 'symbol' || typeof keyOrFn === 'function')) {
        cleanupDisposers.push(/** @type {symbol | (() => void)} */ (keyOrFn));
      }
    };

    // Escape, backdrop clicks, inertness and focus return are native <dialog>
    // behaviour; only app-level dismissals are wired here.
    // Escape leaves the way the close button does: only Chromium can keep a
    // natively closed dialog on screen for its exit.
    addDismissalListener(modal, 'cancel', event => {
      commitFocusedField();
      // A file input inside the dialog fires a bubbling `cancel` of its own.
      if (event.target !== modal || !window.YouTubePlusMotion?.live?.()) return;
      event.preventDefault();
      closeModal();
    });
    // A native close still has to run the session teardown.
    addDismissalListener(modal, 'close', () => closeModal());
    // Any navigation phase dismisses the dialog; 'yp-navigate' covers both.
    addDismissalListener(window, 'yp-navigate', () => closeModal());
    // While translations are still loading, re-render the modal once they
    // become ready so an already-open dialog never keeps raw keys. The
    // listener is detached when the modal closes.
    if (i18nRefreshHandler && !window.YouTubePlusI18n?.isReady?.()) {
      addDismissalListener(window, 'youtube-plus-i18n-ready', i18nRefreshHandler);
    }

    return closeModal;
  }

  /**
   * Restore submenu expanded states from modal UI-state store.
   * @param {HTMLElement} modal
   */
  function restoreModalSubmenuStates_(modal) {
    const submenuStates = basicUiState_.submenuStates.read();
    // Submenu keys come from stored state; the derived selectors are
    // data-built and guarded together.
    try {
      Object.entries(submenuStates).forEach(([key, expanded]) => {
        const toggleBtn = modal.querySelector(`.yp-submenu-toggle[data-submenu="${key}"]`);
        if (toggleBtn instanceof HTMLElement && !toggleBtn.hasAttribute('disabled')) {
          const submenuEl = modal.querySelector(basicSubmenuSelector_(key));
          if (submenuEl instanceof HTMLElement) {
            const isExpanded = !!expanded;
            submenuEl.style.display = isExpanded ? '' : 'none';
            submenuEl.classList.toggle('is-hidden', !isExpanded);
            toggleBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
          }
        }
      });
    } catch (_e) {
      logS(_e);
    }
  }

  /** Resolve the voting container, preferring DOMCache. */
  function getVotingContainer_() {
    const domCache = window.YouTubePlusDOMCache;
    return /** @type {HTMLElement|null} */ (
      domCache?.getElementById?.('yp-voting-container') ||
        document.getElementById('yp-voting-container')
    );
  }

  /** Recreate the voting UI when its container and facade are available. */
  function createVotingUI_(/** @type {HTMLElement|null} */ container) {
    if (container && window.YouTubePlus?.Voting) {
      window.YouTubePlus.Voting.createUI(container);
    }
  }

  /**
   * Snapshot checkbox and select values before the modal shell re-renders.
   * @param {HTMLElement} modal
   * @returns {{ checkedStates: Map<string, boolean>, selectStates: Map<string, string> }}
   */
  function captureModalFormState_(modal) {
    const checkedStates = new Map();
    const selectStates = new Map();
    for (const input of modal.querySelectorAll('input[data-setting]')) {
      if (input instanceof HTMLInputElement && input.dataset.setting) {
        checkedStates.set(input.dataset.setting, input.checked);
      }
    }
    for (const select of /** @type {NodeListOf<HTMLSelectElement>} */ (
      modal.querySelectorAll('select[data-setting]')
    )) {
      if (select.dataset.setting) {
        selectStates.set(select.dataset.setting, select.value);
      }
    }
    return { checkedStates, selectStates };
  }

  /**
   * Sync visual selection in a glass-dropdown when a hidden select changes value.
   * @param {HTMLElement|null|undefined} dd
   * @param {string} val
   */
  function syncDropdownValue_(dd, val) {
    if (!dd) return;
    const item = dd.querySelector(`.glass-dropdown__item[data-value="${val}"]`);
    if (!item) return;
    dd.querySelectorAll('.glass-dropdown__item').forEach(li => {
      li.removeAttribute('aria-selected');
    });
    item.setAttribute('aria-selected', 'true');
    const lbl = dd.querySelector('.glass-dropdown__label');
    if (lbl) lbl.textContent = item.textContent || '';
  }

  /**
   * Reapply the captured checkbox and select values after the re-render.
   * @param {HTMLElement} modal
   * @param {{ checkedStates: Map<string, boolean>, selectStates: Map<string, string> }} formState
   */
  function applyModalFormState_(modal, formState) {
    for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (
      modal.querySelectorAll('input[data-setting]')
    )) {
      const settingKey = input.dataset.setting;
      if (
        input instanceof HTMLInputElement &&
        settingKey &&
        formState.checkedStates.has(settingKey)
      ) {
        input.checked = /** @type {boolean} */ (formState.checkedStates.get(settingKey));
      }
    }
    for (const select of /** @type {NodeListOf<HTMLSelectElement>} */ (
      modal.querySelectorAll('select[data-setting]')
    )) {
      const settingKey = select.dataset.setting;
      if (settingKey && formState.selectStates.has(settingKey)) {
        const val = /** @type {string} */ (formState.selectStates.get(settingKey));
        select.value = val;
        syncDropdownValue_(select.parentElement?.querySelector('.glass-dropdown'), val);
      }
    }
  }

  /**
   * Initialize any glass-dropdown instances within the modal that have not
   * yet been initialized by their owning feature module.
   * @param {HTMLElement} modal
   */
  function initModalDropdowns_(modal) {
    const dropdowns = modal.querySelectorAll('.glass-dropdown');
    for (const dd of dropdowns) {
      if (/** @type {HTMLElement} */ (dd).dataset.ypDropdownInit) continue;
      const id = dd.id;
      let hidden = null;
      if (id?.endsWith('-dropdown')) {
        const baseId = id.slice(0, -9);
        hidden =
          modal.querySelector(`#${baseId}`) ||
          modal.querySelector(`#${baseId}-combo`) ||
          modal.querySelector(`select[id^="${baseId}"]`);
      }
      if (!hidden) {
        const parent = dd.parentElement;
        hidden = parent ? parent.querySelector('select') : null;
      }
      window.YouTubePlusDesignSystem?.initGlassDropdown?.({
        dropdown: /** @type {HTMLElement} */ (dd),
        hiddenSelect: /** @type {HTMLSelectElement|null} */ (hidden),
      });
    }
  }

  /**
   * Toggle the checkbox of a settings item row. Returns true when the row
   * carried a checkbox and the change event was dispatched.
   * @param {HTMLElement} itemRow
   * @returns {boolean}
   */
  function toggleItemRowCheckbox_(itemRow) {
    const checkbox = itemRow.querySelector('.yp-settings-checkbox');
    if (checkbox instanceof HTMLInputElement) {
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    return false;
  }

  /**
   * Expand or collapse the submenu behind a toggling button, persisting the
   * expanded state. Returns true when the click was on (or inside) a
   * submenu toggle so callers can stop handling.
   * @param {HTMLElement} target
   * @returns {boolean}
   */
  function handleSubmenuToggle_(target) {
    const submenuToggleBtn = target.closest('.yp-submenu-toggle');
    if (!submenuToggleBtn) return false;
    // Submenu keys arrive from element data; guard the derived selectors.
    try {
      if (
        submenuToggleBtn instanceof HTMLElement &&
        submenuToggleBtn.tagName === 'BUTTON' &&
        submenuToggleBtn.hasAttribute('disabled')
      ) {
        return true;
      }
      const submenuKey = /** @type {HTMLElement} */ (submenuToggleBtn).dataset?.submenu;
      if (!submenuKey) return true;
      const panel = submenuToggleBtn.closest('.yp-settings-panel');
      if (!panel) return true;
      const submenuEl = panel.querySelector(basicSubmenuSelector_(submenuKey));
      if (!(submenuEl instanceof HTMLElement)) return true;

      const computedDisplay = window.getComputedStyle(submenuEl).display;
      const currentlyHidden =
        computedDisplay === 'none' || submenuEl.hidden || submenuEl.classList.contains('is-hidden');
      const nextHidden = !currentlyHidden;
      const reveal = () => {
        submenuEl.style.display = nextHidden ? 'none' : '';
        submenuEl.classList.toggle('is-hidden', nextHidden);
      };
      const box = submenuEl.parentElement;
      if (box && window.YouTubePlusMotion) window.YouTubePlusMotion.height(box, reveal);
      else reveal();
      submenuToggleBtn.setAttribute('aria-expanded', nextHidden ? 'false' : 'true');

      // Persist submenu expanded state to modal UI-state store
      const submenuStates = basicUiState_.submenuStates.read();
      submenuStates[submenuKey] = !nextHidden;
      basicUiState_.submenuStates.write(submenuStates);
    } catch (e) {
      logS(e);
      YouTubePlusLogger?.warn?.('SettingsModal', 'Submenu toggle error', e);
    }
    return true;
  }

  /**
   * Mirror the music switch onto its submenu card. The main music toggle owns
   * the submenu's enabled state, so the card follows only that key.
   * @param {HTMLElement} target - Checkbox element
   * @param {string} setting - Setting key
   */
  function syncMusicSubmenuVisibility_(target, setting) {
    if (setting !== 'enableMusic') return;
    const enabled = /** @type {HTMLInputElement} */ (target).checked;
    const root = target.closest('.yp-settings-section') || target.closest('.yp-settings-panel');
    if (!(root instanceof HTMLElement)) return;
    const submenu = root.querySelector('.music-submenu[data-submenu="music"]');
    if (submenu instanceof HTMLElement) submenu.style.display = enabled ? 'block' : 'none';
    const toggleBtn = root.querySelector('.yp-submenu-toggle[data-submenu="music"]');
    if (toggleBtn instanceof HTMLElement) {
      if (enabled) {
        toggleBtn.removeAttribute('disabled');
        toggleBtn.style.display = 'inline-flex';
      } else {
        toggleBtn.setAttribute('disabled', '');
        toggleBtn.style.display = 'none';
      }
      toggleBtn.setAttribute('aria-expanded', enabled ? 'true' : 'false');
    }
  }

  /**
   * Default the side-videos column count so enabling the toggle has an effect.
   * @param {HTMLElement} modal
   * @param {HTMLElement} target
   * @param {string} setting
   * @param {YouTubePlusModalHandlers} handlers
   * @param {object} settings
   */
  function ensureSideVideosColumnsDefault_(modal, target, setting, handlers, settings) {
    if (setting !== 'styles.sideVideosColumnsEnabled') return;
    if (!(/** @type {HTMLInputElement} */ (target).checked)) return;
    const current = Number(
      /** @type {{styles?: {sideVideosColumns?: unknown}}} */ (settings)?.styles?.sideVideosColumns
    );
    if (Number.isFinite(current) && current > 0) return;
    handlers.setSettingByPath(settings, 'styles.sideVideosColumns', 1);
    const select = modal.querySelector(
      '.style-side-videos-submenu select[data-setting="styles.sideVideosColumns"]'
    );
    if (select instanceof HTMLSelectElement) select.value = '1';
  }

  /**
   * Window-level reactions to a theme choice: an appearance change reloads so
   * YouTube re-renders natively; the variant switch remounts its player surface
   * (design-system owns the attribute, so it refreshes on its own).
   * @param {HTMLElement} target
   * @param {SettingsModalContext} context
   * @param {YouTubePlusModalHandlers} handlers
   */
  function handleThemeCardEffect_(target, context, handlers) {
    const card = target.closest('[data-setting-card]');
    if (!(card instanceof HTMLElement)) return;
    if (card.dataset.settingCard === 'styles.themePreference') {
      handlers.scheduleThemeReload?.(context);
    }
  }

  /**
   * Only the open section takes Tab; arrows, Home and End reach the others.
   * @param {HTMLElement} modal
   * @param {KeyboardEvent} e
   */
  function handleSectionListKeys_(modal, e) {
    modal.querySelector('[data-yp-quiet-focus]')?.removeAttribute('data-yp-quiet-focus');
    const current = e.target;
    if (!(current instanceof HTMLElement && current.matches('.yp-settings-nav-item'))) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const items = Array.from(
      current.parentElement?.querySelectorAll('.yp-settings-nav-item') ?? []
    );
    const index = items.indexOf(current);
    const rtl = getComputedStyle(current).direction === 'rtl';
    /** @type {Record<string, number>} */
    const targets = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      ArrowRight: index + (rtl ? -1 : 1),
      ArrowLeft: index + (rtl ? 1 : -1),
      Home: 0,
      End: items.length - 1,
    };
    if (!Object.hasOwn(targets, e.key)) return;
    const next = items[(targets[e.key] + items.length) % items.length];
    e.preventDefault();
    if (next instanceof HTMLElement && next !== current) {
      next.click();
      next.focus();
    }
  }

  /**
   * Backdrop, close buttons, and their closest() variants.
   * @param {HTMLElement} el
   * @returns {boolean}
   */
  function isModalCloseTarget_(el) {
    return Boolean(
      el.id === 'yp-close-settings' ||
        el.id === 'yp-close-settings-classic' ||
        el.id === 'yp-close-settings-icon' ||
        el.classList.contains('yp-settings-close') ||
        el.classList.contains('yp-settings-classic-close') ||
        el.closest('.yp-settings-close') ||
        el.closest('.yp-settings-classic-close') ||
        el.closest('#yp-close-settings') ||
        el.closest('#yp-close-settings-classic') ||
        el.closest('#yp-close-settings-icon')
    );
  }

  /** External link buttons inside the modal and their destinations. */
  const MODAL_EXTERNAL_LINKS_ = {
    'open-ytdl-github': 'https://github.com/diorhc/YTDL',
    'open-ytp-github': 'https://github.com/diorhc/YTP',
    'open-ytp-discussions': 'https://github.com/diorhc/YTP/discussions',
    'open-ytp-greasyfork': 'https://greasyfork.org/en/scripts/537017-youtube',
  };

  /**
   * Open the external page when the click landed on a link button.
   * @param {HTMLElement} el
   * @returns {boolean} true when a link was opened
   */
  function openExternalLinkFromModal_(el) {
    for (const [id, url] of Object.entries(MODAL_EXTERNAL_LINKS_)) {
      if (el.id === id || el.closest(`#${id}`)) {
        if (typeof window.YouTubeUtils?.openSafe === 'function') {
          window.YouTubeUtils.openSafe(url, '_blank');
        } else {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
        return true;
      }
    }
    return false;
  }

  /**
   * The Basic enhancer surface the settings modal and its delegates use.
   * @typedef {{
   *   settings: YoutubePlusSettings,
   *   getElement: (selector: string, useCache?: boolean) => Element | null,
   *   insertStyles: () => void,
   *   ensureNonCriticalStyles?: () => void,
   *   handleThemeOptionsClick_: (
   *     target: HTMLElement,
   *     modal: HTMLElement,
   *     handlers: Record<string, unknown>,
   *     context: SettingsModalContext
   *   ) => boolean | undefined,
   *   handleModalClickActions: (
   *     target: HTMLElement,
   *     modal: HTMLElement,
   *     handlers: Record<string, unknown>,
   *     context: SettingsModalContext,
   *     translate: (key: string, params?: Record<string, string | number>) => string,
   *     closeModal: () => void
   *   ) => void,
   *   addDownloadButton: (controls?: Element) => void,
   *   addSpeedControlButton: (controls?: Element) => void,
   *   refreshDownloadButton: () => void,
   *   updatePageBasedOnSettings: () => void,
   *   showNotification: (message: string, duration?: number) => void,
   *   saveSettings: () => void,
   * }} SettingsModalEnhancer
   */

  /**
   * Modal click dispatch: submenu toggles, theme options, dismiss targets,
   * external links, item rows, then the per-section action handler.
   * @param {HTMLElement} modal
   * @param {SettingsModalEnhancer} enhancer
   * @param {YouTubePlusModalHandlers} handlers
   * @param {SettingsModalContext} context
   * @param {Event} e
   * @param {() => void} closeModal
   */
  function handleModalClick_(modal, enhancer, handlers, context, e, closeModal) {
    const target = /** @type {HTMLElement} */ (e.target);

    // Submenu toggle buttons (e.g., YouTube Music)
    if (handleSubmenuToggle_(target)) {
      return;
    }

    if (enhancer.handleThemeOptionsClick_(target, modal, handlers, context)) {
      handleThemeCardEffect_(target, context, handlers);
      return;
    }

    // Close modal (backdrop or close button)
    if (target === modal || isModalCloseTarget_(target)) {
      closeModal();
      return;
    }

    // Manual update check (About section)
    if (target.closest('#ytp-check-update')) {
      window.YouTubePlusUpdate?.check?.();
      return;
    }

    // External link buttons
    if (openExternalLinkFromModal_(target)) {
      return;
    }

    // Toggle checkboxes when clicking anywhere on the settings item row
    const itemRow = /** @type {HTMLElement|null} */ (target.closest('.yp-settings-item'));
    if (
      itemRow &&
      !target.closest('input, select, button, a, .glass-dropdown, .yp-submenu-toggle')
    ) {
      if (toggleItemRowCheckbox_(itemRow)) {
        return;
      }
    }

    // Handle different actions
    enhancer.handleModalClickActions(target, modal, handlers, context, t, closeModal);
  }

  /**
   * Select and checkbox change dispatch inside the modal.
   * @param {SettingsModalEnhancer} enhancer
   * @param {YouTubePlusModalHandlers} handlers
   * @param {SettingsModalContext} context
   * @param {HTMLElement} modal
   * @param {Event} e
   */
  function handleSettingsChange_(enhancer, handlers, context, modal, e) {
    const target = /** @type {HTMLElement} */ (e.target);

    // Handle select elements with data-setting
    if (target instanceof HTMLSelectElement && target.dataset?.setting) {
      const setting = target.dataset.setting;
      const rawValue = target.value;
      const numericValue = Number(rawValue);
      const parsedValue = rawValue !== '' && Number.isNaN(numericValue) ? rawValue : numericValue;
      handlers.setSettingByPath(enhancer.settings, setting, parsedValue);
      handlers.applySettingLive(setting, context);
      enhancer.saveSettings();
      // The download menu resolves its links when built (the YTDL version).
      if (setting.startsWith('downloadSiteCustomization.')) {
        window.YouTubePlusDownloadButton?.rebuildDownloadDropdown?.();
      }
      return;
    }

    // Classic has no Save button: a finished edit of a site field is saved here.
    if (target.classList.contains('download-site-input')) {
      enhancer.saveSettings();
      return;
    }

    if (!target.classList.contains('yp-settings-checkbox')) return;

    const { dataset } = target;
    const { setting } = dataset;
    if (!setting) return;

    // Download site checkboxes
    if (setting.startsWith('downloadSite_')) {
      const key = setting.replace('downloadSite_', '');
      handlers.handleDownloadSiteToggle(
        target,
        key,
        enhancer.settings,
        enhancer.saveSettings.bind(enhancer)
      );
      return;
    }

    // YouTube Music settings - handle separately
    if (handlers.isMusicSetting?.(setting)) {
      handlers.handleMusicSettingToggle(target, setting);
      syncMusicSubmenuVisibility_(target, setting);
      return;
    }

    // Simple settings
    ensureSideVideosColumnsDefault_(modal, target, setting, handlers, enhancer.settings);
    handlers.handleSimpleSettingToggle(
      target,
      setting,
      enhancer.settings,
      context,
      enhancer.saveSettings.bind(enhancer),
      modal
    );
  }

  /**
   * A key field holds one key, so a typed character replaces it: nothing has to
   * be erased first.
   * @param {Event} e
   */
  function replaceKeyOnType_(e) {
    const { target, data, isComposing } = /** @type {InputEvent} */ (e);
    if (!(target instanceof HTMLInputElement) || target.maxLength !== 1 || isComposing) return;
    const key = data?.trim().slice(-1);
    if (!key) return;
    e.preventDefault();
    target.value = key;
    target.defaultValue = key;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.select();
  }

  /**
   * A key field left empty shows the key that is still in force.
   * @param {Event} e
   */
  function restoreEmptyKey_({ target }) {
    if (!(target instanceof HTMLInputElement) || target.maxLength !== 1) return;
    if (!target.value.trim()) target.value = target.defaultValue;
  }

  /**
   * Text fields save as they are typed; an emptied key field waits for its key.
   * @param {SettingsModalEnhancer} enhancer
   * @param {YouTubePlusModalHandlers} handlers
   * @param {(key: string) => string} translator
   * @param {Event} e
   */
  function handleSettingsInput_(enhancer, handlers, translator, e) {
    const target = /** @type {HTMLElement} */ (e.target);
    if (
      target.classList.contains('speed-hotkey-input') ||
      target.classList.contains('loop-hotkey-input')
    ) {
      if (/** @type {HTMLInputElement} */ (target).value.trim()) commitHotkeyInput_(enhancer, e);
      return;
    }

    if (target.classList.contains('download-site-input')) {
      const { site, field } = target.dataset;
      if (site && field) {
        handlers.handleDownloadSiteInput(target, site, field, enhancer.settings, translator);
      }
    }
  }

  /**
   * Persist a normalized single-character hotkey; an empty field gets the
   * current key back.
   * @param {HTMLInputElement} input
   * @param {YoutubePlusSettings} settings
   * @param {'speedControlHotkeys'|'loopHotkeys'} group
   * @param {string} keyType
   * @param {Record<string, string>} fallbacks single-char fallback per key
   * @param {Record<string, string>} defaults per-group default map
   * @returns {boolean} true when the key changed and has to be saved
   */
  function commitHotkeyOnBlur_(input, settings, group, keyType, fallbacks, defaults) {
    if (!Object.hasOwn(fallbacks, keyType)) return false;
    const map = settings[group] || (settings[group] = { ...defaults });
    const keys = /** @type {Record<string, string>} */ (map);
    const normalized = basicNormalizeSingleHotkey_(
      input.value,
      keys[keyType] || fallbacks[keyType]
    );
    input.value = normalized;
    if (keys[keyType] === normalized) return false;
    keys[keyType] = normalized;
    // Warn when another function already handles this single key.
    window.YouTubeUtils?.warnHotkeyConflict?.(
      { key: normalized },
      group === 'loopHotkeys' ? 'time-loop' : `speed-${keyType}`
    );
    return true;
  }

  /**
   * Normalize and save a hotkey input, on every new key and when editing ends.
   * @param {SettingsModalEnhancer} enhancer
   * @param {Event} e
   */
  function commitHotkeyInput_(enhancer, e) {
    const target = /** @type {HTMLElement} */ (e.target);

    if (target.classList.contains('speed-hotkey-input')) {
      if (
        commitHotkeyOnBlur_(
          /** @type {HTMLInputElement} */ (target),
          enhancer.settings,
          'speedControlHotkeys',
          target.dataset?.speedHotkey || '',
          { decrease: 'g', increase: 'h', reset: 'b' },
          { decrease: 'g', increase: 'h', reset: 'b' }
        )
      ) {
        enhancer.saveSettings();
      }
      return;
    }

    if (target.classList.contains('loop-hotkey-input')) {
      if (
        commitHotkeyOnBlur_(
          /** @type {HTMLInputElement} */ (target),
          enhancer.settings,
          'loopHotkeys',
          target.dataset?.loopHotkey || '',
          { setPointA: 'k', setPointB: 'l', resetPoints: 'o' },
          { toggleLoop: 'r', setPointA: 'k', setPointB: 'l', resetPoints: 'o' }
        )
      ) {
        enhancer.saveSettings();
      }
    }
  }

  /**
   * Safety: with a group setting enabled and no explicit saved submenu
   * state, keep that submenu visible so users see all available options.
   * @param {HTMLElement} advancedSection
   * @param {Record<string, boolean>} submenuStates
   */
  function ensureAdvancedSubmenusVisible_(advancedSection, submenuStates) {
    const ensureVisibleWhenEnabled = (/** @type {string} */ key, /** @type {string} */ setting) => {
      if (Object.hasOwn(submenuStates, key)) return;
      const checkbox = advancedSection.querySelector(
        `.yp-settings-checkbox[data-setting="${setting}"]`
      );
      const submenu = advancedSection.querySelector(basicSubmenuSelector_(key));
      const toggleBtn = advancedSection.querySelector(`.yp-submenu-toggle[data-submenu="${key}"]`);
      if (
        checkbox instanceof Element &&
        checkbox.classList.contains('yp-settings-checkbox') &&
        /** @type {HTMLInputElement} */ (checkbox).checked &&
        submenu instanceof HTMLElement
      ) {
        submenu.style.display = '';
        submenu.classList.remove('is-hidden');
        if (toggleBtn instanceof HTMLElement) {
          toggleBtn.setAttribute('aria-expanded', 'true');
        }
      }
    };

    ensureVisibleWhenEnabled('enhanced', 'enableEnhanced');
    ensureVisibleWhenEnabled('music', 'enableMusic');
  }

  /**
   * Restore active nav section from storage. The saved value is treated as
   * a hint only: when it does not match a live section, fall back to the
   * first nav item so the modal never opens empty.
   * @param {HTMLElement} modal
   */
  function restoreActiveNavSection_(modal) {
    // Saved section values come from storage; guard the derived selectors.
    try {
      const validSections = new Set(
        Array.from(modal.querySelectorAll('.yp-settings-nav-item')).map(
          item => /** @type {HTMLElement} */ (item).dataset?.section
        )
      );
      const fallbackSection =
        /** @type {HTMLElement | null} */ (modal.querySelector('.yp-settings-nav-item'))?.dataset
          ?.section || null;
      const savedSection = validSections.has(basicUiState_.activeNavSection.read())
        ? basicUiState_.activeNavSection.read()
        : fallbackSection;
      if (savedSection) {
        const navItem = modal.querySelector(
          `.yp-settings-nav-item[data-section="${savedSection}"]`
        );
        if (navItem) {
          window.YouTubePlusModalHandlers.activateSettingsSection(
            /** @type {HTMLElement} */ (navItem),
            modal,
            () =>
              scheduleInitialSectionActivation_(
                modal,
                savedSection,
                /** @type {HTMLElement} */ (navItem).dataset?.label || ''
              ),
            // The modal's own entrance is the motion here; no section wave on top.
            { animate: false }
          );
        }
      }
    } catch (_e) {
      logS(_e);
    }
  }

  /**
   * Vision lays tiles out in two columns. A tile left without a pair before a
   * full-width row, or at the end, takes the whole row.
   * @param {HTMLElement} modal
   */
  function widenLoneTiles_(modal) {
    const fullRow =
      '.yp-settings-item--with-submenu,.loop-hotkeys-row,.speed-hotkeys-row,[data-submenu],:not(.yp-settings-item)';
    for (const grid of modal.querySelectorAll('.yp-settings-content .glass-card')) {
      let run = 0;
      for (const tile of grid.children) {
        if (tile.matches(fullRow)) {
          run = 0;
          continue;
        }
        run += 1;
        const next = tile.nextElementSibling;
        const endsRun = !next || next.matches(fullRow);
        tile.classList.toggle('yp-settings-item--wide', endsRun && run % 2 === 1);
      }
    }
  }

  /**
   * Build the settings modal DOM.
   * @param {SettingsModalEnhancer} enhancer
   * @param {HTMLElement|null} [previousActiveElement=null]
   * @returns {HTMLDialogElement}
   */
  function createSettingsModal(enhancer, previousActiveElement = null) {
    const modal = /** @type {HTMLDialogElement} */ (document.createElement('dialog'));
    modal.className = 'yp-settings-modal yp-modal-dialog';
    modal.setAttribute('aria-label', t('settingsTitle'));

    // Use helper functions from settings-helpers.js
    const handlers = window.YouTubePlusModalHandlers;

    // The shell is re-renderable: when the dictionary finishes loading while
    // the modal is already open, the same template renders with translations.
    const renderModalShell_ = () => {
      modal.setAttribute('aria-label', t('settingsTitle'));
      // The dictionary can re-render the shell while the modal is open; only
      // the first render should play the entry pattern.
      setSafeHTML(
        modal,
        `
        <div class="yp-settings-shell">
          <div class="yp-settings-sidebar">
            <h2 class="yp-settings-classic-title">${escapeHTML(t('settingsTitle'))}</h2>
            ${window.YouTubePlusSettingsHelpers?.createSettingsSidebar?.(t) ?? ''}
          </div>
          <div class="yp-settings-column">
            <div class="yp-settings-topbar">
              <h2 class="yp-settings-title">${escapeHTML(t('settingsTitle'))}</h2>
              <div class="yp-settings-active-label" id="yp-active-section-label"></div>
              <button class="yp-button yp-button-primary yp-topbar-save" id="yp-save-settings">${escapeHTML(t('saveChanges'))}</button>
            </div>
            <div class="yp-settings-panel yp-mat">${window.YouTubePlusSettingsHelpers?.createMainContent?.(enhancer.settings, t) ?? ''}</div>
          </div>
          <button class="yp-settings-classic-close" id="yp-close-settings-classic" aria-label="${escapeHTML(t('closeButton'))}">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"></path></svg>
          </button>
          <div class="yp-settings-side-actions">
            <button class="yp-settings-close" id="yp-close-settings" aria-label="${escapeHTML(t('closeButton'))}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path></svg>
            </button>
          </div>
        </div>
      `
      );
      widenLoneTiles_(modal);
    };
    renderModalShell_();

    /** One hover highlight over the section rail; recreated when the shell re-renders. */
    /** @type {{ destroy: () => void } | null} */
    let navHighlight = null;
    const syncNavHighlight_ = () => {
      navHighlight?.destroy();
      navHighlight = null;
      const sidebar = modal.querySelector('.yp-settings-sidebar');
      if (sidebar) {
        navHighlight =
          window.YouTubePlusMotion?.highlight(sidebar, {
            item: '.yp-settings-nav-item',
            hover: true,
          }) || null;
      }
    };

    // Keep the topbar active-section label in sync with the active nav item.
    const syncActiveSectionLabel_ = () => {
      const initialNav = /** @type {HTMLElement|null} */ (
        modal.querySelector('.yp-settings-nav-item.active')
      );
      const activeLabel = modal.querySelector('#yp-active-section-label');
      if (activeLabel) {
        activeLabel.textContent = initialNav?.dataset?.label || '';
      }
    };
    syncActiveSectionLabel_();

    /**
     * A dictionary loading while the modal is on screen must not leave it
     * with raw keys: re-render the shell once translations become ready,
     * preserving the user's not-yet-saved checkbox/select state and expanded
     * submenus.
     */
    const refreshModalTranslations_ = () => {
      const formState = captureModalFormState_(modal);
      renderModalShell_();
      applyModalFormState_(modal, formState);
      restoreModalSubmenuStates_(modal);
      syncActiveSectionLabel_();
      initModalDropdowns_(modal);
      createVotingUI_(getVotingContainer_());
      syncNavHighlight_();
    };

    // Context for handlers
    const context = {
      settings: enhancer.settings,
      getElement: enhancer.getElement.bind(enhancer),
      addDownloadButton: enhancer.addDownloadButton.bind(enhancer),
      addSpeedControlButton: enhancer.addSpeedControlButton.bind(enhancer),
      refreshDownloadButton: enhancer.refreshDownloadButton.bind(enhancer),
      updatePageBasedOnSettings: enhancer.updatePageBasedOnSettings.bind(enhancer),
      showNotification: enhancer.showNotification.bind(enhancer),
    };

    const closeModal = setupModalDismissal_(
      modal,
      previousActiveElement,
      refreshModalTranslations_,
      [() => navHighlight?.destroy()]
    );

    // Modal event delegation
    const cmRegister = window.YouTubePlusCleanupManager;
    cmRegister?.registerListener?.(
      modal,
      'click',
      e => handleModalClick_(modal, enhancer, handlers, context, e, closeModal),
      undefined,
      false
    );
    cmRegister?.registerListener?.(
      modal,
      // lint:custom:ignore local key: arrows move inside the section list
      'keydown',
      e => handleSectionListKeys_(modal, /** @type {KeyboardEvent} */ (e)),
      undefined,
      false
    );
    cmRegister?.registerListener?.(
      modal,
      'change',
      e => handleSettingsChange_(enhancer, handlers, context, modal, e),
      undefined,
      false
    );
    cmRegister?.registerListener?.(modal, 'beforeinput', replaceKeyOnType_, undefined, false);
    cmRegister?.registerListener?.(
      modal,
      'input',
      e => handleSettingsInput_(enhancer, handlers, t, e),
      undefined,
      false
    );
    cmRegister?.registerListener?.(
      modal,
      'blur',
      e => {
        restoreEmptyKey_(e);
        commitHotkeyInput_(enhancer, e);
      },
      true,
      false
    );

    // Allow report module to populate settings
    if (window.YouTubePlusReport && typeof window.YouTubePlusReport.render === 'function') {
      try {
        window.YouTubePlusReport.render(modal);
      } catch (err) {
        // the report section is optional; the rest of the modal still opens
        logS(err);
      }
    }

    // Restore submenu expanded states from modal UI-state store
    restoreModalSubmenuStates_(modal);
    const submenuStates = basicUiState_.submenuStates.read();

    // Safety: if Advanced feature toggles are enabled and no explicit saved submenu state exists,
    // ensure those submenus are visible so users see all available options.
    const advancedSection = modal.querySelector('.yp-settings-section[data-section="advanced"]');
    if (advancedSection instanceof HTMLElement) {
      ensureAdvancedSubmenusVisible_(advancedSection, submenuStates);
    }

    restoreActiveNavSection_(modal);
    initModalDropdowns_(modal);
    syncNavHighlight_();

    return modal;
  }

  /**
   * Broadcast the initial section activation so feature modules that opted in
   * via `onSectionActive` can hydrate UI without waiting for a tab click.
   * @param {HTMLElement} modal
   * @param {string} section
   * @param {string} label
   */
  function scheduleInitialSectionActivation_(modal, section, label) {
    const currentSession = activeModalSession;
    const timer = setTimeout(() => {
      if (currentSession) currentSession.activationTimer = null;
      if (currentSession?.isDisposed?.() || !modal.isConnected) return;
      if (activeModalSession !== currentSession) return;
      document.dispatchEvent(
        new CustomEvent('youtube-plus-settings-section-activated', {
          detail: {
            section,
            label,
          },
          bubbles: true,
        })
      );
    }, 0);
    if (currentSession) {
      currentSession.activationTimer = timer;
    }
  }

  /**
   * Set initial focus into modal for keyboard navigation & screen readers.
   * Returns the deferred focus timer id so the owning session can clear it
   * on dispose no stale focus timer after the modal is gone).
   * Browsers call this focus visible even when the window was opened with the
   * mouse; the mark keeps the Vision section list closed until a key is pressed.
   * @param {HTMLElement} modal
   * @param {boolean} byKeyboard
   * @returns {ReturnType<typeof setTimeout>} timer id
   */
  function focusInitialModalElement_(modal, byKeyboard) {
    return setTimeout(() => {
      if (!modal.isConnected) return;
      if (activeModalSession?.modal !== modal) return;
      const initial =
        modal.querySelector('.yp-settings-nav-item.active') ||
        modal.querySelector('.yp-settings-close') ||
        modal.querySelector('button');
      if (initial instanceof HTMLElement) {
        if (!byKeyboard) initial.dataset.ypQuietFocus = '';
        initial.focus();
      }
    }, 0);
  }

  /** The entrance is over by then; a warm-up during it would cost it a frame. */
  const WARM_DELAY_MS = 700;
  /** A page that is never idle (a playing video) still gets its sections ready. */
  const WARM_IDLE_TIMEOUT_MS = 500;

  /**
   * Lay out one hidden section at the width it is shown at. A section taller
   * than the window shares its row with the scrollbar, which has a width only
   * while the open section scrolls. The inset counts only while it is hidden.
   * @param {HTMLElement} section
   */
  function layOutHiddenSection_(section) {
    // Reading a box inside a skipped subtree makes the browser compute it.
    const last = section.lastElementChild;
    const bottom = last?.getBoundingClientRect().bottom ?? 0;
    const stage = section.parentElement;
    const scrollbar = stage ? stage.offsetWidth - stage.clientWidth : 0;
    if (!(stage && scrollbar > 0)) return;
    if (bottom - section.getBoundingClientRect().top <= stage.clientHeight) return;
    const gutter = parseFloat(getComputedStyle(section).insetInlineEnd) || 0;
    section.style.insetInlineEnd = `${gutter + scrollbar}px`;
    last?.getBoundingClientRect();
  }

  /**
   * Lay the hidden sections out while the page is idle, one per idle period, so
   * the first visit to a tab costs no long frame. From here on a hidden section
   * stays rendered (`content-visibility`), by class: Chrome's autofill lays out
   * every rendered field, and would do so while the window is opening. A browser
   * without `content-visibility` keeps them out with `display: none` and there
   * is nothing to prepare.
   * @param {NonNullable<typeof activeModalSession>} session
   */
  function warmHiddenSections_(session) {
    if (typeof requestIdleCallback !== 'function') return;
    const queue = [...session.modal.querySelectorAll('.yp-settings-section.hidden')];
    const next = () => {
      if (session.isDisposed()) return;
      const section = queue.shift();
      if (!section) return;
      section.classList.add('yp-section-ready');
      const rendered = section.classList.contains('hidden') && section.getClientRects().length;
      if (rendered) layOutHiddenSection_(/** @type {HTMLElement} */ (section));
      requestIdleCallback(next, { timeout: WARM_IDLE_TIMEOUT_MS });
    };
    session.warmTimer = setTimeout(() => {
      // The section on screen is laid out already; it only has to stay so.
      session.modal
        .querySelector('.yp-settings-section:not(.hidden)')
        ?.classList.add('yp-section-ready');
      requestIdleCallback(next, { timeout: WARM_IDLE_TIMEOUT_MS });
    }, WARM_DELAY_MS);
  }

  /**
   * Dispose any existing modal before opening a new one. Completes the
   * older session when it is ours, else releases the modal directly.
   * @param {SettingsModalEnhancer} enhancer
   * @returns {Element|null} the released element (or null)
   */
  function disposeExistingModal_(enhancer) {
    const existingModal = enhancer.getElement('.yp-settings-modal', false);
    if (!existingModal) return null;
    if (closeActiveModal()) return existingModal;
    // No session of ours: release it, still announcing the closure once.
    dispatchModalClosedEvent_();
    window.YouTubePlusCleanupManager?.disconnectSubtree?.(existingModal);
    existingModal.remove();
    return existingModal;
  }

  /**
   * Drop dialogs still playing their exit animation. Their session is already
   * disposed; left in place, the next open's modules would find the closing
   * dialog first (`querySelector('.yp-settings-modal')`) and wire their rows
   * into it after its cleanup ran.
   */
  function removeClosingModals_() {
    for (const closing of document.querySelectorAll('.yp-settings-modal')) {
      window.YouTubePlusMotion?.stop?.(closing);
      const dialog = /** @type {HTMLDialogElement} */ (closing);
      if (dialog.open) dialog.close();
      closing.remove();
    }
  }

  /**
   * Open (or focus) the settings modal. @param {SettingsModalEnhancer} enhancer
   * @returns {HTMLElement} the modal element, so a caller can drive it (or
   *   assert on it) without reaching into the DOM.
   * @param {Event} [event] the click that opened it, when there was one
   */
  function openSettingsModal(enhancer, event) {
    enhancer.insertStyles();
    disposeExistingModal_(enhancer);
    removeClosingModals_();
    const previousActiveElement =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    // A pointer click counts clicks in `detail`. Without this check, focus a
    // script set earlier (the resume prompt) passes for keyboard use.
    const byPointer = event instanceof UIEvent && event.detail > 0;
    const byKeyboard = !byPointer && Boolean(previousActiveElement?.matches(':focus-visible'));
    if (typeof enhancer.ensureNonCriticalStyles === 'function') {
      enhancer.ensureNonCriticalStyles();
    }
    const modal = createSettingsModal(enhancer, previousActiveElement);
    (document.body || document.documentElement).appendChild(modal);
    modal.showModal();
    window.YouTubePlusMotion?.enter(modal, 'modal');
    if (activeModalSession) {
      activeModalSession.focusTimer = focusInitialModalElement_(modal, byKeyboard);
      warmHiddenSections_(activeModalSession);
    }
    // Initialize voting system
    const votingContainer = getVotingContainer_();
    if (votingContainer && window.YouTubePlus?.Voting) {
      window.YouTubePlus.Voting.init();
      window.YouTubePlus.Voting.createUI(votingContainer);
    }
    // Notify modules that settings modal is now in DOM
    document.dispatchEvent(
      new CustomEvent('youtube-plus-settings-modal-opened', {
        bubbles: true,
      })
    );
    return modal;
  }

  const settingsModalAPI = {
    create: createSettingsModal,
    open: openSettingsModal,
    // the supported external close path: the same idempotent session
    // dispose used by Escape/backdrop/re-open.
    close: closeActiveModal,
    // The modal owns modal-UI session state (submenu states,
    // last-open section). Basic forwards its single section hint here
    // instead of a duplicated helper.
    basicUiState: basicUiState_,
  };

  window.YouTubePlusSettingsModal = /** @type {YouTubePlusSettingsModal} */ (settingsModalAPI);
})();
