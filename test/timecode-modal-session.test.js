/**
 * The settings-modal UI handlers the timecode module registers
 * (attachTimecodeHandlers) belong to the modal session: the dialog owns them,
 * so closing it must release them and repeated open/close cycles must not grow
 * the listener registry.
 *
 * The handlers target elements inside the dialog (checkbox, dropdown, key
 * input), so `CleanupManager.disconnectSubtree` releases them at close. This
 * suite pins that contract against the real SettingsModal and the real timecode
 * module loaded on its full init path.
 * @jest-environment jsdom
 */

describe('timecode settings handlers live in the modal session', () => {
  const makeEnhancer = () => ({
    settings: {},
    getElement: /** @type {(sel: string, useCache?: boolean) => Element|null} */ sel =>
      document.querySelector(sel),
    insertStyles: () => {
      /* mock */
    },
    ensureNonCriticalStyles: () => {
      /* mock */
    },
    addDownloadButton: () => {
      /* mock */
    },
    addSpeedControlButton: () => {
      /* mock */
    },
    refreshDownloadButton: () => {
      /* mock */
    },
    updateActiveSectionLabel: () => {
      /* mock */
    },
    openSettingsSection: () => {
      /* mock */
    },
    handleThemeOptionsClick_: () => false,
    showNotification: () => {
      /* mock */
    },
    updatePageBasedOnSettings: () => {
      /* mock */
    },
    saveSettings: () => {
      /* mock */
    },
  });

  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = '<ytd-app></ytd-app>';
    localStorage.clear();
    sessionStorage.clear();
    delete window.YouTubePlusTimecode;
    delete window._timecodeModuleInitialized;

    require('../src/cleanup-manager.js');
    require('../src/utils.js');
    require('../src/settings-store.js');
    require('../src/migrations.js');
    require('../src/safe-dom.js');
    require('../src/i18n.js');
    require('../src/styles.js');
    require('../src/event-delegation.js');
    require('../src/mutation-coordinator.js');
    require('../src/feature-registry.js');
    require('../src/settings-helpers.js');
    require('../src/modal-handlers.js');
    require('../src/settings-modal.js');

    const utils = window.YouTubeUtils;
    utils.whenRelevant = ({ onEnter }) => {
      if (typeof onEnter === 'function') onEnter();
    };
    utils.getHostname = () => 'www.youtube.com';

    require('../src/timecode.js');
    window.YouTubePlusTimecode.init();
  });

  afterEach(() => {
    window.YouTubePlusSettingsModal?.close?.();
    document.body.innerHTML = '';
  });

  test('closing the dialog releases the timecode checkbox handler', () => {
    const cm = window.YouTubePlusCleanupManager;
    window.YouTubePlusSettingsModal.open(makeEnhancer());

    const checkbox = document.getElementById('timecode-enable-checkbox');
    expect(checkbox).toBeInstanceOf(HTMLInputElement);
    const attached = [...cm.listeners.values()].some(
      l => l.target === checkbox && l.ev === 'change'
    );
    expect(attached).toBe(true);

    window.YouTubePlusSettingsModal.close();

    const stillAttached = [...cm.listeners.values()].some(
      l => l.target === checkbox && l.ev === 'change'
    );
    expect(stillAttached).toBe(false);
  });

  test('three open/close cycles do not grow the listener registry', () => {
    const cm = window.YouTubePlusCleanupManager;
    const enhancer = makeEnhancer();
    const baseline = cm.getListenerStats().active;

    const counts = [];
    for (let i = 0; i < 3; i++) {
      window.YouTubePlusSettingsModal.open(enhancer);
      counts.push(cm.getListenerStats().active);
      window.YouTubePlusSettingsModal.close();
    }

    // Every cycle peaks at the same session-scoped count and returns to the
    // baseline, so nothing is left behind or accumulated.
    expect(new Set(counts).size).toBe(1);
    expect(cm.getListenerStats().active).toBe(baseline);
    expect(
      [...cm.listeners.values()].filter(
        l => l.target instanceof HTMLElement && !l.target.isConnected
      )
    ).toHaveLength(0);
  });
});
