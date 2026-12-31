/**
 * Channel statistics overlay: the live subscriber/view/video counter pinned to
 * a channel banner. stats-video.js loads first and publishes the shared runtime
 * helpers and data shapes this half reads.
 */
/**
 * @typedef {{
 *   overlay: HTMLElement | null,
 *   isUpdating: boolean,
 *   intervalId: { stop?: () => void } | null,
 *   currentChannelName: string | null,
 *   enabled: boolean,
 *   updateInterval: number,
 *   overlayOpacity: number,
 *   refreshIfDue: (() => void) | null,
 *   shownStats: ChannelStatsData | null,
 *   documentListenerKeys: Set<symbol>,
 *   overlayEnsureScheduler: { stop?: () => void } | null,
 *   pageObserversAttached: boolean,
 *   navigationListenerAttached: boolean,
 * }} ChannelStatsState
 */

(function () {
  const U = window.YouTubeUtils;
  const logS = window.YouTubePlusMakeLogS('Stats');
  // Shared with stats-video.js (earlier in build order): the banner and the
  // statistics window name the channel and read its numbers the same way.
  const { fetchChannelStats: fetchCounts_, getChannelIdentifier } = /** @type {{
    fetchChannelStats: (id: string) => Promise<{ ok: boolean, status: number, data: ChannelStatsData | null }>,
    getChannelIdentifier: () => string,
  }} */ (/** @type {unknown} */ (window.YouTubePlusStats));
  if (window.__ytpChannelStatsModuleInit) return;

  /** @type {YouTubePlusFeatureContext | null} */
  let channelStatsCtx = null;
  /** @type {((ctx: YouTubePlusFeatureContext) => void) | null} */
  let channelStatsEnter = null;
  /** @type {(() => void) | null} */
  let channelStatsExit = null;

  // Unified listener registration helper: uses cleanupManager, or falls back to
  // addEventListener. Declared at module scope (not inside initChannelStats)
  // because the module-scope registration below also uses it.
  // Shared helper: delegates to YouTubeUtils.
  /**
   * @param {EventTarget} target
   * @param {string} type
   * @param {EventListenerOrEventListenerObject} handler
   * @param {AddEventListenerOptions | boolean | { owner?: HTMLElement }} [opts]
   * @returns {symbol | null}
   */
  const registerListenerSafe =
    /** @type {(target: EventTarget, type: string, handler: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions | boolean) => symbol | null} */ (
      U.registerListenerSafe
    );

  const initChannelStats = () => {
    if (window.__ytpChannelStatsModuleInit) return;
    window.__ytpChannelStatsModuleInit = true;

    const _setSafeHTML = U.setSafeHTML;
    // utils.js is an earlier build-order dependency and always provides the
    // visibility-aware scheduler, so there is no fallback to keep in sync.
    const createVisibilityAwareInterval =
      /** @type {(callback: () => void, delay: number) => { stop: () => void; pause: () => void; resume: () => void; active: boolean }} */ (
        U.createVisibilityAwareInterval
      );
    const setTimeout_ = setTimeout.bind(window);
    // Shared helpers from YouTubeUtils (separate IIFE scope requires local aliases)
    const $ = U.$;

    // Shared translation helper, declared before "inject now" so
    // addSettingsUI() doesn't hit TDZ on `t`.
    const t = U.t;

    /** @param {string} name @returns {string} raw legacy value, or '' when absent */
    const legacyRaw_ = name => {
      const key = U.migrations?.keyOf?.(name);
      return (key ? U.storage?.getItem?.(key) : null) ?? '';
    };

    /** Module namespace in the shared settings blob. */
    const MODULE_NAME = 'channelStats';
    const SETTINGS_KEY = 'enableChannelStats';

    /** @returns {YouTubePlusSettingsStore | null} the store when the blob bridge is active */
    const bridgedStore = () => window.YouTubePlusSettingsStore?.moduleBridge?.() ?? null;

    // Enhanced configuration with better defaults
    const CONFIG = {
      OPTIONS: ['subscribers', 'views', 'videos'],
      FONT_LINK: 'https://fonts.googleapis.com/css2?family=Rubik:wght@400;700&display=swap',
      DEFAULT_UPDATE_INTERVAL: 5000,
      DEFAULT_OVERLAY_OPACITY: 0.75,
      MAX_RETRIES: 3,
    };

    /**
     * Channel-overlay settings, owned by this namespace in the shared blob (or
     * its pre-3.0 keys before the blob exists).
     * @type {{
     *   interval: number, opacity: number, fontSize: number, fontFamily: string,
     *   showSubscribers: boolean, showViews: boolean, showVideos: boolean
     * }}
     */
    const channelStatsSettings = {
      interval: CONFIG.DEFAULT_UPDATE_INTERVAL,
      opacity: CONFIG.DEFAULT_OVERLAY_OPACITY,
      fontSize: 24,
      fontFamily: 'Rubik, sans-serif',
      showSubscribers: true,
      showViews: true,
      showVideos: true,
    };

    /** @type {Readonly<Record<string, 'showSubscribers'|'showViews'|'showVideos'>>} */
    const SHOW_SETTING_KEYS = Object.freeze({
      subscribers: 'showSubscribers',
      views: 'showViews',
      videos: 'showVideos',
    });

    /** @param {string} option @param {boolean} shown */
    const setSectionShown_ = (option, shown) => {
      const key = SHOW_SETTING_KEYS[option];
      if (key) channelStatsSettings[key] = shown;
    };

    /** @param {string} option @returns {boolean} */
    const isSectionShown_ = option => {
      const key = SHOW_SETTING_KEYS[option];
      return !key || channelStatsSettings[key] !== false;
    };

    /** @returns {typeof channelStatsSettings} the pre-blob legacy shape */
    const readLegacyChannelSettings = () => ({
      interval: parseInt(legacyRaw_('channelInterval') || '', 10) || CONFIG.DEFAULT_UPDATE_INTERVAL,
      opacity: parseFloat(legacyRaw_('channelOpacity') || '') || CONFIG.DEFAULT_OVERLAY_OPACITY,
      fontSize: parseInt(legacyRaw_('channelFontSize') || '', 10) || 24,
      fontFamily: legacyRaw_('channelFontFamily') || 'Rubik, sans-serif',
      showSubscribers: legacyRaw_('channelShowSubscribers') !== 'false',
      showViews: legacyRaw_('channelShowViews') !== 'false',
      showVideos: legacyRaw_('channelShowVideos') !== 'false',
    });

    /** @param {unknown} value @param {number} fallback @returns {number} */
    const positiveNumber_ = (value, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? n : fallback;
    };

    /** @param {unknown} value @param {boolean} fallback @returns {boolean} */
    const booleanOr_ = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

    /** @param {Record<string, unknown>|null|undefined} parsed */
    const applyChannelSettings = parsed => {
      if (!parsed || typeof parsed !== 'object') return;
      channelStatsSettings.interval = positiveNumber_(
        parsed.interval,
        channelStatsSettings.interval
      );
      channelStatsSettings.opacity = positiveNumber_(parsed.opacity, channelStatsSettings.opacity);
      channelStatsSettings.fontSize = positiveNumber_(
        parsed.fontSize,
        channelStatsSettings.fontSize
      );
      if (typeof parsed.fontFamily === 'string' && parsed.fontFamily) {
        channelStatsSettings.fontFamily = parsed.fontFamily;
      }
      channelStatsSettings.showSubscribers = booleanOr_(
        parsed.showSubscribers,
        channelStatsSettings.showSubscribers
      );
      channelStatsSettings.showViews = booleanOr_(parsed.showViews, channelStatsSettings.showViews);
      channelStatsSettings.showVideos = booleanOr_(
        parsed.showVideos,
        channelStatsSettings.showVideos
      );
    };

    // From the blob once it exists (migrating the legacy keys on first read),
    // otherwise the legacy keys stay authoritative.
    const loadChannelSettings = () => {
      const store = bridgedStore();
      if (store) {
        const mod = store.getModuleSettings(MODULE_NAME);
        if (mod && Object.keys(mod).length) {
          applyChannelSettings(mod);
          return;
        }
        applyChannelSettings(readLegacyChannelSettings());
        store.updateModuleSettings(MODULE_NAME, { ...channelStatsSettings });
        return;
      }
      applyChannelSettings(readLegacyChannelSettings());
    };

    /** Persist the live settings through the bridge, or the legacy keys. */
    const saveChannelSettings = () => {
      const store = bridgedStore();
      if (store) {
        store.updateModuleSettings(MODULE_NAME, { ...channelStatsSettings });
        return;
      }
      /** @param {string} name @param {string} value */
      const writeLegacy = (name, value) => {
        const key = U.migrations?.keyOf?.(name);
        if (key) U.storage?.setItem?.(key, value);
      };
      writeLegacy('channelInterval', String(channelStatsSettings.interval));
      writeLegacy('channelOpacity', String(channelStatsSettings.opacity));
      writeLegacy('channelFontSize', String(channelStatsSettings.fontSize));
      writeLegacy('channelFontFamily', channelStatsSettings.fontFamily);
      writeLegacy('channelShowSubscribers', String(channelStatsSettings.showSubscribers));
      writeLegacy('channelShowViews', String(channelStatsSettings.showViews));
      writeLegacy('channelShowVideos', String(channelStatsSettings.showVideos));
    };

    loadChannelSettings();

    // Global state management
    const state = /** @type {ChannelStatsState} */ ({
      overlay: null,
      isUpdating: false,
      intervalId: null,
      currentChannelName: null,
      enabled: window.YouTubePlusSettingsStore?.get?.(SETTINGS_KEY) !== false,
      updateInterval: channelStatsSettings.interval,
      overlayOpacity: channelStatsSettings.opacity,
      refreshIfDue: null,
      shownStats: null,
      documentListenerKeys: new Set(),
      overlayEnsureScheduler: null,
      pageObserversAttached: false,
      navigationListenerAttached: false,
    });

    // Utility functions
    const utils = {
      /** @param {string} message @param {...unknown} args */
      log: (message, ...args) => {
        U.logger?.debug?.('[YouTube+][Stats]', message, ...args);
      },

      /** @param {string} message @param {...unknown} args */
      warn: (message, ...args) => {
        if (U.logger?.warn) U.logger.warn('[YouTube+][Stats]', message, ...args);
        else window.console.warn('[YouTube+][Stats]', message, ...args);
      },

      /** @param {string} message @param {...unknown} args */
      error: (message, ...args) => {
        if (U.logger?.error) U.logger.error('[YouTube+][Stats]', message, ...args);
        else window.console.error('[YouTube+][Stats]', message, ...args);
      },

      // Use shared debounce from YouTubeUtils
      debounce: U.debounce,
    };

    const { OPTIONS } = CONFIG;
    const { FONT_LINK } = CONFIG;

    /**
     * Initialize the channel stats overlay, fonts, and listeners
     * @returns {void}
     */
    function init() {
      if (U.isStudioPage?.()) return;
      utils.log('Initializing YouTube Enhancer v1.6');

      loadFonts();

      utils.log('YouTube Enhancer initialized successfully');
    }

    /**
     * Inject the channel stats Google Font stylesheet
     * @returns {void}
     */
    function loadFonts() {
      const fontLink = document.createElement('link');
      fontLink.rel = 'stylesheet';
      fontLink.href = FONT_LINK;
      (document.head || document.documentElement).appendChild(fontLink);
    }

    /**
     * Inject channel stats overlay CSS
     * @returns {void}
     */
    function addStyles() {
      channelStatsCtx?.style('stats', window.YouTubePlusDesignSystem?.getStyle?.('stats') || '');
    }

    /**
     * Create the settings gear button for the overlay
     * @returns {HTMLElement} Settings button element
     */
    function createSettingsButton() {
      const button = document.createElement('div');
      button.className = 'settings-button';
      _setSafeHTML(
        button,
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="white" d="M495.9 166.6c3.2 8.7 .5 18.4-6.4 24.6l-43.3 39.4c1.1 8.3 1.7 16.8 1.7 25.4s-.6 17.1-1.7 25.4l43.3 39.4c6.9 6.2 9.6 15.9 6.4 24.6c-4.4 11.9-9.7 23.3-15.8 34.3l-4.7 8.1c-6.6 11-14 21.4-22.1 31.2c-5.9 7.2-15.7 9.6-24.5 6.8l-55.7-17.7c-13.4 10.3-28.2 18.9-44 25.4l-12.5 57.1c-2 9.1-9 16.3-18.2 17.8c-13.8 2.3-28 3.5-42.5 3.5s-28.7-1.2-42.5-3.5c-9.2-1.5-16.2-8.7-18.2-17.8l-12.5-57.1c-15.8-6.5-30.6-15.1-44-25.4L83.1 425.9c-8.8 2.8-18.6 .3-24.5-6.8c-8.1-9.8-15.5-20.2-22.1-31.2l-4.7-8.1c-6.1-11-11.4-22.4-15.8-34.3c-3.2-8.7-.5-18.4 6.4-24.6l43.3-39.4C64.6 273.1 64 264.6 64 256s.6-17.1 1.7-25.4L22.4 191.2c-6.9-6.2-9.6-15.9-6.4-24.6c4.4-11.9 9.7-23.3 15.8-34.3l4.7-8.1c6.6-11 14-21.4 22.1-31.2c5.9-7.2 15.7-9.6 24.5-6.8l55.7 17.7c13.4-10.3 28.2-18.9 44-25.4l12.5-57.1c2-9.1 9-16.3 18.2-17.8C227.3 1.2 241.5 0 256 0s28.7 1.2 42.5 3.5c9.2 1.5 16.2 8.7 18.2 17.8l12.5 57.1c15.8 6.5 30.6 15.1 44 25.4l55.7-17.7c8.8-2.8 18.6-.3 24.5 6.8c8.1 9.8 15.5 20.2 22.1 31.2l4.7 8.1c6.1 11 11.4 22.4 15.8 34.3zM256 336a80 80 0 1 0 0-160 80 80 0 1 0 0 160z"/></svg>'
      );

      return button;
    }

    /**
     * Create the channel stats settings menu
     * @returns {HTMLElement} Settings menu element
     */
    function createSettingsMenu() {
      const menu = document.createElement('div');
      menu.className = 'settings-menu';
      menu.classList.add('yp-stats-channel-menu', 'yp-mat-thick');
      menu.setAttribute('tabindex', '-1');
      menu.setAttribute('popover', 'auto');

      const displaySection = createDisplaySection();
      const controlsSection = createControlsSection();

      menu.appendChild(displaySection);
      menu.appendChild(controlsSection);

      return menu;
    }

    /**
     * Build the display options section of the settings menu
     * @returns {HTMLElement} Display section element
     */
    function createDisplaySection() {
      const displaySection = document.createElement('div');
      if (displaySection.style) displaySection.style.flex = '1';

      const displayLabel = document.createElement('label');
      displayLabel.textContent = t('displayOptions');
      displayLabel.classList.add('yp-stats-display-label');
      displaySection.appendChild(displayLabel);

      // Use event delegation for all checkboxes
      window.YouTubePlusCleanupManager?.registerListener?.(
        displaySection,
        'change',
        (/** @type {Event} */ e) => {
          const checkbox = e.target;
          if (
            checkbox instanceof HTMLInputElement &&
            checkbox.type === 'checkbox' &&
            checkbox.id.startsWith('show-')
          ) {
            const option = checkbox.id.replace('show-', '');
            setSectionShown_(option, checkbox.checked);
            saveChannelSettings();
            updateDisplayState();
          }
        },
        undefined,
        false
      );
      // Render options as single-line settings items using shared classes
      OPTIONS.forEach(option => {
        const item = document.createElement('div');
        item.className = 'yp-settings-item';

        const left = document.createElement('div');

        const label = document.createElement('label');
        label.className = 'yp-settings-item-label';
        label.htmlFor = `show-${option}`;
        label.textContent = t(option);
        left.appendChild(label);

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.id = `show-${option}`;
        checkbox.checked = isSectionShown_(option);
        checkbox.className = 'yp-settings-checkbox';

        item.appendChild(left);
        item.appendChild(checkbox);
        displaySection.appendChild(item);
      });

      return displaySection;
    }

    /**
     * Build the controls section (font, interval, opacity) of the settings menu
     * @returns {HTMLElement} Controls section element
     */
    /**
     * @param {Element | HTMLElement | null | undefined} overlay
     * @param {'fontSize' | 'fontFamily'} property
     * @param {string} value
     */
    function updateOverlayNumbersStyle_(overlay, property, value) {
      if (!overlay) return;
      overlay
        .querySelectorAll('.subscribers-number,.views-number,.videos-number')
        .forEach((/** @type {Element} */ el) => {
          if (el instanceof HTMLElement && el.style) {
            el.style[property] = value;
          }
        });
    }

    /**
     * @param {EventTarget | null} target
     * @param {HTMLElement} controlsSection
     */
    function handleFontSizeSliderChange_(target, controlsSection) {
      if (!(target instanceof HTMLElement && target.classList.contains('font-size-slider'))) return;
      const input = /** @type {HTMLInputElement} */ (target);
      const fontSizeValue = controlsSection.querySelector('.font-size-value');
      if (fontSizeValue) fontSizeValue.textContent = `${input.value}px`;
      channelStatsSettings.fontSize = Number(input.value) || channelStatsSettings.fontSize;
      updateOverlayNumbersStyle_(state.overlay, 'fontSize', `${input.value}px`);
    }

    /**
     * @param {EventTarget | null} target
     * @param {HTMLElement} controlsSection
     */
    function handleIntervalSliderChange_(target, controlsSection) {
      if (!(target instanceof HTMLElement && target.classList.contains('interval-slider'))) return;
      const input = /** @type {HTMLInputElement} */ (target);
      const newInterval = parseInt(input.value, 10) * 1000;
      const intervalValue = controlsSection.querySelector('.interval-value');
      if (intervalValue) intervalValue.textContent = `${input.value} min`;
      state.updateInterval = newInterval;
      channelStatsSettings.interval = newInterval;

      if (state.intervalId) restartUpdateInterval();
    }

    /**
     * @param {EventTarget | null} target
     * @param {HTMLElement} controlsSection
     */
    function handleOpacitySliderChange_(target, controlsSection) {
      if (!(target instanceof HTMLElement && target.classList.contains('opacity-slider'))) return;
      const input = /** @type {HTMLInputElement} */ (target);
      const newOpacity = parseInt(input.value, 10) / 100;
      const opacityValue = controlsSection.querySelector('.opacity-value');
      if (opacityValue) opacityValue.textContent = `${input.value}%`;
      state.overlayOpacity = newOpacity;
      channelStatsSettings.opacity = newOpacity;

      if (state.overlay) {
        state.overlay.style.backgroundColor = `rgba(0, 0, 0, ${newOpacity})`;
      }
    }

    function createControlsSection() {
      const controlsSection = document.createElement('div');
      if (controlsSection.style) controlsSection.style.flex = '1';

      // Use event delegation for all sliders and selects
      window.YouTubePlusCleanupManager?.registerListener?.(
        controlsSection,
        'input',
        (/** @type {Event} */ e) => {
          const target = e.target;
          handleFontSizeSliderChange_(target, controlsSection);
          handleIntervalSliderChange_(target, controlsSection);
          handleOpacitySliderChange_(target, controlsSection);
        },
        undefined,
        false
      );

      // Persist once the slider settles: dragging must not rewrite the store on
      // every input step.
      window.YouTubePlusCleanupManager?.registerListener?.(
        controlsSection,
        'change',
        () => saveChannelSettings(),
        undefined,
        false
      );

      // Font family selector - using glass-dropdown style
      const fontLabel = document.createElement('label');
      fontLabel.textContent = t('fontFamily');
      fontLabel.classList.add('yp-stats-font-label');

      const fonts = [
        { name: 'Rubik', value: 'Rubik, sans-serif' },
        { name: 'Impact', value: 'Impact, Charcoal, sans-serif' },
        { name: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
        { name: 'Tahoma', value: 'Tahoma, Geneva, sans-serif' },
      ];
      const savedFont = channelStatsSettings.fontFamily;
      const savedFontName = fonts.find(f => f.value === savedFont)?.name || 'Rubik';

      // Hidden native select for compatibility
      const fontSelect = document.createElement('select');
      fontSelect.className = 'font-family-select';
      fontSelect.style.display = 'none';
      fonts.forEach(f => {
        const opt = document.createElement('option');
        opt.value = f.value;
        opt.textContent = f.name;
        if (f.value === savedFont) opt.selected = true;
        fontSelect.appendChild(opt);
      });

      // Glass dropdown
      const fontDropdown = document.createElement('div');
      fontDropdown.className = 'glass-dropdown';
      fontDropdown.id = 'stats-font-dropdown';
      fontDropdown.tabIndex = 0;
      fontDropdown.setAttribute('role', 'listbox');
      fontDropdown.setAttribute('aria-expanded', 'false');
      fontDropdown.style.marginBottom = '12px';
      _setSafeHTML(
        fontDropdown,
        `
      <button class="glass-dropdown__toggle" type="button" aria-haspopup="listbox" aria-expanded="false">
        <span class="glass-dropdown__label">${savedFontName}</span>
        <svg class="glass-dropdown__chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      <ul class="glass-dropdown__list yp-mat-thick" role="listbox">
        ${fonts
          .map(f => {
            const sel = f.value === savedFont ? ' aria-selected="true"' : '';
            return `<li class="glass-dropdown__item" data-value="${f.value}" role="option"${sel}>${f.name}</li>`;
          })
          .join('')}
      </ul>
    `
      );

      // Initialize glass dropdown via shared design system component if available
      window.YouTubePlusDesignSystem?.initGlassDropdown?.({
        dropdown: fontDropdown,
        hiddenSelect: fontSelect,
        onChange: (/** @type {string} */ val) => {
          channelStatsSettings.fontFamily = val;
          saveChannelSettings();
          updateOverlayNumbersStyle_(state.overlay, 'fontFamily', val);
        },
      });

      // Font size slider
      const fontSizeLabel = document.createElement('label');
      fontSizeLabel.textContent = t('fontSize');
      fontSizeLabel.classList.add('yp-stats-font-label');

      const fontSizeSlider = document.createElement('input');
      fontSizeSlider.type = 'range';
      fontSizeSlider.min = '16';
      fontSizeSlider.max = '72';
      fontSizeSlider.value = String(channelStatsSettings.fontSize);
      fontSizeSlider.step = '1';
      fontSizeSlider.className = 'font-size-slider';

      const fontSizeValue = document.createElement('div');
      fontSizeValue.className = 'font-size-value';
      fontSizeValue.textContent = `${fontSizeSlider.value}px`;
      fontSizeValue.classList.add('yp-stats-font-value');

      // Update interval slider
      const intervalLabel = document.createElement('label');
      intervalLabel.textContent = t('updateInterval');
      intervalLabel.classList.add('yp-stats-font-label');

      const intervalSlider = document.createElement('input');
      intervalSlider.type = 'range';
      intervalSlider.min = '2';
      intervalSlider.max = '10';
      intervalSlider.value = String(state.updateInterval / 1000);
      intervalSlider.step = '1';
      intervalSlider.className = 'interval-slider';

      const intervalValue = document.createElement('div');
      intervalValue.className = 'interval-value';
      intervalValue.textContent = `${intervalSlider.value} min`;
      intervalValue.classList.add('yp-stats-font-value');

      // Opacity slider
      const opacityLabel = document.createElement('label');
      opacityLabel.textContent = t('backgroundOpacity');
      opacityLabel.classList.add('yp-stats-font-label');

      const opacitySlider = document.createElement('input');
      opacitySlider.type = 'range';
      opacitySlider.min = '50';
      opacitySlider.max = '90';
      opacitySlider.value = String(state.overlayOpacity * 100);
      opacitySlider.step = '5';
      opacitySlider.className = 'opacity-slider';

      const opacityValue = document.createElement('div');
      opacityValue.className = 'opacity-value';
      opacityValue.textContent = `${opacitySlider.value}%`;
      opacityValue.classList.add('yp-stats-font-value');

      controlsSection.appendChild(fontLabel);
      controlsSection.appendChild(fontSelect);
      controlsSection.appendChild(fontDropdown);
      controlsSection.appendChild(fontSizeLabel);
      controlsSection.appendChild(fontSizeSlider);
      controlsSection.appendChild(fontSizeValue);
      controlsSection.appendChild(intervalLabel);
      controlsSection.appendChild(intervalSlider);
      controlsSection.appendChild(intervalValue);
      controlsSection.appendChild(opacityLabel);
      controlsSection.appendChild(opacitySlider);
      controlsSection.appendChild(opacityValue);

      return controlsSection;
    }

    /**
     * Create a loading spinner element for the overlay
     * @returns {HTMLElement} Spinner container element
     */
    function createSpinner() {
      const spinnerContainer = document.createElement('div');
      spinnerContainer.classList.add('yp-stats-spinner');
      spinnerContainer.classList.add('spinner-container');

      _setSafeHTML(
        spinnerContainer,
        '<svg viewBox="0 0 50 50" class="stats-spinner"><circle cx="25" cy="25" r="20" fill="none" stroke="currentColor" stroke-width="4"></circle></svg>'
      );
      return spinnerContainer;
    }

    /**
     * Create a white SVG icon from a path definition
     * @param {string} path - SVG path data
     * @returns {SVGSVGElement} SVG icon element
     */
    function createSVGIcon(/** @type {string} */ path) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 640 512');
      svg.setAttribute('width', '2rem');
      svg.setAttribute('height', '2rem');
      if (svg.style) {
        svg.style.marginRight = '0.5rem';
        svg.style.display = 'none';
      }

      const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      svgPath.setAttribute('d', path);
      svgPath.setAttribute('fill', 'white');

      svg.appendChild(svgPath);
      return svg;
    }

    /**
     * Build a stat container with icon, difference label, and number display
     * @param {string} className - Base CSS class name for the stat type
     * @param {string} iconPath - SVG path data for the stat icon
     * @returns {HTMLElement} Stat container element
     */
    function createStatContainer(/** @type {string} */ className, /** @type {string} */ iconPath) {
      const container = document.createElement('div');
      container.className = 'channel-stat channel-stat--hidden';

      const numberContainer = document.createElement('div');
      numberContainer.className = 'channel-stat-number-col';

      const differenceElement = document.createElement('div');
      differenceElement.classList.add(`${className}-difference`, 'channel-stat-difference');

      const digitContainer = createNumberContainer();
      digitContainer.classList.add(`${className}-number`, 'channel-stat-number');

      numberContainer.appendChild(differenceElement);
      numberContainer.appendChild(digitContainer);

      const labelContainer = document.createElement('div');
      labelContainer.className = 'channel-stat-label-row';

      const icon = createSVGIcon(iconPath);
      icon.classList.add('channel-stat-icon');

      const labelElement = document.createElement('div');
      labelElement.classList.add(`${className}-label`, 'channel-stat-label');

      labelContainer.appendChild(icon);
      labelContainer.appendChild(labelElement);

      container.appendChild(numberContainer);
      container.appendChild(labelContainer);

      return container;
    }

    /**
     * Create base overlay element with styling
     * @returns {HTMLElement} Overlay element
     */
    function createOverlayElement() {
      const overlay = document.createElement('div');
      overlay.classList.add('channel-banner-overlay');
      // Dynamic values: overlay opacity and the user-chosen number font.
      overlay.style.backgroundColor = `rgba(0, 0, 0, ${state.overlayOpacity})`;
      overlay.style.setProperty('--yt-stats-font-family', channelStatsSettings.fontFamily);
      overlay.style.setProperty('--yt-stats-font-size', `${channelStatsSettings.fontSize}px`);
      return overlay;
    }

    /** @param {HTMLElement} overlay - Overlay element */
    function applyOverlayAccessibility(overlay) {
      overlay.setAttribute('role', 'region');
      overlay.setAttribute('aria-label', t('overlayAriaLabel'));
      overlay.setAttribute('tabindex', '-1');
    }

    /**
     * Apply responsive mobile styling
     * @param {HTMLElement} overlay - Overlay element
     */
    function applyMobileResponsiveness(overlay) {
      if (window.innerWidth <= 768 && overlay.style) {
        // A narrow banner keeps the counters in one row: stacking three
        // counters in a 200px-tall banner pushed them under the channel name.
        overlay.style.flexDirection = 'row';
        overlay.style.padding = '6px';
        overlay.style.minHeight = '0';
      }
    }

    /** @returns {HTMLElement} Settings button */
    function setupSettingsButton() {
      const button = createSettingsButton();
      button.setAttribute('tabindex', '0');
      button.setAttribute('aria-label', t('settingsAriaLabel'));
      button.setAttribute('role', 'button');
      return button;
    }

    /** @returns {HTMLElement} Settings menu */
    function setupSettingsMenu() {
      const menu = createSettingsMenu();
      menu.setAttribute('aria-label', t('settingsMenuAriaLabel'));
      menu.setAttribute('role', 'dialog');
      return menu;
    }

    /**
     * @param {HTMLElement} settingsButton
     * @param {HTMLElement} settingsMenu
     */
    function attachMenuEventHandlers(settingsButton, settingsMenu) {
      const toggleMenu = (/** @type {boolean} */ show) => {
        if (show) {
          // Its rows and dropdown share the settings window's stylesheets, which a
          // channel page has not loaded unless that window was opened first.
          for (const id of ['settings', 'ui']) {
            const css = window.YouTubePlusDesignSystem?.getStyle?.(id) || '';
            window.YouTubeUtils?.StyleManager?.add?.(id, css);
          }
          const rect = settingsButton.getBoundingClientRect();
          settingsMenu.style.top = `${Math.round(rect.bottom + 8)}px`;
          settingsMenu.style.maxHeight = `${Math.round(window.innerHeight - rect.bottom - 16)}px`;
          settingsMenu.style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`;
          settingsMenu.classList.add('show');
          if (
            !settingsMenu.matches(':popover-open') &&
            typeof settingsMenu.showPopover === 'function'
          ) {
            settingsMenu.showPopover();
          }
          settingsButton.setAttribute('aria-expanded', 'true');
          settingsMenu.focus();
        } else {
          settingsMenu.classList.remove('show');
          if (settingsMenu.matches(':popover-open')) settingsMenu.hidePopover();
          settingsButton.setAttribute('aria-expanded', 'false');
        }
      };

      window.YouTubePlusCleanupManager?.registerListener?.(
        settingsButton,
        'click',
        (/** @type {MouseEvent} */ e) => {
          e.stopPropagation();
          toggleMenu(!settingsMenu.classList.contains('show'));
        },
        undefined,
        false
      );

      window.YouTubePlusCleanupManager?.registerListener?.(
        settingsButton,
        'keydown',
        (/** @type {KeyboardEvent} */ e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleMenu(!settingsMenu.classList.contains('show'));
          }
        },
        undefined,
        false
      );

      // Escape and outside clicks are native popover behaviour; mirror the
      // closed state into the `.show` flag and aria-expanded.
      window.YouTubePlusCleanupManager?.registerListener?.(
        settingsMenu,
        'toggle',
        (/** @type {Event} */ event) => {
          if (/** @type {ToggleEvent} */ (event).newState !== 'closed') return;
          settingsMenu.classList.remove('show');
          settingsButton.setAttribute('aria-expanded', 'false');
        },
        undefined,
        false
      );
    }

    /** @param {HTMLElement} overlay - Overlay element */
    function addStatContainers(overlay) {
      const subscribersElement = createStatContainer(
        'subscribers',
        'M144 160c-44.2 0-80-35.8-80-80S99.8 0 144 0s80 35.8 80 80s-35.8 80-80 80zm368 0c-44.2 0-80-35.8-80-80s35.8-80 80-80s80 35.8 80 80s-35.8 80-80 80zM0 298.7C0 239.8 47.8 192 106.7 192h42.7c15.9 0 31 3.5 44.6 9.7c-1.3 7.2-1.9 14.7-1.9 22.3c0 38.2 16.8 72.5 43.3 96c-.2 0-.4 0-.7 0H21.3C9.6 320 0 310.4 0 298.7zM405.3 320c-.2 0-.4 0-.7 0c26.6-23.5 43.3-57.8 43.3-96c0-7.6-.7-15-1.9-22.3c13.6-6.3 28.7-9.7 44.6-9.7h42.7C592.2 192 640 239.8 640 298.7c0 11.8-9.6 21.3-21.3 21.3H405.3zM416 224c0 53-43 96-96 96s-96-43-96-96s43-96 96-96s96 43 96 96zM128 485.3C128 411.7 187.7 352 261.3 352H378.7C452.3 352 512 411.7 512 485.3c0 14.7-11.9 26.7-26.7 26.7H154.7c-14.7 0-26.7-11.9-26.7-26.7z'
      );
      const viewsElement = createStatContainer(
        'views',
        'M288 32c-80.8 0-145.5 36.8-192.6 80.6C48.6 156 17.3 208 2.5 243.7c-3.3 7.9-3.3 16.7 0 24.6C17.3 304 48.6 356 95.4 399.4C142.5 443.2 207.2 480 288 480s145.5-36.8 192.6-80.6c46.8-43.5 78.1-95.4 93-131.1c3.3-7.9 3.3-16.7 0-24.6c-14.9-35.7-46.2-87.7-93-131.1C433.5 68.8 368.8 32 288 32zM144 256a144 144 0 1 1 288 0 144 144 0 1 1 -288 0zm144-64c0 35.3-28.7 64-64 64c-7.1 0-13.9-1.2-20.3-3.3c-5.5-1.8-11.9 1.6-11.7 7.4c.3 6.9 1.3 13.8 3.2 20.7c13.7 51.2 66.4 81.6 117.6 67.9s81.6-66.4 67.9-117.6c-11.1-41.5-47.8-69.4-88.6-71.1c-5.8-.2-9.2 6.1-7.4 11.7c2.1 6.4 3.3 13.2 3.3 20.3z'
      );
      const videosElement = createStatContainer(
        'videos',
        'M0 128C0 92.7 28.7 64 64 64H320c35.3 0 64 28.7 64 64V384c0 35.3-28.7 64-64 64H64c-35.3 0-64-28.7-64-64V128zM559.1 99.8c10.4 5.6 16.9 16.4 16.9 28.2V384c0 11.8-6.5 22.6-16.9 28.2s-23 5-32.9-1.6l-96-64L416 337.1V320 192 174.9l14.2-9.5 96-64c9.8-6.5 22.4-7.2 32.9-1.6z'
      );

      overlay.appendChild(subscribersElement);
      overlay.appendChild(viewsElement);
      overlay.appendChild(videosElement);
    }

    /**
     * Create and mount the full overlay on a channel banner
     * @param {HTMLElement | null} bannerElement - Banner element to host the overlay
     * @returns {HTMLElement | null} The created overlay or null
     */
    function createOverlay(/** @type {HTMLElement | null} */ bannerElement) {
      clearExistingOverlay();
      if (!bannerElement) return null;

      const overlay = createOverlayElement();
      if (bannerElement.matches(VIDEO_BANNER_SELECTOR)) {
        overlay.classList.add('channel-banner-overlay--video');
      }
      applyOverlayAccessibility(overlay);
      applyMobileResponsiveness(overlay);

      const settingsButton = setupSettingsButton();
      const settingsMenu = setupSettingsMenu();

      overlay.appendChild(settingsButton);
      overlay.appendChild(settingsMenu);

      attachMenuEventHandlers(settingsButton, settingsMenu);

      const spinner = createSpinner();
      overlay.appendChild(spinner);

      addStatContainers(overlay);

      bannerElement.appendChild(overlay);
      updateDisplayState();
      return overlay;
    }

    /**
     * Subscriber count written on the page, for when the request fails.
     * @returns {ChannelCount | null}
     */
    function extractSubscriberCountFromDom() {
      const text = document.querySelector('#subscriber-count')?.textContent?.trim() || '';
      const match = text.replace(/,/g, '').match(/^(\d[\d.]*)([KMB]?)(?: subscribers?)?$/i);
      if (!match) return null;
      const suffix = match[2].toUpperCase();
      const unit = { K: 1e3, M: 1e6, B: 1e9 }[suffix] || 1;
      return {
        value: Math.round(Number(match[1]) * unit),
        rounded: suffix ? match[1] + suffix : null,
      };
    }

    /**
     * Ask YouTube for the numbers, again with growing pauses when it fails.
     * @param {string} channel
     * @returns {Promise<ChannelStatsData | null>} null when the channel has none to give
     */
    async function fetchChannelStats(channel) {
      /** @type {unknown} */
      let lastError = null;
      for (let attempt = 0; attempt <= CONFIG.MAX_RETRIES; attempt++) {
        if (attempt) await new Promise(r => setTimeout(r, 1000 * 2 ** (attempt - 1)));
        try {
          const { data, status } = await fetchCounts_(channel);
          // An answer without numbers stays one: asking again changes nothing.
          if (data || status === 200 || status === 404) return data;
          lastError = new Error(`Failed to fetch: ${status}`);
        } catch (err) {
          logS(err);
          lastError = err;
        }
      }
      utils.error('Failed to fetch channel stats:', lastError);
      return null;
    }

    /**
     * Remove the existing overlay, interval, and registered document listeners
     * @returns {void}
     */
    /** Remove every overlay together with the listeners inside it. */
    function removeOverlays() {
      // Direct query, not the DOM cache: a cached miss would leave the overlay.
      const overlays = new Set(document.querySelectorAll('.channel-banner-overlay'));
      if (state.overlay) overlays.add(state.overlay);
      for (const existingOverlay of overlays) {
        // The overlay's settings panel and dropdown are discarded with it.
        window.YouTubePlusCleanupManager?.disconnectSubtree?.(existingOverlay);
        existingOverlay.remove();
      }
      state.overlay = null;
    }

    function clearExistingOverlay() {
      removeOverlays();
      if (state.intervalId) {
        state.intervalId.stop?.();
        state.intervalId = null;
      }
      if (state.documentListenerKeys?.size) {
        state.documentListenerKeys.forEach(key => {
          U.cleanupManager?.unregisterListener?.(key);
        });
        state.documentListenerKeys.clear();
      }
      state.refreshIfDue = null;
      state.shownStats = null;
      state.isUpdating = false;
      state.overlay = null;
      utils.log('Cleared existing overlay');
    }

    /**
     * Create a single digit span element
     * @returns {HTMLSpanElement} Digit element
     */
    function createDigitElement() {
      const digit = document.createElement('span');
      digit.className = 'channel-stat-digit';
      return digit;
    }

    /**
     * Create a separator span element
     * @param {string} mark - "," between groups, "." in a rounded count
     * @returns {HTMLSpanElement} Comma element
     */
    function createCommaElement(mark) {
      const comma = document.createElement('span');
      comma.textContent = mark;
      comma.className = 'channel-stat-comma';
      return comma;
    }

    /**
     * Create the flex number container for digit groups
     * @returns {HTMLDivElement} Number container
     */
    function createNumberContainer() {
      const container = document.createElement('div');
      container.className = 'channel-stat-number-row';
      return container;
    }

    /**
     * Update the digit container to show a count
     * @param {Element} container - Digit container element
     * @param {ChannelCount | null} count - null when the number is not known
     * @returns {void}
     */
    function updateDigits(container, count) {
      if (!count) {
        container.textContent = '---';
        return;
      }
      const text = count.rounded || String(count.value).replace(/\B(?=(\d{3})+$)/g, ',');
      container.replaceChildren(
        ...Array.from(text, char => {
          if (char === ',' || char === '.') return createCommaElement(char);
          const digit = createDigitElement();
          digit.textContent = char;
          // The unit letter is wider than the fixed digit cell.
          if (/\D/.test(char)) digit.className = '';
          return digit;
        })
      );
    }

    /**
     * Hide spinner and reveal overlay stat containers/icons
     * @param {HTMLElement} overlay - Overlay element
     * @returns {void}
     */
    function showContent(/** @type {HTMLElement} */ overlay) {
      const spinnerContainer = overlay.querySelector('.spinner-container');
      if (spinnerContainer) {
        spinnerContainer.remove();
      }

      const containers = overlay.querySelectorAll('.channel-stat--hidden');
      containers.forEach((/** @type {Element} */ container) => {
        container.classList.remove('channel-stat--hidden');
      });

      const icons = overlay.querySelectorAll('svg[style*="display: none"]');
      icons.forEach((/** @type {Element} */ icon) => {
        if (icon instanceof SVGElement || icon instanceof HTMLElement) {
          if (icon.style) icon.style.display = 'block';
        }
      });
    }

    /**
     * Render the numeric difference between current and earlier stat values.
     * @param {HTMLElement} element - Difference element
     * @param {number} currentValue - Current stat value
     * @param {number} previousValue - Earlier stat value
     * @returns {void}
     */
    function updateDifferenceElement(
      /** @type {HTMLElement} */ element,
      /** @type {number} */ currentValue,
      /** @type {number} */ previousValue
    ) {
      if (!previousValue) return;

      const difference = currentValue - previousValue;
      if (difference === 0) {
        element.textContent = '';
        return;
      }

      const sign = difference > 0 ? '+' : '';
      element.textContent = `${sign}${difference.toLocaleString()}`;
      // Maps to design tokens: chart-2 (positive) and chart-3 (negative)
      // (element.style computed inline styles don't support CSS var() at runtime)
      element.classList.add(
        difference > 0 ? 'yp-stats-change-positive' : 'yp-stats-change-negative'
      );

      setTimeout_(() => {
        element.textContent = '';
      }, 1000);
    }

    /**
     * Recalculate overlay layout based on visible stat options
     * @returns {void}
     */
    function updateDisplayState() {
      const overlay = $('.channel-banner-overlay');
      if (!overlay) return;

      const statContainers = overlay.querySelectorAll('.channel-stat');
      if (!statContainers.length) return;

      let visibleCount = 0;
      /** @type {Element[]} */
      const visibleContainers = [];

      statContainers.forEach((/** @type {Element} */ container) => {
        const numberContainer = container.querySelector('[class$="-number"]');
        if (!numberContainer) return;

        // The number element carries several classes, so match the section by
        // its known `<option>-number` class rather than by trimming the string.
        const type =
          OPTIONS.find(option => numberContainer.classList.contains(`${option}-number`)) || '';

        const isVisible = isSectionShown_(type);

        if (isVisible) {
          if (container instanceof HTMLElement && container.style) {
            container.style.display = 'flex';
          }
          visibleCount++;
          visibleContainers.push(container);
        } else if (container instanceof HTMLElement && container.style) {
          container.style.display = 'none';
        }
      });

      visibleContainers.forEach((/** @type {Element} */ container) => {
        if (!(container instanceof HTMLElement && container.style)) return;
        container.style.width = '';
        container.style.margin = '';

        switch (visibleCount) {
          case 1:
            container.style.width = '100%';
            break;
          case 2:
            container.style.width = '50%';
            break;
          case 3:
            container.style.width = '33.33%';
            break;
          default:
            container.style.display = 'none';
        }
      });

      // Only update font size and font family for .subscribers-number, .views-number, .videos-number
      const fontSize = String(channelStatsSettings.fontSize);
      const fontFamily = channelStatsSettings.fontFamily;
      updateOverlayNumbersStyle_(overlay, 'fontSize', `${fontSize}px`);
      updateOverlayNumbersStyle_(overlay, 'fontFamily', fontFamily);

      if (/** @type {HTMLElement} */ (overlay).style)
        /** @type {HTMLElement} */ (overlay).style.display = 'flex';
    }

    /**
     * Check if overlay update should proceed
     * @param {string} channelName - Channel name to update
     * @returns {boolean} True if should proceed
     */
    function shouldUpdateOverlay(channelName) {
      return !state.isUpdating && channelName === state.currentChannelName;
    }

    /**
     * Show the three counters: a number YouTube did not give reads "---".
     * @param {HTMLElement} overlay
     * @param {ChannelStatsData} stats
     * @returns {void}
     */
    function renderStats_(overlay, stats) {
      const labels = { subscribers: t('subscribers'), views: t('views'), videos: t('videos') };
      for (const option of /** @type {(keyof ChannelStatsData)[]} */ (OPTIONS)) {
        const numberContainer = overlay.querySelector(`.${option}-number`);
        if (numberContainer) updateDigits(numberContainer, stats[option]);

        const difference = overlay.querySelector(`.${option}-difference`);
        const count = stats[option];
        const shown = state.shownStats?.[option];
        if (difference instanceof HTMLElement && count && shown) {
          updateDifferenceElement(difference, count.value, shown.value);
        }

        const label = overlay.querySelector(`.${option}-label`);
        if (label) label.textContent = labels[option];
      }
      showContent(overlay);
    }

    /**
     * Update overlay content with channel stats
     * @param {HTMLElement} overlay - Overlay element
     * @param {string} channelName
     * @returns {Promise<void>}
     */
    async function updateOverlayContent(overlay, channelName) {
      if (!shouldUpdateOverlay(channelName)) return;
      if (!overlay?.isConnected) return;
      state.isUpdating = true;

      const stats = await fetchChannelStats(channelName);
      // Another overlay took over while the request ran; the flag is its own now.
      if (overlay !== state.overlay) return;
      state.isUpdating = false;

      if (stats) {
        renderStats_(overlay, stats);
        state.shownStats = stats;
      } else if (!state.shownStats) {
        // Numbers already on the banner outlive a failed refresh.
        utils.warn('Using fallback stats due to API error');
        renderStats_(overlay, {
          subscribers: extractSubscriberCountFromDom(),
          views: null,
          videos: null,
        });
      }
    }

    // Add settings UI to experimental section
    /**
     * @param {{check?: (() => boolean), maxAttempts?: number, interval?: number}} opts
     * @returns {{ stop: () => void } | null}
     */
    function createSafeRetryScheduler(
      /** @type {{check: () => boolean, maxAttempts?: number, interval?: number}} */ opts
    ) {
      // utils.js is an earlier build-order dependency and always provides the
      // coordinator-backed scheduler, so there is no inline fallback to keep
      // in sync.
      const factory = U.createRetryScheduler;
      if (typeof factory !== 'function') return null;
      return /** @type {{ stop: () => void } | null} */ (/** @type {unknown} */ (factory(opts)));
    }

    /**
     * Check if overlay should be skipped
     * @param {string|null} channelName
     * @returns {boolean} True if should skip
     */
    function shouldSkipOverlay(channelName, /** @type {HTMLElement | null} */ bannerElement) {
      return !!(
        !channelName ||
        (channelName === state.currentChannelName &&
          state.overlay?.isConnected &&
          !!bannerElement &&
          bannerElement.contains(state.overlay))
      );
    }

    /**
     * Ensure banner element has proper positioning
     * @param {HTMLElement} bannerElement
     */
    function ensureBannerPosition(bannerElement) {
      if (bannerElement?.style && !bannerElement.style.position) {
        bannerElement.style.position = 'relative';
      }
    }

    function clearUpdateInterval() {
      if (state.intervalId) {
        state.intervalId.stop?.();
        state.intervalId = null;
      }
    }

    /**
     * The setting counts 1000 per step of its slider and a step is a minute:
     * YouTube renews these numbers rarely, not by the second.
     * @returns {number}
     */
    const refreshDelay_ = () => state.updateInterval * 60;

    /**
     * Keep the overlay fresh while its page is visible, starting now.
     * @param {HTMLElement} overlay - Overlay element
     * @param {string} channelName
     */
    function startUpdates(overlay, channelName) {
      let lastUpdateTime = 0;
      state.refreshIfDue = () => {
        if (!overlay.isConnected || document.visibilityState === 'hidden') return;
        const now = Date.now();
        if (now - lastUpdateTime < refreshDelay_() - 100) return;
        lastUpdateTime = now;
        updateOverlayContent(overlay, channelName);
      };
      restartUpdateInterval();
      state.refreshIfDue();
    }

    function restartUpdateInterval() {
      clearUpdateInterval();
      state.intervalId = createVisibilityAwareInterval(
        () => state.refreshIfDue?.(),
        refreshDelay_()
      );
    }

    /**
     * Add overlay to channel page banner
     * @param {HTMLElement} bannerElement
     */
    function addOverlay(bannerElement) {
      // Deferred callers (the 100 ms toggle delay, page observers) can land
      // after the feature was switched off again.
      if (!state.enabled) return;
      const channelName = getChannelIdentifier();

      if (shouldSkipOverlay(channelName, bannerElement) || !channelName) {
        return;
      }

      if (state.overlay && !(state.overlay.isConnected && bannerElement.contains(state.overlay))) {
        clearExistingOverlay();
      }

      ensureBannerPosition(bannerElement);

      state.currentChannelName = channelName;
      state.overlay = createOverlay(bannerElement);

      if (state.overlay) {
        startUpdates(state.overlay, channelName);
        utils.log('Added overlay for channel:', channelName);
      }
    }

    /** The room YouTube leaves above the channel name for a banner that is a video. */
    const VIDEO_BANNER_SELECTOR = '.ytPageHeaderViewModelVideoBannerSpacer';
    const BANNER_SELECTORS = [
      '#page-header-banner-sizer',
      '#page-header-banner',
      VIDEO_BANNER_SELECTOR,
    ];

    /**
     * Find banner element with fallback selectors
     * @returns {HTMLElement|null} Banner element
     */
    function findBannerElement() {
      // Strict mode: channel-stats overlay should only render when a real
      // page-header banner exists on the channel. Falling back to header
      // wrappers like #channel-header / ytd-page-header-renderer made the
      // overlay attach to a 0-height container and then hang while waiting
      // for layout, which is reported as a freeze on channels without a banner.
      //
      // Banner must actually be rendered (non-zero size): empty <div> shells
      // exist on channels with no banner uploaded, and YouTube keeps the hidden
      // page of the channel left behind.
      for (const selector of BANNER_SELECTORS) {
        for (const banner of document.querySelectorAll(selector)) {
          const { width, height } = banner.getBoundingClientRect();
          if (banner instanceof HTMLElement && width >= 8 && height >= 8) return banner;
        }
      }
      return null;
    }

    /** @returns {void} */
    function stopOverlayEnsureScheduler() {
      if (state.overlayEnsureScheduler?.stop) {
        state.overlayEnsureScheduler.stop();
      }
      state.overlayEnsureScheduler = null;
    }

    /**
     * Retry adding the overlay until the banner element is available and attached
     * @param {boolean} [reset=true] - Whether to stop the existing scheduler first
     * @returns {void}
     */
    function ensureOverlayForCurrentPage(reset = true) {
      if (reset) stopOverlayEnsureScheduler();

      state.overlayEnsureScheduler = createSafeRetryScheduler({
        check: () => {
          if (!state.enabled) return true;
          if (!U.isChannelPage?.()) {
            clearExistingOverlay();
            state.currentChannelName = null;
            return true;
          }

          const bannerElement = findBannerElement();
          if (!bannerElement) return false;

          ensureBannerPositioning(bannerElement);
          addOverlay(bannerElement);
          return !!state.overlay?.isConnected;
        },
        maxAttempts: 40,
        interval: 150,
      });
    }

    /**
     * Ensure banner has proper positioning
     * @param {HTMLElement} bannerElement
     * @returns {void}
     */
    function ensureBannerPositioning(bannerElement) {
      if (bannerElement.style && bannerElement.style.position !== 'relative') {
        bannerElement.style.position = 'relative';
      }
    }

    /**
     * Handle page update for banner overlay
     * @returns {void}
     */
    function handleBannerUpdate() {
      if (!U.isChannelPage?.()) {
        clearExistingOverlay();
        state.currentChannelName = null;
        stopOverlayEnsureScheduler();
        return;
      }

      ensureOverlayForCurrentPage();
    }

    /**
     * Observe page changes and update banner overlay.
     * The shared navigation source replaces an expensive subtree observer.
     * @returns {undefined}
     */
    function observePageChanges() {
      if (!state.enabled || state.pageObserversAttached || !channelStatsCtx) return undefined;
      state.pageObserversAttached = true;

      const debouncedBannerUpdate = U.debounce(handleBannerUpdate, 150);

      channelStatsCtx.onNavigate(debouncedBannerUpdate);

      return undefined;
    }

    /**
     * Register SPA navigation listeners for channel page overlay lifecycle
     * @returns {void}
     */
    function addNavigationListener() {
      if (!state.enabled || state.navigationListenerAttached || !channelStatsCtx) return;
      state.navigationListenerAttached = true;

      const _navHandler = () => {
        if (U.isChannelPage?.()) {
          ensureOverlayForCurrentPage();
          utils.log('Navigated to channel page');
        } else {
          clearExistingOverlay();
          state.currentChannelName = null;
          stopOverlayEnsureScheduler();
          utils.log('Navigated away from channel page');
        }
      };
      channelStatsCtx.onNavigate(_navHandler);
    }

    // Cleanup function for page unload
    /**
     * Clean up overlay, intervals, and listeners on page unload
     * @returns {void}
     */
    function cleanup() {
      // Clear overlay and intervals
      clearExistingOverlay();
      stopOverlayEnsureScheduler();

      utils.log('Cleanup completed');
    }

    // Register cleanup on page unload
    // Not `beforeunload`: external-app links fire it on a page that stays.
    registerListenerSafe(window, 'pagehide', (/** @type {Event} */ event) => {
      if (!(/** @type {PageTransitionEvent} */ (event).persisted)) cleanup();
    });

    if (typeof window !== 'undefined') {
      window.YouTubePlusStats = Object.assign(window.YouTubePlusStats || {}, {
        init,
        cleanup,
      });
    }

    // Route-scoped overlay: styles, observers, navigation listeners and the
    // live-counter interval are acquired through the feature context, so
    // leaving the channel route releases them.
    channelStatsEnter = ctx => {
      channelStatsCtx = ctx;
      // The channel-stats flag is written by the settings modal's general
      // handler and the feature lifecycle restarts this feature on the change,
      // so re-read it on every entry instead of tracking it locally.
      state.enabled = window.YouTubePlusSettingsStore?.get?.(SETTINGS_KEY) !== false;
      addStyles();
      // Blob changes arrive through the unified event; only channelStats keys
      // matter. Re-read and re-apply so another tab's change reaches the overlay.
      ctx.listen(window, 'youtube-plus-settings-updated', (/** @type {Event} */ e) => {
        if (window.YouTubePlusSettingsStore?.affectsModule?.(e, MODULE_NAME) === false) return;
        loadChannelSettings();
        state.overlayOpacity = channelStatsSettings.opacity;
        state.updateInterval = channelStatsSettings.interval;
        if (state.overlay) {
          state.overlay.style.backgroundColor = `rgba(0, 0, 0, ${state.overlayOpacity})`;
        }
        updateDisplayState();
      });
      // A tab opened in the background asks for its numbers once it is looked at.
      ctx.listen(document, 'visibilitychange', () => state.refreshIfDue?.());
      if (!state.enabled) return;
      observePageChanges();
      addNavigationListener();
      if (U.isChannelPage?.(location.href)) {
        ensureOverlayForCurrentPage();
      }
    };

    channelStatsExit = () => {
      // A deferred addOverlay from before the stop would otherwise re-create
      // the overlay it just removed; every entry re-reads the flag.
      state.enabled = false;
      clearExistingOverlay();
      stopOverlayEnsureScheduler();
      state.pageObserversAttached = false;
      state.navigationListenerAttached = false;
      channelStatsCtx = null;
    };

    // One-time module setup: fonts and default display flags. The route work
    // runs through channelStatsEnter once the feature starts.
    init();
  }; // end initChannelStats

  // The settings-modal listener stays at module scope so the experimental
  // toggle is wired on any page, matching where the settings UI opens.
  registerListenerSafe(document, 'youtube-plus-settings-modal-opened', initChannelStats, {
    once: false,
  });

  const channelStatsFeature = window.YouTubePlusFeatureRegistry?.FeatureLifecycle?.define?.({
    id: 'channelStats',
    settingsKey: 'enableChannelStats',
    // The live-counter overlay belongs to the channel banner only.
    routes: ['channel'],
    start(/** @type {YouTubePlusFeatureContext} */ ctx) {
      channelStatsCtx = ctx;
      initChannelStats();
      channelStatsEnter?.(ctx);
    },
    stop() {
      channelStatsExit?.();
    },
  });

  // Starts on the channel route, then follows navigation.
  U.onDomReady(() => channelStatsFeature?.sync());
})();
