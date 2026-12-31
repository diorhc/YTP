/**
 * Watch action column: the row ↔ column transition, the dock hint contract and
 * the layout-mode replay, exercised through the real DesignSystem, CleanupManager,
 * Utils and MutationCoordinator.
 * @jest-environment jsdom
 */
/** jsdom schedules the coordinator flush on an animation frame. */
const settle = async () => {
  await new Promise(resolve => setTimeout(resolve, 40));
  await new Promise(resolve => setTimeout(resolve, 40));
};

function loadChain() {
  require('../src/cleanup-manager.js');
  require('../src/utils.js');
  require('../src/settings-store.js');
  require('../src/migrations.js');
  require('../src/styles.js');
  require('../src/mutation-coordinator.js');
}

const COLUMN_DOM = `
  <ytd-watch-flexy is-two-columns_>
    <div id="owner">
      <ytd-video-owner-renderer>
        <a href="#channel"><yt-img-shadow id="avatar"></yt-img-shadow></a>
        <div id="upload-info">
          <ytd-channel-name id="channel-name">Test Channel</ytd-channel-name>
          <yt-formatted-string id="owner-sub-count" aria-label="1.5 million subscribers">1.5M subscribers</yt-formatted-string>
        </div>
      </ytd-video-owner-renderer>
      <div id="subscribe-button">
        <yt-button-shape><button aria-label="Subscribe">Subscribe</button></yt-button-shape>
        <div id="notification-preference-button" hidden><button aria-label="Notifications">Bell</button></div>
      </div>
      <div id="notification-preference-toggle-button" aria-hidden="true" hidden></div>
    </div>
    <div id="actions">
      <like-button-view-model><button aria-label="Like">Like</button></like-button-view-model>
      <dislike-button-view-model aria-label="Dislike"></dislike-button-view-model>
      <button id="share-button" aria-label="Share">Share</button>
      <button id="download-button" aria-label="Download">Download</button>
    </div>
    <div id="movie_player"></div>
  </ytd-watch-flexy>`;

/** jsdom has no layout: give the controls a position and a box. */
function place(/** @type {Element} */ el, x, y) {
  Object.defineProperty(el, 'offsetWidth', { configurable: true, get: () => 40 });
  Object.defineProperty(el, 'offsetHeight', { configurable: true, get: () => 40 });
  Object.defineProperty(el, 'offsetLeft', { configurable: true, get: () => x });
  Object.defineProperty(el, 'offsetTop', { configurable: true, get: () => y });
}

const targets = () => [
  document.querySelector('#owner ytd-video-owner-renderer > a'),
  document.querySelector('#owner #subscribe-button yt-button-shape'),
  document.querySelector('#notification-preference-toggle-button'),
  ...document.querySelectorAll('#actions button'),
];

function placeColumn(x, y) {
  for (const el of targets()) place(el, x, y);
}

describe('watch action column motion', () => {
  beforeEach(() => {
    jest.resetModules();
    window.history.replaceState({}, '', '/watch?v=abcdefghijk');
    document.head.innerHTML = '';
    document.body.innerHTML = COLUMN_DOM;
    document.documentElement.setAttribute('data-yp-variant', 'vision');
    document.documentElement.removeAttribute('data-yp-actions-column');
    globalThis.__YouTubePlusEmbeddedStyles__ = {
      'watch-actions': '.yp-watch-actions { color: red; }',
    };
    globalThis.__YouTubePlusKnownStyleIds__ = '|watch-actions|';
    placeColumn(0, 0);
  });

  afterEach(() => {
    window.YouTubePlusMutationCoordinator?.dispose?.();
    window.history.replaceState({}, '', '/');
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-yp-actions-column');
    document.documentElement.removeAttribute('data-yp-variant');
    delete globalThis.__YouTubePlusEmbeddedStyles__;
    delete globalThis.__YouTubePlusKnownStyleIds__;
    delete window.YouTubePlusSettingsStore;
    delete window.YouTubePlusCleanupManager;
    delete window.YouTubePlusMutationCoordinator;
    delete window.YouTubePlusUtils;
    delete window.YouTubePlusMotion;
    jest.restoreAllMocks();
  });

  test('the boot retry binds the mode watcher once the coordinator is up', async () => {
    loadChain();
    expect(window.YouTubePlusMutationCoordinator.getStats().rootSubscribers).toBe(0);
    await settle();
    const store = window.YouTubePlusSettingsStore;
    store.set('enableStyles', true);
    await settle();
    expect(window.YouTubePlusMutationCoordinator.getStats().rootSubscribers).toBe(1);

    // The hints are on the wrappers that can overflow, not on the clipped ones.
    expect(document.querySelector('#share-button').getAttribute('data-yp-tip')).toBe('Share');
    expect(document.querySelector('#subscribe-button').getAttribute('data-yp-tip')).toBe(
      'Subscribe'
    );
    expect(document.querySelector('#avatar').closest('a').getAttribute('aria-label')).toBe(
      'Test Channel · 1.5 million subscribers'
    );
    expect(document.querySelector('like-button-view-model').getAttribute('data-yp-tip')).toBe(
      'Like'
    );
    expect(document.querySelector('dislike-button-view-model').getAttribute('data-yp-tip')).toBe(
      'Dislike'
    );

    // Turning the feature off releases the watcher and the hints.
    store.set('enableStyles', false);
    expect(document.documentElement.hasAttribute('data-yp-actions-column')).toBe(false);
    expect(window.YouTubePlusMutationCoordinator.getStats().rootSubscribers).toBe(0);
    expect(document.querySelectorAll('[data-yp-tip]')).toHaveLength(0);

    store.set('enableStyles', true);
    expect(window.YouTubePlusMutationCoordinator.getStats().rootSubscribers).toBe(1);
  });

  test('the hints follow each control own label and the subscription state', async () => {
    loadChain();
    await settle();
    const store = window.YouTubePlusSettingsStore;
    store.set('enableStyles', true);
    await settle();

    const bell = document.querySelector('#notification-preference-button');
    const toggle = document.querySelector('#notification-preference-toggle-button');
    expect(bell.hasAttribute('data-yp-tip')).toBe(false);

    // Subscribed: the real bell replaces the subscribe circle, and the hint
    // moves with it. The label source is each control's own aria-label.
    document.querySelector('#subscribe-button button').setAttribute('aria-label', 'Unsubscribe');
    bell.removeAttribute('hidden');
    toggle.removeAttribute('hidden');
    window.YouTubePlusDesignSystem.applyActionsColumn();
    expect(document.querySelector('#subscribe-button').hasAttribute('data-yp-tip')).toBe(false);
    expect(bell.getAttribute('data-yp-tip')).toBe('Notifications');
    expect(bell.getAttribute('aria-label')).toBe('Notifications');
    expect(toggle.hasAttribute('data-yp-tip')).toBe(false);

    const likeHost = document.querySelector('like-button-view-model');
    likeHost.querySelector('button').setAttribute('aria-label', 'Remove like');
    window.YouTubePlusDesignSystem.applyActionsColumn();
    expect(likeHost.getAttribute('data-yp-tip')).toBe('Remove like');
  });

  test('a layout mode change replays the flip from the measured positions', async () => {
    window.YouTubePlusSettingsStore = {
      readGmValue: () => null,
      get: key => (key === 'enableStyles' ? true : undefined),
    };
    loadChain();
    await settle();

    /** @type {string[]} */
    const plays = [];
    let stopped = 0;
    Object.defineProperty(window, 'YouTubePlusMotion', {
      configurable: true,
      value: {
        live: () => true,
        play: (el, frames) => {
          plays.push(frames[0].translate);
          return { finished: Promise.resolve(), cancel: () => {} };
        },
        stop: () => {
          stopped += 1;
        },
      },
    });

    const flexy = document.querySelector('ytd-watch-flexy');
    // The column controls travel to the metadata row when the theater flag is set.
    placeColumn(0, 300);
    flexy.setAttribute('theater', '');
    await settle();
    expect(plays.length).toBeGreaterThanOrEqual(4);
    expect(plays[0]).toBe('0px -300px');
    expect(stopped).toBeGreaterThanOrEqual(4);

    // A second event with the same signature costs nothing.
    const before = plays.length;
    flexy.setAttribute('theater', '');
    await settle();
    expect(plays).toHaveLength(before);

    // A mode flip without movement stays quiet.
    flexy.setAttribute('fullscreen', '');
    await settle();
    expect(plays).toHaveLength(before);

    // Missing player and missing flexy both collapse the signature.
    document.getElementById('movie_player')?.remove();
    flexy.removeAttribute('fullscreen');
    await settle();
    expect(plays).toHaveLength(before);

    flexy.remove();
    document.dispatchEvent(
      new CustomEvent('yp-navigate', { detail: { phase: 'finish', route: 'watch' } })
    );
    window.dispatchEvent(
      new CustomEvent('yp-navigate', { detail: { phase: 'finish', route: 'watch' } })
    );
    await settle();
    expect(plays).toHaveLength(before);
  });

  test('the player mode is mirrored on html for the column gate, and cleared when off', async () => {
    loadChain();
    await settle();
    const store = window.YouTubePlusSettingsStore;
    store.set('enableStyles', true);
    await settle();
    const root = document.documentElement;
    const player = document.getElementById('movie_player');
    expect(root.hasAttribute('data-yp-column-player')).toBe(false);

    player.classList.add('ytp-player-minimized');
    await settle();
    expect(root.getAttribute('data-yp-column-player')).toBe('minimized');

    player.classList.remove('ytp-player-minimized');
    player.classList.add('ytp-fullscreen');
    await settle();
    expect(root.getAttribute('data-yp-column-player')).toBe('fullscreen');

    player.classList.remove('ytp-fullscreen');
    await settle();
    expect(root.hasAttribute('data-yp-column-player')).toBe(false);

    player.classList.add('ytp-player-minimized');
    await settle();
    store.set('enableStyles', false);
    expect(root.hasAttribute('data-yp-column-player')).toBe(false);
  });

  test('a non-Vision variant keeps the cached positions fresh', async () => {
    window.YouTubePlusSettingsStore = {
      readGmValue: () => null,
      get: key => (key === 'enableStyles' ? true : undefined),
    };
    loadChain();
    await settle();

    /** @type {string[]} */
    const plays = [];
    Object.defineProperty(window, 'YouTubePlusMotion', {
      configurable: true,
      value: {
        live: () => true,
        play: (el, frames) => {
          plays.push(frames[0].translate);
          return { finished: Promise.resolve(), cancel: () => {} };
        },
        stop: () => {},
      },
    });

    document.documentElement.setAttribute('data-yp-variant', 'classic');
    document.querySelector('ytd-watch-flexy').setAttribute('theater', '');
    placeColumn(0, 120);
    await settle();
    expect(plays).toHaveLength(0);
  });

  test('Join gets a hint of its own, and a joint video names its channels', async () => {
    document
      .querySelector('ytd-video-owner-renderer')
      .insertAdjacentHTML(
        'beforeend',
        '<div id="sponsor-button"><yt-button-shape><button aria-label="Join this channel">Join</button></yt-button-shape></div>'
      );
    document.querySelector('#upload-info').innerHTML =
      '<yt-attributed-string>First and Second</yt-attributed-string><ytd-channel-name id="channel-name"></ytd-channel-name>';
    loadChain();
    await settle();
    window.YouTubePlusSettingsStore.set('enableStyles', true);
    await settle();
    const tip = (/** @type {string} */ sel) =>
      document.querySelector(sel)?.getAttribute('data-yp-tip');
    expect(tip('#sponsor-button')).toBe('Join this channel');
    expect(tip('#owner ytd-video-owner-renderer > a')).toBe('First and Second');
  });

  test('off the watch page the hidden column is left alone', async () => {
    loadChain();
    await settle();
    window.YouTubePlusSettingsStore.set('enableStyles', true);
    await settle();
    const share = document.querySelector('#share-button');
    expect(share.getAttribute('data-yp-tip')).toBe('Share');

    window.history.replaceState({}, '', '/shorts/abcdefghijk');
    share.setAttribute('aria-label', 'Share it');
    await settle();
    expect(share.getAttribute('data-yp-tip')).toBe('Share');

    window.history.replaceState({}, '', '/watch?v=abcdefghijk');
    share.setAttribute('aria-label', 'Share now');
    await settle();
    expect(share.getAttribute('data-yp-tip')).toBe('Share now');
  });

  test('the actions pill height and the player height are published while the column is on', async () => {
    /** @type {{ cb: Function, observed: Element[], disconnected: boolean }[]} */
    const observers = [];
    const original = window.ResizeObserver;
    window.ResizeObserver = class {
      constructor(/** @type {Function} */ cb) {
        this.record = { cb, observed: [], disconnected: false };
        observers.push(this.record);
      }
      observe(/** @type {Element} */ el) {
        this.record.observed.push(el);
      }
      disconnect() {
        this.record.disconnected = true;
      }
    };
    try {
      document.body.innerHTML = `
        <ytd-watch-flexy is-two-columns_>
          <div id="primary-inner">
            <div id="player"></div>
            <div id="below"><ytd-watch-metadata>${COLUMN_DOM.replace(/<\/?ytd-watch-flexy[^>]*>/g, '')}</ytd-watch-metadata></div>
          </div>
        </ytd-watch-flexy>`;
      placeColumn(0, 0);
      const inner = document.querySelector('#primary-inner');
      let playerHeight = 480;
      const sized = (/** @type {Element} */ el, /** @type {() => number} */ h) =>
        Object.defineProperty(el, 'offsetHeight', { configurable: true, get: h });
      sized(document.querySelector('#player'), () => playerHeight);
      sized(document.querySelector('ytd-watch-metadata #actions'), () => 304);
      sized(document.querySelector('ytd-watch-metadata #owner'), () => 144);

      loadChain();
      await settle();
      const store = window.YouTubePlusSettingsStore;
      store.set('enableStyles', true);
      await settle();

      expect(inner.style.getPropertyValue('--yp-player-h')).toBe('480px');
      expect(inner.style.getPropertyValue('--yp-actions-h')).toBe('304px');
      expect(inner.style.getPropertyValue('--yp-owner-h')).toBe('144px');
      const live = observers.filter(o => !o.disconnected);
      expect(live).toHaveLength(1);
      expect(live[0].observed).toEqual([
        document.querySelector('#player'),
        document.querySelector('ytd-watch-metadata #owner'),
        document.querySelector('ytd-watch-metadata #actions'),
        document.querySelector('ytd-watch-metadata'),
      ]);
      // The block below the player is published on ytd-watch-flexy, where
      // YouTube sizes the player from it.
      const flexy = document.querySelector('ytd-watch-flexy');
      expect(flexy.style.getPropertyValue('--yp-below-h')).toMatch(/^\d+px$/);

      // The controls are read again for a change of their own, not for each one
      // the player or the comments make below the same page.
      const read = jest.spyOn(document, 'querySelectorAll');
      const readsAfter = async change => {
        read.mockClear();
        change();
        await settle();
        return read.mock.calls.filter(([selector]) => selector === '#actions button').length;
      };
      const player = document.querySelector('#player');
      const actions = document.querySelector('ytd-watch-metadata #actions');
      expect(await readsAfter(() => player.append(document.createElement('i')))).toBe(0);
      expect(await readsAfter(() => actions.append(document.createElement('i')))).toBe(1);
      read.mockRestore();

      // A resize is published on the next frame, through one observer only.
      const refit = jest.fn();
      window.addEventListener('resize', refit);
      playerHeight = 240;
      live[0].cb([]);
      live[0].cb([]);
      await settle();
      expect(inner.style.getPropertyValue('--yp-player-h')).toBe('240px');
      // The player's own height leaves its room alone; a new block below it
      // does not, and YouTube refits the video on a resize only.
      expect(refit).not.toHaveBeenCalled();
      sized(document.querySelector('ytd-watch-metadata'), () => 62);
      live[0].cb([]);
      await settle();
      expect(flexy.style.getPropertyValue('--yp-below-h')).toBe('62px');
      expect(refit).toHaveBeenCalledTimes(1);
      window.removeEventListener('resize', refit);
      store.set('enableStyles', true);
      expect(observers.filter(o => !o.disconnected)).toHaveLength(1);

      // YouTube replacing the player rebinds the observer to the new node.
      const fresh = document.createElement('div');
      fresh.id = 'player';
      sized(fresh, () => 300);
      document.querySelector('#player').replaceWith(fresh);
      store.set('enableStyles', true);
      expect(observers.filter(o => !o.disconnected)).toHaveLength(1);
      expect(observers.at(-1).observed[0]).toBe(fresh);
      expect(inner.style.getPropertyValue('--yp-player-h')).toBe('300px');

      // Turning the column off stops observing and clears the published sizes.
      store.set('enableStyles', false);
      expect(observers.every(o => o.disconnected)).toBe(true);
      expect(inner.style.getPropertyValue('--yp-player-h')).toBe('');
      expect(inner.style.getPropertyValue('--yp-actions-h')).toBe('');
      expect(inner.style.getPropertyValue('--yp-owner-h')).toBe('');
      expect(flexy.style.getPropertyValue('--yp-below-h')).toBe('');
    } finally {
      window.ResizeObserver = original;
    }
  });
});
