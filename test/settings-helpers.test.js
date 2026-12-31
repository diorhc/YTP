/**
 * Tests for src/settings-helpers.js template HTML generation.
 *
 * The exported modal HTML helpers must escape all user-controlled
 * values so a malicious translation key, a custom downloader name,
 * or a user-editable URL cannot inject markup into the settings
 * modal.
 */

describe('YouTubePlusSettingsHelpers template HTML', () => {
  /** @type {any} */
  let H;

  beforeEach(() => {
    jest.resetModules();
    delete window.YouTubePlusSettingsHelpers;
    delete window.YouTubePlusSettingsStore;
    // Bundle order guarantee: utils.js (and its YouTubeUtils.escapeHTML
    // fallback) always loads before settings-helpers.js.
    require('../src/utils.js');
    require('../src/settings-helpers.js');
    H = window.YouTubePlusSettingsHelpers;
  });

  test('side-video columns switch follows its stored flag, not the remembered count', () => {
    const t = (/** @type {string} */ k) => k;
    const checked = (/** @type {Record<string, unknown>} */ styles) => {
      const root = document.createElement('div');
      root.innerHTML = H.createBasicSettingsSection({ enableStyles: true, styles }, t);
      const box = root.querySelector('input[data-setting="styles.sideVideosColumnsEnabled"]');
      return /** @type {HTMLInputElement} */ (box).checked;
    };
    // Switched off after use: the count 1 is remembered, the switch stays off.
    expect(checked({ sideVideosColumnsEnabled: false, sideVideosColumns: 1 })).toBe(false);
    expect(checked({ sideVideosColumnsEnabled: true, sideVideosColumns: 2 })).toBe(true);
    // Legacy settings without the flag: a count above 0 meant enabled.
    expect(checked({ sideVideosColumns: 2 })).toBe(true);
    expect(checked({ sideVideosColumns: 0 })).toBe(false);
  });

  test('theater enhancements list the panels to offer', () => {
    const t = (/** @type {string} */ k) => k;
    const render = (/** @type {boolean} */ on) => {
      const root = document.createElement('div');
      root.innerHTML = H.createBasicSettingsSection(
        {
          enableStyles: true,
          styles: { theaterEnhancements: on },
          theaterPanels: { info: true, comments: false },
        },
        t
      );
      return /** @type {HTMLElement} */ (root.querySelector('.theater-submenu'));
    };
    const boxes = /** @type {HTMLInputElement[]} */ ([...render(true).querySelectorAll('input')]);
    expect(boxes.map(b => [b.dataset.setting, b.checked])).toEqual([
      ['theaterPanels.info', true],
      ['theaterPanels.comments', false],
      ['theaterPanels.videos', true],
      ['theaterPanels.playlist', true],
      ['theaterPanels.panel', true],
      ['theaterPanels.chat', true],
    ]);
    expect(render(true).style.display).toBe('block');
    expect(render(false).style.display).toBe('none');
  });

  test('YTDL card offers the v3 app and the v2 web app, selected from the stored version', () => {
    const t = (/** @type {string} */ k) => k;
    const select = (/** @type {Record<string, unknown>} */ customization) => {
      const root = document.createElement('div');
      root.innerHTML = H.createBasicSettingsSection(
        {
          enableDownload: true,
          downloadSites: { ytdl: true },
          downloadSiteCustomization: customization,
        },
        t
      );
      return /** @type {HTMLSelectElement} */ (
        root.querySelector('select[data-setting="downloadSiteCustomization.ytdl.version"]')
      );
    };
    const fresh = select(undefined);
    expect([...fresh.options].map(o => [o.value, o.textContent])).toEqual([
      ['v3', 'ytdlVersionApp'],
      ['v2', 'ytdlVersionWeb'],
    ]);
    expect(fresh.value).toBe('v3');
    expect(select({ ytdl: { version: 'v2' } }).value).toBe('v2');
    expect(select({ ytdl: { version: 'bogus' } }).value).toBe('v3');
  });

  test('Loop has a submenu chevron that follows its switch', () => {
    const t = (/** @type {string} */ k) => k;
    const mount = (/** @type {boolean} */ enableLoop) => {
      const root = document.createElement('div');
      root.innerHTML = H.createAdvancedSettingsSection({ enableLoop }, t);
      const toggle = root.querySelector('.yp-submenu-toggle[data-submenu="loop"]');
      const row = toggle?.closest('.yp-settings-item');
      return { toggle, row };
    };
    const on = mount(true);
    expect(on.row.querySelector('input[data-setting="enableLoop"]')).not.toBeNull();
    expect(on.toggle.getAttribute('aria-expanded')).toBe('true');
    expect(on.toggle.hasAttribute('disabled')).toBe(false);
    const off = mount(false);
    expect(off.toggle.hasAttribute('disabled')).toBe(true);
    expect(off.toggle.style.display).toBe('none');
  });

  test('createSettingsItem escapes <img onerror=...> in label', () => {
    const dirty = '<img onerror=alert(1)>';
    const html = H.createSettingsItem(dirty, 'safe description', 'enableFoo', true);

    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(html).toContain('&gt;');

    const container = document.createElement('div');
    container.innerHTML = html;
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
  });

  test('createSettingsItem escapes description and setting attribute', () => {
    const html = H.createSettingsItem('Label', '"><script>alert(1)</script>', 'foo"bar', false);

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('"foo"bar"');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('foo&quot;bar');
  });

  test('createSettingsSelect escapes option label and value', () => {
    const html = H.createSettingsSelect('Label', 'Description', 'setting', 'b', [
      { value: 'a', label: 'A' },
      { value: 'b"', label: '<img onerror=alert(1)>' },
    ]);

    expect(html).not.toContain('<img onerror=alert(1)>');
    expect(html).toContain('&lt;img');
    expect(html).toContain('b&quot;');
  });

  test('createDownloadSiteOption escapes user-editable site name', () => {
    const html = H.createDownloadSiteOption(
      {
        key: 'externalDownloader"><script>',
        name: '<img onerror=alert(1)>',
        description: '"><svg onload=alert(1)>',
        checked: true,
        hasControls: false,
      },
      () => ''
    );

    expect(html).not.toContain('<img onerror=alert(1)>');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<svg onload=alert(1)>');
    expect(html).toContain('&lt;img');
    expect(html).toContain('&lt;script&gt;');
  });

  test('escaping is idempotent for safe inputs', () => {
    const html = H.createSettingsItem('Plain label', 'Plain desc', 'plainKey', true);
    expect(html).toContain('Plain label');
    expect(html).toContain('Plain desc');
    expect(html).toContain('data-setting="plainKey"');
  });

  describe('dictionary-driven aria labels', () => {
    const translatingT = (/** @type {string} */ key) => {
      const ru = {
        themeVariantMaterial: 'Материал',
        timecodeSubmenuToggle: 'Переключить подменю таймкодов',
      };
      return ru[key] || key;
    };

    test('theme cards Material aria-label comes from the dictionary', () => {
      const html = H.createBasicSettingsSection({}, translatingT);
      expect(html).toContain('aria-label="Материал"');
      expect(html).not.toContain('aria-label="Material"');
    });

    test('advanced section timecode toggle uses the dictionary', () => {
      const advancedHtml = H.createAdvancedSettingsSection({}, translatingT);
      expect(advancedHtml).not.toContain('aria-label="Toggle timecode submenu"');
      expect(advancedHtml).toContain('aria-label="Переключить подменю таймкодов"');
    });
  });

  describe('buildScreenshotSettingsHTML', () => {
    test('renders toggle button, checkbox and collapsible submenu with shortcut editor', () => {
      const html = H.buildScreenshotSettingsHTML(
        { enableScreenshot: true },
        (/** @type {string} */ k) => k
      );
      expect(html).toContain('data-submenu="screenshot"');
      expect(html).toContain('id="yp-setting-enableScreenshot"');
      expect(html).toContain('class="yp-settings-checkbox"');
      expect(html).toContain('checked');
      expect(html).toContain('screenshot-submenu');
      expect(html).toContain('screenshot-modifier-dropdown');
      expect(html).toContain('screenshot-key');
      expect(html).toContain('value="S"');
    });

    test('hides toggle and unchecks checkbox when enableScreenshot is false', () => {
      const html = H.buildScreenshotSettingsHTML(
        { enableScreenshot: false },
        (/** @type {string} */ k) => k
      );
      expect(html).toContain('screenshot-submenu-toggle-hidden');
      expect(html).toContain('disabled');
      expect(html).toContain('style="display:none;"');
      expect(html).not.toMatch(/id="yp-setting-enableScreenshot"[^>]*checked/);
    });

    test('createBasicSettingsSection includes the screenshot submenu item', () => {
      const html = H.createBasicSettingsSection(
        { enableScreenshot: true },
        (/** @type {string} */ k) => k
      );
      expect(html).toContain('data-submenu="screenshot"');
      expect(html).toContain('screenshot-submenu');
      expect(html).toContain('id="yp-setting-enableScreenshot"');
    });
  });
});
