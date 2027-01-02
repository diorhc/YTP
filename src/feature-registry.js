/**
 * Feature descriptors shared by the Classic player controls and the Vision dock:
 * icon, label, command, settings key and hotkey of each feature.
 */

(function () {
  const U = window.YouTubeUtils;
  // Single (error, label) signature; see download.js for rationale.
  const logS = window.YouTubePlusMakeLogS('FeatureRegistry');

  if (window.YouTubePlusFeatureRegistry) return;

  /**
   * A registered lifecycle feature and its live host entry.
   * @typedef {{ def: YouTubePlusLifecycleFeature, ctx: YouTubePlusFeatureContext | null, armed: boolean, unsubscribe: (() => void) | null }} LifecycleEntry
   */

  /** @type {Map<string, YouTubePlusScreenshotFeatureDescriptor>} */
  const descriptors = new Map();

  function getStore() {
    return window.YouTubePlusSettingsStore;
  }

  /** Keys already reported as unknown, so a typo warns once per page. */
  const warnedUnknownKeys = new Set();

  function warnUnknownKey(/** @type {string} */ settingsKey, /** @type {string} */ descriptorId) {
    if (!settingsKey || warnedUnknownKeys.has(settingsKey)) return;
    warnedUnknownKeys.add(settingsKey);
    console.warn(
      `[YouTubePlusFeatureRegistry] unknown settings key "${settingsKey}" (descriptor: ${descriptorId}) — feature evaluates as disabled`
    );
  }

  function isClassicTheme() {
    const dsVariant = window.YouTubePlusDesignSystem?.getThemeVariant?.();
    if (dsVariant) return dsVariant === 'classic';
    // Nested dot-path: themeVariant lives under styles, not at the top level.
    const storeVariant = getStore()?.get?.('styles.themeVariant');
    return storeVariant === 'classic';
  }

  const SettingsHost = {
    /**
     * Read a feature's enabled state by settings key. A key that is
     * not registered in the settings store is a typo and evaluates
     * as disabled, so a feature is never enabled by a misspelled key.
     * @param {string} settingsKey
     * @param {boolean} [fallback] used only when no store is loaded; defaults to false
     * @returns {boolean}
     */
    isEnabled(settingsKey, fallback = false) {
      try {
        const store = getStore();
        if (!store || typeof store.get !== 'function') return Boolean(fallback);
        if (typeof store.hasKey === 'function' && !store.hasKey(settingsKey)) {
          warnUnknownKey(settingsKey, 'isEnabled');
          return false;
        }
        return store.get(settingsKey) !== false;
      } catch (_e) {
        logS(_e);
        return Boolean(fallback);
      }
    },

    /**
     * Subscribe to a settings key or all settings changes. Returns an unsubscribe function.
     * @param {string | ((value: unknown) => void)} settingsKeyOrCallback
     * @param {((value: unknown) => void)} [callback]
     * @returns {() => void}
     */
    onChange(settingsKeyOrCallback, callback) {
      try {
        if (typeof settingsKeyOrCallback === 'function') {
          const cb = settingsKeyOrCallback;
          const store = getStore();
          if (store && typeof store.subscribe === 'function') {
            return store.subscribe('*', cb);
          }
          const handler = (/** @type {Event} */ e) =>
            cb(/** @type {CustomEvent} */ (e)?.detail || e);
          const sub = /** @type {{ dispose?: () => void } | null} */ (
            window.YouTubePlusCleanupManager?.registerListener?.(
              window,
              'youtube-plus-settings-updated',
              handler,
              undefined,
              false
            )
          );
          const cleanupFn = /** @type {(() => void) & { dispose?: () => void }} */ (
            sub?.dispose
              ? () => sub.dispose?.()
              : () => window.removeEventListener('youtube-plus-settings-updated', handler)
          );
          cleanupFn.dispose = cleanupFn;
          return cleanupFn;
        }
        if (typeof callback === 'function') {
          const unsub = /** @type {(() => void) & { dispose?: () => void }} */ (
            getStore()?.subscribe(settingsKeyOrCallback, callback) || (() => {})
          );
          if (typeof unsub === 'function' && !unsub.dispose) unsub.dispose = unsub;
          return unsub;
        }
        return () => {};
      } catch (_e) {
        logS(_e);
        return () => {};
      }
    },
  };

  const PlayerActionHost = {
    /**
     * Build the shared <button> for a descriptor on any surface.
     * Icon and title come from the descriptor, never redefined per surface.
     * @param {YouTubePlusScreenshotFeatureDescriptor} desc
     * @param {{ className?: string, id?: string, onClick?: (e: MouseEvent) => void }} [opts]
     * @returns {HTMLButtonElement}
     */
    createButton(desc, opts = {}) {
      const btn = document.createElement('button');
      btn.type = 'button';
      if (opts.id) btn.id = opts.id;
      btn.className = opts.className || 'ytp-button';
      const rawTitle = U?.t?.(desc?.titleKey);
      const title =
        rawTitle && rawTitle !== 'undefined'
          ? rawTitle
          : desc?.fallbackTitle || desc?.titleKey || '';
      if (title) {
        btn.setAttribute('data-yp-tip', title);
        btn.setAttribute('aria-label', title);
      }
      if (desc?.iconSVG) {
        if (U?.setSafeHTML) {
          U.setSafeHTML(btn, desc.iconSVG);
        } else if (window.YouTubePlusSafeDOM?.setInnerHTML) {
          window.YouTubePlusSafeDOM.setInnerHTML(btn, desc.iconSVG);
        } else if (window.YouTubeSafeDOM?.setHTML) {
          window.YouTubeSafeDOM.setHTML(btn, desc.iconSVG);
        }
      }
      if (typeof opts.onClick === 'function')
        window.YouTubePlusCleanupManager?.registerListener?.(
          btn,
          'click',
          opts.onClick,
          undefined,
          false
        );
      return btn;
    },

    /**
     * Execute a descriptor's command with an enhancer shim.
     * @param {YouTubePlusScreenshotFeatureDescriptor} desc
     * @param {{ getElement?: Function, showNotification?: Function }} [shim]
     * @returns {boolean}
     */
    invokeCommand(desc, shim = {}) {
      if (!desc || typeof desc.command !== 'function') return false;
      try {
        return Boolean(desc.command(shim));
      } catch (err) {
        logS(err);
        U?.logError?.('PlayerActionHost', `Command failed for ${desc.id}`, err);
        return false;
      }
    },
  };

  const PopoverController = {
    /**
     * Show a toast through the NotificationManager.
     * @param {string} message
     * @param {{ duration?: number, type?: string }} [opts]
     */
    showToast(message, opts = {}) {
      if (!message) return;
      try {
        const nm = U?.NotificationManager;
        if (nm && typeof nm.show === 'function') {
          nm.show(message, {
            duration: opts.duration || 2000,
            type: opts.type || 'info',
          });
          return;
        }
      } catch (_e) {
        logS(_e);
      }
      window.YouTubePlusLogger?.warn?.(
        'FeatureRegistry',
        'NotificationManager unavailable',
        message
      );
    },

    /**
     * Place a fixed-position dropdown under or above its anchor. A Vision dock
     * anchor sits at the top of the player, so it opens downward; a classic
     * bottom-bar anchor opens upward. Either side flips when the menu does not
     * fit, so it never overflows the player's clipped box.
     * @param {Element|null} anchorEl
     * @param {HTMLElement|null} dropdown
     * @param {{ preferDown?: boolean, gap?: number }} [options]
     * @returns {boolean} true when the menu opened downward
     */
    positionDropdown(anchorEl, dropdown, options = {}) {
      if (!(anchorEl instanceof Element)) return false;
      if (!(dropdown instanceof HTMLElement)) return false;
      const gap = typeof options.gap === 'number' ? options.gap : 8;
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      const height = dropdown.getBoundingClientRect().height || 0;
      const spaceAbove = rect.top - gap;
      const spaceBelow = window.innerHeight - rect.bottom - gap;
      const fitsUp = height > 0 && spaceAbove >= height;
      const fitsDown = height > 0 && spaceBelow >= height;
      let openDown;
      if (height <= 0) {
        // Height unknown before first paint: trust the caller's preferred side.
        openDown = options.preferDown === true;
      } else if (fitsUp && fitsDown) {
        openDown = options.preferDown === true;
      } else if (fitsDown) {
        openDown = true;
      } else if (fitsUp) {
        openDown = false;
      } else {
        // Neither side fits the measured height: pick the roomier side.
        openDown = spaceBelow >= spaceAbove;
      }
      if (openDown) {
        dropdown.style.top = `${rect.bottom + gap}px`;
        dropdown.style.bottom = 'auto';
      } else {
        dropdown.style.bottom = `${window.innerHeight - rect.top + gap}px`;
        dropdown.style.top = 'auto';
      }
      return openDown;
    },
  };

  const DOCK_ORDER = ['download', 'speed', 'thumbnail', 'zoom', 'loop', 'screenshot', 'stats'];

  // The dock owns every click registration it creates. Each
  // rendered feature is an explicit resource: { btn, clickFn, cmKey }.
  // The clickFn is ONE stable closure per feature id, so re-registering the
  // same (btn, event, fn) triple after a cleanup sweep re-attaches through
  // the manager's identity dedup instead of stacking a new handler, and
  // removeFeatureButton/unmount release exactly what the host created.
  /** @type {Map<string, { btn: HTMLElement, clickFn: (e: Event) => void, cmKey: symbol | null }>} */
  const dockButtonResources = new Map();

  /** One hover highlight for the dock, owned by the dock lifetime. */
  /** @type {{ destroy: () => void } | null} */
  let dockHighlight = null;
  /** @type {HTMLElement | null} */
  let dockHighlightHost = null;

  const releaseDockHighlight_ = () => {
    dockHighlight?.destroy();
    dockHighlight = null;
    dockHighlightHost = null;
  };

  /** @param {HTMLElement | null} dock */
  const syncDockHighlight_ = dock => {
    const motion = window.YouTubePlusMotion;
    if (!(dock && motion?.live?.())) {
      releaseDockHighlight_();
      return;
    }
    if (dockHighlight && dockHighlightHost === dock) return;
    releaseDockHighlight_();
    dockHighlight = motion.highlight(dock, { item: '.vision-dock-btn', hover: true });
    dockHighlightHost = dock;
  };

  /**
   * Build the stable per-feature click handler. It resolves the CURRENT
   * dock's player at click time, so one closure stays valid across
   * remounts instead of capturing a stale player element.
   * @param {YouTubePlusScreenshotFeatureDescriptor} desc
   * @returns {(e: Event) => void}
   */
  function createStableClickFn(desc) {
    return /** @type {(e: Event) => void} */ (
      e => {
        e?.preventDefault?.();
        const dock = VisionDockHost.getDock();
        const dockPlayer = /** @type {HTMLElement|null} */ (
          dock?.parentElement instanceof HTMLElement ? dock.parentElement : null
        );
        PlayerActionHost.invokeCommand(desc, {
          getElement: (/** @type {string} */ sel) =>
            sel === 'video' ? dockPlayerVideo(dockPlayer) : null,
          showNotification: (/** @type {string} */ msg, /** @type {number|undefined} */ dur) =>
            PopoverController.showToast(msg, { duration: dur }),
        });
      }
    );
  }

  /**
   * @param {HTMLElement|null} player
   * @returns {Element|null}
   */
  function dockPlayerVideo(player) {
    return player?.querySelector('video') || null;
  }

  // Custom mountDock resources. Each custom mount returns an
  // idempotent dispose; the host owns it and releases the prior mount
  // before re-mounting, on removeFeatureButton and on unmount. Mounts
  // themselves re-attach listeners on every call through the manager's
  // (target, event, fn) dedup with stable closures, which is what restores
  // handlers after the per-navigation cleanup() sweep while keeping exactly
  // one live registration per event.
  /** @type {Map<string, () => void>} */
  const customMountResources = new Map();

  /**
   * Dispose and forget the tracked custom mount for one descriptor.
   * @param {string} id
   */
  function disposeCustomMount(id) {
    const dispose = customMountResources.get(id);
    if (!dispose) return;
    customMountResources.delete(id);
    try {
      dispose();
    } catch (e) {
      logS(e);
    }
  }

  /**
   * Track the dispose returned by a custom mount. Non-function returns are
   * ignored (the mount owns no host-visible resources).
   * @param {string} id
   * @param {unknown} dispose
   */
  function trackCustomMount(id, dispose) {
    if (typeof dispose === 'function') {
      customMountResources.set(id, /** @type {() => void} */ (dispose));
    }
  }

  /**
   * Release one tracked button resource: unregister its click registration
   * (if still tracked by the manager) and drop the tracking entry.
   * @param {string} id
   */
  function releaseButtonResource(id) {
    const res = dockButtonResources.get(id);
    if (!res) return;
    if (res.cmKey) {
      window.YouTubePlusCleanupManager?.unregisterListener?.(res.cmKey);
    }
    dockButtonResources.delete(id);
  }

  const VisionDockHost = {
    /**
     * Get or resolve the player element. On the Shorts page it is always the
     * Shorts player, also when a caller passes the hidden watch player.
     * @param {HTMLElement} [playerEl]
     * @returns {HTMLElement|null}
     */
    getPlayer(playerEl) {
      const shortsPlayer = window.YouTubeUtils?.getShortsPlayer?.();
      if (shortsPlayer) return shortsPlayer;
      if (playerEl && playerEl instanceof HTMLElement) return playerEl;
      return /** @type {HTMLElement|null} */ (
        document.getElementById('movie_player') ||
          document.querySelector('#movie_player, .html5-video-player')
      );
    },

    /**
     * Return the Vision dock element if present on the page.
     * @returns {HTMLElement|null}
     */
    getDock() {
      return /** @type {HTMLElement|null} */ (document.querySelector('.vision-top-center-dock'));
    },

    /**
     * Mount or update the Vision dock on player.
     * In Classic variant, unmounts dock (active-surface-only mount).
     * @param {HTMLElement} [playerEl]
     * @param {{ wrap?: HTMLElement }} [ctx]
     * @returns {HTMLElement|null}
     */
    mount(playerEl, ctx) {
      if (isClassicTheme()) {
        this.unmount();
        return null;
      }
      const player = this.getPlayer(playerEl);
      if (!player || player.closest('ytd-miniplayer')) {
        return null;
      }

      let dock = /** @type {HTMLElement|null} */ (player.querySelector('.vision-top-center-dock'));
      if (!dock) {
        // One dock at a time: the one of the player just left goes first.
        if (this.getDock()) this.unmount();
        dock = document.createElement('div');
        dock.className = 'vision-top-center-dock yp-mat';
        player.appendChild(dock);
      }

      const rendered = new Set();
      for (const id of DOCK_ORDER) {
        if (descriptors.has(id)) {
          this.renderFeature(id, player, dock, ctx);
          rendered.add(id);
        }
      }
      for (const id of descriptors.keys()) {
        if (!rendered.has(id)) {
          this.renderFeature(id, player, dock, ctx);
        }
      }

      syncDockHighlight_(dock);
      return dock;
    },

    /**
     * Render or update a specific feature inside the dock.
     * @param {string} id
     * @param {HTMLElement} player
     * @param {HTMLElement} dock
     * @param {{ wrap?: HTMLElement }} [ctx]
     */
    renderFeature(id, player, dock, ctx) {
      const desc = FeatureRegistry.get(id);
      if (!desc) return;

      const isEnabled = !desc.settingsKey || SettingsHost.isEnabled(desc.settingsKey);
      // `isAvailable` lets a feature hide its button where it cannot run
      // (another route, the miniplayer) while its setting stays on.
      if (!isEnabled || desc.isAvailable?.() === false) {
        this.removeFeatureButton(id, dock);
        return;
      }

      // Feature-owned custom dock mount (e.g. popovers for zoom, speed, etc.)
      if (typeof desc.mountDock === 'function') {
        // Host owns the custom-mount dispose. Release the prior mount
        // for this descriptor before re-mounting so replaced/detached buttons
        // never keep dead registrations; the fresh mount re-attaches its own
        // listeners (dedup keeps one per event), restoring handlers after a
        // cleanup() sweep on stable DOM.
        disposeCustomMount(id);
        trackCustomMount(id, desc.mountDock(player, dock, ctx));
        return;
      }

      // Standard generic renderer for descriptors without custom mountDock (e.g. screenshot)
      let btn = /** @type {HTMLElement|null} */ (
        dock.querySelector(`.yp-${id}-button`) || dock.querySelector(`#yp-vision-${id}-btn`)
      );
      // The click handler is one stable closure per feature id; see
      // createStableClickFn.
      let resource = dockButtonResources.get(id);
      if (resource && resource.btn !== btn) {
        // The DOM button was replaced (recycled/removed): release the stale
        // registration so no detached entry survives.
        releaseButtonResource(id);
        resource = undefined;
      }
      if (!resource) {
        resource = {
          btn: /** @type {HTMLElement} */ (btn),
          clickFn: createStableClickFn(desc),
          cmKey: null,
        };
      }
      if (!btn) {
        btn = PlayerActionHost.createButton(desc, {
          id: `yp-vision-${id}-btn`,
          className: `vision-dock-btn yp-${id}-button`,
        });
        dock.appendChild(btn);
      }
      // Always (re)attach our OWN registration: after a cleanup sweep the
      // entry is gone while the DOM button survived: the manager dedupes
      // by (target, event, fn), so re-attaching the stable closure either
      // restores the removed entry or keeps the single existing one.
      resource.btn = /** @type {HTMLElement} */ (btn);
      resource.cmKey = window.YouTubePlusCleanupManager?.registerListener?.(
        btn,
        'click',
        resource.clickFn,
        undefined,
        false
      );
      dockButtonResources.set(id, resource);
    },

    /**
     * Remove only one specific feature's button from the dock without tearing down other buttons.
     * @param {string} id
     * @param {HTMLElement} [dockEl]
     */
    removeFeatureButton(id, dockEl) {
      // release the host-owned click registration FIRST so the removed
      // button cannot leave a detached listener entry behind.
      releaseButtonResource(id);
      // Custom mounts are host-tracked; dispose them before removing the
      // element so their registrations never outlive the button.
      disposeCustomMount(id);
      const dock = dockEl || this.getDock();
      if (!dock) return;
      const btn =
        dock.querySelector(`.yp-${id}-button`) || dock.querySelector(`#yp-vision-${id}-btn`);
      if (btn) btn.remove();
    },

    /**
     * Keep the dock present. Safe to call from any player lifecycle event: it
     * re-inserts a dock that a player rebuild dropped. Visibility is the CSS
     * rules' job (`.ytp-autohide .vision-top-center-dock`).
     */
    ensureVisible() {
      if (isClassicTheme()) {
        this.unmount();
        return;
      }
      const player = this.getPlayer();
      if (!player) return;
      const dock = /** @type {HTMLElement|null} */ (
        player.querySelector('.vision-top-center-dock')
      );
      if (!dock?.isConnected) {
        this.mount(player);
      }
      scheduleDockRender();
    },

    /**
     * Completely unmount the dock (e.g. switching to classic surface or leaving watch page).
     */
    unmount() {
      // release every registration this host created.
      for (const id of [...dockButtonResources.keys()]) {
        releaseButtonResource(id);
      }
      // custom mounts are host-owned as well.
      for (const id of [...customMountResources.keys()]) {
        disposeCustomMount(id);
      }
      releaseDockHighlight_();
      const dock = this.getDock();
      if (dock) dock.remove();
    },
  };

  /** True while a coalesced dock re-render is queued for the next frame. */
  let dockRenderPending = false;

  /**
   * Re-render every registered feature into the current dock. On the real
   * page mount() runs before a feature's FeatureLifecycle start, so its
   * buttons are missing until this re-render; it also drops a stopped
   * feature's button.
   */
  const renderAllDockButtons = () => {
    const dock = VisionDockHost.getDock();
    const player = dock?.parentElement;
    if (!(dock && player instanceof HTMLElement)) return;
    const rendered = new Set();
    for (const id of DOCK_ORDER) {
      if (descriptors.has(id)) {
        VisionDockHost.renderFeature(id, player, dock);
        rendered.add(id);
      }
    }
    for (const id of descriptors.keys()) {
      if (!rendered.has(id)) VisionDockHost.renderFeature(id, player, dock);
    }
    syncDockHighlight_(dock);
  };

  /**
   * Coalesce dock re-renders to one per animation frame: a feature start/stop,
   * a registration and a lifecycle event may all fire in the same tick.
   */
  function scheduleDockRender() {
    if (dockRenderPending) return;
    // Only when a dock is mounted: a classic page owns no dock buttons, so a
    // queued frame there would only add a stray tracked resource.
    if (!VisionDockHost.getDock()) return;
    dockRenderPending = true;
    const cm = window.YouTubePlusCleanupManager;
    /** @type {number | null} */
    let frameId = null;
    const run = () => {
      dockRenderPending = false;
      if (frameId !== null) cm?.unregisterAnimationFrame?.(frameId);
      frameId = null;
      renderAllDockButtons();
    };
    if (typeof window.requestAnimationFrame === 'function') {
      frameId = window.requestAnimationFrame(run); // lint:custom:ignore registered on the next line
      cm?.registerAnimationFrame?.(frameId, { scope: 'session' });
    } else {
      // Some test realms lack rAF; a zero-delay task still coalesces the tick.
      setTimeout(run, 0);
    }
  }

  // Feature lifecycle: a feature declares
  //   { id, settingsKey, start(ctx), stop?() }
  // and the host calls start when the setting turns on and stop when it turns
  // off. Everything the feature acquires through `ctx` is released by the host
  // after stop, so a feature cannot leave listeners, observers, timers, styles
  // or DOM nodes behind. After release every ctx method is a no-op, which keeps
  // late async callbacks from re-acquiring resources for a stopped feature.

  /**
   * @param {string} featureId
   * @returns {YouTubePlusFeatureContext}
   */
  // Global hotkeys: one keydown listener for the whole page
  // Every shortcut in the userscript is matched here, so the page carries
  // exactly one capture-phase listener on `document` however many features are
  // on. A feature registers through `ctx.hotkey` (released with the feature),
  // non-feature code through `U.hotkey` (session lifetime). Registration order
  // decides which handler wins a shared combination; the shadowed one is
  // reported once through logS and listed by `getHotkeyConflicts()`.

  /**
   * Character → KeyboardEvent.code for the printable keys, so a combination
   * still fires on a layout that produces another character.
   */
  const HOTKEY_SYMBOL_CODES = Object.freeze({
    '`': 'Backquote',
    '~': 'Backquote',
    '-': 'Minus',
    _: 'Minus',
    '=': 'Equal',
    '+': 'Equal',
    '[': 'BracketLeft',
    '{': 'BracketLeft',
    ']': 'BracketRight',
    '}': 'BracketRight',
    '\\': 'Backslash',
    '|': 'Backslash',
    ';': 'Semicolon',
    ':': 'Semicolon',
    "'": 'Quote',
    '"': 'Quote',
    ',': 'Comma',
    '<': 'Comma',
    '.': 'Period',
    '>': 'Period',
    '/': 'Slash',
    '?': 'Slash',
  });

  /**
   * The same map, uppercased and extended with letters, digits and the space
   * bar; exposed for the Firefox page-realm bridge, which receives it as data.
   */
  const HOTKEY_KEY_CODES = (() => {
    /** @type {Record<string, string>} */
    const map = {};
    for (const [char, code] of Object.entries(HOTKEY_SYMBOL_CODES)) map[char.toUpperCase()] = code;
    map[' '] = 'Space';
    map.SPACEBAR = 'Space';
    for (let c = 65; c <= 90; c++) {
      const letter = String.fromCharCode(c);
      map[letter] = `Key${letter}`;
    }
    for (let digit = 0; digit <= 9; digit++) map[String(digit)] = `Digit${digit}`;
    return Object.freeze(map);
  })();

  /**
   * The single editable-target check: a shortcut typed into a field must never
   * fire, including YouTube's own search box and comment composer.
   * @param {EventTarget | null | undefined} target
   * @returns {boolean}
   */
  function isEditableTarget(target) {
    const el = target instanceof Element ? target : null;
    if (!el) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (/** @type {HTMLElement} */ (el).isContentEditable) return true;
    return Boolean(
      el.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ytd-searchbox, #search-form, yt-searchbox, ytd-commentbox'
      )
    );
  }

  /** @param {string} key */
  function hotkeyKeyToCode(key) {
    const raw = String(key || '');
    if (raw === ' ' || raw.toLowerCase() === 'spacebar') return 'Space';
    const normalized = raw.trim().toUpperCase();
    if (!normalized) return '';
    return HOTKEY_KEY_CODES[normalized] || normalized;
  }

  /**
   * @typedef {object} HotkeyCombo
   * @property {string | string[]} [key] `KeyboardEvent.key`, case-insensitive
   * @property {string | string[]} [code] `KeyboardEvent.code` alternative(s)
   * @property {boolean} [ctrlKey]
   * @property {boolean} [altKey]
   * @property {boolean} [shiftKey]
   * @property {boolean} [metaKey]
   * @property {'key' | 'code' | 'key-or-code'} [match] how `code` participates;
   *   'key-or-code' also satisfies the combo from the physical key that
   *   produces the character, so a non-Latin layout still triggers it.
   * @property {'exact' | 'at-least' | 'shift-free'} [modifiers] 'exact' (default)
   *   requires the unset modifiers to be up; 'at-least' only requires the ones set
   *   to true; 'shift-free' is 'exact' for a typed character, so Shift and AltGr
   *   may be down.
   */

  /**
   * @typedef {object} HotkeyEntry
   * @property {string} id
   * @property {string} label
   * @property {() => HotkeyCombo | HotkeyCombo[] | null | undefined} resolve
   * @property {(event: KeyboardEvent) => void} fn
   * @property {{ allowInInputs?: boolean, ignoreRepeat?: boolean, preventDefault?: boolean, stopPropagation?: boolean }} opts
   */

  /** @type {Map<string, HotkeyEntry>} */
  const hotkeys = new Map();
  let hotkeySeq = 0;
  /** @type {symbol | null} */
  let hotkeyListenerKey = null;
  /** Pairs already reported, so a shared combination warns once. */
  const warnedHotkeyPairs = new Set();

  /**
   * Route a subscriber's throw through the shared error boundary, so one bad
   * feature cannot break the dispatcher for the shortcuts after it.
   * @template {(...args: never[]) => unknown} T
   * @param {T} fn
   * @returns {T}
   */
  const withHotkeyBoundary = fn => {
    const create = U?.createWithErrorBoundary;
    return typeof create === 'function' ? create('Hotkeys')(fn) : fn;
  };

  /** @param {HotkeyEntry} entry @returns {HotkeyCombo[]} */
  function resolveHotkeyCombos(entry) {
    const resolved = entry.resolve();
    if (!resolved) return [];
    return (Array.isArray(resolved) ? resolved : [resolved]).filter(
      combo => combo && (combo.key || combo.code)
    );
  }

  /** @param {HotkeyCombo} combo @returns {string[]} */
  function hotkeyKeyList(combo) {
    const raw = Array.isArray(combo.key) ? combo.key : combo.key ? [combo.key] : [];
    return raw.map(String);
  }

  /** @param {HotkeyCombo} combo @returns {string[]} */
  function hotkeyCodeList(combo) {
    const raw = Array.isArray(combo.code) ? combo.code : combo.code ? [combo.code] : [];
    return raw.map(String);
  }

  /** @param {HotkeyCombo} combo */
  function hotkeySignature(combo) {
    const keys = hotkeyKeyList(combo)
      .map(k => k.toUpperCase())
      .sort()
      .join('|');
    const codes = hotkeyCodeList(combo).sort().join('|');
    const mods = [
      combo.ctrlKey && 'C',
      combo.altKey && 'A',
      combo.shiftKey && 'S',
      combo.metaKey && 'M',
    ]
      .filter(Boolean)
      .join('');
    return [keys, codes, mods, combo.match || 'key', combo.modifiers || 'exact'].join('#');
  }

  /**
   * @param {HotkeyCombo} combo
   * @param {KeyboardEvent} event
   * @param {string} keyUpper
   * @returns {boolean}
   */
  function hotkeyKeySatisfied(combo, event, keyUpper) {
    const keys = hotkeyKeyList(combo);
    const keyMatches = keys.some(key => key.toUpperCase() === keyUpper);
    const mode = combo.match || 'key';
    if (mode === 'key') return keyMatches;
    const eventCode = String(event.code || '');
    const codeMatches = hotkeyCodeList(combo).includes(eventCode);
    if (mode === 'code') return codeMatches;
    if (keyMatches || codeMatches) return true;
    // 'key-or-code': the derived code must be real, so an unknown key cannot
    // answer an event that carries no code at all (synthetic events, IME).
    return keys.some(key => {
      const derived = hotkeyKeyToCode(key);
      return Boolean(derived && derived === eventCode);
    });
  }

  /**
   * @param {HotkeyCombo} combo
   * @param {KeyboardEvent} event
   * @returns {boolean}
   */
  function hotkeyModifiersMatch(combo, event) {
    if (combo.modifiers === 'at-least') {
      return (
        (!combo.ctrlKey || event.ctrlKey) &&
        (!combo.altKey || event.altKey) &&
        (!combo.shiftKey || event.shiftKey) &&
        (!combo.metaKey || event.metaKey)
      );
    }
    if (combo.modifiers === 'shift-free') {
      // AltGr reports Ctrl and Alt on Windows.
      if (event.getModifierState('AltGraph')) return true;
      return (
        Boolean(event.ctrlKey) === Boolean(combo.ctrlKey) &&
        Boolean(event.altKey) === Boolean(combo.altKey) &&
        Boolean(event.metaKey) === Boolean(combo.metaKey)
      );
    }
    return (
      Boolean(event.ctrlKey) === Boolean(combo.ctrlKey) &&
      Boolean(event.altKey) === Boolean(combo.altKey) &&
      Boolean(event.shiftKey) === Boolean(combo.shiftKey) &&
      Boolean(event.metaKey) === Boolean(combo.metaKey)
    );
  }

  /**
   * @param {HotkeyCombo} combo
   * @param {KeyboardEvent} event
   * @param {string} keyUpper
   * @returns {boolean}
   */
  const matchesHotkeyCombo = (combo, event, keyUpper) =>
    hotkeyKeySatisfied(combo, event, keyUpper) && hotkeyModifiersMatch(combo, event);

  /**
   * Public combination check sharing the dispatcher's matcher, so a page-realm
   * mirror listener can re-check a combination it does not get from
   * registration (the dispatcher already matched before invoking its handler).
   * @param {HotkeyCombo | null | undefined} combo
   * @param {KeyboardEvent | null | undefined} event
   * @returns {boolean}
   */
  function matchesHotkey(combo, event) {
    if (!(combo && event)) return false;
    return (
      typeof event.key === 'string' && matchesHotkeyCombo(combo, event, event.key.toUpperCase())
    );
  }

  /**
   * @param {string} owner earlier registration (it handles the key)
   * @param {string} shadowed later registration
   * @param {string} signature
   */
  function reportHotkeyConflict(owner, shadowed, signature) {
    const [a, b] = [owner, shadowed].sort();
    const pair = `${a}\u0000${b}\u0000${signature}`;
    if (warnedHotkeyPairs.has(pair)) return;
    warnedHotkeyPairs.add(pair);
    logS(
      new Error(
        `Hotkey conflict: "${shadowed}" is registered for the combination already handled by "${owner}" (${signature})`
      )
    );
  }

  /**
   * Claim the combinations the entry matched: the first registration that claims
   * one keeps handling it, a later one is reported as shadowed.
   * @param {string[]} signatures
   * @param {HotkeyEntry} entry
   * @param {Map<string, string>} owners
   * @returns {boolean} true when the entry claimed a combination nothing had yet
   */
  function claimHotkeySignatures(signatures, entry, owners) {
    let fresh = false;
    for (const signature of signatures) {
      const owner = owners.get(signature);
      if (owner) {
        reportHotkeyConflict(owner, entry.label, signature);
        continue;
      }
      owners.set(signature, entry.label);
      fresh = true;
    }
    return fresh;
  }

  function ensureHotkeyListener() {
    if (hotkeyListenerKey) return;
    hotkeyListenerKey =
      window.YouTubePlusCleanupManager?.registerListener?.(
        document,
        'keydown',
        /** @type {EventListener} */ (
          event => handleHotkeyKeydown(/** @type {KeyboardEvent} */ (event))
        ),
        { capture: true },
        true
      ) || null;
  }

  /**
   * @param {HotkeyEntry} entry
   * @param {{ event: KeyboardEvent, keyUpper: string, editable: boolean, owners: Map<string, string> }} ctx
   */
  function dispatchHotkeyEntry(entry, ctx) {
    const { event, keyUpper, editable, owners } = ctx;
    const matched = resolveHotkeyCombos(entry).filter(combo =>
      matchesHotkeyCombo(combo, event, keyUpper)
    );
    if (!matched.length) return;
    if (editable && !entry.opts.allowInInputs) return;
    // Opt-in: skipped on auto-repeat and IME composition. Modules that never
    // checked those keep firing exactly as before.
    if (entry.opts.ignoreRepeat && (event.repeat || event.isComposing)) return;
    if (!claimHotkeySignatures(matched.map(hotkeySignature), entry, owners)) return;
    if (entry.opts.preventDefault !== false) event.preventDefault();
    if (entry.opts.stopPropagation) {
      event.stopPropagation();
      event.stopImmediatePropagation?.();
    }
    entry.fn(event);
  }

  /** @param {KeyboardEvent} event */
  function handleHotkeyKeydown(event) {
    if (typeof event.key !== 'string') return;
    const ctx = {
      event,
      keyUpper: event.key.toUpperCase(),
      // A real keydown targets the focused element; a synthesised one may target
      // the document, so the active element is consulted as well.
      editable: isEditableTarget(event.target) || isEditableTarget(document.activeElement),
      owners: new Map(),
    };
    for (const entry of hotkeys.values()) dispatchHotkeyEntry(entry, ctx);
  }

  /** @param {HotkeyEntry} entry */
  function registerHotkey(entry) {
    hotkeys.set(entry.id, entry);
    ensureHotkeyListener();
    // Report a combination that is already taken by a live registration; the
    // first registration keeps handling it, the newcomer is the shadowed one.
    const signatures = new Set(resolveHotkeyCombos(entry).map(hotkeySignature));
    if (signatures.size) {
      for (const other of hotkeys.values()) {
        if (other.id === entry.id) continue;
        for (const signature of resolveHotkeyCombos(other).map(hotkeySignature)) {
          if (signatures.has(signature)) reportHotkeyConflict(other.label, entry.label, signature);
        }
      }
    }
    return () => {
      hotkeys.delete(entry.id);
    };
  }

  /**
   * Live owner labels for a combination, so the settings window can warn before
   * a shortcut is saved over another function's.
   * @param {HotkeyCombo | null | undefined} combo
   * @param {string} [excludeLabel]
   * @returns {string[]}
   */
  function hotkeyOwners(combo, excludeLabel) {
    if (!combo) return [];
    const signature = hotkeySignature(combo);
    const labels = new Set();
    for (const entry of hotkeys.values()) {
      if (excludeLabel && entry.label === excludeLabel) continue;
      if (resolveHotkeyCombos(entry).some(other => hotkeySignature(other) === signature)) {
        labels.add(entry.label);
      }
    }
    return [...labels];
  }

  /** @returns {Array<{ combo: string, labels: string[] }>} */
  function getHotkeyConflicts() {
    /** @type {Map<string, Set<string>>} */
    const groups = new Map();
    for (const entry of hotkeys.values()) {
      for (const combo of resolveHotkeyCombos(entry)) {
        const signature = hotkeySignature(combo);
        const labels = groups.get(signature) || new Set();
        labels.add(entry.label);
        groups.set(signature, labels);
      }
    }
    const conflicts = [];
    for (const [combo, labels] of groups) {
      if (labels.size > 1) conflicts.push({ combo, labels: [...labels] });
    }
    return conflicts;
  }

  /**
   * Session-lifetime shortcut for code that is not a lifecycle feature.
   * @param {HotkeyCombo | HotkeyCombo[] | (() => HotkeyCombo | HotkeyCombo[] | null | undefined)} combo
   * @param {(event: KeyboardEvent) => void} fn
   * @param {{ allowInInputs?: boolean, ignoreRepeat?: boolean, preventDefault?: boolean, stopPropagation?: boolean, label?: string }} [opts]
   * @returns {() => void}
   */
  function registerSessionHotkey(combo, fn, opts) {
    if (typeof fn !== 'function') return () => {};
    return registerHotkey({
      id: `hotkey:session:${++hotkeySeq}`,
      label: opts?.label || 'session',
      resolve: withHotkeyBoundary(typeof combo === 'function' ? combo : () => combo),
      fn: withHotkeyBoundary(fn),
      opts: opts || {},
    });
  }

  /** Drop every registration and the shared listener (teardown / test reset). */
  function clearHotkeys() {
    hotkeys.clear();
    warnedHotkeyPairs.clear();
    if (hotkeyListenerKey) {
      window.YouTubePlusCleanupManager?.unregisterListener?.(hotkeyListenerKey);
      hotkeyListenerKey = null;
    }
  }

  /** @param {string} featureId */
  function createFeatureContext(featureId) {
    /** @type {Set<() => void>} */
    const disposers = new Set();
    let active = true;
    const cm = () => window.YouTubePlusCleanupManager;

    /**
     * Wrap a release so it runs at most once and forgets itself when called
     * early, so a long-running feature does not accumulate spent entries.
     * @param {() => void} fn
     * @returns {() => void}
     */
    const track = fn => {
      let done = false;
      const release = () => {
        if (done) return;
        done = true;
        disposers.delete(release);
        try {
          fn();
        } catch (e) {
          logS(e, `Feature:${featureId}`);
        }
      };
      disposers.add(release);
      return release;
    };

    const ctx = {
      id: featureId,
      get active() {
        return active;
      },
      /**
       * Listener owned by the feature: survives the per-navigation sweep and
       * is removed when the feature stops. Returns an idempotent release.
       * @param {EventTarget} target
       * @param {string} type
       * @param {EventListener} fn
       * @param {AddEventListenerOptions | boolean} [opts]
       */
      listen(target, type, fn, opts) {
        if (!(active && target)) return () => {};
        const key = cm()?.registerListener?.(target, type, fn, opts, true);
        if (!key) return () => {};
        return track(() => cm()?.unregisterListener?.(key));
      },
      /**
       * SPA navigation hook owned by the feature: `phase` is 'start' (leaving
       * the page) or 'finish' (URL changed, page data ready) and defaults to
       * 'finish'. Released when the feature stops.
       * @param {(detail: YouTubePlusNavigateDetail) => void} fn
       * @param {{ phase?: 'start' | 'finish' | 'all' }} [opts]
       */
      onNavigate(fn, opts) {
        if (typeof fn !== 'function' || !active) return () => {};
        const phase = opts?.phase || 'finish';
        const U = window.YouTubeUtils;
        const handler =
          typeof U?.navListener === 'function'
            ? U.navListener(fn, phase)
            : /** @type {EventListener} */ (
                event => {
                  const detail = /** @type {{ phase?: string } | undefined} */ (
                    /** @type {CustomEvent} */ (event).detail
                  );
                  if (phase !== 'all' && detail?.phase !== phase) return;
                  fn(/** @type {YouTubePlusNavigateDetail} */ (/** @type {unknown} */ (detail)));
                }
              );
        return ctx.listen(window, 'yp-navigate', handler, { passive: true });
      },
      /**
       * Global keyboard shortcut owned by the feature. One keydown listener
       * serves every feature; the combination may be given directly or as a
       * function, so a changed setting is picked up without re-registering.
       * `opts.preventDefault` defaults to true; inputs are skipped unless
       * `opts.allowInInputs` is set.
       * @param {HotkeyCombo | HotkeyCombo[] | (() => HotkeyCombo | HotkeyCombo[] | null | undefined)} combo
       * @param {(event: KeyboardEvent) => void} fn
       * @param {{ allowInInputs?: boolean, ignoreRepeat?: boolean, preventDefault?: boolean, stopPropagation?: boolean, label?: string }} [opts]
       * @returns {() => void}
       */
      hotkey(combo, fn, opts) {
        if (typeof fn !== 'function' || !active) return () => {};
        return track(
          registerHotkey({
            id: `hotkey:${featureId}:${++hotkeySeq}`,
            label: opts?.label || featureId,
            resolve: withHotkeyBoundary(typeof combo === 'function' ? combo : () => combo),
            fn: withHotkeyBoundary(fn),
            opts: opts || {},
          })
        );
      },
      /**
       * Delegated handler through YouTubePlusEventDelegation.
       * @param {Document | Element} root
       * @param {string} type
       * @param {string} selector
       * @param {Function} handler
       * @param {AddEventListenerOptions} [opts]
       */
      delegate(root, type, selector, handler, opts) {
        if (!active) return () => {};
        const delegator = window.YouTubePlusEventDelegation;
        if (!delegator?.on) return () => {};
        const off = delegator.on(root, type, selector, handler, opts);
        return track(() => {
          if (typeof off === 'function') off();
        });
      },
      /**
       * Observer owned by the feature; disconnected when the feature stops.
       * @template {MutationObserver|IntersectionObserver|ResizeObserver} T
       * @param {T} observer
       * @returns {T}
       */
      observe(observer) {
        if (!active) {
          observer?.disconnect?.();
          return observer;
        }
        // Session scope: the per-navigation sweep must not cancel a resource the
        // running feature still needs. ctx.dispose() releases it instead.
        cm()?.registerObserver?.(observer, null, { scope: 'session' });
        track(() => {
          observer.disconnect();
          cm()?.unregisterObserver?.(observer);
        });
        return observer;
      },
      /**
       * @param {() => void} fn
       * @param {number} ms
       */
      timeout(fn, ms) {
        if (!active) return () => {};
        /** @type {ReturnType<typeof setTimeout> | undefined} */
        let timerId;
        const release = track(() => clearTimeout(timerId));
        timerId = setTimeout(() => {
          release();
          fn();
        }, ms);
        return release;
      },
      /**
       * @param {() => void} fn
       * @param {number} ms
       */
      interval(fn, ms) {
        if (!active) return () => {};
        const id = setInterval(fn, ms); // lint:custom:ignore registered on the next line
        cm()?.registerInterval?.(id, { scope: 'session' });
        return track(() => {
          clearInterval(id);
          cm()?.unregisterInterval?.(id);
        });
      },
      /**
       * One animation frame; released early if the feature stops first.
       * @param {FrameRequestCallback} fn
       */
      frame(fn) {
        if (!(active && typeof requestAnimationFrame === 'function')) return () => {};
        /** @type {number | undefined} */
        let frameId;
        const release = track(() => {
          if (frameId === undefined) return;
          cancelAnimationFrame(frameId);
          cm()?.unregisterAnimationFrame?.(frameId);
        });
        const onFrame = (/** @type {number} */ ts) => {
          if (frameId !== undefined) cm()?.unregisterAnimationFrame?.(frameId);
          frameId = undefined;
          release();
          fn(ts);
        };
        frameId = requestAnimationFrame(onFrame); // lint:custom:ignore registered on the next line
        cm()?.registerAnimationFrame?.(frameId, { scope: 'session' });
        return release;
      },
      /**
       * CSS owned by the feature: added now, removed when the feature stops.
       * An omitted/empty `css` is resolved synchronously through the design
       * system, which reads the installed stylesheet resource.
       * @param {string} styleId
       * @param {string} [css]
       */
      style(styleId, css) {
        const ds = window.YouTubePlusDesignSystem;
        const SM = ds?.StyleManager || U?.StyleManager;
        if (!(active && typeof SM?.add === 'function')) return () => {};
        const resolved = typeof css === 'string' && css ? css : ds?.getStyle?.(styleId) || '';
        SM.add(styleId, resolved);
        return track(() => SM.remove?.(styleId));
      },
      /**
       * DOM node owned by the feature: removed when the feature stops.
       * @template {Element} E
       * @param {E} el
       * @returns {E}
       */
      own(el) {
        if (!el) return el;
        if (!active) {
          el.remove();
          return el;
        }
        track(() => {
          cm()?.disconnectForElement?.(el);
          el.remove();
        });
        return el;
      },
      /** @param {() => void} fn */
      onDispose(fn) {
        if (typeof fn !== 'function') return () => {};
        if (!active) {
          fn();
          return () => {};
        }
        return track(fn);
      },
      /**
       * Child context for a resource group that is rebuilt while the feature
       * runs (one button, one panel). Disposing it releases only that group;
       * stopping the feature releases it too.
       */
      scope() {
        const child = createFeatureContext(featureId);
        if (!active) {
          child.dispose();
          return child;
        }
        // Disposing the child directly also drops it from this context.
        child.onDispose(track(() => child.dispose()));
        return child;
      },
      /** Release everything in reverse order of acquisition. */
      dispose() {
        if (!active) return;
        active = false;
        for (const release of [...disposers].reverse()) release();
      },
    };
    return ctx;
  }

  /** @type {Map<string, LifecycleEntry>} */
  const lifecycleFeatures = new Map();

  /**
   * @param {string} id
   */
  function stopLifecycleFeature(id) {
    const entry = lifecycleFeatures.get(id);
    if (!entry?.ctx) return;
    const { ctx } = entry;
    entry.ctx = null;
    try {
      entry.def.stop?.();
    } catch (e) {
      logS(e, `Feature:${id}`);
    }
    ctx.dispose();
  }

  /**
   * Whether the current page is one the feature runs on.
   * @param {YouTubePlusLifecycleFeature} def
   * @returns {boolean}
   */
  function isOnFeaturePage(def) {
    if (def.routes?.length) {
      const route = U?.getRoute?.();
      if (!(route && def.routes.includes(route))) return false;
    }
    return !def.when || Boolean(def.when());
  }

  /** @type {(() => void) | null} */
  let navigationRelease = null;

  /** Re-check every armed, page-scoped feature after a URL change. */
  function syncPageScopedFeatures() {
    for (const [id, entry] of lifecycleFeatures) {
      if (entry.armed && (entry.def.routes?.length || entry.def.when)) syncLifecycleFeature(id);
    }
  }

  function ensureNavigationListener() {
    if (navigationRelease) return;
    // Registered on the CleanupManager directly: this is the registry's own
    // page-scope sync, not a feature hook, so it must not be released by a
    // feature context's teardown.
    const key = window.YouTubePlusCleanupManager?.registerListener?.(
      window,
      'yp-navigate',
      syncPageScopedFeatures,
      undefined,
      true
    );
    navigationRelease = key
      ? () => window.YouTubePlusCleanupManager?.unregisterListener?.(key)
      : () => {};
  }

  /**
   * Start or stop one feature to match its setting and the current page.
   * @param {string} id
   */
  function syncLifecycleFeature(id) {
    const entry = lifecycleFeatures.get(id);
    if (!entry) return;
    entry.armed = true;
    if (entry.def.routes?.length || entry.def.when) ensureNavigationListener();
    const shouldRun =
      (!entry.def.settingsKey || SettingsHost.isEnabled(entry.def.settingsKey)) &&
      isOnFeaturePage(entry.def);
    if (shouldRun && !entry.ctx) {
      const ctx = createFeatureContext(id);
      entry.ctx = ctx;
      try {
        entry.def.start(ctx);
      } catch (e) {
        logS(e, `Feature:${id}`);
        stopLifecycleFeature(id);
      }
    } else if (!shouldRun && entry.ctx) {
      stopLifecycleFeature(id);
    }
    scheduleDockRender();
  }

  const FeatureLifecycle = {
    /**
     * Declare a feature with a start/stop lifecycle. Nothing runs until the
     * owning module calls `sync()` on the returned handle (usually from its
     * init, once the DOM is ready); after that the host follows the setting
     * and, when `routes` or `when` is given, the page: the feature starts on a
     * listed page and stops (releasing its context) when navigation leaves it.
     * Call `sync()` again when a `when` condition changes without navigation.
     * @param {YouTubePlusLifecycleFeature} def
     * @returns {{ sync: () => void, isRunning: () => boolean, restart: () => void } | null}
     */
    define(def) {
      if (!def || typeof def.id !== 'string' || typeof def.start !== 'function') return null;
      if (lifecycleFeatures.has(def.id)) return null;
      /** @type {LifecycleEntry} */
      const entry = { def, ctx: null, armed: false, unsubscribe: null };
      lifecycleFeatures.set(def.id, entry);
      if (def.settingsKey) {
        entry.unsubscribe = SettingsHost.onChange(def.settingsKey, () => {
          if (entry.armed) syncLifecycleFeature(def.id);
        });
      }
      return {
        sync: () => syncLifecycleFeature(def.id),
        isRunning: () => Boolean(entry.ctx),
        restart: () => {
          stopLifecycleFeature(def.id);
          syncLifecycleFeature(def.id);
        },
      };
    },
    /** @param {string} id */
    isRunning(id) {
      return Boolean(lifecycleFeatures.get(id)?.ctx);
    },
    /** @returns {string[]} */
    list() {
      return [...lifecycleFeatures.keys()];
    },
    /** Stop every feature and forget all definitions (test isolation). */
    _reset() {
      for (const id of [...lifecycleFeatures.keys()]) {
        stopLifecycleFeature(id);
        lifecycleFeatures.get(id)?.unsubscribe?.();
      }
      lifecycleFeatures.clear();
      if (navigationRelease) {
        navigationRelease();
        navigationRelease = null;
      }
      clearHotkeys();
    },
    createContext: createFeatureContext,
  };

  const FeatureRegistry = {
    SettingsHost,
    FeatureLifecycle,
    PlayerActionHost,
    PopoverController,
    VisionDockHost,
    /**
     * @param {YouTubePlusScreenshotFeatureDescriptor} descriptor
     * @returns {boolean} false if a descriptor with the same id exists.
     */
    register(/** @type {YouTubePlusScreenshotFeatureDescriptor} */ descriptor) {
      if (!descriptor || typeof descriptor.id !== 'string' || !descriptor.id) return false;
      if (descriptors.has(descriptor.id)) return false;
      // Surface typos at registration time instead of at render time.
      if (descriptor.settingsKey) {
        const store = getStore();
        if (store && typeof store.hasKey === 'function' && !store.hasKey(descriptor.settingsKey)) {
          warnUnknownKey(descriptor.settingsKey, descriptor.id);
          return false;
        }
      }
      descriptors.set(descriptor.id, descriptor);
      if (VisionDockHost.getDock()) scheduleDockRender();
      return true;
    },
    /** @returns {YouTubePlusScreenshotFeatureDescriptor | null} */
    get(/** @type {string} */ id) {
      return descriptors.get(id) || null;
    },
    /** @returns {boolean} */
    has(/** @type {string} */ id) {
      return descriptors.has(id);
    },
    /** Session-lifetime shortcut; see `registerSessionHotkey`. */
    hotkey: registerSessionHotkey,
    /** Live owner labels of a combination (settings-window warning). */
    hotkeyOwners,
    /** Combinations claimed by more than one live registration. */
    getHotkeyConflicts,
    /** The single editable-target check used by the hotkey dispatcher. */
    isEditableTarget,
    /** Uppercased `KeyboardEvent.key` → `KeyboardEvent.code`; the page-realm
     *  Firefox bridge receives this as data. */
    hotkeyKeyCodes: HOTKEY_KEY_CODES,
    /** Shared key→code derivation (pip keeps a thin delegation). */
    hotkeyKeyToCode,
    /** Shared combination matcher; a page-realm mirror re-checks its combo. */
    matchesHotkey,
    /** @returns {YouTubePlusScreenshotFeatureDescriptor[]} */
    list() {
      return [...descriptors.values()];
    },
    /** @returns {YouTubePlusScreenshotFeatureDescriptor[]} */
    getAll() {
      return [...descriptors.values()];
    },
    /** Clear registry state (primarily for isolated testing). */
    _reset() {
      descriptors.clear();
      warnedUnknownKeys.clear();
      clearHotkeys();
      // also release any dock button registrations this module owns.
      for (const id of [...dockButtonResources.keys()]) {
        releaseButtonResource(id);
      }
      // Custom mounts are host-owned too: release them exactly like
      // the generic renderer's buttons so test isolation cannot leak their
      // registrations across suites.
      for (const id of [...customMountResources.keys()]) {
        disposeCustomMount(id);
      }
    },
  };

  if (window._ytpVisionDockHostSettingsKey) {
    window.YouTubePlusCleanupManager?.unregisterListener?.(window._ytpVisionDockHostSettingsKey);
  }
  window._ytpVisionDockHostSettingsKey = window.YouTubePlusCleanupManager?.registerListener?.(
    window,
    'youtube-plus-settings-updated',
    () => {
      if (isClassicTheme()) {
        VisionDockHost.unmount();
        return;
      }
      const player = VisionDockHost.getPlayer();
      const dock = VisionDockHost.getDock();
      if (!(player && dock)) return;
      for (const id of descriptors.keys()) {
        VisionDockHost.renderFeature(id, player, dock);
      }
    },
    undefined,
    true
  );

  // The player is rebuilt on load and SPA transitions, dropping the dock.
  // Re-insert it on the player lifecycle events instead of polling a timer.
  const onPlayerLifecycle = () => VisionDockHost.ensureVisible();
  window.YouTubePlusCleanupManager?.registerListener?.(
    document,
    'yt-player-updated',
    onPlayerLifecycle,
    undefined,
    'session'
  );
  U?.onNavigate?.(onPlayerLifecycle, { phase: 'finish', scope: 'session' });
  window.YouTubePlusCleanupManager?.registerListener?.(
    document,
    'loadedmetadata',
    onPlayerLifecycle,
    true,
    'session'
  );

  window.YouTubePlusFeatureRegistry = /** @type {YouTubePlusFeatureRegistry} */ (FeatureRegistry);
  window.YouTubePlusSettingsHost = SettingsHost;
  window.YouTubePlusPlayerActionHost = /** @type {YouTubePlusPlayerActionHost} */ (
    PlayerActionHost
  );
  window.YouTubePlusPopoverController = PopoverController;
  window.YouTubePlusVisionDockHost = VisionDockHost;
})();
