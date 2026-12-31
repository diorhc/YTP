/**
 * Unit tests for src/settings-modal.js
 *
 * Verifies:
 * 1. Dialog semantics (role="dialog", aria-modal="true", aria-label).
 * 2. Escape key dismissal and previousActiveElement focus restoration.
 * 3. Close button dismissal.
 * 4. Modal open lifecycle (focusInitialModalElement_, openSettingsModal, event dispatching).
 * 5. Cleanup and event dispatch on close.
 */

const fs = require('fs');
const path = require('path');

describe('YouTubePlusSettingsModal', () => {
  /** @type {any} */
  let enhancer;
  /** @type {HTMLElement} */
  let triggerButton;

  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = '';

    triggerButton = document.createElement('button');
    triggerButton.id = 'test-trigger';
    document.body.appendChild(triggerButton);
    triggerButton.focus();

    require('../src/cleanup-manager.js');
    require('../src/safe-dom.js');
    require('../src/error-boundary.js');
    require('../src/logger.js');
    require('../src/utils.js');
    require('../src/settings-store.js');
    require('../src/settings-helpers.js');

    jest.spyOn(window.YouTubeUtils, 'openSafe').mockImplementation(() => true);
    jest.spyOn(window.YouTubeUtils, 'registerListenerSafe');
    jest.spyOn(window.YouTubeUtils.storage, 'setItem');
    jest.spyOn(window.YouTubeUtils.storage, 'getItem');

    window.YouTubePlusModalHandlers = /** @type {any} */ ({
      attachSettingsListeners: jest.fn(),
      bindCollapsibleSubmenus: jest.fn(),
      bindSearchFilter: jest.fn(),
      setSettingByPath: jest.fn(),
      applySettingLive: jest.fn(),
      scheduleThemeReload: jest.fn(),
      handleDownloadSiteToggle: jest.fn(),
      handleDownloadSiteInput: jest.fn(),
      handleMusicSettingToggle: jest.fn(),
      handleSimpleSettingToggle: jest.fn(),
      isMusicSetting: jest.fn(() => false),
    });

    require('../src/settings-modal.js');

    enhancer = {
      settings: {
        theme: 'auto',
      },
      getElement: jest.fn(selector => document.querySelector(selector)),
      insertStyles: jest.fn(),
      addDownloadButton: jest.fn(),
      addSpeedControlButton: jest.fn(),
      refreshDownloadButton: jest.fn(),
      updatePageBasedOnSettings: jest.fn(),
      showNotification: jest.fn(),
      saveSettings: jest.fn(),
      openSettingsSection: jest.fn(),
      updateActiveSectionLabel: jest.fn(),
      ensureNonCriticalStyles: jest.fn(),
      handleThemeOptionsClick_: jest.fn(() => false),
    };
  });

  afterEach(() => {
    delete window.YouTubePlusSettingsModal;
    delete window.YouTubePlusModalHandlers;
    delete window.YouTubePlusSettingsHelpers;
    delete window.YouTubePlusCleanupManager;
    delete window.YouTubePlusErrorBoundary;
    delete window.YouTubeSafeDOM;
    delete window.YouTubeUtils;
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  test('creates a modal dialog with a label', () => {
    const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);

    expect(modal.tagName).toBe('DIALOG');
    expect(modal.getAttribute('aria-label')).toBeTruthy();
    expect(modal.className).toContain('yp-settings-modal');

    window.YouTubePlusSettingsModal.close();
  });

  test('Escape key dismisses modal and restores focus to previous active element', () => {
    const closedEventSpy = jest.fn();
    document.addEventListener('youtube-plus-settings-modal-closed', closedEventSpy);

    window.YouTubePlusSettingsModal.open(enhancer);
    expect(document.querySelector('.yp-settings-modal')?.hasAttribute('open')).toBe(true);

    // Press Escape; the dialog shim mirrors the browser's native close.
    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    window.dispatchEvent(escEvent);

    expect(document.querySelector('.yp-settings-modal')).toBeNull();
    expect(closedEventSpy).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(triggerButton);

    document.removeEventListener('youtube-plus-settings-modal-closed', closedEventSpy);
  });

  test('clicking close button dismisses modal and dispatches closed event', () => {
    const closedEventSpy = jest.fn();
    document.addEventListener('youtube-plus-settings-modal-closed', closedEventSpy);

    const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);
    document.body.appendChild(modal);

    const closeBtn = modal.querySelector('#yp-close-settings');
    expect(closeBtn).not.toBeNull();
    closeBtn.click();

    expect(document.querySelector('.yp-settings-modal')).toBeNull();
    expect(closedEventSpy).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(triggerButton);

    document.removeEventListener('youtube-plus-settings-modal-closed', closedEventSpy);
  });

  test('a closed listener moves an owned element out before the subtree sweep', () => {
    const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);
    document.body.appendChild(modal);

    const child = document.createElement('button');
    child.id = 'owned-child';
    modal.appendChild(child);
    const onClick = jest.fn();
    window.YouTubePlusCleanupManager.registerListener(child, 'click', onClick);

    const moveOut = () => {
      document.body.appendChild(child);
    };
    document.addEventListener('youtube-plus-settings-modal-closed', moveOut);
    try {
      window.YouTubePlusSettingsModal.close();

      expect(child.parentElement).toBe(document.body);
      expect(document.querySelector('.yp-settings-modal')).toBeNull();
      // The listener registered through CleanupManager survived the sweep.
      child.click();
      expect(onClick).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('youtube-plus-settings-modal-closed', moveOut);
      child.remove();
    }
  });

  test('clicking modal backdrop dismisses modal', () => {
    const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);
    document.body.appendChild(modal);

    // Clicking directly on modal backdrop (target === modal)
    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(document.querySelector('.yp-settings-modal')).toBeNull();
  });

  test('openSettingsModal mounts modal, focuses initial element, and dispatches opened event', () => {
    const openedEventSpy = jest.fn();
    document.addEventListener('youtube-plus-settings-modal-opened', openedEventSpy);

    window.YouTubePlusSettingsModal.open(enhancer);

    const modal = document.querySelector('.yp-settings-modal');
    expect(modal).not.toBeNull();
    expect(openedEventSpy).toHaveBeenCalledTimes(1);

    document.removeEventListener('youtube-plus-settings-modal-opened', openedEventSpy);
  });

  test('a mouse click keeps the section list closed even when a script had set focus', () => {
    jest.useFakeTimers();
    try {
      const focused = document.body.appendChild(document.createElement('button'));
      const matches = focused.matches.bind(focused);
      focused.matches = selector => selector === ':focus-visible' || matches(selector);
      const quietAfterOpening = event => {
        focused.focus();
        const modal = window.YouTubePlusSettingsModal.open(enhancer, event);
        jest.advanceTimersByTime(0);
        return modal.querySelector('[data-yp-quiet-focus]') !== null;
      };
      expect(quietAfterOpening(new MouseEvent('click', { detail: 1 }))).toBe(true);
      expect(quietAfterOpening(new MouseEvent('click', { detail: 0 }))).toBe(false);
      focused.remove();
    } finally {
      jest.useRealTimers();
    }
  });

  describe('hidden sections are laid out while the page is idle', () => {
    /** @type {Array<() => void>} */
    let idle;
    beforeEach(() => {
      jest.useFakeTimers();
      idle = [];
      window.requestIdleCallback = /** @type {any} */ (fn => idle.push(fn));
    });
    afterEach(() => {
      jest.useRealTimers();
      delete (/** @type {any} */ (window).requestIdleCallback);
    });
    const open = rects => {
      const modal = window.YouTubePlusSettingsModal.open(enhancer);
      const read = jest.fn();
      const hidden = [...modal.querySelectorAll('.yp-settings-section.hidden')];
      for (const section of hidden) {
        section.getClientRects = () => rects;
        const last = section.lastElementChild || section.appendChild(document.createElement('i'));
        last.getBoundingClientRect = read.mockReturnValue({ bottom: 0 });
      }
      return { modal, read, hidden };
    };

    test('one section per idle period, after the entrance', () => {
      const { read, hidden } = open([{ height: 0 }]);
      expect(hidden.length).toBeGreaterThan(1);
      expect(idle).toHaveLength(0);
      const ready = () => hidden.filter(s => s.classList.contains('yp-section-ready')).length;
      expect(ready()).toBe(0);
      jest.advanceTimersByTime(1000);
      idle.shift()();
      expect(read).toHaveBeenCalledTimes(1);
      expect(ready()).toBe(1);
      while (idle.length) idle.shift()();
      expect(read).toHaveBeenCalledTimes(hidden.length);
    });

    test('a section that will scroll leaves room for the scrollbar', () => {
      const { read, hidden } = open([{ height: 0 }]);
      hidden[0].style.insetInlineEnd = '24px';
      const stage = /** @type {HTMLElement} */ (hidden[0].parentElement);
      Object.defineProperties(stage, {
        offsetWidth: { value: 780 },
        clientWidth: { value: 770 },
        clientHeight: { value: 500 },
      });
      read.mockReturnValueOnce({ bottom: 900 }).mockReturnValueOnce({ bottom: 900 });
      jest.advanceTimersByTime(1000);
      while (idle.length) idle.shift()();
      // On top of the inset the variant's stylesheet gives it.
      expect(hidden[0].style.insetInlineEnd).toBe('34px');
      expect(hidden[1].style.insetInlineEnd).toBe('');
    });

    test('sections taken out of the page are left alone', () => {
      const { read } = open([]);
      jest.advanceTimersByTime(1000);
      while (idle.length) idle.shift()();
      expect(read).not.toHaveBeenCalled();
    });

    test('closing the window stops it, before and between the idle periods', () => {
      open([{ height: 0 }]);
      window.YouTubePlusSettingsModal.close();
      jest.advanceTimersByTime(1000);
      expect(idle).toHaveLength(0);

      const { read } = open([{ height: 0 }]);
      jest.advanceTimersByTime(1000);
      idle.shift()();
      window.YouTubePlusSettingsModal.close();
      while (idle.length) idle.shift()();
      expect(read).toHaveBeenCalledTimes(1);
    });
  });

  test('openSettingsModal removes previously existing modal before opening new one', () => {
    window.YouTubePlusSettingsModal.open(enhancer);
    expect(document.querySelectorAll('.yp-settings-modal').length).toBe(1);

    window.YouTubePlusSettingsModal.open(enhancer);
    expect(document.querySelectorAll('.yp-settings-modal').length).toBe(1);
  });

  test('reopening during the exit animation wires rows into the new dialog only', () => {
    // A live motion layer keeps the closed dialog on screen for its exit.
    /** @type {Array<() => void>} */
    const pendingExits = [];
    require('../src/styles.js');
    const motion = /** @type {any} */ (window.YouTubePlusMotion);
    jest.spyOn(motion, 'live').mockReturnValue(true);
    jest
      .spyOn(motion, 'exit')
      .mockImplementation(
        (/** @type {Element} */ _el, /** @type {string} */ _n, /** @type {() => void} */ done) => {
          pendingExits.push(done);
          return new Promise(() => undefined);
        }
      );
    /** @type {Element[]} */
    const wiredInto = [];
    // What module rows do on open: wire the first settings dialog found.
    const onOpened = () => {
      const found = document.querySelector('.yp-settings-modal');
      if (found) wiredInto.push(found);
    };
    document.addEventListener('youtube-plus-settings-modal-opened', onOpened);
    try {
      const first = window.YouTubePlusSettingsModal.open(enhancer);
      window.YouTubePlusSettingsModal.close();
      // Closed but still animating out: it must take no more input.
      expect(first.isConnected).toBe(true);
      expect(/** @type {HTMLElement} */ (first).inert).toBe(true);

      const second = window.YouTubePlusSettingsModal.open(enhancer);
      expect(first.isConnected).toBe(false);
      expect(document.querySelectorAll('.yp-settings-modal')).toHaveLength(1);
      expect(wiredInto.at(-1)).toBe(second);
      // The stale exit finishing later leaves the new dialog alone.
      for (const done of pendingExits) done();
      expect(second.isConnected).toBe(true);
    } finally {
      document.removeEventListener('youtube-plus-settings-modal-opened', onOpened);
      jest.restoreAllMocks();
    }
  });

  describe('Focus containment & AA contrast', () => {
    afterEach(() => {
      document.documentElement.removeAttribute('data-yp-variant');
    });

    test('the accent achieves WCAG AA contrast under white button text (>= 4.5:1)', () => {
      const tokens = fs.readFileSync(path.resolve(__dirname, '../src/styles.js'), 'utf8');
      expect(tokens).toMatch(/--yp-accent:#c40029/);

      // Calculate exact WCAG contrast ratio for #c40029 on #ffffff
      function sRGBtoLin(c) {
        c /= 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }
      function lum(hex) {
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        return 0.2126 * sRGBtoLin(r) + 0.7152 * sRGBtoLin(g) + 0.0722 * sRGBtoLin(b);
      }
      function getContrast(h1, h2) {
        const l1 = lum(h1),
          l2 = lum(h2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      }

      const contrastRatio = getContrast('#c40029', '#ffffff');
      // Must be >= 4.5:1 (WCAG AA requirement for normal text under 18pt/14pt bold)
      expect(contrastRatio).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio).toBeCloseTo(6.2, 1);
    });

    test('Classic settings nav rail clears nested backdrop-filter so sidebar matches panel glass', () => {
      const cssContent = fs.readFileSync(
        path.resolve(__dirname, '../styles/settings--classic.css'),
        'utf8'
      );
      expect(cssContent).toMatch(/:root\s+\.yp-settings-nav-rail\s*\{[^}]*backdrop-filter:\s*none/);
    });

    test('Settings sections and Classic content keep balanced top and bottom spacing', () => {
      const baseCss = fs.readFileSync(path.resolve(__dirname, '../styles/settings.css'), 'utf8');
      const classicCss = fs.readFileSync(
        path.resolve(__dirname, '../styles/settings--classic.css'),
        'utf8'
      );

      expect(baseCss).toMatch(/\.yp-settings-shell\s*\{[^}]*height:\s*auto/);
      expect(baseCss).toMatch(/\.yp-settings-section\s*\{[^}]*margin-bottom:\s*0/);
      const visionCss = fs.readFileSync(
        path.resolve(__dirname, '../styles/settings--vision.css'),
        'utf8'
      );
      for (const css of [classicCss, visionCss]) {
        expect(css).toMatch(/\.yp-settings-section\[data-section="voting"\]\s*\{[^}]*min-height:/);
      }
      expect(classicCss).toMatch(
        /:root\s+\.yp-settings-shell\s*\{[^}]*height:\s*auto;[^}]*max-height:\s*var\(--yp-window-max\)/s
      );
      expect(classicCss).toMatch(
        /:root\s+\.yp-settings-content\s*\{[^}]*padding:\s*var\(--yp-s-4\);/
      );
      expect(classicCss).toMatch(
        /:root\s+\.yp-settings-section\[data-section="report"\],\s*:root\s+\.yp-settings-section\[data-section="about"\]\s*\{[^}]*min-height:\s*0/
      );
    });

    test('removes transparentHeader bundle and applies material background to masthead header', () => {
      expect(fs.existsSync(path.resolve(__dirname, '../styles/transparent-header.css'))).toBe(
        false
      );

      const baseCss = fs.readFileSync(path.resolve(__dirname, '../styles/base.css'), 'utf8');
      expect(baseCss).toMatch(
        /html\[data-yp-style="glass"\]\s+ytd-masthead#masthead\s*>\s*#background\.ytd-masthead[\s\S]*background:\s*var\(--yp-mat-bg\)/
      );
      expect(baseCss).not.toMatch(/^\s*(?::root\s+)?ytd-masthead\b/m);
      expect(baseCss).toMatch(/backdrop-filter:\s*var\(--yp-mat-blur\)/);

      const helpers = /** @type {any} */ (window.YouTubePlusSettingsHelpers);
      const html = helpers.createBasicSettingsSection({ enableStyles: true, styles: {} }, k => k);
      expect(html).not.toContain('styles.transparentHeader');
    });
  });

  describe('modal delegation and restore', () => {
    /** Dispatch a bubbling modal click onto a fresh modal dialog. */
    const openModal = (extraSettings = {}) => {
      enhancer.settings = { ...enhancer.settings, ...extraSettings };
      const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);
      document.body.appendChild(modal);
      return modal;
    };

    test('choosing a YTDL version rebuilds the download menu with the new link', () => {
      const rebuild = jest.fn();
      window.YouTubePlusDownloadButton = /** @type {any} */ ({ rebuildDownloadDropdown: rebuild });
      try {
        const modal = openModal();
        const select = document.createElement('select');
        select.dataset.setting = 'downloadSiteCustomization.ytdl.version';
        select.innerHTML = '<option value="v3"></option><option value="v2"></option>';
        select.value = 'v2';
        modal.querySelector('.yp-settings-panel')?.appendChild(select);
        select.dispatchEvent(new Event('change', { bubbles: true }));

        expect(window.YouTubePlusModalHandlers.setSettingByPath).toHaveBeenCalledWith(
          enhancer.settings,
          'downloadSiteCustomization.ytdl.version',
          'v2'
        );
        expect(rebuild).toHaveBeenCalledTimes(1);

        // Other selects leave the menu alone.
        const theme = document.createElement('select');
        theme.dataset.setting = 'theme';
        theme.innerHTML = '<option value="dark"></option>';
        modal.querySelector('.yp-settings-panel')?.appendChild(theme);
        theme.dispatchEvent(new Event('change', { bubbles: true }));
        expect(rebuild).toHaveBeenCalledTimes(1);
      } finally {
        delete window.YouTubePlusDownloadButton;
      }
    });

    test('select changes persist through the settings path', () => {
      const modal = openModal();
      const select = document.createElement('select');
      select.dataset.setting = 'theme';
      select.innerHTML = '<option value="auto"></option><option value="dark"></option>';
      select.value = 'dark';
      modal.querySelector('.yp-settings-panel')?.appendChild(select);

      select.dispatchEvent(new Event('change', { bubbles: true }));

      expect(window.YouTubePlusModalHandlers.setSettingByPath).toHaveBeenCalledWith(
        enhancer.settings,
        'theme',
        'dark'
      );
      expect(window.YouTubePlusModalHandlers.applySettingLive).toHaveBeenCalledWith(
        'theme',
        expect.any(Object)
      );
      expect(enhancer.saveSettings).toHaveBeenCalled();

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('download site checkbox changes route to the site toggle handler', () => {
      const modal = openModal();
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'yp-settings-checkbox';
      box.dataset.setting = 'downloadSite_ytdl';
      modal.querySelector('.yp-settings-panel')?.appendChild(box);

      box.dispatchEvent(new Event('change', { bubbles: true }));

      expect(window.YouTubePlusModalHandlers.handleDownloadSiteToggle).toHaveBeenCalledWith(
        box,
        'ytdl',
        enhancer.settings,
        expect.any(Function)
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('music setting toggles without a toast', () => {
      const modal = openModal();
      window.YouTubePlusModalHandlers.isMusicSetting = jest.fn(() => true);
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'yp-settings-checkbox';
      box.dataset.setting = 'enableMusic';
      modal.querySelector('.yp-settings-panel')?.appendChild(box);

      box.dispatchEvent(new Event('change', { bubbles: true }));

      expect(window.YouTubePlusModalHandlers.handleMusicSettingToggle).toHaveBeenCalledWith(
        box,
        'enableMusic'
      );
      expect(enhancer.showNotification).not.toHaveBeenCalled();

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('the music switch mirrors its submenu card', () => {
      const modal = openModal();
      window.YouTubePlusModalHandlers.isMusicSetting = jest.fn(() => true);
      const section = document.createElement('div');
      section.className = 'yp-settings-section';
      const submenu = document.createElement('div');
      submenu.className = 'music-submenu';
      submenu.dataset.submenu = 'music';
      section.appendChild(submenu);
      const toggleBtn = document.createElement('button');
      toggleBtn.className = 'yp-submenu-toggle';
      toggleBtn.dataset.submenu = 'music';
      section.appendChild(toggleBtn);
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'yp-settings-checkbox';
      box.dataset.setting = 'enableMusic';
      box.checked = true;
      section.appendChild(box);
      modal.querySelector('.yp-settings-panel')?.appendChild(section);

      box.dispatchEvent(new Event('change', { bubbles: true }));

      expect(submenu.style.display).toBe('block');
      expect(toggleBtn.hasAttribute('disabled')).toBe(false);
      expect(toggleBtn.style.display).toBe('inline-flex');
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('enabling side-videos columns fills a missing count before saving', () => {
      enhancer.settings = { styles: { sideVideosColumnsEnabled: false, sideVideosColumns: 0 } };
      const modal = openModal();
      const select = modal.querySelector(
        '.style-side-videos-submenu select[data-setting="styles.sideVideosColumns"]'
      );
      expect(select).toBeInstanceOf(HTMLSelectElement);
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'yp-settings-checkbox';
      box.dataset.setting = 'styles.sideVideosColumnsEnabled';
      box.checked = true;
      modal.querySelector('.yp-settings-panel')?.appendChild(box);

      box.dispatchEvent(new Event('change', { bubbles: true }));

      expect(window.YouTubePlusModalHandlers.setSettingByPath).toHaveBeenCalledWith(
        enhancer.settings,
        'styles.sideVideosColumns',
        1
      );
      expect(/** @type {HTMLSelectElement} */ (select).value).toBe('1');

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('an appearance choice reloads so YouTube re-renders natively', () => {
      const modal = openModal();
      enhancer.handleThemeOptionsClick_ = jest.fn(() => true);
      const pref = document.createElement('button');
      pref.className = 'yp-theme-pref-btn';
      pref.dataset.settingCard = 'styles.themePreference';
      pref.dataset.value = 'dark';
      modal.querySelector('.yp-settings-panel')?.appendChild(pref);

      pref.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(window.YouTubePlusModalHandlers.scheduleThemeReload).toHaveBeenCalledWith(
        expect.any(Object)
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('site input editing routes to the download input handler', () => {
      const modal = openModal();
      const input = document.createElement('input');
      input.className = 'download-site-input';
      input.dataset.site = 'ytdl';
      input.dataset.field = 'path';
      input.value = '/bin/ytdl';
      modal.querySelector('.yp-settings-panel')?.appendChild(input);

      input.dispatchEvent(new Event('input', { bubbles: true }));

      expect(window.YouTubePlusModalHandlers.handleDownloadSiteInput).toHaveBeenCalledWith(
        input,
        'ytdl',
        'path',
        enhancer.settings,
        expect.any(Function)
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('a finished site edit is saved without a Save button', () => {
      const modal = openModal();
      const input = document.createElement('input');
      input.className = 'download-site-input';
      modal.querySelector('.yp-settings-panel')?.appendChild(input);
      enhancer.saveSettings.mockClear();

      input.dispatchEvent(new Event('change', { bubbles: true }));

      expect(enhancer.saveSettings).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('hotkey blurs persist single normalized characters and save', () => {
      const modal = openModal();
      const speed = document.createElement('input');
      speed.type = 'text';
      speed.className = 'speed-hotkey-input';
      speed.dataset.speedHotkey = 'decrease';
      speed.value = ' Z ';
      modal.querySelector('.yp-settings-panel')?.appendChild(speed);
      const loop = document.createElement('input');
      loop.type = 'text';
      loop.className = 'loop-hotkey-input';
      loop.dataset.loopHotkey = 'setPointA';
      loop.value = ' X';
      modal.querySelector('.yp-settings-panel')?.appendChild(loop);

      speed.dispatchEvent(new FocusEvent('blur'));
      loop.dispatchEvent(new FocusEvent('blur'));

      expect(enhancer.settings.speedControlHotkeys.decrease).toBe('z');
      expect(speed.value).toBe('z');
      expect(enhancer.settings.loopHotkeys.setPointA).toBe('x');
      expect(loop.value).toBe('x');
      expect(enhancer.saveSettings).toHaveBeenCalled();

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('a typed key replaces the current one and is saved at once', () => {
      const modal = openModal();
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 1;
      input.className = 'loop-hotkey-input';
      input.dataset.loopHotkey = 'setPointA';
      input.defaultValue = 'k';
      modal.querySelector('.yp-settings-panel')?.appendChild(input);

      const typed = new InputEvent('beforeinput', { data: 'X', bubbles: true, cancelable: true });
      input.dispatchEvent(typed);

      expect(typed.defaultPrevented).toBe(true);
      expect(input.value).toBe('x');
      expect(enhancer.settings.loopHotkeys.setPointA).toBe('x');
      expect(enhancer.saveSettings).toHaveBeenCalledTimes(1);

      // Erasing saves nothing; leaving the field empty shows the key in force.
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new FocusEvent('blur'));
      expect(input.value).toBe('x');
      expect(enhancer.settings.loopHotkeys.setPointA).toBe('x');
      expect(enhancer.saveSettings).toHaveBeenCalledTimes(1);

      // Other text fields keep the browser's own editing.
      const text = document.createElement('input');
      modal.querySelector('.yp-settings-panel')?.appendChild(text);
      const free = new InputEvent('beforeinput', { data: 'a', bubbles: true, cancelable: true });
      text.dispatchEvent(free);
      expect(free.defaultPrevented).toBe(false);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('unrecognized hotkey types leave settings untouched and skip saving', () => {
      const modal = openModal();
      const input = /** @type {HTMLInputElement} */ (document.createElement('input'));
      input.className = 'speed-hotkey-input';
      input.dataset.speedHotkey = 'explode';
      input.value = 'z';
      modal.querySelector('.yp-settings-panel')?.appendChild(input);

      input.dispatchEvent(new FocusEvent('blur'));

      expect(enhancer.settings.speedControlHotkeys).toBeUndefined();
      expect(enhancer.saveSettings).not.toHaveBeenCalled();

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('submenu toggle collapses the panel and persists expanded state', () => {
      const modal = openModal({ enableMusic: true });
      const toggleBtn = /** @type {HTMLElement} */ (
        modal.querySelector('.yp-submenu-toggle[data-submenu="music"]')
      );
      const submenu = modal.querySelector('.music-submenu[data-submenu="music"]');
      expect(toggleBtn instanceof HTMLElement).toBe(true);
      expect(submenu instanceof HTMLElement).toBe(true);
      // Enabled settings start expanded; the toggle collapses them.
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');

      toggleBtn.click();

      expect(submenu.style.display).toBe('none');
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
      expect(/** @type {any} */ (window.YouTubeUtils.storage.setItem.mock.calls.at(-1))).toEqual([
        'ytp-plus-submenu-states',
        expect.stringContaining('"music":false'),
      ]);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('a default-selector submenu toggle targets the submenu, not the button', () => {
      const modal = openModal();
      const panel = /** @type {HTMLElement} */ (modal.querySelector('.yp-settings-panel'));
      const host = document.createElement('div');
      host.innerHTML =
        '<div class="yp-settings-item">' +
        '<button class="yp-submenu-toggle" data-submenu="yp-test-submenu" ' +
        'aria-expanded="true" style="display:inline-flex;"></button>' +
        '</div>' +
        '<div class="yp-test-submenu" data-submenu="yp-test-submenu" ' +
        'style="display:block;"></div>';
      panel.appendChild(host);
      const toggleBtn = /** @type {HTMLElement} */ (host.querySelector('.yp-submenu-toggle'));
      const submenu = /** @type {HTMLElement} */ (host.querySelector('.yp-test-submenu'));

      toggleBtn.click();

      // The toggle button must stay visible; the submenu collapses instead.
      expect(toggleBtn.style.display).toBe('inline-flex');
      expect(submenu.style.display).toBe('none');
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('clicking a settings item row toggles its checkbox', () => {
      const modal = openModal();
      const row = document.createElement('div');
      row.className = 'yp-settings-item';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'yp-settings-checkbox';
      box.dataset.setting = 'enableStyles';
      box.checked = false;
      row.appendChild(box);
      const rowLabel = document.createElement('span');
      row.appendChild(rowLabel);
      modal.querySelector('.yp-settings-panel')?.appendChild(row);

      rowLabel.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(box.checked).toBe(true);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('external link buttons open their page through the safe opener', () => {
      const modal = openModal();
      const link = document.createElement('button');
      link.id = 'open-ytp-github';
      modal.querySelector('.yp-settings-panel')?.appendChild(link);

      link.click();

      expect(window.YouTubeUtils.openSafe).toHaveBeenCalledWith(
        'https://github.com/diorhc/YTP',
        '_blank'
      );

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('the saved active section is restored when it exists', () => {
      jest.useFakeTimers();
      try {
        window.YouTubeUtils.storage.getItem.mockImplementation(key =>
          key === 'ytp-plus-active-nav-section' ? 'about' : ''
        );
        // The real navigation core: swap + label come from the owner module.
        require('../src/modal-handlers.js');
        const modal = openModal();
        const navItem = modal.querySelector('.yp-settings-nav-item[data-section="about"]');
        expect(navItem?.classList.contains('active')).toBe(true);
        expect(navItem?.getAttribute('aria-selected')).toBe('true');
        const activeLabel = modal.querySelector('#yp-active-section-label');
        expect(activeLabel?.textContent).toBe(/** @type {HTMLElement} */ (navItem)?.dataset?.label);

        jest.advanceTimersByTime(10);
        const sectionEl = modal.querySelector('.yp-settings-section[data-section="about"]');
        expect(sectionEl?.classList.contains('hidden')).toBe(false);

        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      } finally {
        jest.useRealTimers();
      }
    });

    test('a foreign modal without a session is released', () => {
      const foreign = document.createElement('div');
      foreign.className = 'yp-settings-modal';
      document.body.appendChild(foreign);

      const closedSpy = jest.fn();
      document.addEventListener('youtube-plus-settings-modal-closed', closedSpy);
      try {
        window.YouTubePlusSettingsModal.open(enhancer);

        expect(foreign.isConnected).toBe(false);
        expect(closedSpy).toHaveBeenCalled();
        expect(document.querySelectorAll('.yp-settings-modal').length).toBe(1);
      } finally {
        document.removeEventListener('youtube-plus-settings-modal-closed', closedSpy);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
    });

    test('opening initializes and rebuilds the voting UI', () => {
      const voting = { init: jest.fn(), createUI: jest.fn() };
      window.YouTubePlus = /** @type {any} */ ({ Voting: voting });
      const container = document.createElement('div');
      container.id = 'yp-voting-container';
      document.body.appendChild(container);

      const openedSpy = jest.fn();
      document.addEventListener('youtube-plus-settings-modal-opened', openedSpy);
      try {
        window.YouTubePlusSettingsModal.open(enhancer);

        expect(openedSpy).toHaveBeenCalled();
        expect(voting.init).toHaveBeenCalled();
        expect(voting.createUI).toHaveBeenCalledWith(container);
      } finally {
        document.removeEventListener('youtube-plus-settings-modal-opened', openedSpy);
        delete window.YouTubePlus;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
    });

    test('the report module may populate the settings modal', () => {
      const report = { render: jest.fn() };
      window.YouTubePlusReport = /** @type {any} */ (report);
      try {
        const modal = openModal();

        expect(report.render).toHaveBeenCalledWith(modal);
      } finally {
        delete window.YouTubePlusReport;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
    });

    test('a report module that throws does not stop the modal from opening', () => {
      window.YouTubePlusReport = /** @type {any} */ ({
        render: () => {
          throw new Error('report render failed');
        },
      });
      try {
        const modal = openModal();

        expect(modal?.isConnected).toBe(true);
      } finally {
        delete window.YouTubePlusReport;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
    });
  });

  test('a dictionary loading after mount re-renders the modal without losing form state', () => {
    let translationsLoaded = false;
    window.YouTubePlusI18n = {
      // Before delivery completes the resolver honestly returns the raw key.
      t: key => (translationsLoaded ? `Translated: ${key}` : key),
      isReady: () => translationsLoaded,
    };
    window.YouTubeUtils.t = key => window.YouTubePlusI18n.t(key);

    const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);
    document.body.appendChild(modal);

    // While the dictionary is still loading, the labels render as raw keys.
    const rawLabel = Array.from(modal.querySelectorAll('.yp-settings-item-label')).find(
      el => el.textContent.trim() === 'adBlocker'
    );
    expect(rawLabel).toBeTruthy();

    // The user toggles a checkbox before the dictionary becomes ready.
    const stylesCheckbox = /** @type {HTMLInputElement} */ (
      modal.querySelector('#yp-setting-enableStyles')
    );
    expect(stylesCheckbox instanceof HTMLInputElement).toBe(true);
    stylesCheckbox.checked = false;

    expect(window.YouTubeUtils.registerListenerSafe).toHaveBeenCalledWith(
      window,
      'youtube-plus-i18n-ready',
      expect.any(Function)
    );

    let eventCaught = false;
    window.addEventListener('youtube-plus-i18n-ready', () => {
      eventCaught = true;
    });
    // The dictionary delivery completes: from now on the resolver returns
    // translated strings and the service reports itself ready.
    translationsLoaded = true;
    window.dispatchEvent(new CustomEvent('youtube-plus-i18n-ready', { bubbles: true }));
    expect(eventCaught).toBe(true);

    // The settled UI re-renders with translated labels...
    const translatedLabel = Array.from(modal.querySelectorAll('.yp-settings-item-label')).find(
      el => el.textContent.trim() === 'Translated: adBlocker'
    );
    expect(translatedLabel).toBeTruthy();
    expect(
      Array.from(modal.querySelectorAll('.yp-settings-item-label')).some(
        el => el.textContent.trim() === 'adBlocker'
      )
    ).toBe(false);
    // ...and the unsaved checkbox state survives the re-render.
    expect(
      /** @type {HTMLInputElement} */ (modal.querySelector('#yp-setting-enableStyles')).checked
    ).toBe(false);
  });

  describe('defensive storage and fallback branches', () => {
    test('submenu states and flags fall back safely when storage throws', () => {
      window.YouTubeUtils.storage.getItem.mockImplementation(() => {
        throw new Error('storage read failed');
      });
      window.YouTubeUtils.storage.setItem.mockImplementation(() => {
        throw new Error('storage write failed');
      });

      const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);
      document.body.appendChild(modal);

      expect(modal).not.toBeNull();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('setSafeHTML falls back to YouTubeSafeDOM when YouTubeUtils.setSafeHTML is absent', () => {
      const origSetSafe = window.YouTubeUtils.setSafeHTML;
      delete window.YouTubeUtils.setSafeHTML;
      const setHTMLSpy = jest.spyOn(window.YouTubeSafeDOM, 'setHTML');

      try {
        const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);
        expect(setHTMLSpy).toHaveBeenCalled();
        document.body.appendChild(modal);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      } finally {
        window.YouTubeUtils.setSafeHTML = origSetSafe;
      }
    });

    test('restores expanded submenu state when saved in storage', () => {
      window.YouTubeUtils.storage.getItem.mockImplementation(key =>
        key === 'ytp-plus-submenu-states' ? JSON.stringify({ music: true }) : ''
      );

      const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);
      document.body.appendChild(modal);

      const toggleBtn = modal.querySelector('.yp-submenu-toggle[data-submenu="music"]');
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true');

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    test('dismissal cleanup handles function disposers and survives throwing disposer', () => {
      const throwingDisposer = jest.fn(() => {
        throw new Error('disposer error');
      });
      const healthyDisposer = jest.fn();

      window.YouTubeUtils.registerListenerSafe
        .mockReturnValueOnce(throwingDisposer)
        .mockReturnValueOnce(healthyDisposer);

      const modal = window.YouTubePlusSettingsModal.create(enhancer, triggerButton);
      document.body.appendChild(modal);

      modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(throwingDisposer).toHaveBeenCalled();
      expect(healthyDisposer).toHaveBeenCalled();
    });

    test('saving settings cleanly closes modal session without orphaned listeners or duplicate closed events', () => {
      require('../src/modal-handlers.js');
      // The real Basic enhancer exposes this delegate; the mock must too, or the
      // click never reaches the Save branch.
      enhancer.handleModalClickActions = window.YouTubePlusModalHandlers.handleModalClickActions;

      const closedCount = jest.fn();
      document.addEventListener('youtube-plus-settings-modal-closed', closedCount);

      const initialKeydowns = window.YouTubePlusCleanupManager?.getListenerStats?.().active || 0;

      try {
        const modal1 = window.YouTubePlusSettingsModal.open(enhancer);
        const saveBtn = modal1.querySelector('#yp-save-settings');
        expect(saveBtn).not.toBeNull();

        saveBtn.click();

        expect(closedCount).toHaveBeenCalledTimes(1);

        const afterSaveKeydowns =
          window.YouTubePlusCleanupManager?.getListenerStats?.().active || 0;
        expect(afterSaveKeydowns).toBeLessThanOrEqual(initialKeydowns);

        const modal2 = window.YouTubePlusSettingsModal.open(enhancer);
        expect(closedCount).toHaveBeenCalledTimes(1);

        const closeBtn = modal2.querySelector('#yp-close-settings, .yp-settings-close');
        expect(closeBtn).not.toBeNull();
        closeBtn.click();

        expect(closedCount).toHaveBeenCalledTimes(2);
      } finally {
        document.removeEventListener('youtube-plus-settings-modal-closed', closedCount);
      }
    });
  });
});
