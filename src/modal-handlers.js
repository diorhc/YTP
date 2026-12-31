/** Event handlers of the settings modal. */

(function () {
  // DOM cache helper from YouTubeUtils
  const U = window.YouTubeUtils;
  const logS = window.YouTubePlusMakeLogS('ModalHandlers');

  /**
   * Safely set a setting by path (supports dot notation)
   * @param {Record<string, unknown>} settings
   * @param {string} path
   * @param {unknown} value
   */
  const setSettingByPath = (settings, path, value) => {
    if (!settings || typeof settings !== 'object') return;
    if (!path || typeof path !== 'string') return;

    // Fast path: simple key
    if (!path.includes('.')) {
      settings[path] = value;
      return;
    }

    const keys = path.split('.').filter(Boolean);
    if (!keys.length) return;
    const lastKey = keys.pop();
    if (!lastKey) return;

    let cur = settings;
    for (const k of keys) {
      if (!Object.hasOwn(cur, k) || typeof cur[k] !== 'object' || !cur[k]) {
        cur[k] = {};
      }
      cur = /** @type {Record<string, unknown>} */ (cur[k]);
    }
    cur[lastKey] = value;
  };

  /** @param {() => void} saveSettings */
  const safelySaveSettings = (/** @type {() => void} */ saveSettings) => {
    try {
      saveSettings();
    } catch (err) {
      // storage full or disabled; the toggle stays applied for this page
      logS(err);
    }
  };

  const setTimeout_ = setTimeout.bind(window);

  /**
   * Reload the page so YouTube re-renders natively in the newly-chosen theme,
   * preserving the playback position on /watch pages. Owned here because it is
   * a window-level reaction of the settings dialog, not a settings write.
   * @param {SettingsModalContext} context
   */
  const scheduleThemeReload = (/** @type {SettingsModalContext} */ context) => {
    const t = window.YouTubeUtils?.t;
    const message =
      (typeof t === 'function' && t('themeReloadNotice')) ||
      'Reloading so YouTube fully applies the new theme…';
    context?.showNotification?.(message, 1800);

    const doReload = () => {
      // URL construction or the navigation itself can fail on restricted
      // pages; the plain reload is the fallback.
      try {
        const url = new URL(window.location.href);
        const video = /** @type {HTMLVideoElement|null} */ (
          document.querySelector('video.video-stream')
        );
        if (video && Number.isFinite(video.currentTime) && video.currentTime > 1) {
          url.searchParams.set('t', `${Math.floor(video.currentTime)}s`);
        }
        window.location.href = url.toString();
      } catch (_e) {
        logS(_e);
        window.location.reload();
      }
    };

    const cm = U?.cleanupManager;
    if (cm?.timeout) cm.timeout(doReload, 1200);
    else setTimeout_(doReload, 1200);
  };

  /**
   * Toggle a settings submenu's visibility together with its associated
   * toggle button's disabled/aria-expanded/display state.
   * @param {HTMLElement} modal
   * @param {string} submenuSelector
   * @param {string} toggleBtnSelector
   * @param {boolean} checked
   * @param {string} [toggleDisplayValue] - display value when enabled (default 'inline-flex')
   */
  const toggleSubmenuVisibility = (
    modal,
    submenuSelector,
    toggleBtnSelector,
    checked,
    toggleDisplayValue = 'inline-flex'
  ) => {
    const submenu = modal.querySelector(submenuSelector);
    if (submenu instanceof HTMLElement) {
      const reveal = () => {
        submenu.style.display = checked ? 'block' : 'none';
      };
      const box = submenu.parentElement;
      if (box && window.YouTubePlusMotion) window.YouTubePlusMotion.height(box, reveal);
      else reveal();
    }
    const toggleBtn = modal.querySelector(toggleBtnSelector);
    if (toggleBtn instanceof HTMLElement) {
      if (checked) {
        toggleBtn.removeAttribute('disabled');
        toggleBtn.setAttribute('aria-expanded', 'true');
        toggleBtn.style.display = toggleDisplayValue;
      } else {
        toggleBtn.setAttribute('disabled', '');
        toggleBtn.setAttribute('aria-expanded', 'false');
        toggleBtn.style.display = 'none';
      }
    }
  };

  /**
   * Apply setting changes live to the UI. Feature and style owners react to
   * their own settings key (FeatureLifecycle / the unified settings event), so
   * this only refreshes the shared page surfaces.
   * @param {string} _setting - Setting key (owners read it themselves)
   * @param {Object} context - Context object with methods
   */
  const applySettingLiveSteps_ = (
    /** @type {string} */ _setting,
    /** @type {SettingsModalContext} */ context
  ) => {
    const { refreshDownloadButton } = context;

    // Update page elements (show/hide buttons, dropdowns)
    if (context.updatePageBasedOnSettings) {
      context.updatePageBasedOnSettings();
    }

    // Ensure visibility state updates
    if (refreshDownloadButton) {
      refreshDownloadButton();
    }
  };

  /**
   * Apply a changed setting to the page now. Other modules do the work, so a
   * failure in one of them is logged and the caller still saves the setting.
   * @param {string} setting - Setting key
   * @param {SettingsModalContext} context - Context object with methods
   */
  const applySettingLive = (
    /** @type {string} */ setting,
    /** @type {SettingsModalContext} */ context
  ) => {
    try {
      applySettingLiveSteps_(setting, context);
    } catch (err) {
      logS(err);
    }
  };

  /**
   * @param {HTMLElement} target - Checkbox element
   * @param {string} setting - Setting key
   * @param {YoutubePlusSettings} settings
   * @param {SettingsModalContext} context - Context object with methods
   * @param {() => void} saveSettings
   * @param {HTMLElement} _modal - Modal element (form syncs live in settings-modal)
   */
  const handleSimpleSettingToggle = (
    /** @type {HTMLInputElement} */ target,
    /** @type {string} */ setting,
    /** @type {YoutubePlusSettings} */ settings,
    /** @type {SettingsModalContext} */ context,
    /** @type {() => void} */ saveSettings,
    /** @type {HTMLElement} */ _modal
  ) => {
    const checked = /** @type {HTMLInputElement} */ (target).checked;
    setSettingByPath(settings, setting, checked);

    // Apply settings immediately
    applySettingLive(setting, context);

    // Persist immediately
    saveSettings();

    // Data-driven submenu toggle: setting key → [submenuSelector, toggleBtnSelector]
    const submenuMap = {
      enableDownload: ['.download-submenu', '.yp-submenu-toggle[data-submenu="download"]'],
      enableStyles: ['.style-submenu', '.yp-submenu-toggle[data-submenu="style"]'],
      'styles.sideVideosColumnsEnabled': [
        '.style-side-videos-submenu[data-submenu="style-side-videos"]',
        '.yp-submenu-toggle[data-submenu="style-side-videos"]',
      ],
      'styles.theaterEnhancements': [
        '.theater-submenu',
        '.yp-submenu-toggle[data-submenu="theater"]',
      ],
      enableSpeedControl: ['.speed-submenu', '.yp-submenu-toggle[data-submenu="speed"]'],
      enableEnhanced: ['.enhanced-submenu', '.yp-submenu-toggle[data-submenu="enhanced"]'],
      enableMouseScroll: [
        '.mouse-scroll-submenu',
        '.yp-submenu-toggle[data-submenu="mouse-scroll"]',
      ],
      enableDislikes: ['.dislikes-submenu', '.yp-submenu-toggle[data-submenu="dislikes"]'],
      enableLoop: ['.loop-submenu', '.yp-submenu-toggle[data-submenu="loop"]'],
      enableScreenshot: ['.screenshot-submenu', '.yp-submenu-toggle[data-submenu="screenshot"]'],
      enablePip: ['.pip-submenu', '.yp-submenu-toggle[data-submenu="pip"]'],
      enableHide: ['.hide-submenu', '.yp-submenu-toggle[data-submenu="hide"]'],
      'styles.hideShorts': ['.shorts-submenu', '.yp-submenu-toggle[data-submenu="shorts"]'],
      endscreen: ['.endscreen-submenu', '.yp-submenu-toggle[data-submenu="endscreen"]'],
    };
    const submenu = submenuMap[/** @type {keyof typeof submenuMap} */ (setting)];
    if (submenu) {
      toggleSubmenuVisibility(_modal, submenu[0], submenu[1], checked);
    }
  };

  /**
   * Switch the active nav item and hand the section swap to the motion engine.
   * The outgoing section stays on screen until its exit frame ends; `apply` is
   * the first moment the new section is visible and measurable.
   * @param {HTMLElement} navItem
   * @param {HTMLElement} modal
   * @param {boolean} animate false while the modal is opening: it has its own entrance
   * @returns {{ section: string | undefined, applied: Promise<void>, animated: boolean }}
   */
  const swapSettingsSection_ = (navItem, modal, animate) => {
    const section = navItem.dataset?.section;
    const lastPill = modal.querySelector('.yp-settings-nav-item.active > .yp-tab-pill');
    const sections = Array.from(modal.querySelectorAll('.yp-settings-section'));
    const previousIndex = sections.findIndex(s => !s.classList.contains('hidden'));
    modal.querySelectorAll('.yp-settings-nav-item').forEach(item => {
      item.classList.remove('active');
      item.setAttribute('aria-selected', 'false');
      item.setAttribute('tabindex', '-1');
    });

    navItem.classList.add('active');
    navItem.setAttribute('aria-selected', 'true');
    navItem.setAttribute('tabindex', '0');
    if (animate) {
      window.YouTubePlusMotion?.slidePill(lastPill, navItem.querySelector(':scope > .yp-tab-pill'));
    }

    // Update topbar centered label
    const activeLabel = modal.querySelector('#yp-active-section-label');
    if (activeLabel) {
      activeLabel.textContent = navItem.dataset?.label || '';
    }

    const targetSection = /** @type {HTMLElement | null} */ (
      modal.querySelector(`.yp-settings-section[data-section="${section}"]`)
    );
    if (!targetSection) return { section, applied: Promise.resolve(), animated: false };

    /** Hide the outgoing section and show the incoming one only when the exit ends. */
    const apply = () => {
      for (const candidate of sections) {
        candidate.classList.toggle('hidden', candidate !== targetSection);
      }
    };
    const motion = window.YouTubePlusMotion;
    const stage = targetSection.parentElement;
    if (!(animate && motion && stage)) {
      apply();
      return { section, applied: Promise.resolve(), animated: false };
    }
    const applied = motion.swap(stage, targetSection, {
      axis: 'y',
      dir: sections.indexOf(targetSection) >= previousIndex ? 1 : -1,
      apply,
      box: stage,
      waves: targetSection.querySelectorAll('.yp-settings-item,.yp-settings-section-title'),
    });
    return { section, applied, animated: true };
  };

  /**
   * Swap the active settings nav item and make its section the visible one.
   * Returns the activated section id.
   * @param {HTMLElement} navItem
   * @param {HTMLElement} modal
   * @param {(() => void)} [onApplied] Runs once the new section is visible.
   * @param {{ animate?: boolean }} [options] `animate: false` shows the section at once.
   * @returns {string | undefined}
   */
  const activateSettingsSection = (navItem, modal, onApplied, { animate = true } = {}) => {
    const { section, applied, animated } = swapSettingsSection_(navItem, modal, animate);
    if (onApplied) {
      if (animated) applied.then(onApplied, onApplied);
      else onApplied();
    }
    return section;
  };

  /**
   * Handle sidebar navigation: swap the active item and make its section visible.
   * Feature activation waits until the new section has real layout.
   * @param {HTMLElement} navItem
   * @param {HTMLElement} modal
   * @returns {Promise<void>}
   */
  const handleSidebarNavigation = (
    /** @type {HTMLElement} */ navItem,
    /** @type {HTMLElement} */ modal
  ) => {
    const { section, applied, animated } = swapSettingsSection_(navItem, modal, true);

    const afterApply = () => {
      // Init before/after slider when voting section becomes visible
      if (section === 'voting' && window.YouTubePlusVoting?.initSlider) {
        // Use rAF so the section is truly visible before measuring dimensions
        window.YouTubePlusCleanupManager?.requestFrame?.(() =>
          window.YouTubePlusVoting.initSlider()
        );
      }

      // Persist active nav section so it can be restored on next modal open
      U?.storage?.setItem?.('ytp-plus-active-nav-section', /** @type {string} */ (section));

      // Broadcast the section change so feature modules can opt into
      // "only do work while this section is visible" without going
      // through a central registry. Modules that registered via
      // `YouTubeUtils.onSectionActive(id, onEnter, onLeave)` listen
      // for this event and respond.
      document.dispatchEvent(
        new CustomEvent('youtube-plus-settings-section-activated', {
          detail: {
            section,
            label: navItem.dataset?.label || '',
          },
          bubbles: true,
        })
      );
    };

    if (animated) applied.then(afterApply, afterApply);
    else afterApply();
    return applied;
  };

  /**
   * Keys that live in the music module namespace and are owned by music.js.
   * @type {ReadonlySet<string>}
   */
  const MUSIC_SETTING_KEYS = new Set([
    'enableMusic',
    'immersiveSearchStyles',
    'hoverStyles',
    'playerSidebarStyles',
    'centeredPlayerStyles',
    'playerBarStyles',
    'centeredPlayerBarStyles',
    'miniPlayerStyles',
    'scrollToTopStyles',
  ]);

  /**
   * Write a YouTube Music setting through the store. The music module owns the
   * styles and re-applies them from the resulting settings event, so the modal
   * only writes the value (no direct module calls).
   * @param {HTMLElement} target - Checkbox element
   * @param {string} setting - Setting key
   */
  const handleMusicSettingToggle = (target, setting) => {
    if (!MUSIC_SETTING_KEYS.has(setting)) return;
    const checked = /** @type {HTMLInputElement} */ (target).checked;
    // The store music bridge is the single writer: the change lands in the
    // shared blob (or the legacy key it mirrors) and the module re-applies it.
    window.YouTubePlusSettingsStore?.updateMusicSettings?.({ [setting]: checked });
  };

  /**
   * Check if a setting is a YouTube Music setting
   * @param {string} setting - Setting key
   * @returns {boolean} True if it's a music setting
   */
  const isMusicSetting = (/** @type {string} */ setting) => MUSIC_SETTING_KEYS.has(setting);

  /**
   * Initialise a custom glass-style dropdown (button + listbox).
   *
   * The visible UI is a `glass-dropdown` markup block (a toggle button and
   * a listbox of options). The actual form value lives on a hidden native
   * `<select>` so that existing change-handler logic in basic.js and
   * elsewhere keeps working unchanged. Picking an item in the listbox
   * updates the hidden select, dispatches a bubbling `change` event, and
   * collapses the listbox.
   *
   * Imported from the original `initPipDropdown` in pip.js (2.3.1) and
   * generalised so that all four call sites (pip, timecode, report, stats)
   * share one implementation.
   *
   * @param {{ dropdown: HTMLElement | null, hiddenSelect?: HTMLSelectElement | null, onOpen?: () => void, onChange?: (val: string) => void }} opts
   */
  const initGlassDropdown = (
    /** @type {{ dropdown: HTMLElement | null, hiddenSelect?: HTMLSelectElement | null, onOpen?: () => void, onChange?: (val: string) => void }} */ opts
  ) => {
    const dropdown = opts?.dropdown;
    const hidden =
      opts?.hiddenSelect ||
      dropdown?.querySelector('select') ||
      (dropdown?.parentElement instanceof HTMLElement
        ? dropdown.parentElement.querySelector('select')
        : null);
    if (!dropdown) return;
    if (dropdown.hasAttribute('data-yp-dropdown-init')) return;
    dropdown.setAttribute('data-yp-dropdown-init', 'true');

    const toggle = dropdown.querySelector('.glass-dropdown__toggle');
    const list = dropdown.querySelector('.glass-dropdown__list');
    const label = dropdown.querySelector('.glass-dropdown__label');
    if (!(toggle instanceof HTMLElement && list instanceof HTMLElement)) return;

    // Accessibility roles & states
    toggle.setAttribute('type', 'button');
    toggle.setAttribute('aria-haspopup', 'listbox');
    toggle.setAttribute('aria-expanded', 'false');
    list.setAttribute('role', 'listbox');
    list.setAttribute('tabindex', '-1');
    list.setAttribute('popover', 'auto');

    /** @type {HTMLElement[]} */
    let items = Array.from(
      /** @type {NodeListOf<HTMLElement>} */ (list.querySelectorAll('.glass-dropdown__item'))
    );
    items.forEach(it => {
      if (!it.hasAttribute('role')) it.setAttribute('role', 'option');
    });

    let idx = items.findIndex(it => it.getAttribute('aria-selected') === 'true');
    if (idx < 0) idx = 0;

    /** @type {{ destroy: () => void } | null} */
    let listHighlight = null;
    const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
    let openDown = true;
    /**
     * The listbox renders in the top layer, so it is positioned against the
     * viewport from the toggle's rect: downward unless there is no room.
     * @param {boolean} decide pick the direction (on open) or keep it (follow)
     */
    const place = decide => {
      const rect = toggle.getBoundingClientRect();
      list.style.left = `${Math.round(rect.left)}px`;
      list.style.width = `${Math.round(rect.width)}px`;
      if (decide) {
        // The rendered height (layout box, transforms ignored): item metrics
        // differ between engines, so an estimate misjudged the room.
        const listHeight = list.offsetHeight || Math.min(items.length * 36, 220);
        const roomBelow = window.innerHeight - rect.bottom;
        openDown = roomBelow >= listHeight + 8 || roomBelow >= rect.top;
        list.classList.toggle('glass-dropdown__list--down', openDown);
      }
      if (openDown) {
        list.style.top = `${Math.round(rect.bottom + 8)}px`;
        list.style.bottom = 'auto';
      } else {
        list.style.top = 'auto';
        list.style.bottom = `${Math.round(window.innerHeight - rect.top + 8)}px`;
      }
    };
    // While open, the list follows its toggle: the settings can scroll, a
    // section can shift or animate, the window can resize, and a fixed list
    // would stay behind. One rect read per frame, only while a list is open.
    // Each open starts one loop; closing or reopening retires any earlier loop.
    let followRun = 0;
    const toggleFrame = () => {
      const rect = toggle.getBoundingClientRect();
      return `${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)},${window.innerHeight}`;
    };
    const stopFollowing = () => {
      followRun += 1;
    };
    const startFollowing = () => {
      const run = ++followRun;
      let last = toggleFrame();
      const step = () => {
        if (run !== followRun || !isOpen() || !toggle.isConnected) return;
        const frame = toggleFrame();
        if (frame !== last) {
          last = frame;
          place(false);
        }
        window.YouTubePlusCleanupManager?.requestFrame?.(step);
      };
      window.YouTubePlusCleanupManager?.requestFrame?.(step);
    };
    const openList = () => {
      toggle.setAttribute('aria-expanded', 'true');
      dropdown.setAttribute('aria-expanded', 'true');
      items = Array.from(list.querySelectorAll('.glass-dropdown__item'));
      items.forEach(it => {
        if (!it.hasAttribute('role')) it.setAttribute('role', 'option');
      });

      list.classList.add('is-open');
      if (!list.matches(':popover-open') && typeof list.showPopover === 'function') {
        list.showPopover();
      }
      place(true);
      startFollowing();
      window.YouTubePlusMotion?.enter(list, 'pop');
      const motion = window.YouTubePlusMotion;
      listHighlight?.destroy();
      listHighlight = motion?.live?.()
        ? motion.highlight(list, { item: '.glass-dropdown__item', hover: true })
        : null;

      opts?.onOpen?.();
    };
    const closeList = () => {
      stopFollowing();
      toggle.setAttribute('aria-expanded', 'false');
      dropdown.setAttribute('aria-expanded', 'false');
      listHighlight?.destroy();
      listHighlight = null;
      const hide = () => {
        list.classList.remove('is-open');
        list.classList.remove('glass-dropdown__list--down');
        if (list.matches(':popover-open')) list.hidePopover();
      };
      const motion = window.YouTubePlusMotion;
      if (motion?.live?.()) void motion.exit(list, 'pop', hide);
      else hide();
    };

    /**
     * Commit an item as selected: update the hidden value, listbox marks,
     * the visible label and dispatch the change for the settings pipeline.
     * @param {HTMLElement} item
     */
    const commitItem = item => {
      const val = item.dataset?.value ?? (hidden ? hidden.value : '');
      if (hidden) {
        hidden.value = val;
      }
      if ('_value' in dropdown) {
        /** @type {HTMLElement & { value?: string }} */ (dropdown).value = val;
      }
      list
        .querySelectorAll('.glass-dropdown__item')
        .forEach(li => li.removeAttribute('aria-selected'));
      item.setAttribute('aria-selected', 'true');
      if (label) {
        const nextLabel = item.textContent ?? '';
        if (window.YouTubePlusMotion?.live?.()) window.YouTubePlusMotion.roll(label, nextLabel);
        else label.textContent = nextLabel;
      }
      if (hidden) {
        hidden.dispatchEvent(new Event('change', { bubbles: true }));
      }
      opts?.onChange?.(val);
      closeList();
      if (typeof toggle.focus === 'function') toggle.focus();
    };

    /**
     * Update the listbox selection to a target index and sync the values.
     * @param {number} targetIdx
     */
    const updateSelectionToIndex = targetIdx => {
      items = Array.from(list.querySelectorAll('.glass-dropdown__item'));
      if (items.length === 0) return;
      idx = Math.min(Math.max(targetIdx, 0), items.length - 1);
      items.forEach(it => it.removeAttribute('aria-selected'));
      items[idx].setAttribute('aria-selected', 'true');
      if (typeof items[idx]?.scrollIntoView === 'function') {
        items[idx].scrollIntoView({ block: 'nearest' });
      }
      const currentVal = items[idx].dataset?.value ?? '';
      if (hidden) {
        hidden.value = currentVal;
        hidden.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if ('_value' in dropdown) {
        /** @type {HTMLElement & { value?: string }} */ (dropdown).value = currentVal;
      }
      if (label) {
        const nextLabel = items[idx].textContent ?? '';
        if (window.YouTubePlusMotion?.live?.()) window.YouTubePlusMotion.roll(label, nextLabel);
        else label.textContent = nextLabel;
      }
      opts?.onChange?.(currentVal);
    };

    /**
     * Move the listbox selection one step and open the list first when it
     * was closed (mirrors the native select behavior).
     * @param {number} delta
     */
    const moveSelection = delta => {
      if (!isOpen()) openList();
      updateSelectionToIndex(idx + delta);
    };

    window.YouTubePlusCleanupManager?.registerListener?.(
      toggle,
      'click',
      (/** @type {Event} */ e) => {
        e.stopPropagation();
        const expanded = isOpen();
        if (expanded) closeList();
        else openList();
      },
      undefined,
      false
    );

    // Owned by the dropdown: removing its dialog releases this listener too.
    window.YouTubePlusCleanupManager?.registerListener?.(
      list,
      'toggle',
      (/** @type {Event} */ event) => {
        const toggleEvent = /** @type {ToggleEvent} */ (event);
        if (toggleEvent.newState === 'closed' && isOpen()) closeList();
      },
      /** @type {AddEventListenerOptions & { owner?: HTMLElement }} */ ({ owner: dropdown }),
      true
    );

    const handleKeyNav = (/** @type {KeyboardEvent} */ e) => {
      const key = e.key;
      if (key === 'ArrowDown') {
        e.preventDefault();
        moveSelection(1);
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        moveSelection(-1);
      } else if (key === 'Home' && isOpen()) {
        e.preventDefault();
        updateSelectionToIndex(0);
      } else if (key === 'End' && isOpen()) {
        e.preventDefault();
        items = Array.from(list.querySelectorAll('.glass-dropdown__item'));
        updateSelectionToIndex(items.length - 1);
      }
    };

    const handleKeyCommitOrDismiss = (/** @type {KeyboardEvent} */ e) => {
      const key = e.key;
      if (key === 'Escape' && isOpen()) {
        e.preventDefault();
        e.stopPropagation();
        closeList();
        if (typeof toggle.focus === 'function') toggle.focus();
      } else if (key === 'Tab' && isOpen()) {
        closeList();
      } else if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        if (!isOpen()) {
          openList();
          return;
        }
        items = Array.from(list.querySelectorAll('.glass-dropdown__item'));
        const it = items[idx];
        if (it) commitItem(it);
      }
    };

    window.YouTubePlusCleanupManager?.registerListener?.(
      dropdown,
      'keydown',
      (/** @type {KeyboardEvent} */ e) => {
        if (
          toggle.getAttribute('aria-disabled') === 'true' ||
          /** @type {HTMLElement & { _disabled?: boolean }} */ (dropdown)._disabled === true
        ) {
          return;
        }
        handleKeyNav(e);
        handleKeyCommitOrDismiss(e);
      },
      undefined,
      false
    );

    window.YouTubePlusCleanupManager?.registerListener?.(
      list,
      'click',
      (/** @type {Event} */ e) => {
        const it =
          e.target && /** @type {HTMLElement} */ (e.target).closest?.('.glass-dropdown__item');
        if (!(it instanceof HTMLElement)) return;
        commitItem(it);
      },
      undefined,
      false
    );
  };

  /**
   * The ordered list of keyboard-modifier combo values used
   * by the PiP and Timecode shortcut editors. The dropdowns iterate
   * over this array to render `<option>` and `<li>` markup, and the
   * resolver reads the same order to turn a `(ctrlKey, altKey,
   * shiftKey)` triple back into a string.
   *
   * Order matters: more-specific combos come after less-specific ones
   * so the dropdown reads as a natural progression from "no modifier"
   * up to "all three held".
   */
  const MODIFIER_COMBO_VALUES = [
    'none',
    'ctrl',
    'alt',
    'shift',
    'ctrl+alt',
    'ctrl+shift',
    'alt+shift',
    'ctrl+alt+shift',
  ];

  /**
   * Translate a `(ctrlKey, altKey, shiftKey)` triple into one of the
   * combo strings above. Returns `'none'` if none of the
   * modifiers are held.
   *
   * @param {{ ctrlKey?: boolean, altKey?: boolean, shiftKey?: boolean }} shortcut
   * @returns {string} Combo value (one of MODIFIER_COMBO_VALUES)
   */
  const resolveModifierComboValue = (
    /** @type {{ ctrlKey?: boolean, altKey?: boolean, shiftKey?: boolean }} */ shortcut
  ) => {
    const ctrl = !!shortcut?.ctrlKey;
    const alt = !!shortcut?.altKey;
    const shift = !!shortcut?.shiftKey;
    if (ctrl && alt && shift) return 'ctrl+alt+shift';
    if (ctrl && alt) return 'ctrl+alt';
    if (ctrl && shift) return 'ctrl+shift';
    if (alt && shift) return 'alt+shift';
    if (ctrl) return 'ctrl';
    if (alt) return 'alt';
    if (shift) return 'shift';
    return 'none';
  };

  /**
   * Format a combo value for display. Two rendering modes are
   * supported, controlled by the `opts` argument:
   *
   *   1. `translatePart(part)` callback is provided: each modifier
   *      key is run through it (e.g. for i18n lookup), then
   *      capitalised. This is the mode used by pip.js, where each
   *      "ctrl" / "alt" / "shift" is fed through `t('ctrl')` etc.
   *   2. No callback: modifiers are simply capitalised as English
   *      ("Ctrl", "Alt", "Shift"). This is the fallback used by
   *      timecode.js, which renders the default English form.
   *
   * The special value `'none'` is rendered as `opts.noneLabel` (or
   * the literal string `'None'` if not provided).
   *
   * @param {string} value Combo value (one of MODIFIER_COMBO_VALUES)
   * @param {{ noneLabel?: string, translatePart?: (part: string) => string }} [opts]
   * @returns {string} Display label
   */
  const formatModifierComboLabel = (
    /** @type {string} */ value,
    /** @type {{ noneLabel?: string, translatePart?: (part: string) => string } | undefined} */ opts
  ) => {
    if (value === 'none') return opts?.noneLabel || 'None';
    const translate = opts?.translatePart;
    return value
      .split('+')
      .map(k => (translate ? translate(k) : k))
      .map(k => (typeof k === 'string' && k.length ? k.charAt(0).toUpperCase() + k.slice(1) : k))
      .join('+');
  };

  /**
   * Render the `<option>` elements for the hidden native `<select>`
   * that backs a glass-dropdown. The selected value gets `selected`,
   * matching the original 2.5.1 behaviour where the user could
   * inspect the form value via the native control.
   *
   * @param {string} selectedValue Currently-selected combo value
   * @param {(value: string) => string} formatLabel Label formatter
   * @returns {string} HTML string of `<option>` elements
   */
  const buildModifierComboOptionItems = (
    /** @type {string} */ selectedValue,
    /** @type {(value: string) => string} */ formatLabel
  ) =>
    MODIFIER_COMBO_VALUES.map(
      v =>
        `<option value="${v}"${v === selectedValue ? ' selected' : ''}>${formatLabel(v)}</option>`
    ).join('');

  /**
   * Render the `<li>` elements for a glass-dropdown listbox. The
   * selected value gets `aria-selected="true"`, matching the ARIA
   * listbox pattern used elsewhere in the modal.
   *
   * @param {string} selectedValue Currently-selected combo value
   * @param {(value: string) => string} formatLabel Label formatter
   * @returns {string} HTML string of `<li>` elements
   */
  const buildModifierComboDropdownItems = (
    /** @type {string} */ selectedValue,
    /** @type {(value: string) => string} */ formatLabel
  ) =>
    MODIFIER_COMBO_VALUES.map(
      v =>
        `<li class="glass-dropdown__item" data-value="${v}" role="option"${
          v === selectedValue ? ' aria-selected="true"' : ''
        }>${formatLabel(v)}</li>`
    ).join('');

  // Export handlers
  if (typeof window !== 'undefined') {
    /**
     * Dispatches generic settings-modal click actions (sidebar nav, save,
     * external downloader save/reset). Extracted from Basic's enhancer object.
     * @param {HTMLElement} target - Click target
     * @param {HTMLElement} modal - Modal element
     * @param {YouTubePlusModalHandlers & YouTubePlusModalDownloadHandlers} handlers - Modal handlers facade (core + download members)
     * @param {SettingsModalContext} context - Settings + disposition callbacks
     * @param {(key: string, params?: Record<string, string | number>) => string} translate - Translation function
     * @param {() => void} [closeModal] - Completes the modal session; the single
     *   owner of the close event and DOM removal.
     */
    function handleModalClickActions(target, modal, handlers, context, translate, closeModal) {
      const saveSettings = context.saveSettingsBound || context.saveSettings;
      const showNotification = context.showNotificationBound || context.showNotification;

      // Sidebar navigation
      const navItem = /** @type {HTMLElement | null} */ (
        target.classList?.contains('yp-settings-nav-item')
          ? target
          : target.closest?.('.yp-settings-nav-item')
      );
      if (navItem) {
        handlers.handleSidebarNavigation(navItem, modal);
        return;
      }

      // Save button
      if (
        target.id === 'yp-save-settings' ||
        target.id === 'yp-save-settings-icon' ||
        target.closest('#yp-save-settings')
      ) {
        saveSettings?.();
        // The session owns the close event and the DOM removal; closing here
        // directly would orphan the session's listeners and drop the event.
        closeModal?.();
        showNotification?.(translate('settingsSaved'));
        return;
      }

      // External downloader save
      if (target.id === 'download-externalDownloader-save') {
        handlers.handleExternalDownloaderSave(
          target,
          context.settings,
          // The downstream contract hard-calls the binding callbacks; the cast
          // only documents that, and the runtime passes the value through.
          /** @type {() => void} */ (saveSettings),
          /** @type {() => void} */ (showNotification),
          translate
        );
        return;
      }

      // External downloader reset
      if (target.id === 'download-externalDownloader-reset') {
        handlers.handleExternalDownloaderReset(
          modal,
          context.settings,
          /** @type {() => void} */ (saveSettings),
          /** @type {() => void} */ (showNotification),
          translate
        );
      }
    }

    /** Toggle the active/aria-checked state over matched element nodes. */
    function setActiveAriaState_(
      /** @type {NodeListOf<HTMLElement>} */ nodes,
      /** @type {(node: HTMLElement) => boolean} */ isMatch
    ) {
      const pillOf = (/** @type {Element | undefined} */ node) =>
        node?.querySelector(':scope > .yp-tab-pill');
      const list = Array.from(nodes);
      const lastPill = pillOf(list.find(node => node.classList.contains('active')));
      nodes.forEach(node => {
        const isActive = isMatch(node);
        node.classList.toggle('active', isActive);
        node.setAttribute('aria-checked', isActive ? 'true' : 'false');
      });
      window.YouTubePlusMotion?.slidePill(lastPill, pillOf(list.find(isMatch)));
    }

    /** Sync the style-button row against a retained material style. */
    /** A short press-and-settle on the option that just became active. */
    function popThemeChoice_(/** @type {Element | null} */ choice) {
      window.YouTubePlusMotion?.play(choice, [{ scale: 0.94 }, { scale: 1 }], { easing: 'pop' });
    }

    function syncThemeStyleButtons_(
      /** @type {HTMLElement} */ modal,
      /** @type {string|undefined} */ layout,
      /** @type {string|undefined} */ style
    ) {
      setActiveAriaState_(
        modal.querySelectorAll('.yp-theme-style-btn'),
        btn => btn.dataset.layout === layout && btn.dataset.style === style
      );
    }

    /**
     * Mark the layout card and style-button pair matching the choice active.
     * @param {HTMLElement} modal
     * @param {string|undefined} layout
     * @param {string|undefined} style
     */
    function activateThemeSelection_(modal, layout, style) {
      setActiveAriaState_(
        modal.querySelectorAll('.yp-theme-card'),
        card => card.dataset.value === layout
      );
      syncThemeStyleButtons_(modal, layout, style);
      popThemeChoice_(modal.querySelector('.yp-theme-card.active'));
    }

    /** Reflect the chosen preference button highlight inside its bar. */
    function activateThemePrefButton_(
      /** @type {Element} */ group,
      /** @type {HTMLElement} */ chosen
    ) {
      setActiveAriaState_(group.querySelectorAll('.yp-theme-pref-btn'), btn => btn === chosen);
    }

    /** Reflect the chosen variant card plus the style row of the retained style. */
    function activateThemeVariantCards_(
      /** @type {Element} */ grid,
      /** @type {HTMLElement} */ modal,
      /** @type {HTMLElement} */ chosen,
      /** @type {string|undefined} */ layout,
      /** @type {string|undefined} */ style
    ) {
      setActiveAriaState_(grid.querySelectorAll('.yp-theme-card'), card => card === chosen);
      syncThemeStyleButtons_(modal, layout, style);
    }

    /**
     * Apply a material style-button choice: write both settings, sync the
     * card/style visuals, live-apply and save.
     */
    function handleThemeStyleButton_(
      /** @type {HTMLElement} */ styleBtn,
      /** @type {HTMLElement} */ modal,
      /** @type {YouTubePlusModalHandlers} */ handlers,
      /** @type {SettingsModalContext} */ context,
      /** @type {(() => void) | undefined} */ saveSettings
    ) {
      const settings = context.settings;
      const layout = styleBtn.dataset.layout;
      const style = styleBtn.dataset.style;
      if (layout && style) {
        handlers.setSettingByPath(settings, 'styles.themeVariant', layout);
        handlers.setSettingByPath(settings, 'styles.themeStyle', style);
        activateThemeSelection_(modal, layout, style);
        handlers.applySettingLive('styles.themeVariant', context);
        saveSettings?.();
      }
    }

    /**
     * Apply a settings-card choice (preference or variant): write the
     * setting, sync its control group, live-apply and save.
     */
    function handleThemeOptionCard_(
      /** @type {HTMLElement} */ themeOption,
      /** @type {HTMLElement} */ modal,
      /** @type {YouTubePlusModalHandlers} */ handlers,
      /** @type {SettingsModalContext} */ context,
      /** @type {(() => void) | undefined} */ saveSettings
    ) {
      const settings = context.settings;
      const setting = themeOption.dataset.settingCard;
      const value = themeOption.dataset.value;
      if (setting && typeof value === 'string') {
        // A layout opens in its own material: Classic is solid, Vision is glass.
        // Choosing the active card again keeps the material the user picked.
        if (setting === 'styles.themeVariant' && settings?.styles?.themeVariant !== value) {
          handlers.setSettingByPath(
            settings,
            'styles.themeStyle',
            value === 'classic' ? 'solid' : 'glass'
          );
        }
        handlers.setSettingByPath(settings, setting, value);
        // A card and a preference button sit in different groups; sync whichever
        // one the clicked card belongs to.
        const group = themeOption.closest('.yp-theme-pref-bar');
        if (group) {
          activateThemePrefButton_(group, themeOption);
        }
        const grid = themeOption.closest('.yp-theme-grid');
        if (grid) {
          activateThemeVariantCards_(
            grid,
            modal,
            themeOption,
            value,
            settings?.styles?.themeStyle || 'glass'
          );
        }
        handlers.applySettingLive(setting, context);
        saveSettings?.();
      }
    }

    /**
     * Handles clicks on theme cards, appearance toggles, and material style buttons.
     * Extracted from Basic's enhancer object.
     * @param {HTMLElement} target - Click target
     * @param {HTMLElement} modal - Modal element
     * @param {YouTubePlusModalHandlers} handlers - Modal handlers facade
     * @param {SettingsModalContext} context - Context object (carries settings + saveSettings)
     * @returns {boolean} true if handled
     */
    function handleThemeOptionsClick(target, modal, handlers, context) {
      const saveSettings = context.saveSettingsBound || context.saveSettings;
      const styleBtn = target.closest('.yp-theme-style-btn[data-layout][data-style]');
      if (styleBtn instanceof HTMLElement) {
        handleThemeStyleButton_(styleBtn, modal, handlers, context, saveSettings);
        return true;
      }

      const themeOption = target.closest(
        '.yp-theme-card[data-setting-card][data-value],.yp-theme-pref-btn[data-setting-card][data-value]'
      );
      if (themeOption instanceof HTMLElement) {
        handleThemeOptionCard_(themeOption, modal, handlers, context, saveSettings);
        return true;
      }
      return false;
    }

    window.YouTubePlusModalHandlers = /** @type {YouTubePlusModalHandlers} */ ({
      setSettingByPath,
      safelySaveSettings,
      handleSimpleSettingToggle,
      activateSettingsSection,
      handleSidebarNavigation,
      applySettingLive,
      scheduleThemeReload,
      handleMusicSettingToggle,
      isMusicSetting,
      initGlassDropdown,
      handleModalClickActions,
      handleThemeOptionsClick,
      resolveModifierComboValue,
      formatModifierComboLabel,
      buildModifierComboOptionItems,
      buildModifierComboDropdownItems,
    });
  }
})();
