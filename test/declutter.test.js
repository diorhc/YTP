/**
 * @jest-environment jsdom
 *
 * The hide switches: where the settings window shows them (Basic, and the
 * Shorts redirect under Advanced > Enhanced), and the Shorts bundles against
 * DOM shaped like live YouTube (captured 2026-11-23: search grid shelf,
 * subscriptions rich shelf and slim-media items, mini/full guide entries,
 * channel tab shapes).
 */

const fs = require('node:fs');
const path = require('node:path');

const BUNDLES = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'styles', 'bundles.json'), 'utf8')
);
const t = (/** @type {string} */ k) => k;

function loadHelpers() {
  jest.resetModules();
  require('../src/utils.js');
  require('../src/settings-store.js');
  require('../src/migrations.js');
  require('../src/settings-helpers.js');
  return window.YouTubePlusSettingsHelpers;
}

/** @param {string} html */
function mount(html) {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

describe('Hide switches in the settings window', () => {
  beforeEach(() => {
    localStorage.clear();
    delete window.YouTubePlusSettingsHelpers;
    delete window.YouTubePlusSettingsStore;
  });

  const keysOf = (/** @type {Element | null} */ el) =>
    [...(el?.querySelectorAll('input[data-setting]') || [])].map(i =>
      i.getAttribute('data-setting')
    );

  test('Basic has one Hide group with its own switch; Shorts nest inside it', () => {
    const H = loadHelpers();
    expect(mount(H.createSettingsSidebar(t)).querySelectorAll('[data-section]')).toHaveLength(6);

    const root = mount(
      H.createBasicSettingsSection(
        { enableStyles: false, styles: { hideSideGuide: true, hideShortsGuide: true } },
        t
      )
    );
    const basic = root.querySelector('[data-section="basic"]');
    // Hide header: chevron plus the enableHide master, on by default.
    const toggle = basic.querySelector('.yp-submenu-toggle[data-submenu="hide"]');
    const master = toggle.closest('.yp-settings-item').querySelector('input[data-setting]');
    expect(master.getAttribute('data-setting')).toBe('enableHide');
    expect(master.checked).toBe(true);
    const submenu = /** @type {HTMLElement} */ (
      basic.querySelector('.hide-submenu[data-submenu="hide"]')
    );
    expect(submenu.style.display).toBe('block');

    // Direct rows, then the end-screen slot, then the Shorts group.
    const direct = [...submenu.querySelectorAll(':scope > .glass-card > .yp-settings-item input')];
    expect(direct.map(i => i.getAttribute('data-setting'))).toEqual([
      'styles.hideSideGuide',
      'styles.cleanSideGuide',
      'styles.hideVoiceSearch',
      'styles.hideTicketShelf',
      'styles.hideMerchShelf',
      'styles.hideShopButton',
      'styles.hideThanksButton',
      'styles.hidePlayerProducts',
      'styles.hideShorts',
    ]);
    expect(submenu.querySelectorAll('.endscreen-settings-slot')).toHaveLength(1);

    // Shorts group: off here, so its parts are collapsed and its chevron hidden.
    const shortsToggle = /** @type {HTMLElement} */ (
      submenu.querySelector('.yp-submenu-toggle[data-submenu="shorts"]')
    );
    expect(shortsToggle.hasAttribute('disabled')).toBe(true);
    const shorts = /** @type {HTMLElement} */ (submenu.querySelector('.shorts-submenu'));
    expect(shorts.style.display).toBe('none');
    expect(keysOf(shorts)).toEqual([
      'styles.hideShortsShelves',
      'styles.hideShortsInFeeds',
      'styles.hideShortsGuide',
      'styles.hideShortsChannelTab',
    ]);
    // Sidebar group: the same shape, closed while its switch is off.
    const guide = /** @type {HTMLElement} */ (submenu.querySelector('.guide-submenu'));
    expect(guide.style.display).toBe('none');
    expect(keysOf(guide)).toEqual([
      'styles.cleanGuideYou',
      'styles.cleanGuideChannels',
      'styles.cleanGuideTopics',
      'styles.cleanGuidePremium',
      'styles.cleanGuideMusic',
      'styles.cleanGuideKids',
      'styles.cleanGuideLabs',
      'styles.cleanGuidePlayables',
      'styles.cleanGuideMemberships',
      'styles.cleanGuideFooter',
    ]);
    // Not inside the Styles submenu: they apply with Styles off.
    const styleKeys = keysOf(root.querySelector('.style-submenu'));
    for (const key of keysOf(submenu)) expect(styleKeys).not.toContain(key);

    const box = (/** @type {string} */ k) =>
      /** @type {HTMLInputElement} */ (root.querySelector(`input[data-setting="${k}"]`));
    expect(box('styles.hideSideGuide').checked).toBe(true);
    expect(box('styles.hideShortsGuide').checked).toBe(true);
    expect(box('styles.hideShortsShelves').checked).toBe(false);
  });

  test('with Hide off its submenu starts collapsed and its chevron disabled', () => {
    const H = loadHelpers();
    const root = mount(
      H.createBasicSettingsSection({ enableHide: false, styles: { hideShorts: true } }, t)
    );
    const toggle = root.querySelector('.yp-submenu-toggle[data-submenu="hide"]');
    expect(toggle.hasAttribute('disabled')).toBe(true);
    expect(/** @type {HTMLElement} */ (root.querySelector('.hide-submenu')).style.display).toBe(
      'none'
    );
    expect(/** @type {HTMLElement} */ (root.querySelector('.shorts-submenu')).style.display).toBe(
      'block'
    );
  });

  test('the Shorts redirect sits in Advanced > Enhanced features', () => {
    const H = loadHelpers();
    const root = mount(H.createAdvancedSettingsSection({ shortsRedirect: true }, t));
    const enhanced = root.querySelector('.enhanced-submenu[data-submenu="enhanced"]');
    expect(keysOf(enhanced)).toContain('shortsRedirect');
    expect(
      /** @type {HTMLInputElement} */ (root.querySelector('input[data-setting="shortsRedirect"]'))
        .checked
    ).toBe(true);
    expect(root.querySelector('.endscreen-settings-slot')).toBeNull();
    expect(H.createBasicSettingsSection({ styles: {} }, t)).not.toContain(
      'data-setting="shortsRedirect"'
    );
  });
});

describe('Hide bundles hide what they name and nothing else', () => {
  /** @type {HTMLStyleElement | null} */
  let style = null;

  /** @param {string} id */
  const use = id => {
    style = document.createElement('style');
    style.textContent = BUNDLES[id];
    document.head.appendChild(style);
  };
  const hidden = (/** @type {string} */ sel) =>
    getComputedStyle(/** @type {Element} */ (document.querySelector(sel))).display === 'none';

  afterEach(() => {
    style?.remove();
    style = null;
    document.body.innerHTML = '';
  });

  test('shelves: search grid shelf and the subscriptions rich shelf section', () => {
    use('hide-shorts-shelves');
    document.body.innerHTML = `
      <ytd-search><div id="contents">
        <grid-shelf-view-model id="shorts-grid"><div class="ytGridShelfViewModelGridShelfItem">
          <ytm-shorts-lockup-view-model-v2><a href="/shorts/aaa111"></a></ytm-shorts-lockup-view-model-v2>
        </div></grid-shelf-view-model>
        <grid-shelf-view-model id="other-grid"><div><a href="/watch?v=x"></a></div></grid-shelf-view-model>
      </div></ytd-search>
      <ytd-rich-section-renderer id="shorts-section"><div id="content">
        <ytd-rich-shelf-renderer is-shorts></ytd-rich-shelf-renderer>
      </div></ytd-rich-section-renderer>
      <ytd-rich-section-renderer id="other-section"><div id="content">
        <ytd-rich-shelf-renderer></ytd-rich-shelf-renderer>
      </div></ytd-rich-section-renderer>`;
    expect(hidden('#shorts-grid')).toBe(true);
    expect(hidden('#shorts-section')).toBe(true);
    expect(hidden('#other-grid')).toBe(false);
    expect(hidden('#other-section')).toBe(false);
  });

  test('feeds: single Shorts cards go, a channel Shorts tab and regular videos stay', () => {
    use('hide-shorts-feeds');
    document.body.innerHTML = `
      <ytd-browse page-subtype="subscriptions">
        <ytd-rich-item-renderer id="feed-short" is-slim-media><div id="content">
          <ytm-shorts-lockup-view-model-v2><a href="/shorts/bbb222"></a></ytm-shorts-lockup-view-model-v2>
        </div></ytd-rich-item-renderer>
        <ytd-rich-item-renderer id="feed-video"><a href="/watch?v=y"></a></ytd-rich-item-renderer>
      </ytd-browse>
      <ytd-browse page-subtype="channels">
        <ytd-rich-item-renderer id="channel-short"><a href="/shorts/ccc333"></a></ytd-rich-item-renderer>
      </ytd-browse>
      <ytd-search><ytd-video-renderer id="search-short"><a href="/shorts/ddd444"></a></ytd-video-renderer></ytd-search>`;
    expect(hidden('#feed-short')).toBe(true);
    expect(hidden('#search-short')).toBe(true);
    expect(hidden('#feed-video')).toBe(false);
    expect(hidden('#channel-short')).toBe(false);
  });

  test('guide: the Shorts entries go, a subscribed channel named Shorts stays', () => {
    use('hide-shorts-guide');
    document.body.innerHTML = `
      <div id="sections">
        <ytd-guide-section-renderer>
          <ytd-guide-entry-renderer id="home"><a id="endpoint" title="Home" href="/"></a></ytd-guide-entry-renderer>
          <ytd-guide-entry-renderer id="shorts"><a id="endpoint" title="Shorts"></a></ytd-guide-entry-renderer>
        </ytd-guide-section-renderer>
        <ytd-guide-section-renderer>
          <ytd-guide-entry-renderer id="channel"><a id="endpoint" title="Shorts" href="/@shorts"></a></ytd-guide-entry-renderer>
        </ytd-guide-section-renderer>
      </div>
      <ytd-mini-guide-renderer><div id="items">
        <ytd-mini-guide-entry-renderer id="mini-shorts"><a id="endpoint" href="/shorts/"></a></ytd-mini-guide-entry-renderer>
        <ytd-mini-guide-entry-renderer id="mini-home"><a id="endpoint" href="/"></a></ytd-mini-guide-entry-renderer>
      </div></ytd-mini-guide-renderer>`;
    expect(hidden('#shorts')).toBe(true);
    expect(hidden('#mini-shorts')).toBe(true);
    expect(hidden('#home')).toBe(false);
    expect(hidden('#channel')).toBe(false);
    expect(hidden('#mini-home')).toBe(false);
  });

  // The two menus YouTube serves, captured 2027-01-02.
  const entry = (/** @type {string} */ id, /** @type {string} */ href) =>
    `<ytd-guide-entry-renderer id="${id}"><a id="endpoint" href="${href}"></a></ytd-guide-entry-renderer>`;
  const group = (
    /** @type {string} */ id,
    /** @type {string} */ href,
    /** @type {string} */ items
  ) =>
    `<ytd-guide-collapsible-section-entry-renderer id="${id}">
      <div id="header"><ytd-guide-entry-renderer id="header-entry"><a id="endpoint" href="${href}"></a></ytd-guide-entry-renderer></div>
      <div id="section-items">${items}</div>
    </ytd-guide-collapsible-section-entry-renderer>`;
  const PRODUCTS =
    entry('premium', '/premium') +
    entry('music', 'https://music.youtube.com/') +
    entry('kids', 'https://www.youtubekids.com/?source=youtube_web');
  const ONE_SECTION = `
    <ytd-guide-renderer><div id="sections"><ytd-guide-section-renderer id="menu"><div id="items">
      ${entry('home', '/')}
      ${group('you', '/feed/you', entry('history', '/feed/history'))}
      ${group('subs', '/feed/subscriptions', entry('channel', '/@someone'))}
      ${group(
        'more',
        '',
        PRODUCTS +
          entry('labs', '/labs') +
          entry('live', '/channel/UC4R8DWoMoI7CAwX8_LjQHig') +
          entry('gaming', '/gaming') +
          entry('playables', '/playables') +
          entry('memberships', '/channel_memberships')
      )}
    </div></ytd-guide-section-renderer></div><div id="footer"></div></ytd-guide-renderer>`;
  const ONE_SECTION_IDS =
    'menu home you history subs channel more premium music kids labs live gaming playables memberships footer'.split(
      ' '
    );
  const gone = (/** @type {string} */ id) => {
    const el = /** @type {Element} */ (document.getElementById(id));
    for (let box = /** @type {Element | null} */ (el); box; box = box.parentElement) {
      if (getComputedStyle(box).display === 'none') return true;
    }
    return false;
  };

  test.each([
    ['you', ['you', 'history']],
    ['channels', ['channel']],
    ['topics', ['live', 'gaming']],
    ['premium', ['premium']],
    ['music', ['music']],
    ['kids', ['kids']],
    ['labs', ['labs']],
    ['playables', ['playables']],
    ['memberships', ['memberships']],
    ['footer', ['footer']],
    ['products', []],
  ])('guide part "%s" hides only its own entries', (part, expected) => {
    use(`clean-guide-${part}`);
    document.body.innerHTML = ONE_SECTION;
    expect(ONE_SECTION_IDS.filter(gone)).toEqual(expected);
  });

  test('the guide split into sections: a part takes its section, the main one stays', () => {
    document.body.innerHTML = `
      <ytd-guide-renderer><div id="sections">
        <ytd-guide-section-renderer id="main">${entry('home', '/')}</ytd-guide-section-renderer>
        <ytd-guide-section-renderer id="subs">${entry('channel', '/@someone')}</ytd-guide-section-renderer>
        <ytd-guide-section-renderer id="explore">${entry('gaming', '/gaming')}</ytd-guide-section-renderer>
        <ytd-guide-section-renderer id="products">${PRODUCTS}</ytd-guide-section-renderer>
      </div></ytd-guide-renderer>`;
    for (const [part, id] of [
      ['channels', 'subs'],
      ['topics', 'explore'],
      ['products', 'products'],
    ]) {
      use(`clean-guide-${part}`);
      expect(['main', 'subs', 'explore', 'products'].filter(gone)).toEqual([id]);
      style?.remove();
    }
  });

  test('channel tab: only the Shorts tab on a channel page', () => {
    use('hide-shorts-channel-tab');
    document.body.innerHTML = `
      <ytd-browse page-subtype="channels">
        <yt-tab-shape id="videos" tab-title="Videos"></yt-tab-shape>
        <yt-tab-shape id="shorts" tab-title="Shorts"></yt-tab-shape>
        <yt-tab-shape id="shorts-ja" tab-title="ショート"></yt-tab-shape>
      </ytd-browse>`;
    expect(hidden('#shorts')).toBe(true);
    expect(hidden('#shorts-ja')).toBe(true);
    expect(hidden('#videos')).toBe(false);
  });

  test('ticket shelf: hides #ticket-shelf and ytd-ticket-shelf-renderer only', () => {
    use('hide-ticket-shelf');
    document.body.innerHTML = `
      <ytd-watch-flexy>
        <div id="ticket-shelf"></div>
        <ytd-ticket-shelf-renderer id="ticket-renderer"></ytd-ticket-shelf-renderer>
        <div id="below"><ytd-comments id="comments"></ytd-comments></div>
      </ytd-watch-flexy>`;
    expect(hidden('#ticket-shelf')).toBe(true);
    expect(hidden('#ticket-renderer')).toBe(true);
    expect(hidden('#comments')).toBe(false);
  });

  test('merch shelf: hides #merch-shelf and ytd-merch-shelf-renderer only', () => {
    use('hide-merch-shelf');
    document.body.innerHTML = `
      <ytd-watch-flexy>
        <div id="merch-shelf"></div>
        <ytd-merch-shelf-renderer id="merch-renderer"></ytd-merch-shelf-renderer>
        <div id="below"><ytd-comments id="comments"></ytd-comments></div>
      </ytd-watch-flexy>`;
    expect(hidden('#merch-shelf')).toBe(true);
    expect(hidden('#merch-renderer')).toBe(true);
    expect(hidden('#comments')).toBe(false);
  });

  // Icon starts captured on live YouTube 2026-12-23.
  const BAG = 'M16 6h4a2 2 0 012 2v10a4 4 0 01-4 4H6a4 4 0 01-4-4V8a2 2 0 012-2h4V4.344Z';
  const HEART = 'M16.25 2A6.7 6.7 0 0012 3.509 6.75 6.75 0 001 8.75c0 4.497 2.784 7.818 5.207 9.87';
  const THANKS = `${HEART}v.605a1 1 0 002 0v-.614Z`;
  const icon = (/** @type {string} */ d) => `<button><svg><path d="${d}"></path></svg></button>`;
  const actionsHtml = `
    <div id="actions"><div id="flexible-item-buttons">
      <yt-button-view-model id="shop">${icon(BAG)}</yt-button-view-model>
      <yt-button-view-model id="thanks">${icon(THANKS)}</yt-button-view-model>
      <yt-button-view-model id="heart">${icon(HEART)}</yt-button-view-model>
    </div></div>
    <ytd-menu-popup-renderer>
      <ytd-menu-service-item-renderer id="menu-shop">${icon(BAG)}</ytd-menu-service-item-renderer>
      <ytd-menu-service-item-renderer id="menu-thanks">${icon(THANKS)}</ytd-menu-service-item-renderer>
      <ytd-menu-service-item-renderer id="menu-heart">${icon(HEART)}</ytd-menu-service-item-renderer>
    </ytd-menu-popup-renderer>`;

  test.each([
    ['hide-shop-button', 'shop'],
    ['hide-thanks-button', 'thanks'],
  ])('%s: hides its button and its copy in the menu only', (bundle, gone) => {
    use(bundle);
    document.body.innerHTML = actionsHtml;
    for (const id of ['shop', 'thanks', 'heart']) {
      expect(hidden(`#${id}`)).toBe(id === gone);
      expect(hidden(`#menu-${id}`)).toBe(id === gone);
    }
  });

  test('player products: hides the product cards, not the player controls', () => {
    use('hide-player-products');
    document.body.innerHTML = `
      <div id="movie_player" class="html5-video-player">
        <div id="card" class="ytp-suggested-action"></div>
        <div id="featured" class="ytp-featured-product"></div>
        <div id="controls" class="ytp-chrome-bottom"></div>
      </div>`;
    expect(hidden('#card')).toBe(true);
    expect(hidden('#featured')).toBe(true);
    expect(hidden('#controls')).toBe(false);
  });
});
