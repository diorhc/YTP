/**
 * Theme bootstrap, StyleManager, design tokens, motion.
 *
 * StyleManager adopts one constructed `CSSStyleSheet` per bundle, after every
 * sheet the document owns, so on equal specificity ours wins. Where sheets
 * cannot be adopted it falls back to `<style>` elements at the end of <html>.
 * `add(id, '')` removes the bundle. Adding a bundle also registers
 * `<id>--<active variant>` when the dictionary has one.
 *
 * Static CSS comes from a shape-checked dictionary loaded from `main` and
 * cached in GM storage; CSS built from settings stays in its module.
 */
// @ts-check
/** Static stylesheet ids compiled by build.js. A remote payload may only
 * provide these ids; any other id is dropped. */
const KNOWN_IDS = String(
  /** @type {{ __YouTubePlusKnownStyleIds__?: unknown }} */ (globalThis)
    .__YouTubePlusKnownStyleIds__ || ''
);
/// ---------------------------------------------------------------------------
// Theme variant & preference bootstrap.
//
// YouTube uses a simple two-state model:
//   html[dark]        → dark theme
//   html (no attr)    → light theme (default)
//
// All CSS is written for light as the BASE. Dark overrides use html[dark].
//
// This IIFE handles:
//   1. Theme variant (Vision/Classic) and material style (Glass/Solid):
//      sets data-yp-variant and data-yp-style on <html>.
//   2. Theme preference (Device/Dark/Light):
//      - Device: don't touch anything, YouTube/OS decides.
//      - Dark:   PREF cookie f6=400 → YouTube renders dark natively.
//      - Light:  remove html[dark] if present + guard with observer so
//                YouTube's Polymer doesn't re-add it.
(function () {
  if (typeof document === 'undefined') return;
  const logS = window.YouTubePlusMakeLogS('DesignSystem');

  const html = typeof document !== 'undefined' ? document.documentElement : null;
  const THEME_FLAG = '__ytplusThemeSync';
  /** @type {Record<string, unknown>} */
  const win = /** @type {Record<string, unknown>} */ (typeof window !== 'undefined' ? window : {});
  if (win[THEME_FLAG]) return;
  win[THEME_FLAG] = true;

  // Theme Preference (early read from localStorage)
  // Read preference from localStorage directly (NOT from YouTubeUtils which
  // may not be loaded yet). This ensures force-light works on first paint.
  const PREF_KEY = 'ytp-theme-preference';

  /** @type {'dark' | 'light' | 'device'} */
  let themePreference = 'device';

  const readThemePreferenceEarly = () => {
    try {
      // Primary: direct localStorage key (set by applyThemePreference)
      const direct = window.YouTubePlusSettingsStore?.readRaw?.(PREF_KEY);
      if (direct === 'dark' || direct === 'light' || direct === 'device') {
        themePreference = direct;
        return;
      }
      // Fallback: read from SettingsStore or raw main settings object (supports migrated styles and legacy zenStyles)
      const storePref = window.YouTubePlusSettingsStore?.get?.('styles.themePreference');
      if (storePref === 'dark' || storePref === 'light' || storePref === 'device') {
        themePreference = storePref;
        return;
      }
      const raw = window.YouTubePlusSettingsStore?.readRaw?.('youtube_plus_settings');
      if (raw) {
        const parsed = JSON.parse(raw);
        const val = parsed?.styles?.themePreference ?? parsed?.zenStyles?.themePreference;
        if (val === 'dark' || val === 'light' || val === 'device') {
          themePreference = val;
          return;
        }
      }
    } catch (_err) {
      logS(_err);
    }
    themePreference = 'device';
  };

  // Theme Variant

  /**
   * @typedef {{ themePreference?: 'dark' | 'light' | 'device', themeVariant?: 'glass' | 'solid' | 'vision' | 'classic' | 'minimal', themeStyle?: 'glass' | 'solid' }} StylesSettings
   * @typedef {{ styles?: StylesSettings }} YoutubePlusSettings
   */

  /** @type {'vision' | 'classic'} */
  let themeVariant = 'vision';
  /** @type {'glass' | 'solid'} */
  let themeStyle = 'glass';

  // Last variant/style actually written to the DOM. A live switch may re-read
  // the stored value first, so comparing against `themeVariant` alone misses it;
  // the applied snapshot is the only reliable baseline.
  /** @type {'vision' | 'classic' | null} */
  let appliedVariant = null;
  /** @type {'glass' | 'solid' | null} */
  let appliedStyle = null;

  /**
   * Read a `styles` setting key from storage, validating against an
   * allowed-values list. Returns `fallback` on any parse failure, missing
   * key, or value outside the allowed set. Reads from SettingsStore first,
   * falling back to parsed storage (including legacy zenStyles).
   * @param {'themePreference'|'themeVariant'|'themeStyle'} key
   * @param {readonly string[]} allowed
   * @param {string} fallback
   * @returns {string}
   */
  const readStylesSetting = (key, allowed, fallback) => {
    const storeVal = window.YouTubePlusSettingsStore?.get?.(`styles.${key}`);
    if (typeof storeVal === 'string' && allowed.includes(storeVal)) return storeVal;

    const parsed = /** @type {YoutubePlusSettings | null} */ (
      window.YouTubeUtils?.storage?.get('youtube_plus_settings')
    );
    if (parsed && typeof parsed === 'object') {
      const value =
        parsed.styles?.[key] ??
        /** @type {{ styles?: Record<string, unknown>; zenStyles?: Record<string, unknown> }} */ (
          parsed
        ).zenStyles?.[key];
      if (typeof value === 'string' && allowed.includes(value)) return value;
    }
    return fallback;
  };

  const readThemeVariant = () => {
    const rawVariant = readStylesSetting(
      'themeVariant',
      ['solid', 'classic', 'glass', 'vision'],
      'vision'
    );
    themeVariant = rawVariant === 'classic' || rawVariant === 'solid' ? 'classic' : 'vision';

    const rawStyle = readStylesSetting(
      'themeStyle',
      ['glass', 'solid'],
      rawVariant === 'solid' ? 'solid' : 'glass'
    );
    themeStyle = rawStyle === 'solid' ? 'solid' : 'glass';
  };

  /**
   * @param {string} [explicitVariant]
   * @param {string} [explicitStyle]
   */
  const applyThemeVariant = (explicitVariant, explicitStyle) => {
    const prevVariant = appliedVariant;
    const prevStyle = appliedStyle;
    if (explicitVariant) {
      themeVariant =
        explicitVariant === 'classic' || explicitVariant === 'solid' ? 'classic' : 'vision';
    }
    if (explicitStyle) {
      themeStyle = explicitStyle === 'solid' ? 'solid' : 'glass';
    }
    const docEl = html || (typeof document !== 'undefined' ? document.documentElement : null);
    // A manager may run this module before the parser created <html>; stamp the
    // attributes once the root exists so the page still learns the variant.
    if (!docEl) {
      const stamp = () => {
        applyThemeVariant(themeVariant, themeStyle);
        // The column and the theme skipped the missing root as well.
        enforceTheme();
        /** @type {{ applyActionsColumn?: () => void } | undefined} */ (
          window.YouTubePlusDesignSystem
        )?.applyActionsColumn?.();
      };
      document.addEventListener('DOMContentLoaded', stamp, { once: true }); // lint:custom:ignore one-shot
      return;
    }
    docEl.setAttribute('data-yp-variant', themeVariant);
    docEl.setAttribute('data-yp-style', themeStyle);
    const isLiveSwitch =
      prevVariant !== null && (themeVariant !== prevVariant || themeStyle !== prevStyle);
    appliedVariant = themeVariant;
    appliedStyle = themeStyle;
    if (isLiveSwitch) announceVariantChange_();
  };

  /**
   * A variant/style switch is announced as an event so the surfaces that are
   * mounted per variant (Basic's player controls, the Zoom UI) remount
   * themselves; the design system does not reach into feature modules.
   */
  const announceVariantChange_ = () => {
    if (typeof document === 'undefined') return;
    document.dispatchEvent(
      new CustomEvent('yp-theme-variant-changed', {
        detail: { variant: themeVariant, style: themeStyle },
        bubbles: true,
      })
    );
    // The variants give the player a different width, and YouTube sizes the
    // video only on a window resize: tell it once the surfaces have remounted.
    setTimeout(() => window.dispatchEvent(new Event('resize')), 100);
  };

  // Force Theme: directly manipulate [dark] attribute

  /** Guard flag to prevent re-entrant observer calls */
  let applyingTheme = false;

  /**
   * Enforce the chosen theme preference by adding/removing [dark] on ALL
   * elements that have it. YouTube sets `dark` not only on `<html>` but
   * also on `<ytd-app>`, `<body>`, popup containers, and other components.
   * We must remove it from all of them for a consistent light theme.
   */
  const enforceTheme = () => {
    if (applyingTheme) return;
    applyingTheme = true;
    const docEl = html || (typeof document !== 'undefined' ? document.documentElement : null);
    if (themePreference === 'light') {
      // Remove [dark] from html and all elements in the document
      docEl?.removeAttribute('dark');
      document.querySelectorAll('[dark]').forEach(el => el.removeAttribute('dark'));
    } else if (themePreference === 'dark') {
      // Ensure dark is set on html and ytd-app
      if (docEl && !docEl.hasAttribute('dark')) {
        docEl.setAttribute('dark', '');
      }
      const app = document.querySelector('ytd-app');
      if (app && !app.hasAttribute('dark')) {
        app.setAttribute('dark', '');
      }
    }
    // 'device': do nothing, let YouTube/OS handle it
    applyingTheme = false;
  };

  /**
   * YouTube хранит тему в поле `f6` cookie PREF: это ШЕСТНАДЦАТЕРИЧНАЯ
   * битовая маска, а не одно значение темы. Бит 0x400 означает тёмную тему;
   * остальные биты хранят другие настройки пользователя (в том числе признак
   * того, что тема выбрана явно, а не взята от системы).
   *
   * Раньше при выборе Light мы удаляли `f6` целиком. Для YouTube отсутствие
   * `f6` означает «использовать тему устройства», поэтому меню Appearance
   * переключалось на «Use device theme», а выбор пользователя стирался.
   * Теперь мы меняем только бит темы и сохраняем все прочие биты.
   */
  const YT_PREF_DARK_BIT = 0x400;

  /**
   * Бит «явно выбрана СВЕТЛАЯ тема». Проверено на живом YouTube 05.09.2026:
   *   f6 = <база> | 0x400    -> html[dark], тёмная
   *   f6 = <база> | 0x80000  -> html без [dark], светлая ДАЖЕ при тёмной теме ОС
   *   f6 = <база> без обоих  -> тема берётся от системы (меню: "Use device theme")
   * Именно поэтому раньше Light не работал: код просто удалял f6, а отсутствие
   * обоих битов для YouTube означает "device", а не "light".
   */
  const YT_PREF_LIGHT_BIT = 0x80000;

  /**
   * Прочитать текущее значение f6 из cookie PREF.
   * @returns {number|null} число, либо null если поля нет / оно не парсится
   */
  const readPrefF6 = () => {
    try {
      const prefMatch = document.cookie.match(/(?:^|;\s*)PREF=([^;]*)/);
      if (!prefMatch) return null;
      const f6Match = decodeURIComponent(prefMatch[1]).match(/(?:^|&)f6=([^&]*)/);
      if (!f6Match) return null;
      const parsed = Number.parseInt(f6Match[1], 16);
      return Number.isNaN(parsed) ? null : parsed;
    } catch (_err) {
      logS(_err);
      return null;
    }
  };

  /**
   * Write the YouTube PREF cookie with the given f6 value.
   * @param {string|null} f6Value
   */
  const writePrefCookie = f6Value => {
    try {
      let pref = '';
      const match = document.cookie.match(/(?:^|;\s*)PREF=([^;]*)/);
      if (match) pref = match[1];
      pref = pref.replace(/(?:^|&)f6=[^&]*/, '');
      pref = pref.replace(/^&+|&+$/g, '');
      if (f6Value !== null) {
        pref = pref ? `${pref}&f6=${f6Value}` : `f6=${f6Value}`;
      }
      // biome-ignore lint/suspicious/noDocumentCookie: YouTube PREF cookie must be set directly for theme sync
      document.cookie = `PREF=${pref};path=/;domain=.youtube.com;max-age=2419200`;
    } catch (_err) {
      logS(_err);
    }
  };

  /**
   * Apply a new theme preference.
   * - Saves to localStorage for early access on next load.
   * - Writes PREF cookie for server-side hint.
   * - Directly enforces theme by adding/removing html[dark].
   * @param {'dark' | 'light' | 'device'} pref
   */
  const applyThemePreference = pref => {
    themePreference = pref;
    // Save to direct localStorage key for early access on next page load
    window.YouTubePlusSettingsStore?.writeRaw?.(PREF_KEY, pref);
    // Записать cookie PREF, меняя ТОЛЬКО два бита темы и сохраняя все прочие
    // флаги пользователя (часовой пояс и т.п. живут в том же поле).
    const base = (readPrefF6() ?? 0) & ~YT_PREF_DARK_BIT & ~YT_PREF_LIGHT_BIT;
    if (pref === 'dark') {
      writePrefCookie((base | YT_PREF_DARK_BIT).toString(16));
    } else if (pref === 'light') {
      writePrefCookie((base | YT_PREF_LIGHT_BIT).toString(16));
    } else {
      // device: оба бита сняты, YouTube берёт тему от системы.
      writePrefCookie(base ? base.toString(16) : null);
    }
    // Enforce immediately
    enforceTheme();
  };

  // Bootstrap

  readThemePreferenceEarly();
  readThemeVariant();
  applyThemeVariant();

  // Enforce theme on first paint (before YouTube's Polymer initializes).
  enforceTheme();

  // MutationObserver: guard against YouTube re-adding [dark] to ANY element
  // when we're in locked mode (force light or force dark).
  // Uses subtree:true to catch dark attribute on html, ytd-app, body,
  // popup containers, and all other YouTube components. Only YouTube re-adds
  // it, so on myactivity the guard is not installed.
  const htmlEl = typeof document !== 'undefined' ? document.documentElement : null;
  if (htmlEl && window.YouTubePlusHostPolicy?.hostClass?.() !== 'myactivity') {
    try {
      // lint:custom:ignore
      const rawThemeObserver = new MutationObserver(mutations => {
        if (themePreference === 'device') return;
        // Check if any mutation actually involves the 'dark' attribute
        for (const m of mutations) {
          if (m.type === 'attributes' && m.attributeName === 'dark') {
            enforceTheme();
            return;
          }
        }
      });
      const themeObserver =
        window.YouTubePlusCleanupManager?.registerObserver?.(rawThemeObserver) || rawThemeObserver;
      themeObserver.observe(htmlEl, {
        attributes: true,
        attributeFilter: ['dark'],
        subtree: true,
      });
    } catch (_err) {
      logS(_err);
    }
  }

  // Listen for settings changes
  try {
    if (typeof window !== 'undefined') {
      window.YouTubePlusCleanupManager?.registerListener?.(
        window,
        'youtube-plus-settings-updated',
        (/** @type {CustomEvent & { detail?: { changedKeys?: string[] } }} */ event) => {
          const changedKeys = event?.detail?.changedKeys;
          readThemeVariant();
          applyThemeVariant();
          readThemePreferenceEarly();
          const designSystem = /** @type {{ applyActionsColumn?: () => void } | undefined} */ (
            window.YouTubePlusDesignSystem
          );
          designSystem?.applyActionsColumn?.();
          // An explicit appearance change also refreshes the PREF cookie hint;
          // other changes only need the live [dark] guard re-applied.
          if (!Array.isArray(changedKeys) || changedKeys.includes('styles.themePreference')) {
            applyThemePreference(themePreference);
          } else {
            enforceTheme();
          }
        },
        undefined,
        true
      );
    }
  } catch (_err) {
    logS(_err);
  }

  /**
   * Register or drop the watch-action-column stylesheet and its root flag.
   * Kept as a public method so the settings listener and boot share one body.
   */

  // Expose for tests / other modules (sandbox scope only; the theme state
  // is not provisioned to page scripts).
  if (typeof window !== 'undefined') {
    window.YouTubePlusDesignSystem = {
      ...window.YouTubePlusDesignSystem,
      applyThemePreference,
      getThemePreference: () => themePreference,
      applyThemeVariant,
      getThemeVariant: () => themeVariant,
    };
  }
})();

(function () {
  const STYLE_HOST_ID = 'youtube-plus-styles';
  const BUNDLE_ATTR = 'data-yp-style-bundle';
  const VARIANTS = ['vision', 'classic'];
  const styles = new Map();
  const sheetFor = new Map();
  const nodes = /** @type {Map<string, HTMLStyleElement>} */ (new Map());
  let SheetCtor = /** @type {typeof CSSStyleSheet | null} */ (null);
  let adopted = /** @type {Document | null} */ (null);
  let host = /** @type {HTMLElement | null} */ (null);
  // Does this sandbox allow constructed sheets? Probe one, then drop it.
  const probe = (/** @type {unknown} */ Ctor, /** @type {unknown} */ doc) => {
    try {
      const sheet = new /** @type {typeof CSSStyleSheet} */ (Ctor)();
      const target = /** @type {Document} */ (doc);
      if (typeof sheet.replaceSync !== 'function' || !target.adoptedStyleSheets) return false;
      const before = Array.from(target.adoptedStyleSheets || []);
      target.adoptedStyleSheets = before.concat(sheet);
      if (!Array.from(target.adoptedStyleSheets || []).includes(sheet)) return false;
      target.adoptedStyleSheets = before;
      SheetCtor = /** @type {typeof CSSStyleSheet} */ (Ctor);
      adopted = target;
      return true;
    } catch (error) {
      window.YouTubeUtils?.logSuppressed?.(error, 'StyleManager');
      return false;
    }
  };
  /** @type {typeof globalThis & { unsafeWindow?: { CSSStyleSheet: typeof CSSStyleSheet, document: Document } }} */
  const sandbox = globalThis;
  const mode =
    probe(sandbox.CSSStyleSheet, document) ||
    probe(sandbox.unsafeWindow?.CSSStyleSheet, sandbox.unsafeWindow?.document)
      ? 'adopted'
      : 'element';
  window.YouTubePlusLogger?.createLogger?.('StyleManager')?.info?.(`style delivery: ${mode}`);
  /** Base bundle first, then its variant: registration order otherwise. */
  const orderedIds = () => {
    /** @type {string[]} */
    const ids = [];
    for (const id of styles.keys()) {
      if (id.includes('--')) continue;
      ids.push(id);
      for (const variant of VARIANTS)
        if (styles.has(`${id}--${variant}`)) ids.push(`${id}--${variant}`);
    }
    return ids;
  };
  // Ours go after every sheet the page owns; foreign sheets never move.
  const sync = (/** @type {CSSStyleSheet[]} */ drop = []) => {
    if (!adopted) return;
    const ours = orderedIds()
      .map(id => sheetFor.get(id))
      .filter(Boolean);
    const now = Array.from(adopted.adoptedStyleSheets || []);
    const next = now.filter(sheet => !(drop.includes(sheet) || ours.includes(sheet))).concat(ours);
    if (next.length !== now.length || next.some((sheet, i) => sheet !== now[i]))
      adopted.adoptedStyleSheets = next;
  };
  /** Element mode: keep the DOM order equal to the cascade order. */
  const orderNodes = () => {
    if (mode !== 'element' || !host) return;
    const ids = orderedIds();
    const current = Array.from(host.children, child => child.getAttribute(BUNDLE_ATTR));
    if (current.length === ids.length && current.every((id, i) => id === ids[i])) return;
    for (const id of ids) {
      const node = nodes.get(id);
      if (node && host.lastElementChild !== node) host.appendChild(node);
    }
  };
  const writeNode = (/** @type {string} */ id, /** @type {string} */ css) => {
    if (!host?.isConnected) {
      host = document.getElementById(STYLE_HOST_ID) || document.createElement('div');
      host.id = STYLE_HOST_ID;
      host.hidden = true;
      document.documentElement?.appendChild(host);
    }
    let node = nodes.get(id);
    if (!node || node.parentNode !== host) {
      node = document.createElement('style');
      node.setAttribute(BUNDLE_ATTR, id);
      nodes.set(id, node);
      host.appendChild(node);
    }
    if (node.textContent !== css) node.textContent = css;
    orderNodes();
  };
  const apply = (/** @type {string} */ id, /** @type {string} */ css) => {
    if (mode === 'element') return writeNode(id, css);
    try {
      const sheet = sheetFor.get(id) || new /** @type {typeof CSSStyleSheet} */ (SheetCtor)();
      sheet.replaceSync(css);
      if (sheetFor.get(id) === sheet) return;
      sheetFor.set(id, sheet);
      sync();
    } catch (error) {
      window.YouTubeUtils?.logSuppressed?.(error, 'StyleManager');
    }
  };
  /** @param {string} id @returns {CSSStyleSheet | undefined} */
  const dropOne = id => {
    const present = styles.delete(id);
    const sheet = sheetFor.get(id);
    sheetFor.delete(id);
    nodes.get(id)?.remove();
    nodes.delete(id);
    return present ? sheet : undefined;
  };
  const remove = (/** @type {string} */ id) => {
    if (typeof id !== 'string') return;
    /** @type {(CSSStyleSheet | undefined)[]} */
    const dropped = [dropOne(id)];
    // A variant bundle never outlives the base bundle that owns it.
    if (!id.includes('--'))
      for (const variant of VARIANTS) dropped.push(dropOne(`${id}--${variant}`));
    sync(/** @type {CSSStyleSheet[]} */ (dropped.filter(Boolean)));
    orderNodes();
  };
  /** @returns {string} */
  const activeVariant = () => window.YouTubePlusDesignSystem?.getThemeVariant?.() || 'vision';
  /** Register `<id>--<active variant>` when the dictionary carries one. */
  const addVariant = (/** @type {string} */ id) => {
    const variantId = `${id}--${activeVariant()}`;
    if (styles.has(variantId)) return;
    const css = window.YouTubePlusDesignSystem?.getStyle?.(variantId);
    if (!css) return;
    styles.set(variantId, css);
    apply(variantId, css);
  };
  const styleManager = {
    styles,
    mode,
    has: (/** @type {string} */ id) => styles.has(id),
    get: (/** @type {string} */ id) => (typeof id === 'string' ? styles.get(id) || '' : ''),
    size: () => styles.size,
    ids: () => Array.from(styles.keys()),
    add: (/** @type {string} */ id, /** @type {string} */ css) => {
      if (typeof id !== 'string' || !id || typeof css !== 'string') return;
      if (css === '') return styleManager.remove(id);
      if (styles.get(id) === css) return;
      styles.set(id, css);
      apply(id, css);
      if (!id.includes('--')) addVariant(id);
    },
    remove,
    clear: () => {
      const drop = Array.from(sheetFor.values());
      styles.clear();
      sheetFor.clear();
      nodes.forEach(node => node.remove());
      nodes.clear();
      sync(drop);
      host?.remove();
      host = null;
    },
  };
  const placeHost = () => {
    if (mode !== 'element') return;
    if (host) document.documentElement?.appendChild(host);
    for (const id of orderedIds()) writeNode(id, styles.get(id) || '');
  };
  // A variant switch swaps the variant bundle of every registered base bundle.
  // Session lifetime: owned by the module, released with the page.
  const swapVariants = () => {
    const variant = activeVariant();
    /** @type {CSSStyleSheet[]} */
    const dropped = [];
    for (const id of Array.from(styles.keys())) {
      if (id.includes('--')) continue;
      for (const other of VARIANTS) {
        if (other === variant) continue;
        const sheet = dropOne(`${id}--${other}`);
        if (sheet) dropped.push(sheet);
      }
      addVariant(id);
    }
    sync(dropped);
    orderNodes();
  };
  document.addEventListener('yp-theme-variant-changed', swapVariants); // lint:custom:ignore session listener
  // One-shot: the listener removes itself after firing, so it has no owner.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', placeHost, { once: true }); // lint:custom:ignore
  }
  window.YouTubePlusDesignSystem = {
    ...window.YouTubePlusDesignSystem,
    StyleManager: window.YouTubePlusDesignSystem?.StyleManager || styleManager,
  };
  styleManager.add(
    'yp-design-system',
    `
    /* ----------------------------------------------------------------
     * YouTube+ design tokens (docs/YOUTUBE_PLUS_DESIGN.md §3): semantic
     * roles only. Feature colours and variants resolve here, never in a
     * component stylesheet.
     * ---------------------------------------------------------------- */
    /* Keyboard focus on every YouTube+ control. */
    :is(.yp-settings-button,.yp-screenshot-button,.yp-pip-button,.yp-download-button,.yp-zoom-button,.yp-speed-button,.yp-stats-button,.yp-thumbnail-button,.yp-play-all-btn,.yp-resume-btn,.yp-music-fab,.top-button):focus-visible,
    :is(.yp-settings-modal,.yp-download-modal-overlay,.stats-modal-overlay,#timecode-panel,.yp-comments-modal,.yp-comments-sidepanel,.yp-download-manager,.vision-dock) :is(button,a,input,select,textarea,[role="button"],[role="tab"],[role="switch"],[tabindex]):focus-visible{
      outline:var(--yp-focus-ring);
      outline-offset:2px;
    }
    :root{
      /* Shape, space, type, layering and motion: theme independent. */
      --yp-r-xs:6px;--yp-r-sm:10px;--yp-r-md:14px;--yp-r-lg:20px;--yp-r-pill:999px;
      --yp-s-1:4px;--yp-s-2:8px;--yp-s-3:12px;
      --yp-s-4:16px;--yp-s-5:24px;--yp-s-6:32px;
      --yp-fs-xs:12px;--yp-fs-sm:13px;--yp-fs-md:14px;--yp-fs-lg:16px;--yp-fs-xl:20px;
      --yp-z-overlay:1000;--yp-z-flyout:20000;--yp-z-modal:100000;--yp-z-toast:100100;
      /* Off by design: only the Animations bundle turns these on. */
      --yp-dur-1:0s;--yp-dur-2:0s;--yp-dur-3:0s;--yp-dur-4:0s;
      --yp-ease:cubic-bezier(.2,0,0,1);
      --yp-ease-out:cubic-bezier(.23,1,.32,1);
      --yp-ease-in:cubic-bezier(.3,0,.8,.15);
      --yp-ease-spring:linear(0,.007,.029 2.2%,.118 4.6%,.27 7.4%,.48 10.6%,.693 14.3%,.86 18.4%,.973 23.2%,1.031 28.6%,1.05 34.6%,1.043 41.6%,1.022 50%,1.004 61%,.998 75%,1);
      --yp-focus-ring:2px solid var(--yp-accent);
      --yp-text-on-accent:#fff;
      /* Light theme. */
      --yp-accent:#c40029;--yp-accent-soft:rgba(196,0,41,.12);
      --yp-text-1:#0f0f0f;--yp-text-2:#5a5a5a;--yp-text-3:rgba(0,0,0,.45);
      --yp-fill-1:rgba(0,0,0,.05);--yp-fill-2:rgba(0,0,0,.08);--yp-fill-3:rgba(0,0,0,.12);
      --yp-line-1:rgba(0,0,0,.08);--yp-line-2:rgba(0,0,0,.16);
      --yp-success:#15803d;--yp-success-soft:rgba(21,128,61,.14);
      --yp-warning:#8a6100;--yp-warning-soft:rgba(245,180,0,.18);
      --yp-danger:#c62828;--yp-danger-soft:rgba(198,40,40,.12);
      --yp-info:#0b57d0;--yp-info-soft:rgba(11,87,208,.12);
      --yp-chart-1:#2563eb;--yp-chart-2:#16a34a;--yp-chart-3:#dc2626;--yp-chart-4:#9333ea;
      --yp-chart-5:#ca8a04;--yp-chart-6:#db2777;--yp-chart-7:#0284c7;
      --yp-scrim:rgba(0,0,0,.4);
      --yp-spotlight:radial-gradient(ellipse at center,rgba(0,0,0,.28),rgba(0,0,0,.5));
      --yp-shadow-1:0 1px 4px rgba(0,0,0,.08);
      --yp-shadow-2:0 8px 24px rgba(0,0,0,.12);
      --yp-shadow-3:0 16px 44px rgba(0,0,0,.16);
      --yp-mat-thin-bg:rgba(255,255,255,.6);--yp-mat-thin-line:rgba(0,0,0,.08);
      --yp-mat-thin-blur:blur(12px) saturate(160%);
      --yp-mat-bg:rgba(255,255,255,.7);--yp-mat-line:rgba(0,0,0,.1);
      --yp-mat-blur:blur(18px) saturate(180%);--yp-mat-shadow:var(--yp-shadow-2);
      --yp-mat-thick-bg:rgba(255,255,255,.8);--yp-mat-thick-line:rgba(0,0,0,.1);
      --yp-mat-thick-blur:blur(24px) saturate(200%);--yp-mat-thick-shadow:var(--yp-shadow-3);
    }
    /* YouTube Music has no light theme: its page takes the dark set in both, while
       the script's own windows, outside that page, follow the chosen theme. */
    html:not([dark]) ytmusic-app,
    html[dark]{
      --yp-accent:#e0002c;--yp-accent-soft:rgba(224,0,44,.14);
      --yp-text-1:#fff;--yp-text-2:#aaa;--yp-text-3:rgba(255,255,255,.5);
      --yp-fill-1:rgba(255,255,255,.08);--yp-fill-2:rgba(255,255,255,.12);--yp-fill-3:rgba(255,255,255,.16);
      --yp-line-1:rgba(255,255,255,.1);--yp-line-2:rgba(255,255,255,.2);
      --yp-success:#22c55e;--yp-success-soft:rgba(34,197,94,.15);
      --yp-warning:#f5b400;--yp-warning-soft:rgba(245,180,0,.18);
      --yp-danger:#ff6b6b;--yp-danger-soft:rgba(255,77,79,.15);
      --yp-info:#3ea6ff;--yp-info-soft:rgba(62,166,255,.15);
      --yp-chart-1:#3b82f6;--yp-chart-2:#22c55e;--yp-chart-3:#ef4444;--yp-chart-4:#a855f7;
      --yp-chart-5:#eab308;--yp-chart-6:#ec4899;--yp-chart-7:#0ea5e9;
      --yp-scrim:rgba(0,0,0,.6);
      --yp-spotlight:radial-gradient(ellipse at center,rgba(0,0,0,.42),rgba(0,0,0,.72));
      --yp-shadow-1:0 2px 8px rgba(0,0,0,.35);
      --yp-shadow-2:0 10px 30px rgba(0,0,0,.45);
      --yp-shadow-3:0 20px 56px rgba(0,0,0,.55);
      --yp-mat-thin-bg:rgba(28,28,28,.55);--yp-mat-thin-line:rgba(255,255,255,.12);
      --yp-mat-thin-blur:blur(12px) saturate(160%);
      --yp-mat-bg:rgba(28,28,28,.65);--yp-mat-line:rgba(255,255,255,.15);
      --yp-mat-blur:blur(18px) saturate(180%);--yp-mat-shadow:var(--yp-shadow-2);
      --yp-mat-thick-bg:rgba(22,22,22,.72);--yp-mat-thick-line:rgba(255,255,255,.15);
      --yp-mat-thick-blur:blur(24px) saturate(200%);--yp-mat-thick-shadow:var(--yp-shadow-3);
    }
    /* Vision has one glass: YouTube's menus and dialogs, the player's controls
       and the theater panels take the material of its own windows. */
    html:where([data-yp-variant="vision"]:not([dark])){
      --yp-mat-thin-bg:rgba(235,235,238,.62);--yp-mat-bg:rgba(235,235,238,.68);--yp-mat-thick-bg:rgba(235,235,238,.76);
      --yp-mat-thin-line:rgba(255,255,255,.8);--yp-mat-line:rgba(255,255,255,.95);--yp-mat-thick-line:rgba(255,255,255,.95);
      --yp-mat-thin-blur:blur(20px) saturate(1.3) brightness(1.5);
      --yp-mat-blur:blur(30px) saturate(1.3) brightness(1.5);
      --yp-mat-thick-blur:blur(30px) saturate(1.3) brightness(1.5);
    }
    html:not([dark]):where([data-yp-variant="vision"]) ytmusic-app,
    html[dark]:where([data-yp-variant="vision"]){
      --yp-mat-thin-bg:rgba(84,82,82,.36);--yp-mat-bg:rgba(84,82,82,.4);--yp-mat-thick-bg:rgba(84,82,82,.5);
      --yp-mat-thin-line:rgba(255,255,255,.2);--yp-mat-line:rgba(255,255,255,.28);--yp-mat-thick-line:rgba(255,255,255,.28);
      --yp-mat-thin-blur:blur(20px) saturate(1.5) brightness(.45);
      --yp-mat-blur:blur(30px) saturate(1.5) brightness(.45);
      --yp-mat-thick-blur:blur(30px) saturate(1.5) brightness(.45);
    }
    /* Solid: opaque fills, no blur; the shadow carries the depth. */
    html:not([dark])[data-yp-style="solid"] ytmusic-app,
    html[data-yp-style="solid"]{
      --yp-mat-thin-bg:#fff;--yp-mat-bg:#fff;--yp-mat-thick-bg:#fff;
      --yp-mat-thin-blur:none;--yp-mat-blur:none;--yp-mat-thick-blur:none;
    }
    html:not([dark])[data-yp-style="solid"] ytmusic-app,
    html[dark][data-yp-style="solid"]{
      --yp-mat-thin-bg:#212121;--yp-mat-bg:#212121;--yp-mat-thick-bg:#181818;
    }
    /* Classic windows share the corner, focus ring and solid background of its
       Settings window. Here, because their bundles load one by one. */
    html[data-yp-variant="classic"] :is(.yp-download-modal-overlay,.yp-download-manager,.stats-modal-overlay,.thumbnail-modal-overlay){
      --yp-focus-ring:2px solid var(--yp-text-1);
      --yp-r-lg:12px;--yp-r-md:12px;--yp-r-sm:8px;--yp-text-on-ink:#fff;
    }
    html[dark][data-yp-variant="classic"] :is(.yp-download-modal-overlay,.yp-download-manager,.stats-modal-overlay,.thumbnail-modal-overlay){
      --yp-text-on-ink:#0f0f0f;
    }
    html[dark][data-yp-variant="classic"][data-yp-style="solid"] :is(.yp-download-modal-overlay,.yp-download-manager,.stats-modal-overlay,.thumbnail-modal-overlay){
      --yp-mat-thick-bg:#282828;--yp-text-2:#c4c4c4;
    }
    .yp-mat-thin,.yp-mat,.yp-mat-thick{-webkit-font-smoothing:antialiased}
    .yp-mat-thin{
      background:var(--yp-mat-thin-bg);
      border:1px solid var(--yp-mat-thin-line);
      backdrop-filter:var(--yp-mat-thin-blur);
    }
    .yp-mat{
      background:var(--yp-mat-bg);
      border:1px solid var(--yp-mat-line);
      box-shadow:var(--yp-mat-shadow);
      backdrop-filter:var(--yp-mat-blur);
    }
    .yp-mat-thick{
      background:var(--yp-mat-thick-bg);
      border:1px solid var(--yp-mat-thick-line);
      box-shadow:var(--yp-mat-thick-shadow);
      backdrop-filter:var(--yp-mat-thick-blur);
    }
    .yp-modal-overlay{
      position:fixed;inset:0;
      background:var(--yp-scrim);
      display:flex;align-items:center;justify-content:center;
      z-index:var(--yp-z-modal);
      backdrop-filter:var(--yp-mat-thin-blur);
    }
    .yp-btn{
      padding:var(--yp-s-2) var(--yp-s-4);
      border-radius:var(--yp-r-lg);
      border:1px solid var(--yp-mat-line);
      font-size:var(--yp-fs-md);
      font-weight:500;
      cursor:pointer;
      color:var(--yp-text-1);
      background:var(--yp-fill-2);
      transition:transform var(--yp-dur-2) var(--yp-ease),background-color var(--yp-dur-2) var(--yp-ease),border-color var(--yp-dur-2) var(--yp-ease),color var(--yp-dur-2) var(--yp-ease),box-shadow var(--yp-dur-2) var(--yp-ease);
    }
    .yp-btn:hover{box-shadow:var(--yp-shadow-1);background:var(--yp-fill-3)}
    .yp-btn:active{transform:scale(.97);transition-duration:var(--yp-dur-1)}
    /* Enter and exit patterns. Hidden is the attribute, so the browser owns
     * the discrete display switch; at 0s every step is instant. */
    .yp-modal-overlay{
      transition:opacity var(--yp-dur-3) var(--yp-ease-in),display var(--yp-dur-3) allow-discrete;
    }
    .yp-modal-overlay[hidden]{display:none;opacity:0}
    @starting-style{.yp-modal-overlay:not([hidden]){opacity:0}}
    /* <dialog> surfaces: the browser owns the top layer, so only the enter and
     * exit motion is declared here. At 0s every step is instant. */
    dialog.yp-modal-dialog{
      opacity:0;transform:scale(.98);
      transition:opacity var(--yp-dur-3) var(--yp-ease-in),transform var(--yp-dur-3) var(--yp-ease-in),overlay var(--yp-dur-3) allow-discrete,display var(--yp-dur-3) allow-discrete;
    }
    dialog.yp-modal-dialog[open]{
      opacity:1;transform:none;
      transition:opacity var(--yp-dur-4) var(--yp-ease-spring),transform var(--yp-dur-4) var(--yp-ease-spring),overlay var(--yp-dur-4) allow-discrete,display var(--yp-dur-4) allow-discrete;
    }
    dialog.yp-modal-dialog::backdrop{
      opacity:0;
      transition:opacity var(--yp-dur-3) var(--yp-ease-in),overlay var(--yp-dur-3) allow-discrete,display var(--yp-dur-3) allow-discrete;
    }
    dialog.yp-modal-dialog[open]::backdrop{opacity:1;transition-duration:var(--yp-dur-4)}
    @starting-style{dialog.yp-modal-dialog[open]{opacity:0;transform:scale(.96)}dialog.yp-modal-dialog[open]::backdrop{opacity:0}}
    /* Tab / segment indicator: the child that carries the fill or underline.
       The owner isolates its stacking context so the pill sits above its own
       background but below the label. */
    .yp-tab-pill{position:absolute;inset:0;border-radius:inherit;z-index:-1;pointer-events:none}
    /* State, not motion: loading indicators keep turning while they are on
       screen. Everything decorative lives in the motion bundle. */
    @keyframes spin{to{transform:rotate(360deg)}}
    @keyframes dash{0%{stroke-dashoffset:80}50%{stroke-dashoffset:10}100%{stroke-dashoffset:80}}

  `
  );
})();

(function () {
  const logS = window.YouTubePlusMakeLogS('DesignSystem');
  // Static-CSS delivery
  // Stylesheets are data, not code: they are read from the mutable `main`
  // branch, shape-checked here, and cached in GM storage. The cache is read
  // synchronously so a returning visitor has every bundle before the first
  // module asks for it; a stale cache is refreshed in the background and every
  // already inserted bundle is updated in place.
  const URLS = [
    'https://raw.githubusercontent.com/diorhc/YTP/main/styles/bundles.json',
    'https://cdn.jsdelivr.net/gh/diorhc/YTP@main/styles/bundles.json',
  ];
  const CACHE_KEY = 'ytp_style_cache_v1';
  const TTL_MS = 24 * 60 * 60 * 1000;
  const UNSAFE_CSS = /@import|expression\s*\(|-moz-binding|behavior\s*:|<\/style|javascript:/i;

  /** @type {Record<string, string>} */
  let bundles = {};
  let ready = false;

  /** @param {string} css */
  function safeCss_(css) {
    if (typeof css !== 'string' || !css || css.length > 65536 || UNSAFE_CSS.test(css)) return false;
    for (const match of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) {
      if (!/^(data:|#)/.test(match[1].trim())) return false;
    }
    return true;
  }

  /** @param {unknown} raw @returns {Record<string, string> | null} */
  function clean(raw) {
    if (!raw || typeof raw !== 'object') return null;
    /** @type {Record<string, string>} */
    const out = {};
    for (const [id, css] of Object.entries(raw)) {
      if (KNOWN_IDS.includes(`|${id}|`) && safeCss_(/** @type {string} */ (css)))
        out[id] = /** @type {string} */ (css);
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  /** @returns {{ bundles: Record<string, string>; timestamp: number } | null} */
  function readCache() {
    const store = window.YouTubePlusSettingsStore;
    if (!store) return null;
    const entry = store.readGmValue(CACHE_KEY);
    if (!entry || typeof entry !== 'object') return null;
    const record = /** @type {{ timestamp?: unknown; bundles?: unknown }} */ (entry);
    const bundles = clean(record.bundles);
    if (!bundles || typeof record.timestamp !== 'number') return null;
    return { bundles, timestamp: record.timestamp };
  }

  const MARKER = /\/\*__ytp:([a-z0-9-]+)__\*\//g;

  /** @param {Record<string, string>} next */
  function settle(next) {
    bundles = next;
    ready = true;
    // Resolve every pending marker in a registered style, including custom
    // keys that composed several bundles into one string.
    const SM = window.YouTubePlusDesignSystem.StyleManager;
    for (const [id, css] of Array.from(SM.styles)) {
      const filled = css.replace(MARKER, (_, bundleId) => bundles[bundleId] || '');
      if (filled !== css) SM.add(id, filled);
    }
  }

  let refreshing = false;
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    if (typeof GM_xmlhttpRequest !== 'function') {
      settle(bundles);
      return;
    }
    for (const url of URLS) {
      try {
        const response = await new Promise((resolve, reject) => {
          GM_xmlhttpRequest({
            method: 'GET',
            url,
            timeout: 12000,
            headers: { Accept: 'application/json' },
            onload: resolve,
            onerror: reject,
            ontimeout: reject,
          });
        });
        if (response.status < 200 || response.status >= 300)
          throw new Error(`HTTP ${response.status}`);
        const next = clean(JSON.parse(response.responseText || '{}'));
        if (!next) throw new Error('unusable style payload');
        const store = window.YouTubePlusSettingsStore;
        if (store) store.writeGmValue(CACHE_KEY, { timestamp: Date.now(), bundles: next });
        settle(next);
        return;
      } catch (error) {
        logS(error);
      }
    }
    // Every source failed: keep what the cache gave.
    settle(bundles);
  }

  // A dev build embeds the working-copy stylesheets, so local CSS edits are
  // visible before they are pushed to `main` and no request is made.
  const embedded = clean(
    /** @type {{ __YouTubePlusEmbeddedStyles__?: unknown }} */ (globalThis)
      .__YouTubePlusEmbeddedStyles__
  );
  if (embedded) {
    settle(embedded);
  } else {
    const cached = readCache();
    if (cached) {
      settle(cached.bundles);
      if (Date.now() - cached.timestamp > TTL_MS) void refresh();
    } else {
      void refresh();
    }
  }

  /**
   * Look up a static stylesheet by id.
   * @param {string} id
   * @returns {string} CSS text; a resolvable marker while the dictionary is
   * still loading, or '' for an unknown id or after a failed load.
   */
  const getStyle = id =>
    typeof id !== 'string'
      ? ''
      : ready
        ? Object.hasOwn(bundles, id)
          ? bundles[id]
          : ''
        : KNOWN_IDS.includes(`|${id}|`)
          ? `/*__ytp:${id}__*/`
          : '';

  if (typeof window !== 'undefined') {
    window.YouTubePlusDesignSystem = {
      ...(window.YouTubePlusDesignSystem || {}),
      getStyle,
    };

    const designSystem =
      /** @type {{ applyActionsColumn?: () => void, StyleManager?: { add?: (id: string, css: string) => void } }} */ (
        window.YouTubePlusDesignSystem
      );

    // Watch action column (Vision). The layout stays in `watch-actions.css`; this
    // block owns the three things CSS cannot do: the row ↔ column transition
    // (one `motion.flip` around a synchronous state change), the dock-style
    // `data-yp-tip` hints, and replaying the same flip when YouTube switches a
    // layout mode (theater, fullscreen, single column, guide drawer).
    const COLUMN_ATTR = 'data-yp-actions-column';
    /** Controls that travel when the column appears or disappears. */
    const COLUMN_FLIP_TARGETS = [
      '#owner ytd-video-owner-renderer > a',
      '#owner #subscribe-button yt-button-shape',
      '#owner #sponsor-button yt-button-shape',
      '#owner #notification-preference-toggle-button',
      '#actions button',
    ].join(',');

    /** Page-space position that ignores an in-flight transform. */
    const pagePoint = (/** @type {HTMLElement} */ el) => {
      let x = 0;
      let y = 0;
      /** @type {HTMLElement | null} */
      let node = el;
      while (node) {
        x += node.offsetLeft;
        y += node.offsetTop;
        node = /** @type {HTMLElement | null} */ (node.offsetParent);
      }
      return { x, y };
    };

    const readColumnRects = () => {
      /** @type {Map<Element, { x: number, y: number }>} */
      const rects = new Map();
      for (const el of document.querySelectorAll(COLUMN_FLIP_TARGETS)) {
        if (!(el instanceof HTMLElement && (el.offsetWidth || el.offsetHeight))) continue;
        rects.set(el, pagePoint(el));
      }
      return rects;
    };

    /** Last measured layout positions of the column controls. */
    let columnRects = /** @type {Map<Element, { x: number, y: number }>} */ (new Map());
    let columnRectsWidth = 0;
    /** Mode signature of the last handled layout, so page noise costs no layout. */
    let columnModeKey = '';

    /** The column is part of the Vision look; Classic keeps YouTube's own row. */
    const columnEnabled = () =>
      document.documentElement?.getAttribute('data-yp-variant') === 'vision' &&
      window.YouTubePlusSettingsStore?.get?.('enableStyles') !== false;

    const syncColumnRects = () => {
      columnRects = readColumnRects();
      columnRectsWidth = window.innerWidth;
    };

    /**
     * Replay the flip from the last measured positions to the current ones.
     * The layout already changed when this runs, so the earlier positions come
     * from the cache and the controls are animated back from them.
     */
    const flipColumnFromCache = () => {
      const next = readColumnRects();
      const previous = columnRects;
      const sameWidth = columnRectsWidth === window.innerWidth;
      columnRects = next;
      columnRectsWidth = window.innerWidth;
      const motion = window.YouTubePlusMotion;
      if (!(sameWidth && previous.size && motion?.live())) return;
      for (const [el, to] of next) {
        const from = previous.get(el);
        if (!(from && el.isConnected)) continue;
        const dx = from.x - to.x;
        const dy = from.y - to.y;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
        motion.stop(el);
        motion.play(el, [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], {
          easing: 'toast',
          composite: 'add',
        });
      }
    };

    /** Layout flags of `ytd-watch-flexy` that switch the column off. */
    const flexyModeKey = () => {
      const flexy = document.querySelector('ytd-watch-flexy');
      if (!flexy) return '';
      let key = '';
      for (const name of ['theater', 'fullscreen', 'full-bleed-player', 'is-single-column']) {
        key += flexy.hasAttribute(name) ? '1' : '0';
      }
      return key;
    };

    /** Mini-player and fullscreen live as classes on the player element. */
    const playerModeKey = () => {
      const player = document.getElementById('movie_player');
      if (!player) return '';
      const minimized = player.classList.contains('ytp-player-minimized') ? '1' : '0';
      const fullscreen = player.classList.contains('ytp-fullscreen') ? '1' : '0';
      return `${minimized}${fullscreen}`;
    };

    const COLUMN_PLAYER_ATTR = 'data-yp-column-player';

    /**
     * Mirror the player mode for `watch-actions.css`. A `:has(#movie_player…)`
     * gate there would restyle the whole page on every DOM insertion.
     * @param {boolean} enabled
     */
    const syncColumnPlayerAttr = enabled => {
      const root = document.documentElement;
      if (!root) return;
      const player = enabled ? document.getElementById('movie_player') : null;
      let mode = '';
      if (player?.classList.contains('ytp-player-minimized')) mode = 'minimized';
      else if (player?.classList.contains('ytp-fullscreen')) mode = 'fullscreen';
      if (!mode) root.removeAttribute(COLUMN_PLAYER_ATTR);
      else if (root.getAttribute(COLUMN_PLAYER_ATTR) !== mode) {
        root.setAttribute(COLUMN_PLAYER_ATTR, mode);
      }
    };

    const columnModeSignature = () => {
      const root = document.documentElement;
      if (!root) return '';
      return [
        root.getAttribute('data-yp-variant') || '',
        root.hasAttribute(COLUMN_ATTR) ? '1' : '0',
        flexyModeKey(),
        playerModeKey(),
        document.querySelector('tp-yt-app-drawer#guide[opened]') ? 'g' : '',
      ].join('|');
    };

    /** Text content with collapsed whitespace. */
    const tipText = (/** @type {Element | null} */ el) =>
      (el?.textContent || '').replace(/\s+/g, ' ').trim();

    /** True when the control is rendered in the column right now. */
    const tipShown = (/** @type {Element | null} */ el) => {
      if (!el || el.closest('[hidden]')) return false;
      const style = getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden';
    };

    /** Own accessible label of a control, with shadow and tooltip fallbacks. */
    const tipLabel = (/** @type {Element | null} */ source) => {
      if (!source) return '';
      let label = (source.getAttribute('aria-label') || source.getAttribute('title') || '').trim();
      if (!label && source.shadowRoot) {
        const inner = source.shadowRoot.querySelector('[aria-label], [title]');
        label = (inner?.getAttribute('aria-label') || inner?.getAttribute('title') || '').trim();
      }
      if (!label) {
        const holder =
          source.closest(
            'ytd-download-button-renderer, ytd-menu-renderer, yt-button-view-model, button-renderer, yt-icon-button'
          ) || source;
        label = tipText(holder.querySelector('tp-yt-paper-tooltip, #tooltip'));
      }
      if (!label) label = tipText(source.querySelector('.ytSpecButtonShapeNextButtonTextContent'));
      return label || tipText(source);
    };

    /** Hosts that currently carry a column hint. */
    const columnTipHosts = new Set();

    const setColumnTip = (/** @type {Element} */ host, /** @type {string} */ label) => {
      if ((host.getAttribute('aria-label') || '').trim() !== label) {
        host.setAttribute('aria-label', label);
      }
      if (host.getAttribute('data-yp-tip') !== label) host.setAttribute('data-yp-tip', label);
    };

    /** Restore flexible action buttons YouTube moved into its overflow menu. */
    const resetFlexibleMenu = () => {
      for (const node of document.querySelectorAll('#actions ytd-menu-renderer')) {
        const host =
          /** @type {HTMLElement & { polymerController?: { resetFlexibleItems?: () => void } }} */ (
            node
          );
        host.polymerController?.resetFlexibleItems?.();
      }
    };

    /** Replace no-break spaces so the narrow column can wrap at the unit. */
    const normalizeNumberText = (/** @type {Element} */ el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        // YouTube's rolling number owns its digit nodes; rewriting them would
        // fight its odometer, and it never wraps, so it needs no fix-up.
        if (node.parentElement?.closest('yt-animated-rolling-number')) {
          node = walker.nextNode();
          continue;
        }
        const text = node.nodeValue || '';
        const next = text.replace(/[\u00A0\u202F]/g, ' ');
        if (next !== text) node.nodeValue = next;
        node = walker.nextNode();
      }
    };

    const normalizeColumnNumbers = () => {
      // The id repeats across the page (every comment has one), so start at
      // the watch metadata where it exists.
      const scope = document.querySelector('ytd-watch-metadata') || document;
      for (const el of scope.querySelectorAll(
        '#actions :is(like-button-view-model, dislike-button-view-model) .ytSpecButtonShapeNextButtonTextContent, #actions #yp-dislike-text'
      )) {
        normalizeNumberText(el);
      }
    };

    const addColumnTip = (
      /** @type {Map<Element, string>} */ next,
      /** @type {Element | null} */ host,
      /** @type {Element | null} */ source = null,
      /** @type {string} */ known = ''
    ) => {
      if (!(host && tipShown(host))) return;
      const label = known || tipLabel(source || host);
      if (label) next.set(host, label);
    };

    const columnHostButton = (/** @type {Element} */ host) =>
      host.querySelector('button, [role="button"]') ||
      host.shadowRoot?.querySelector('button, [role="button"]') ||
      host;

    const avatarTipLabel = (/** @type {Element} */ avatar) => {
      const name =
        tipText(document.querySelector('#owner #channel-name')) ||
        // A video of several channels names them in one linked line instead.
        tipText(document.querySelector('#owner #upload-info > yt-attributed-string')) ||
        avatar.getAttribute('aria-label') ||
        '';
      const subs = document.querySelector('#owner #owner-sub-count');
      const count = (subs?.getAttribute('aria-label') || tipText(subs)).trim();
      return [name, count].filter(Boolean).join(' · ');
    };

    /** Reads only: `syncColumnTips` writes once every host is known. */
    const collectColumnTipHosts = (/** @type {Map<Element, string>} */ next) => {
      const avatar = document.querySelector('#owner ytd-video-owner-renderer > a');
      if (avatar) addColumnTip(next, avatar, avatar, avatarTipLabel(avatar));

      const bell = document.querySelector('#owner #notification-preference-toggle-button');
      const subscribed = Boolean(bell && !bell.hasAttribute('hidden'));
      const notification = document.querySelector('#owner #notification-preference-button');
      if (subscribed && notification) {
        addColumnTip(next, notification, columnHostButton(notification));
      } else {
        const subscribe = document.querySelector('#owner #subscribe-button');
        addColumnTip(next, subscribe, subscribe?.querySelector('button') || null);
      }

      const join = document.querySelector('#owner #sponsor-button');
      const joinButton = join?.querySelector('button');
      if (joinButton) addColumnTip(next, join, joinButton);

      for (const host of document.querySelectorAll(
        '#actions :is(like-button-view-model, dislike-button-view-model)'
      )) {
        addColumnTip(next, host, columnHostButton(host));
      }

      for (const button of document.querySelectorAll('#actions button')) {
        if (button.closest('like-button-view-model, dislike-button-view-model')) continue;
        addColumnTip(next, button, button);
      }
    };

    /**
     * Icon-only controls get the same hint contract as the Vision dock: the
     * visible label moves to `aria-label` and is copied into `data-yp-tip`.
     * The like/dislike capsules and the subscribe shape clip their children,
     * so their hints live on the wrapper that can overflow.
     */
    const syncColumnTips = (/** @type {boolean} */ enabled) => {
      if (!enabled) {
        for (const host of document.querySelectorAll(
          '#owner [data-yp-tip], #actions [data-yp-tip]'
        )) {
          host.removeAttribute('data-yp-tip');
        }
        columnTipHosts.clear();
        return;
      }

      /** @type {Map<Element, string>} */
      const next = new Map();
      collectColumnTipHosts(next);
      for (const host of columnTipHosts) {
        if (!next.has(host)) host.removeAttribute('data-yp-tip');
      }
      columnTipHosts.clear();
      for (const [host, label] of next) {
        setColumnTip(host, label);
        columnTipHosts.add(host);
      }
    };

    /**
     * YouTube shares one tooltip popover between its buttons and opens it anew
     * for each. The column shows its own hint, so an opening over the column is
     * marked and `watch-actions.css` hides it; the next opening decides again.
     * @param {Event} event
     */
    const onNativeTooltipToggle = event => {
      if (/** @type {ToggleEvent} */ (event).newState !== 'open') return;
      const popover = event.target;
      if (!(popover instanceof Element && popover.parentElement?.localName === 'yt-tooltip')) {
        return;
      }
      const pill =
        document.querySelector('ytd-watch-metadata :is(#owner, #actions):hover') ||
        document
          .querySelector('ytd-watch-metadata :is(#owner, #actions) :focus-visible')
          ?.closest('#owner, #actions');
      const inColumn = Boolean(
        columnEnabled() && pill && getComputedStyle(pill).position === 'absolute'
      );
      popover.toggleAttribute('data-yp-column-tip', inColumn);
    };
    window.YouTubePlusCleanupManager?.registerListener?.(
      document,
      'beforetoggle',
      onNativeTooltipToggle,
      true,
      true
    );

    const COLUMN_CONTROLS = '#owner, #actions';

    /**
     * The watcher reports every change below the watch page, the player and the
     * comments included. The controls need a new look only for their own.
     * @param {MutationRecord[]} records
     */
    const touchesColumnControls = records => {
      const holds = (/** @type {Node} */ node) =>
        node instanceof Element &&
        (node.matches(`${COLUMN_CONTROLS}, #player`) ||
          Boolean(node.querySelector(`${COLUMN_CONTROLS}, #player`)));
      return records.some(
        ({ target, addedNodes, removedNodes }) =>
          (target instanceof Element &&
            (target.matches('ytd-watch-flexy, tp-yt-app-drawer#guide') ||
              Boolean(target.closest(COLUMN_CONTROLS)))) ||
          [...addedNodes, ...removedNodes].some(holds)
      );
    };

    const onColumnModeMutation = (/** @type {MutationRecord[]} */ records) => {
      // YouTube keeps the hidden watch page in the document after leaving it;
      // the navigation handler below syncs the column on the way back.
      if (window.YouTubeUtils?.isWatchPage?.() === false) return;
      syncColumnPlayerAttr(columnEnabled());
      const key = columnModeSignature();
      if (key === columnModeKey && !touchesColumnControls(records)) return;
      syncColumnTips(columnEnabled());
      normalizeColumnNumbers();
      syncColumnSizes(columnEnabled());
      if (key === columnModeKey) return;
      columnModeKey = key;
      if (document.documentElement?.getAttribute('data-yp-variant') !== 'vision') {
        syncColumnRects();
        return;
      }
      flipColumnFromCache();
      if (document.documentElement?.hasAttribute(COLUMN_ATTR)) resetFlexibleMenu();
    };

    // The actions pill sits on the player's bottom edge, and the page fits the
    // window (`watch-actions.css`). CSS cannot read these heights, so one
    // observer publishes the player, owner and pill heights on #primary-inner and the
    // height of the block below the player (title + info pill) on
    // ytd-watch-flexy, where YouTube sizes the player from it.
    /** @type {ResizeObserver | null} */
    let columnSizeObserver = null;
    /** @type {Element[]} */
    let columnSizeTargets = [];
    let columnSizeFrame = 0;

    const columnSizeElements = () => {
      const inner = document.querySelector('ytd-watch-flexy #primary-inner');
      const player = inner?.querySelector(':scope > #player');
      const actions = inner?.querySelector('ytd-watch-metadata #actions');
      const owner = inner?.querySelector('ytd-watch-metadata #owner');
      const meta = actions?.closest('ytd-watch-metadata');
      const flexy = inner?.closest('ytd-watch-flexy');
      return inner instanceof HTMLElement &&
        player instanceof HTMLElement &&
        actions instanceof HTMLElement &&
        owner instanceof HTMLElement &&
        meta instanceof HTMLElement &&
        flexy instanceof HTMLElement
        ? { inner, player, owner, actions, meta, flexy }
        : null;
    };

    const publishColumnSizes = () => {
      columnSizeFrame = 0;
      const els = columnSizeElements();
      if (!els) return;
      // Every height is read before the first write: one layout per call.
      /** @type {[HTMLElement, string, number][]} */
      const sizes = [
        [els.inner, '--yp-player-h', els.player.offsetHeight],
        [els.inner, '--yp-owner-h', els.owner.offsetHeight],
        [els.inner, '--yp-actions-h', els.actions.offsetHeight],
        [els.flexy, '--yp-below-h', els.meta.offsetHeight],
      ];
      let roomChanged = false;
      for (const [el, name, height] of sizes) {
        const value = `${height}px`;
        if (el.style.getPropertyValue(name) === value) continue;
        el.style.setProperty(name, value);
        roomChanged ||= el === els.flexy;
      }
      // The column takes its width from that room, but YouTube fits the video
      // into it only on a window resize; without one the video keeps the size
      // it had before, for example after leaving theater mode.
      if (roomChanged) window.dispatchEvent(new Event('resize'));
    };

    const stopColumnSizes = () => {
      if (columnSizeObserver) {
        const cm = window.YouTubePlusCleanupManager;
        // disconnectObserver is typed for MutationObserver but disconnects any observer.
        if (cm?.disconnectObserver) {
          cm.disconnectObserver(
            /** @type {MutationObserver} */ (/** @type {unknown} */ (columnSizeObserver))
          );
        } else {
          columnSizeObserver.disconnect();
        }
      }
      if (columnSizeFrame) {
        window.cancelAnimationFrame(columnSizeFrame);
        window.YouTubePlusCleanupManager?.unregisterAnimationFrame?.(columnSizeFrame);
      }
      columnSizeFrame = 0;
      columnSizeObserver = null;
      for (const el of columnSizeTargets) {
        if (el instanceof HTMLElement && el.id === 'primary-inner') {
          el.style.removeProperty('--yp-player-h');
          el.style.removeProperty('--yp-owner-h');
          el.style.removeProperty('--yp-actions-h');
        }
        if (el instanceof HTMLElement && el.localName === 'ytd-watch-flexy') {
          el.style.removeProperty('--yp-below-h');
        }
      }
      columnSizeTargets = [];
    };

    /** Observe the current player and pill; rebinds when YouTube replaces them. */
    const syncColumnSizes = (/** @type {boolean} */ enabled) => {
      const els = enabled && typeof ResizeObserver === 'function' ? columnSizeElements() : null;
      const next = els ? [els.inner, els.player, els.owner, els.actions, els.meta, els.flexy] : [];
      if (
        next.length === columnSizeTargets.length &&
        next.every((el, i) => el === columnSizeTargets[i])
      ) {
        // The observer reports every resize; publish here only a lost value.
        if (els && !els.flexy.style.getPropertyValue('--yp-below-h')) publishColumnSizes();
        return;
      }
      stopColumnSizes();
      if (!els) return;
      // Raw observer, registered with CleanupManager below (session scope: this
      // block disconnects it itself when the column or the watch tree goes away).
      // lint:custom:ignore
      const observer = new ResizeObserver(() => {
        if (columnSizeFrame) return;
        const cm = window.YouTubePlusCleanupManager;
        if (cm?.requestFrame)
          columnSizeFrame = cm.requestFrame(publishColumnSizes, { scope: 'session' });
        else publishColumnSizes();
      });
      window.YouTubePlusCleanupManager?.registerObserver?.(observer, els.inner, {
        scope: 'session',
      });
      observer.observe(els.player);
      observer.observe(els.owner);
      observer.observe(els.actions);
      observer.observe(els.meta);
      columnSizeObserver = observer;
      columnSizeTargets = next;
      publishColumnSizes();
    };

    const COLUMN_MODE_SUB = 'design::actionsColumnModes';
    let columnModeBound = false;

    /** The mode watcher lives only while the column is on a watch page. */
    const syncColumnModeWatcher = () => {
      const coordinator = window.YouTubePlusMutationCoordinator;
      if (!coordinator || typeof coordinator.subscribeRoot !== 'function') return;
      const wanted =
        columnEnabled() &&
        Boolean(document.querySelector('ytd-watch-flexy, #movie_player, #owner'));
      if (wanted === columnModeBound) return;
      columnModeBound = wanted;
      if (!wanted) {
        coordinator.unsubscribe?.(COLUMN_MODE_SUB);
        return;
      }
      coordinator.subscribeRoot(COLUMN_MODE_SUB, onColumnModeMutation, {
        selector: 'ytd-watch-flexy, tp-yt-app-drawer#guide, #movie_player, #owner, #actions',
        attributes: true,
        childList: true,
        attributeFilter: [
          'theater',
          'fullscreen',
          'full-bleed-player',
          'is-single-column',
          'opened',
          'class',
          'hidden',
          'is-hidden',
          'aria-label',
          'aria-pressed',
          'title',
        ],
      });
    };

    // SPA navigation replaces the watch tree: never animate across pages, and
    // re-arm the watcher only for the page that has the column controls.
    window.YouTubeUtils?.onNavigate?.(
      () => {
        syncColumnPlayerAttr(columnEnabled());
        columnModeKey = columnModeSignature();
        syncColumnRects();
        syncColumnModeWatcher();
        syncColumnTips(columnEnabled());
        normalizeColumnNumbers();
        syncColumnSizes(columnEnabled());
        if (columnEnabled()) resetFlexibleMenu();
      },
      { phase: 'finish', scope: 'session' }
    );

    designSystem.applyActionsColumn = () => {
      const root = document.documentElement;
      if (!root) return;
      const enabled = columnEnabled();
      const apply = () => {
        if (enabled) root.setAttribute(COLUMN_ATTR, '');
        else root.removeAttribute(COLUMN_ATTR);
        syncColumnPlayerAttr(enabled);
        designSystem.StyleManager?.add?.('watch-actions', enabled ? getStyle('watch-actions') : '');
      };
      if (root.hasAttribute(COLUMN_ATTR) !== enabled) {
        const motion = window.YouTubePlusMotion;
        const targets = [...document.querySelectorAll(COLUMN_FLIP_TARGETS)];
        if (targets.length && motion?.live()) motion.flip(targets, apply);
        else apply();
      } else {
        apply();
      }
      if (enabled) resetFlexibleMenu();
      syncColumnTips(enabled);
      normalizeColumnNumbers();
      syncColumnSizes(enabled);
      syncColumnModeWatcher();
      columnModeKey = columnModeSignature();
      syncColumnRects();
    };
    designSystem.applyActionsColumn();
    // `mutation-coordinator.js` loads after this module: retry once the whole
    // runtime is up so the mode watcher binds on the first page as well.
    if (!window.YouTubePlusMutationCoordinator) {
      window.YouTubePlusCleanupManager?.timeout?.(() => designSystem.applyActionsColumn?.(), 0, {
        scope: 'session',
      });
    }

    // Back-compat shim for settings-modal UI widget helpers.
    // Home: src/modal-handlers.js -> window.YouTubePlusModalHandlers.
    // Expose these as lazy getters on the final YouTubePlusDesignSystem object
    // so they are not evaluated or flattened into simple 'undefined' values
    // during the object spread / assignment above.
    const WIDGET_BRIDGE_KEYS = [
      'resolveModifierComboValue',
      'formatModifierComboLabel',
      'buildModifierComboOptionItems',
      'buildModifierComboDropdownItems',
      'initGlassDropdown',
    ];
    for (const key of WIDGET_BRIDGE_KEYS) {
      if (window.YouTubePlusDesignSystem[key] !== undefined) continue;
      Object.defineProperty(window.YouTubePlusDesignSystem, key, {
        configurable: true,
        enumerable: true,
        get() {
          const mh = window.YouTubePlusModalHandlers;
          const value = mh?.[key];
          return typeof value === 'function' ? value.bind(mh) : value;
        },
      });
    }

    if (window.YouTubePlusDesignSystem) {
      if (window.YouTubePlusDesignSystem.StyleManager) {
        Object.freeze(window.YouTubePlusDesignSystem.StyleManager);
      }
      Object.freeze(window.YouTubePlusDesignSystem);
    }
  }
})();

// Motion engine (docs/YOUTUBE_PLUS_DESIGN.md §3.4). It is part of the design
// system: the factory and its lazy global live here, so the bundle ships no
// separate animation module. scripts/tabview-source.js lifts the marked block
// into the page realm, where the injected tabview core reads the same
// `window.YouTubePlusMotion`.
//
// One factory, two realms: sandbox modules read `window.YouTubePlusMotion`;
// build.js inlines this same text into the injected tabview core. Springs are
// solved once into CSS `linear()` curves; one batched read per interaction; one
// delegated listener per list; nothing keeps a frame or a layer after it ends.
// @motion-core:start
/**
 * YouTube+ motion engine.
 * @param {Window & typeof globalThis} win
 */
function createMotion(win) {
  const doc = win.document;
  const root = doc.documentElement;
  const noop = () => {};
  const nativeGetAnimations = (() => {
    const fn = win.Document?.prototype?.getAnimations;
    if (typeof fn !== 'function') return null;
    return /\[native code\]/.test(Function.prototype.toString.call(fn)) ? fn : null;
  })();
  const animationsFor = (/** @type {Element | null | undefined} */ el) =>
    el && nativeGetAnimations
      ? /** @type {Animation[]} */ (nativeGetAnimations.call(el.ownerDocument || doc)).filter(
          animation => {
            const effect = /** @type {KeyframeEffect | null} */ (animation.effect);
            return Boolean(effect && effect.target === el);
          }
        )
      : [];
  /** @type {WeakMap<Element, Set<Animation>>} */
  const owned = new WeakMap();
  /** @type {WeakMap<Element, { count: number, added: boolean }>} */
  const highlightHosts = new WeakMap();
  // Remember an engine animation so `stop` never asks the page's polyfill.
  /** @type {(el: Element, animation: Animation, hold?: boolean) => void} */
  const remember = (el, animation, hold) => {
    let set = owned.get(el);
    if (!set) owned.set(el, (set = new Set()));
    set.add(animation);
    const forget = () => {
      const current = owned.get(el);
      current?.delete(animation);
      if (current && !current.size) owned.delete(el);
    };
    // A `forwards` fill keeps its frame after finish; only cancel releases it.
    animation.finished?.then(hold ? noop : forget, forget);
    if (!hold) animation.addEventListener?.('finish', forget);
    animation.addEventListener?.('cancel', forget);
  };
  const DONE = { finished: Promise.resolve(), cancel: noop };
  /** @type {Record<string, MotionSpringPair>} */
  const SPRINGS = {
    pill: [550, 42],
    snap: [500, 40],
    pop: [400, 30],
    soft: [500, 42],
    toast: [380, 30],
    knob: [520, 28],
    item: [480, 38],
  };
  const T = { exit: 150, enter: 300, height: 450, quick: 140, modalExit: 200 };
  const EASE = {
    exit: 'cubic-bezier(0,0,.58,1)',
    enter: 'cubic-bezier(.25,.1,.35,1)',
    height: 'cubic-bezier(.4,0,.1,1)',
    accel: 'cubic-bezier(.33,.17,.67,.5)',
    out: 'cubic-bezier(.22,1,.36,1)',
  };
  let tempo = 1;
  const solved = new Map();
  const spring = (/** @type {string} */ name) => {
    const cached = solved.get(name);
    if (cached) return cached;
    const [k, c] = SPRINGS[name] || SPRINGS.pill;
    const dt = 1 / 240;
    /** @type {number[]} */
    const pts = [];
    let x = 0;
    let v = 0;
    let t = 0;
    while (t < 3) {
      v += (-k * (x - 1) - c * v) * dt;
      x += v * dt;
      t += dt;
      pts.push(x);
      if (Math.abs(x - 1) < 5e-4 && Math.abs(v) < 5e-3) break;
    }
    const step = Math.max(1, Math.floor(pts.length / 48));
    const out = [0];
    for (let i = step; i < pts.length; i += step) out.push(+pts[i].toFixed(4));
    out.push(1);
    const result = { easing: `linear(${out.join(',')})`, duration: Math.round(t * 1000) };
    solved.set(name, result);
    return result;
  };
  const tokensCss = () =>
    `:root{${Object.keys(SPRINGS)
      .map(n => `--yp-spring-${n}:${spring(n).easing};--yp-spring-${n}-dur:${spring(n).duration}ms`)
      .join(';')}}`;
  const live = () => {
    const d = root ? win.getComputedStyle(root).getPropertyValue('--yp-dur-3').trim() : '';
    return d !== '' && d !== '0s' && d !== '0ms' && typeof root?.animate === 'function';
  };
  /** @type {(el: Element | null | undefined, frames: Keyframe[], o?: MotionPlayOptions) => MotionPlayback} */
  const play = (el, frames, o = {}) => {
    if (!(el && live())) return DONE;
    const sp = o.easing && SPRINGS[o.easing] ? spring(o.easing) : null;
    const animation = el.animate(frames, {
      duration: (o.duration ?? sp?.duration ?? T.enter) * tempo,
      delay: (o.delay || 0) * tempo,
      easing: sp ? sp.easing : o.easing || EASE.out,
      fill: o.hold ? 'forwards' : o.backwards ? 'backwards' : 'none',
      composite: o.composite || 'replace',
    });
    remember(el, animation, o.hold);
    return animation;
  };
  /** @type {(el: Element | null | undefined, o?: { css?: boolean }) => void} */
  const stop = (el, o = {}) => {
    if (!el) return;
    const set = owned.get(el);
    if (set) {
      owned.delete(el);
      for (const animation of set) animation.cancel();
    }
    // CSS animations live outside the registry; only opted-in callers drop them.
    for (const animation of o.css ? animationsFor(el) : []) {
      // A dialog's `::backdrop` reports the dialog as its target; its fade stays.
      const effect = /** @type {KeyframeEffect | null} */ (animation.effect);
      if (!(set?.has(animation) || effect?.pseudoElement)) animation.cancel();
    }
  };
  const MODAL_IN = 'perspective(500px) rotateX(-20deg) scale(.8)';
  const MODAL_OUT = 'perspective(500px) rotateX(-12deg) scale(.9)';
  /** @type {Record<string, { from: Keyframe, to: Keyframe, easing: string, duration?: number, out: Keyframe, outMs: number }>} */
  const P = {
    pop: {
      from: { opacity: 0, scale: 0.92, translate: '0 -6px', filter: 'blur(4px)' },
      to: { opacity: 1, scale: 1, translate: '0 0', filter: 'blur(0)' },
      easing: 'pop',
      out: { opacity: 0, scale: 0.96 },
      outMs: T.quick,
    },
    modal: {
      from: { opacity: 0, transform: MODAL_IN, filter: 'blur(4px)' },
      to: { opacity: 1, transform: 'perspective(500px) rotateX(0) scale(1)', filter: 'blur(0)' },
      easing: 'soft',
      outMs: T.modalExit,
      out: { opacity: 0, transform: MODAL_OUT, filter: 'blur(4px)' },
    },
    toast: {
      from: { opacity: 0, translate: '0 16px', scale: 0.95, filter: 'blur(4px)' },
      to: { opacity: 1, translate: '0 0', scale: 1, filter: 'blur(0)' },
      easing: 'toast',
      out: { opacity: 0, scale: 0.96, filter: 'blur(3px)' },
      outMs: 160,
    },
  };
  // Classic is the quiet variant: the same primitives, shorter, without tilt,
  // blur or overshoot. Surfaces move a few pixels and leave faster than they come.
  /** @type {typeof P} */
  const CLASSIC = {
    pop: {
      from: { opacity: 0, scale: 0.96, translate: '0 4px' },
      to: { opacity: 1, scale: 1, translate: '0 0' },
      easing: EASE.out,
      duration: 180,
      out: { opacity: 0, scale: 0.98 },
      outMs: 100,
    },
    modal: {
      from: { opacity: 0, transform: 'translateY(8px) scale(.97)' },
      to: { opacity: 1, transform: 'translateY(0) scale(1)' },
      easing: EASE.out,
      duration: 260,
      out: { opacity: 0, transform: 'scale(.98)' },
      outMs: 140,
    },
    toast: {
      from: { opacity: 0, translate: '0 12px', scale: 0.97 },
      to: { opacity: 1, translate: '0 0', scale: 1 },
      easing: EASE.out,
      duration: 280,
      out: { opacity: 0, scale: 0.98 },
      outMs: 140,
    },
  };
  const classic = () => root?.getAttribute('data-yp-variant') === 'classic';
  const preset = (/** @type {string} */ name) => (classic() ? CLASSIC : P)[name];
  // A panel swap: how long one panel leaves, the next one arrives, and the
  // wave of its rows.
  const pace = () =>
    classic()
      ? { exit: 80, enter: 200, height: 240, wave: { gap: 14, max: 8, base: 0 } }
      : { exit: T.exit, enter: T.enter, height: T.height, wave: {} };
  /** @type {Record<string, string | number>} */
  const NEUTRAL = { opacity: 1, scale: 1, translate: '0 0', filter: 'blur(0)', transform: 'none' };
  /** Exits still on screen. An `enter` takes its element out: the exit lost. @type {WeakMap<Element, object>} */
  const leavers = new WeakMap();
  const leaving = (/** @type {Element | null | undefined} */ el) => Boolean(el && leavers.has(el));
  /**
   * How small a Classic menu starts and ends, scaled about its button. The far
   * edge of a tall one travels no further than that of a short one.
   */
  const lean = (/** @type {HTMLElement} */ el) =>
    (1 - Math.min(0.05, 12 / el.offsetHeight)).toFixed(3);
  /** Surfaces that came out of a button, and that button. @type {WeakMap<Element, Element>} */
  const grown = new WeakMap();
  /**
   * The size at which a surface is its button, scaled about the button's centre,
   * so the surface comes out of it and goes back in. Null when either has no box.
   * @type {(el: HTMLElement, anchor: Element) => string | null}
   */
  const seed = (el, anchor) => {
    const a = anchor.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!(a.width && a.height && r.width && r.height)) return null;
    // `transform` applies inside `scale`: the origin counts from the untransformed box.
    const m = new win.DOMMatrixReadOnly(win.getComputedStyle(el).transform);
    const x = a.left + a.width / 2 - r.left + m.e;
    const y = a.top + a.height / 2 - r.top + m.f;
    el.style.transformOrigin = `${x}px ${y}px`;
    const part = (/** @type {number} */ from, /** @type {number} */ to) =>
      Math.min(0.7, from / to).toFixed(3);
    return `${part(a.width, r.width)} ${part(a.height, r.height)}`;
  };
  /** Where an unfinished run has the surface now, so a reversal does not jump. */
  const midway = (/** @type {Element} */ el) => {
    if (!owned.has(el)) return null;
    const { opacity, scale } = win.getComputedStyle(el);
    return { opacity: Number(opacity), scale: scale === 'none' ? '1' : scale };
  };
  // Scale and opacity only: a blur would move the whole run to the main thread.
  // Vision starts at the size of the button; Classic only leans towards it.
  /** @type {(el: HTMLElement, anchor: Element, p: typeof P.pop) => MotionPlayback | null} */
  const grow = (el, anchor, p) => {
    const now = midway(el);
    stop(el, { css: true });
    const scale = seed(el, anchor);
    if (!scale) return null;
    grown.set(el, anchor);
    const small = classic() ? lean(el) : scale;
    play(el, [{ opacity: now?.opacity ?? 0 }, { opacity: 1 }], { duration: p.duration ?? 110 });
    return play(el, [{ scale: now?.scale ?? small }, { scale: '1' }], p);
  };
  /** @type {(el: HTMLElement) => MotionPlayback | null} */
  const shrink = el => {
    const anchor = grown.get(el);
    if (!(anchor?.isConnected && live())) return null;
    const now = midway(el) || { opacity: 1, scale: '1' };
    stop(el);
    const scale = seed(el, anchor);
    if (!scale) return null;
    if (classic()) {
      return play(el, [now, { opacity: 0, scale: lean(el) }], {
        duration: CLASSIC.pop.outMs,
        easing: EASE.accel,
        hold: true,
      });
    }
    // On its way back it crosses the neighbouring buttons.
    el.style.pointerEvents = 'none';
    return play(el, [now, { opacity: now.opacity * 0.8, offset: 0.4 }, { opacity: 0, scale }], {
      duration: T.modalExit,
      easing: EASE.exit,
      hold: true,
    });
  };
  /** @type {YouTubePlusMotion['enter']} */
  const enter = (el, name, anchor) => {
    const p = preset(name);
    if (el) leavers.delete(el);
    if (el && grown.has(el)) {
      const { style } = /** @type {HTMLElement} */ (el);
      style.pointerEvents = '';
      style.transformOrigin = '';
      grown.delete(el);
    }
    if (el && anchor && live()) {
      const run = grow(/** @type {HTMLElement} */ (el), anchor, p);
      if (run) return run;
    }
    // Classic plays one movement: the surface's own CSS entrance would double it.
    stop(el, { css: classic() });
    return play(el, [p.from, p.to], { easing: p.easing, duration: p.duration });
  };
  /** @type {(el: Element, name: string, done?: () => void) => Promise<void>} */
  const exit = (el, name, done) => {
    const p = preset(name);
    const back = shrink(/** @type {HTMLElement} */ (el));
    if (!back) stop(el);
    if (!live()) {
      done?.();
      return Promise.resolve();
    }
    const from = Object.fromEntries(Object.keys(p.out).map(k => [k, NEUTRAL[k]]));
    const a =
      back || play(el, [from, p.out], { duration: p.outMs, easing: EASE.accel, hold: true });
    leavers.set(el, a);
    // Timer-capped: a late or never-settling `finished` (Firefox) must not
    // leave an invisible element, such as an open modal dialog, in place.
    return settled(a, back && !classic() ? T.modalExit : p.outMs).then(() => {
      // Reopened while leaving: `done` would hide the surface that is back.
      if (leavers.has(el)) done?.();
      if (leavers.get(el) === a) {
        leavers.delete(el);
        if (back) /** @type {HTMLElement} */ (el).style.pointerEvents = '';
      }
      a.cancel();
    });
  };
  /**
   * Close a dialog after its exit frame. A closed dialog is not rendered, so
   * an exit started from its `close` event is never seen. Pass the `cancel`
   * event to give Escape the same exit; without motion the browser closes it.
   * `surface` is the part of a full-screen dialog that came out of a button.
   * @type {YouTubePlusMotion['dismiss']}
   */
  const dismiss = (dialog, cancelEvent, surface) => {
    // A file input inside the dialog fires a bubbling `cancel` of its own.
    if (!dialog.open || (cancelEvent && cancelEvent.target !== dialog)) return;
    if (!live()) {
      if (!cancelEvent) dialog.close();
      return;
    }
    cancelEvent?.preventDefault();
    const moving = surface && grown.has(surface) ? surface : dialog;
    if (leaving(moving)) return;
    dialog.inert = true;
    void exit(moving, 'modal', () => {
      dialog.inert = false;
      if (dialog.open) dialog.close();
    });
  };
  /** @type {(box: Element, o: MotionHighlightOptions) => MotionHighlight} */
  const highlight = (box, { item, cls = '', hover = false, easing }) => {
    const host = highlightHosts.get(box) || { count: 0, added: false };
    if (host.count === 0) {
      // Every box says it has the marker: its items then paint no hover of
      // their own (base.css), which would lag behind the moving one.
      box.setAttribute('data-yp-hl', '');
      host.added = false;
      // Only a static box needs a containing block. A positioned box already
      // anchors `.yp-hl`, and adding the class would override its position
      // (the Vision dock is the visible case).
      const position = win.getComputedStyle(box).position;
      // Some DOM implementations leave `position` unresolved (''); treat that
      // as the initial value, which is static.
      if (!box.classList.contains('yp-hl-host') && (position === '' || position === 'static')) {
        box.classList.add('yp-hl-host');
        host.added = true;
      }
      highlightHosts.set(box, host);
    }
    host.count++;
    const hl = doc.createElement('span');
    hl.className = `yp-hl ${cls}`;
    hl.setAttribute('aria-hidden', 'true');
    box.prepend(hl);
    const ease = easing || (hover ? 'snap' : 'pill');
    /** @type {Element | null} */
    let current = null;
    let timer = 0;
    const fadeIn = [
      { opacity: 0, scale: 0.96 },
      { opacity: 1, scale: 1 },
    ];
    const rect = (/** @type {Element} */ el) => {
      const b = box.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return {
        x: r.left - b.left + box.scrollLeft,
        y: r.top - b.top + box.scrollTop,
        w: r.width,
        h: r.height,
      };
    };
    const frame = (/** @type {{ x: number, y: number, w: number, h: number }} */ r) => ({
      translate: `${r.x}px ${r.y}px`,
      width: `${r.w}px`,
      height: `${r.h}px`,
    });
    /**
     * `translate` and `scale` run on the compositor; width and height lay out
     * every frame. A close size is scaled into place, which leaves the corners
     * as they look; a far one still grows as a box.
     * @type {(from: ReturnType<typeof rect>, end: ReturnType<typeof rect>) => { frames: Keyframe[], origin: string }}
     */
    const travel = (from, end) => {
      const sx = from.w / end.w;
      const sy = from.h / end.h;
      const close = [sx, sy].every(ratio => ratio > 0.75 && ratio < 1.34);
      if (!close) return { frames: [frame(from), frame(end)], origin: '' };
      return {
        frames: [
          { translate: frame(from).translate, scale: `${sx} ${sy}` },
          { translate: frame(end).translate, scale: '1' },
        ],
        origin: '0 0',
      };
    };
    const to = (/** @type {Element | null} */ el) => {
      win.clearTimeout(timer);
      if (el === current) return;
      if (!el) {
        current = null;
        stop(hl);
        hl.style.opacity = '0';
        play(hl, [{ opacity: 1 }, { opacity: 0 }], { duration: 160 });
        return;
      }
      // One read batch, then writes.
      const end = rect(el);
      const from = current ? rect(hl) : null;
      current = el;
      stop(hl);
      Object.assign(hl.style, frame(end), { opacity: '1' });
      const run = from && travel(from, end);
      hl.style.transformOrigin = run?.origin ?? '';
      if (run) play(hl, run.frames, { easing: ease });
      else play(hl, fadeIn, { duration: 180 });
    };
    const over = (/** @type {Event} */ e) => {
      if (/** @type {PointerEvent} */ (e).pointerType !== 'mouse') return;
      const target = e.target instanceof Element ? e.target : null;
      const hit = target?.closest(item) || null;
      if (hit && box.contains(hit)) to(hit);
    };
    const leave = () => {
      timer = win.setTimeout(() => to(null), 200 * tempo);
    };
    if (hover) {
      box.addEventListener('pointerover', over);
      box.addEventListener('pointerleave', leave);
    }
    return {
      to,
      place: (/** @type {Element | null | undefined} */ el) => {
        current = el || null;
        if (el) Object.assign(hl.style, frame(rect(el)), { opacity: '1' });
        else hl.style.opacity = '0';
      },
      destroy() {
        win.clearTimeout(timer);
        box.removeEventListener('pointerover', over);
        box.removeEventListener('pointerleave', leave);
        hl.remove();
        if (host.count-- <= 1) {
          highlightHosts.delete(box);
          box.removeAttribute('data-yp-hl');
          if (host.added) box.classList.remove('yp-hl-host');
        }
      },
    };
  };
  /** @type {YouTubePlusMotion['slidePill']} */
  const slidePill = (from, to) => {
    if (!(from && to) || from === to || !live()) return;
    const a = from.getBoundingClientRect();
    // Its resting place, not where an interrupted flight has it now.
    stop(to);
    const b = to.getBoundingClientRect();
    // FLIP on the compositor: the pill starts over the tab being left and settles on its own.
    const origin = '0 0';
    const ratio = (/** @type {number} */ x, /** @type {number} */ y) => (y ? x / y : 1);
    play(
      to,
      [
        {
          transformOrigin: origin,
          translate: `${a.left - b.left}px ${a.top - b.top}px`,
          scale: `${ratio(a.width, b.width)} ${ratio(a.height, b.height)}`,
        },
        { transformOrigin: origin, translate: '0 0', scale: '1' },
      ],
      { easing: 'pill' }
    );
  };
  const wave = (/** @type {Iterable<Element>} */ list, { gap = 28, max = 12, base = 60 } = {}) => {
    const quiet = classic();
    let i = 0;
    for (const el of list) {
      if (i >= max) break;
      play(
        el,
        [
          quiet ? { opacity: 0 } : { opacity: 0, translate: '0 10px', scale: 0.98 },
          quiet ? { opacity: 1 } : { opacity: 1, translate: '0 0', scale: 1 },
        ],
        {
          easing: quiet ? EASE.out : 'item',
          duration: quiet ? 180 : undefined,
          delay: base + i * gap,
          backwards: true,
        }
      );
      i++;
    }
  };
  /**
   * Resolves once the animation settles, or after its planned length plus a
   * margin when the browser reports it late or never. Firefox reports a
   * finished frame tens of milliseconds after it ends, longer on a busy page.
   * Callers that wait on a frame before changing the DOM must not wait on it.
   * @param {{ finished?: Promise<unknown> }} animation
   * @param {number} ms planned duration before tempo
   * @param {number} [margin] extra wait after the planned end, in ms
   * @returns {Promise<void>}
   */
  const settled = (animation, ms, margin = 150) =>
    new Promise(resolve => {
      const timer = win.setTimeout(resolve, ms * tempo + margin);
      const done = () => {
        win.clearTimeout(timer);
        resolve();
      };
      Promise.resolve(animation?.finished).then(done, done);
    });
  /** The latest height run per box; only that one may lift the clip. @type {WeakMap<Element, MotionPlayback>} */
  const growing = new WeakMap();
  const height = (/** @type {Element} */ box, /** @type {() => void} */ mutate) => {
    const { style } = /** @type {HTMLElement} */ (box);
    const h0 = box.getBoundingClientRect().height;
    stop(box);
    mutate();
    if (!live()) return Promise.resolve();
    const h1 = box.getBoundingClientRect().height;
    if (Math.abs(h1 - h0) < 1) return Promise.resolve();
    style.overflow = 'clip';
    const duration = pace().height;
    const a = play(box, [{ height: `${h0}px` }, { height: `${h1}px` }], {
      duration,
      easing: EASE.height,
    });
    growing.set(box, a);
    return settled(a, duration).then(() => {
      if (growing.get(box) !== a) return;
      growing.delete(box);
      style.overflow = '';
    });
  };
  const swappers = new WeakMap();
  /** @type {(stage: Element, next: Element | null, o?: MotionSwapOptions) => Promise<void>} */
  const swap = async (stage, next, { axis = 'x', dir = 1, apply, box = stage, waves } = {}) => {
    const token = (swappers.get(stage) || 0) + 1;
    swappers.set(stage, token);
    const panels = [...stage.children];
    const show = apply || (() => panels.forEach(p => p.toggleAttribute('hidden', p !== next)));
    if (!live()) {
      show();
      return;
    }
    const off = (/** @type {number} */ d, /** @type {number} */ px) =>
      axis === 'x' ? `${d * px}px 0` : `0 ${d * px}px`;
    const tempoOf = pace();
    // A panel hidden with `content-visibility` keeps a box, but one without height.
    const cur = panels.find(p => p !== next && [...p.getClientRects()].some(r => r.height > 0));
    if (cur) {
      stop(cur);
      // The exit frame is decoration: a throw or a frame that never settles
      // must not keep the swap from happening.
      await new Promise(resolve =>
        resolve(
          play(
            cur,
            [
              { opacity: 1, translate: '0 0' },
              { opacity: 0, translate: off(-dir, 12) },
            ],
            // No held end frame: the frame runs a little past the swap point,
            // so the panel is nearly clear when it is hidden, and nothing is
            // left on it if a cancel does not take (Firefox userscript
            // sandboxes): a held opacity 0 blanked the panel on its next visit.
            { duration: tempoOf.exit + 60, easing: EASE.exit }
          )
        )
      ).then(a => settled(a, tempoOf.exit, 0), noop);
      if (swappers.get(stage) !== token) return;
      stop(cur);
    }
    void new Promise(resolve => resolve(height(box, show))).then(noop, show);
    if (!next) return;
    // Every animation on the incoming panel goes, registered or not.
    stop(next, { css: true });
    play(
      next,
      // Opacity and translate only: a panel-sized blur over glass layers is
      // what Firefox shows as a blurred, empty window while the frames drop.
      [
        { opacity: 0, translate: off(dir, 12) },
        { opacity: 1, translate: '0 0' },
      ],
      { duration: tempoOf.enter, easing: EASE.enter, backwards: true }
    );
    wave(waves || next.querySelectorAll('[data-yp-wave]'), tempoOf.wave);
  };
  const flip = (/** @type {Iterable<Element>} */ els, /** @type {() => void} */ mutate) => {
    const list = [...els];
    const first = new Map(list.map(el => [el, el.getBoundingClientRect()]));
    mutate();
    if (!live()) return;
    for (const el of list) {
      const a = first.get(el);
      if (!(el.isConnected && a)) continue;
      const b = el.getBoundingClientRect();
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      if (dx || dy)
        play(el, [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], {
          easing: 'toast',
          composite: 'add',
        });
    }
  };
  /** @type {(slot: Element, text: string, dir?: number) => void} */
  const roll = (slot, text, dir = 1) => {
    let old = slot.lastElementChild;
    if (!old && slot.textContent !== '') {
      // A slot created with plain text has no element to roll out: adopt the
      // text node into a span so the exit frame has something to move.
      const existing = slot.textContent || '';
      if (existing === text) return;
      const span = doc.createElement('span');
      span.textContent = existing;
      slot.replaceChildren(span);
      old = span;
    }
    if (old?.textContent === text) return;
    const neu = doc.createElement('span');
    neu.textContent = text;
    slot.append(neu);
    if (!old) return;
    if (!live()) return void old.remove();
    const o = { duration: 260, easing: EASE.out };
    const from = { translate: `0 ${-dir * 100}%`, opacity: 0, filter: 'blur(3px)' };
    const to = { translate: '0 0', opacity: 1, filter: 'blur(0)' };
    // The outgoing text keeps its place but no width, or the slot would grow.
    /** @type {HTMLElement} */ (old).style.position = 'absolute';
    play(neu, [from, to], o);
    play(old, [to, from], { ...o, hold: true }).finished.then(
      () => old.remove(),
      () => old.remove()
    );
  };
  /** @type {YouTubePlusMotion} */
  const motion = /** @type {YouTubePlusMotion} */ ({
    spring,
    tokensCss,
    live,
    play,
    stop,
    animations: animationsFor,
    enter,
    exit,
    leaving,
    dismiss,
    highlight,
    slidePill,
    wave,
    height,
    swap,
    flip,
    roll,
  });
  Object.defineProperty(motion, 'tempo', {
    get: () => tempo,
    set: (/** @type {number} */ v) => (tempo = v),
  });
  return motion;
}
/** Lazily built, so document-start boot touches no layout. */
if (typeof window !== 'undefined') {
  /** @type {YouTubePlusMotion | undefined} */
  let motion;
  Object.defineProperty(window, 'YouTubePlusMotion', {
    configurable: true,
    get: () => (motion ||= createMotion(window)),
  });
}
// @motion-core:end

// Tooltips. A control of the script names itself in `data-yp-tip`, never in
// `title`, so the browser's own tooltip never shows. The dock and the action
// column draw the hint with CSS, because both keep it at a fixed side; every
// other control shares the one element below. It is a manual popover: no window
// or list clips it, and it opens above a dialog.
(function () {
  const TIP_ATTR = 'data-yp-tip';
  const OWN_HINT = '.vision-top-center-dock, ytd-watch-metadata';
  /** The player's bottom bar has its hints above, like YouTube's own. */
  const OPENS_UPWARD = '.ytp-chrome-bottom';
  const GAP = 8;

  /** @type {HTMLElement | null} */
  let bubble = null;
  /** @type {HTMLElement | null} */
  let anchor = null;

  const createBubble = () => {
    const el = document.createElement('div');
    el.id = 'yp-tooltip';
    el.popover = 'manual';
    // The control already carries the same words in aria-label.
    el.setAttribute('aria-hidden', 'true');
    return el;
  };

  /**
   * The words are already on the control, and none of them are cut off.
   * @param {HTMLElement} el
   * @param {string} text
   */
  const saysItself = (el, text) => {
    const reads = (/** @type {Element} */ node) =>
      node instanceof HTMLElement && node.innerText?.trim() === text;
    if (!reads(el)) return false;
    // Decorations overflow a button on purpose; only the label itself counts.
    let label = el;
    for (let next; (next = Array.from(label.children).find(reads)); ) {
      label = /** @type {HTMLElement} */ (next);
    }
    return label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight;
  };

  const hide = () => {
    anchor = null;
    if (bubble?.matches(':popover-open')) bubble.hidePopover();
  };

  const place = (/** @type {HTMLElement} */ tip, /** @type {HTMLElement} */ target) => {
    const box = target.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = tip;
    const above = box.top - GAP - height;
    const below = box.bottom + GAP;
    const fitsBelow = below + height <= window.innerHeight;
    const top = above >= 0 && (!fitsBelow || target.closest(OPENS_UPWARD)) ? above : below;
    const left = box.left + (box.width - width) / 2;
    tip.style.top = `${top}px`;
    tip.style.left = `${Math.max(GAP, Math.min(left, window.innerWidth - width - GAP))}px`;
  };

  const show = () => {
    const text = anchor?.isConnected ? anchor.getAttribute(TIP_ATTR) : '';
    // An open menu stands where the hint would.
    if (!(anchor && text) || anchor.getAttribute('aria-expanded') === 'true') return;
    if (saysItself(anchor, text)) return;
    window.YouTubeUtils?.StyleManager?.add?.(
      'tooltip',
      window.YouTubePlusDesignSystem?.getStyle?.('tooltip') || ''
    );
    bubble ??= createBubble();
    const host = anchor.closest('dialog[open]') || document.fullscreenElement || document.body;
    if (bubble.parentElement !== host) host.append(bubble);
    bubble.textContent = text;
    bubble.showPopover();
    place(bubble, anchor);
  };

  const onPointerOver = (/** @type {Event} */ e) => {
    const target = e.target instanceof Element ? e.target.closest(`[${TIP_ATTR}]`) : null;
    if (target === anchor) return;
    hide();
    if (/** @type {PointerEvent} */ (e).pointerType === 'touch') return;
    if (!(target instanceof HTMLElement) || target.closest(OWN_HINT)) return;
    anchor = target;
    // A menu that opens on hover reports itself before the next frame.
    window.YouTubePlusCleanupManager?.requestFrame?.(show, { scope: 'session' });
  };

  const onPointerOut = (/** @type {Event} */ e) => {
    // The pointer left the window; inside it the next pointerover decides.
    if (!(/** @type {PointerEvent} */ (e).relatedTarget)) hide();
  };

  const cm = window.YouTubePlusCleanupManager;
  const passive = { capture: true, passive: true };
  cm?.registerListener?.(document, 'pointerover', onPointerOver, passive, true);
  cm?.registerListener?.(document, 'pointerout', onPointerOut, passive, true);
  for (const type of ['pointerdown', 'keydown', 'scroll']) {
    cm?.registerListener?.(document, type, hide, passive, true);
  }
})();

// Animations: one opt-in feature that adds the whole motion layer.
// Base stylesheets and the design system are static, so with the setting off
// the page contains no transition, no animation and no keyframes except the
// state motion (loading spinners, the tabview signal). With it on, the single
// `motion` bundle supplies every decorative movement: YouTube's feed,
// menus and chips, the YouTube+ windows and the player buttons.
// Public surface: window.YouTubePlusAnimations (test hooks only).
(function () {
  const U = window.YouTubeUtils;

  const SETTING_KEY = 'enableAnimations';
  const STYLE_ID = 'motion';
  const CARD_ANIMATION = 'yp-card-in';
  const CARD_SELECTOR = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-playlist-renderer',
    'ytd-channel-renderer',
    'ytd-reel-item-renderer',
    'ytm-shorts-lockup-view-model',
    ':is(ytd-item-section-renderer,yt-item-section-renderer) yt-lockup-view-model',
    'yt-horizontal-list-renderer yt-lockup-view-model',
  ].join(',');

  /** @type {YouTubePlusRoute[]} */
  const CARD_ROUTES = ['home', 'feed', 'search', 'channel', 'playlist', 'watch'];

  /**
   * Replay the card entrance when YouTube reuses the same elements (a chip
   * filter or one channel replaced by another). Running animations are
   * rewound; finished ones have left `getAnimations()`, so the animation name
   * is removed and re-applied in one synchronous batch. Hidden pages have no
   * client rects and are skipped.
   * @param {string} [route]
   */
  const replayCardEntrance = route => {
    const current = route || U?.getRoute?.();
    if (!(current && CARD_ROUTES.includes(/** @type {YouTubePlusRoute} */ (current)))) return;
    const cards = /** @type {HTMLElement[]} */ (
      Array.from(document.querySelectorAll(CARD_SELECTOR)).filter(
        card => card instanceof HTMLElement && card.getClientRects().length > 0
      )
    );
    if (cards.length === 0) return;
    let restart = false;
    for (const card of cards) {
      const animations = window.YouTubePlusMotion?.animations?.(card) || [];
      if (
        animations.some(
          animation => /** @type {CSSAnimation} */ (animation).animationName === CARD_ANIMATION
        )
      ) {
        for (const animation of animations) {
          if (/** @type {CSSAnimation} */ (animation).animationName === CARD_ANIMATION) {
            animation.currentTime = 0;
          }
        }
      } else {
        card.style.animationName = 'none';
        restart = true;
      }
    }
    if (!restart) return;
    // One style flush for the whole batch, then restore the stylesheet rule.
    void document.body.offsetWidth;
    for (const card of cards) card.style.removeProperty('animation-name');
  };

  /** Container → item selector for the hover highlight on YouTube's own UI. */
  const HOVER_RECIPES = [
    [
      'tp-yt-iron-dropdown ytd-menu-popup-renderer',
      'ytd-menu-service-item-renderer,tp-yt-paper-item',
    ],
    [
      'tp-yt-iron-dropdown ytd-multi-page-menu-renderer',
      'ytd-compact-link-renderer,tp-yt-paper-item',
    ],
    [
      'ytd-guide-renderer',
      'ytd-guide-entry-renderer,ytd-mini-guide-entry-renderer,tp-yt-paper-item',
    ],
    ['.ytp-settings-menu', '.ytp-menuitem'],
    [
      'ytd-searchbox, ytd-searchbox-spt',
      'ytd-searchbox-suggestion-renderer,ytd-searchbox-suggestion',
    ],
  ];
  const CHIP_BAR = 'ytd-feed-filter-chip-bar-renderer,yt-chip-cloud-renderer';
  const CHIP = 'yt-chip-cloud-chip-renderer';
  const EXPAND_TOGGLES = [
    'ytd-expander #more',
    'ytd-expander #less',
    'ytd-comment-replies-renderer #more-replies',
    'ytd-comment-replies-renderer #less-replies',
    'ytd-guide-renderer #more',
    'ytd-rich-shelf-renderer #more',
  ].join(',');
  const EXPAND_BOXES =
    'ytd-expander,ytd-comment-replies-renderer,ytd-guide-renderer,ytd-rich-shelf-renderer';
  const MAX_FRAMES = 6;
  const EXPAND_EASING = 'cubic-bezier(.4,0,.1,1)';

  /** @type {YouTubePlusFeatureContext | null} */
  let youtubeCtx = null;
  /** @type {WeakMap<Element, MotionHighlight>} */
  let youtubeHighlights = new WeakMap();
  /** @type {Set<MotionHighlight>} */
  const liveYouTubeHighlights = new Set();

  /** @param {unknown} target @returns {{ container: Element, items: string } | null} */
  const hoverRecipe = target => {
    if (!(target instanceof Element)) return null;
    for (const [containerSelector, items] of HOVER_RECIPES) {
      const container = target.closest(containerSelector);
      if (container) return { container, items };
    }
    return null;
  };

  /** @param {Element} container @param {string} items */
  const highlightFor = (container, items) => {
    const cached = youtubeHighlights.get(container);
    if (cached) return cached;
    const motion = window.YouTubePlusMotion;
    const created = motion?.highlight(container, { item: items, hover: true });
    if (!created) return null;
    youtubeHighlights.set(container, created);
    liveYouTubeHighlights.add(created);
    return created;
  };

  /** @param {Event} event */
  const onPointerOver = event => {
    const pointer = /** @type {PointerEvent} */ (event);
    if (pointer.pointerType !== 'mouse') return;
    const recipe = hoverRecipe(event.target);
    if (!recipe) return;
    const highlight = highlightFor(recipe.container, recipe.items);
    if (!(highlight && event.target instanceof Element)) return;
    const item = event.target.closest(recipe.items);
    if (item) highlight.to(item);
  };

  /** Run `check` on the next frames; stop after six without a result. */
  const onNextFrames = (/** @type {() => boolean} */ check) => {
    let frames = 0;
    const step = () => {
      if (check()) return;
      if (++frames >= MAX_FRAMES) return;
      const cm = window.YouTubePlusCleanupManager;
      if (typeof requestAnimationFrame === 'function' && cm?.requestFrame) {
        cm.requestFrame(step, { scope: 'session' });
      } else {
        youtubeCtx?.timeout(step, 16);
      }
    };
    step();
  };

  /** @param {Element} chip @param {Element} bar */
  const animateChip = (chip, bar) => {
    const motion = window.YouTubePlusMotion;
    if (!motion) return;
    const from = bar.querySelector(`${CHIP}[aria-selected="true"],${CHIP}.iron-selected`) || chip;
    onNextFrames(() => {
      const next = bar.querySelector(`${CHIP}[aria-selected="true"],${CHIP}.iron-selected`);
      if (!next || next === from) return false;
      motion.slidePill(from, next);
      return true;
    });
  };

  /** @param {Element} toggle */
  const animateExpansion = toggle => {
    const motion = window.YouTubePlusMotion;
    const box = toggle.closest(EXPAND_BOXES) || toggle.parentElement;
    if (!(motion && box)) return;
    const before = box.getBoundingClientRect().height;
    onNextFrames(() => {
      const after = box.getBoundingClientRect().height;
      if (Math.abs(after - before) < 1) return false;
      motion.play(box, [{ height: `${before}px` }, { height: `${after}px` }], {
        duration: 450,
        easing: EXPAND_EASING,
      });
      return true;
    });
  };

  /** @param {Event} event */
  const onClick = event => {
    if (!(event.target instanceof Element)) return;
    const chip = event.target.closest(CHIP);
    const bar = chip?.closest(CHIP_BAR);
    if (chip && bar) {
      animateChip(chip, bar);
      return;
    }
    const toggle = event.target.closest(EXPAND_TOGGLES);
    if (toggle) animateExpansion(toggle);
  };

  const resetYouTubeHighlights = () => {
    for (const highlight of liveYouTubeHighlights) highlight.to?.(null);
  };

  const stopYouTubeMotion = () => {
    for (const highlight of liveYouTubeHighlights) highlight.destroy();
    liveYouTubeHighlights.clear();
    youtubeHighlights = new WeakMap();
    youtubeCtx = null;
  };

  /** @param {YouTubePlusFeatureContext} ctx */
  const startYouTubeMotion = ctx => {
    if (!ctx || youtubeCtx) return;
    youtubeCtx = ctx;
    ctx.listen(document, 'pointerover', onPointerOver, { passive: true });
    ctx.listen(document, 'click', onClick, { capture: true, passive: true });
    ctx.onNavigate(resetYouTubeHighlights);
    ctx.onDispose(stopYouTubeMotion);
  };

  /** @type {YouTubePlusRoute[]} */
  const ROUTES = ['home', 'feed', 'search', 'channel', 'playlist', 'watch', 'shorts', 'other'];

  const defineFeature = () =>
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?.define?.({
      id: 'animations',
      settingsKey: SETTING_KEY,
      routes: ROUTES,
      start(/** @type {YouTubePlusFeatureContext} */ ctx) {
        // No CSS argument: the design system resolves the bundle from the
        // installed stylesheet dictionary and fills it in when it arrives.
        ctx.style(STYLE_ID);
        // Springs solved by the engine, published as CSS custom properties so
        // stylesheets use the same physics. Absent while the feature is off.
        const motion = window.YouTubePlusMotion;
        if (motion) ctx.style('yp-motion-tokens', motion.tokensCss());
        // YouTube's own surfaces: delegated recipes, removed with this feature.
        startYouTubeMotion(ctx);
        ctx.onNavigate(detail => replayCardEntrance(detail?.route));
      },
    }) || null;

  // The feature registry loads after this module, so the feature is declared
  // once the synchronous module pass is over.
  Promise.resolve().then(() => {
    const feature = defineFeature();
    if (!feature) return;
    U?.onDomReady?.(() => feature.sync());
  });

  window.YouTubePlusAnimations = /** @type {YouTubePlusAnimations} */ ({});
  // @test-only:start
  U?.exposeTestHooks?.('YouTubePlusAnimations', {
    SETTING_KEY,
    STYLE_ID,
    ROUTES,
    CARD_ANIMATION,
    CARD_SELECTOR,
    replayCardEntrance,
    youtube: {
      HOVER_RECIPES,
      CHIP_BAR,
      CHIP,
      MAX_FRAMES,
      hoverRecipe,
      start: startYouTubeMotion,
      stop: stopYouTubeMotion,
    },
  });
  // @test-only:end
})();

// Adaptive video accent (Settings -> Interface styles -> styles.adaptiveAccent)
// Extracts an accent color from the active watch/shorts video using YouTube's
// swatch custom properties, ambient/video pixels, or the video thumbnail, then
// adapts saturation/lightness and WCAG text contrast for dark & light themes.
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.YouTubePlusHostPolicy?.hostClass?.() === 'myactivity') return;

  const U = window.YouTubeUtils;
  const withBoundary = U?.createWithErrorBoundary?.('AdaptiveAccent') || null;
  const STYLE_ID = 'adaptive-accent';
  const ATTR = 'data-yp-adaptive-accent';
  /** @type {YouTubePlusRoute[]} */
  const ROUTES = ['watch', 'shorts'];
  const SATURATED_PROPS = [
    '--yt-saturated-raised-background',
    '--yt-saturated-additive-background',
    '--yt-saturated-base-background',
  ];
  const PLAYLIST_PROPS = [
    '--yt-saturated-raised-background',
    '--yt-active-playlist-panel-background-color',
    '--yt-saturated-additive-background',
    '--yt-saturated-base-background',
  ];
  const PAGE_SWATCH_SELECTORS = [
    'ytd-watch-flexy:not([hidden])',
    'ytd-watch-flexy:not([hidden]) ytd-watch-metadata',
    'ytd-reel-video-renderer:is([is-active], :has(#shorts-player))',
    'ytd-app',
  ];
  const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
  const MAX_CACHE = 32;

  /** @typedef {{ r: number, g: number, b: number }} RgbColor */

  /** @param {number} n @param {number} lo @param {number} hi */
  const clamp_ = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  /**
   * Resolve nested CSS `var(--name, fallback)` expressions against computed style.
   * @param {CSSStyleDeclaration} style
   * @param {string} raw
   * @returns {string}
   */
  const resolveCssVar_ = (style, raw) => {
    let cur = String(raw || '').trim();
    for (let d = 0; d < 6; d++) {
      const m = cur.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*([\s\S]+))?\)$/);
      if (!m) break;
      const resolved = style.getPropertyValue(m[1]).trim();
      if (resolved && resolved !== cur) {
        cur = resolved;
      } else if (m[2]) {
        cur = m[2].trim();
      } else {
        return '';
      }
    }
    return cur;
  };

  /**
   * Convert 8-bit RGB channels into HSL (`h` in [0, 360), `s` and `l` in [0, 1]).
   * @param {number} r
   * @param {number} g
   * @param {number} b
   * @returns {{ h: number, s: number, l: number }}
   */
  const rgbToHsl_ = (r, g, b) => {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) return { h: 0, s: 0, l };
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    return { h: h * 60, s, l };
  };

  /**
   * Convert HSL (`h` in [0, 360), `s` and `l` in [0, 1]) back to 8-bit RGB.
   * @param {number} h
   * @param {number} s
   * @param {number} l
   * @returns {RgbColor}
   */
  const hslToRgb_ = (h, s, l) => {
    if (s <= 0) {
      const gray = clamp_(Math.round(l * 255), 0, 255);
      return { r: gray, g: gray, b: gray };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hn = (((h % 360) + 360) % 360) / 360;
    const hue2rgb = (/** @type {number} */ t) => {
      let x = t;
      if (x < 0) x += 1;
      if (x > 1) x -= 1;
      if (x < 1 / 6) return p + (q - p) * 6 * x;
      if (x < 1 / 2) return q;
      if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
      return p;
    };
    return {
      r: clamp_(Math.round(hue2rgb(hn + 1 / 3) * 255), 0, 255),
      g: clamp_(Math.round(hue2rgb(hn) * 255), 0, 255),
      b: clamp_(Math.round(hue2rgb(hn - 1 / 3) * 255), 0, 255),
    };
  };

  /**
   * Parse optional CSS alpha value and reject nearly transparent colors.
   * @param {string | undefined} raw
   * @returns {boolean}
   */
  const parseAlpha_ = raw => {
    if (raw === undefined) return true;
    const s = String(raw).trim();
    const alpha = s.endsWith('%') ? Number.parseFloat(s) / 100 : Number.parseFloat(s);
    return Number.isFinite(alpha) && alpha >= 0.05;
  };

  /** @param {string} raw */
  const parseRgbChannel_ = raw => {
    const s = String(raw || '').trim();
    if (!s) return Number.NaN;
    return s.endsWith('%') ? (Number.parseFloat(s) / 100) * 255 : Number.parseFloat(s);
  };

  /** @param {string} raw */
  const parseHue_ = raw => {
    const s = String(raw || '')
      .trim()
      .toLowerCase();
    const v = Number.parseFloat(s);
    if (!Number.isFinite(v)) return Number.NaN;
    if (s.endsWith('turn')) return v * 360;
    if (s.endsWith('grad')) return v * 0.9;
    if (s.endsWith('rad')) return (v * 180) / Math.PI;
    return v;
  };

  /**
   * Parse hex color digits (3, 4, 6, or 8 chars without `#`).
   * @param {string} hex
   * @returns {RgbColor | null}
   */
  const parseHexColor_ = hex => {
    if (!/^[0-9a-f]+$/i.test(hex)) return null;
    if (hex.length === 3 || hex.length === 4) {
      if (hex.length === 4 && Number.parseInt(hex[3] + hex[3], 16) < 13) return null;
      return {
        r: Number.parseInt(hex[0] + hex[0], 16),
        g: Number.parseInt(hex[1] + hex[1], 16),
        b: Number.parseInt(hex[2] + hex[2], 16),
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      if (hex.length === 8 && Number.parseInt(hex.slice(6, 8), 16) < 13) return null;
      return {
        r: Number.parseInt(hex.slice(0, 2), 16),
        g: Number.parseInt(hex.slice(2, 4), 16),
        b: Number.parseInt(hex.slice(4, 6), 16),
      };
    }
    return null;
  };

  /**
   * Parse `hsl(...)` or `hsla(...)` color expressions.
   * @param {string} raw
   * @returns {RgbColor | null}
   */
  const parseHslColor_ = raw => {
    const m = raw.match(/^hsla?\(\s*([^)]+)\s*\)$/i);
    if (!m) return null;
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || !parseAlpha_(parts[3])) return null;
    const h = parseHue_(parts[0]);
    const sPct = Number.parseFloat(parts[1]);
    const lPct = Number.parseFloat(parts[2]);
    if (![h, sPct, lPct].every(Number.isFinite)) return null;
    return hslToRgb_(h, clamp_(sPct / 100, 0, 1), clamp_(lPct / 100, 0, 1));
  };

  /**
   * Parse `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(...)`, `rgba(...)`, `hsl(...)`, or `hsla(...)`.
   * @param {string} raw
   * @returns {RgbColor | null}
   */
  const parseCssColor_ = raw => {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (s.startsWith('#')) return parseHexColor_(s.slice(1));
    if (/^hsla?\(/i.test(s)) return parseHslColor_(s);
    const m = s.match(/^rgba?\(\s*([^)]+)\s*\)$/i);
    if (!m) return null;
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || !parseAlpha_(parts[3])) return null;
    const r = parseRgbChannel_(parts[0]);
    const g = parseRgbChannel_(parts[1]);
    const b = parseRgbChannel_(parts[2]);
    if (![r, g, b].every(Number.isFinite)) return null;
    return {
      r: clamp_(Math.round(r), 0, 255),
      g: clamp_(Math.round(g), 0, 255),
      b: clamp_(Math.round(b), 0, 255),
    };
  };

  /** @param {RgbColor} rgb */
  const getChroma_ = rgb => (Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b)) / 255;

  /** @param {RgbColor} rgb */
  const isChromatic_ = rgb => {
    const { s, l } = rgbToHsl_(rgb.r, rgb.g, rgb.b);
    return s >= 0.12 && getChroma_(rgb) >= 0.04 && l >= 0.04 && l <= 0.96;
  };

  /** @param {RgbColor} rgb */
  const isUsableNeutral_ = rgb => {
    const { l } = rgbToHsl_(rgb.r, rgb.g, rgb.b);
    return l >= 0.08 && l <= 0.92;
  };

  /** @param {number} channel */
  const linearize_ = channel => {
    const x = channel / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };

  /**
   * Format adapted RGB accent color into palette custom property values.
   * @param {RgbColor} out
   * @param {boolean} isDark
   * @returns {{ accent: string, soft: string, onAccent: string }}
   */
  const formatPalette_ = (out, isDark) => {
    const accent = `#${[out.r, out.g, out.b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
    const soft = `rgba(${out.r}, ${out.g}, ${out.b}, ${isDark ? '0.18' : '0.14'})`;
    const lum =
      0.2126 * linearize_(out.r) + 0.7152 * linearize_(out.g) + 0.0722 * linearize_(out.b);
    const onAccent = lum > 0.42 ? '#0f0f0f' : '#fff';
    return { accent, soft, onAccent };
  };

  /**
   * Clamp chromatic lightness for theme readability across dark & light modes.
   * @param {number} h
   * @param {number} l
   * @param {boolean} isDark
   * @returns {number}
   */
  const clampChromaticLightness_ = (h, l, isDark) => {
    if (isDark) {
      const minL = h >= 215 && h <= 270 ? 0.6 : 0.52;
      const maxL = h >= 45 && h <= 165 ? 0.56 : 0.64;
      return clamp_(l, minL, maxL);
    }
    const maxL = h >= 35 && h <= 75 ? 0.4 : 0.46;
    return clamp_(l, 0.36, maxL);
  };

  /**
   * Adapt raw video color into crisp dark/light accent palette tokens.
   * @param {RgbColor} rgb
   * @param {boolean} isDark
   * @returns {{ accent: string, soft: string, onAccent: string }}
   */
  const adaptAccentPalette_ = (rgb, isDark) => {
    const { h, s, l } = rgbToHsl_(rgb.r, rgb.g, rgb.b);
    if (!isChromatic_(rgb)) {
      const neutralSat = clamp_(s * 0.5, 0, 0.05);
      const neutralL = isDark ? 0.5 : 0.42;
      return formatPalette_(hslToRgb_(h, neutralSat, neutralL), isDark);
    }
    const satMin = s < 0.22 ? 0.32 : isDark ? 0.55 : 0.52;
    const satScale = isDark ? 1.15 : 1.1;
    const satMax = isDark ? 0.86 : 0.84;
    const sat = clamp_(s * satScale, satMin, satMax);
    return formatPalette_(hslToRgb_(h, sat, clampChromaticLightness_(h, l, isDark)), isDark);
  };

  /**
   * Extract dominant chromatic color or monochrome mid-tone grey from RGBA pixel buffer.
   * @param {Uint8ClampedArray} pixels
   * @returns {RgbColor | null}
   */
  const extractDominantRgb_ = pixels => {
    /** @type {Array<{ w: number, r: number, g: number, b: number }>} */
    const buckets = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    let opaqueCount = 0;
    let neutralCount = 0;
    let neutralR = 0;
    let neutralG = 0;
    let neutralB = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 128) continue;
      opaqueCount++;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const { h, s, l } = rgbToHsl_(r, g, b);
      const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      if (s >= 0.15 && chroma >= 0.05 && l >= 0.08 && l <= 0.92) {
        const w = s * (1 - Math.abs(2 * l - 1));
        const idx = Math.floor(h / 15) % 24;
        buckets[idx].w += w;
        buckets[idx].r += r * w;
        buckets[idx].g += g * w;
        buckets[idx].b += b * w;
      } else if (l >= 0.12 && l <= 0.88) {
        neutralCount++;
        neutralR += r;
        neutralG += g;
        neutralB += b;
      }
    }
    let best = buckets[0];
    for (const bucket of buckets) {
      if (bucket.w > best.w) best = bucket;
    }
    if (best.w >= Math.max(0.4, opaqueCount * 0.025)) {
      return {
        r: clamp_(Math.round(best.r / best.w), 0, 255),
        g: clamp_(Math.round(best.g / best.w), 0, 255),
        b: clamp_(Math.round(best.b / best.w), 0, 255),
      };
    }
    if (neutralCount > 0 && neutralCount >= opaqueCount * 0.35) {
      return {
        r: clamp_(Math.round(neutralR / neutralCount), 0, 255),
        g: clamp_(Math.round(neutralG / neutralCount), 0, 255),
        b: clamp_(Math.round(neutralB / neutralCount), 0, 255),
      };
    }
    return null;
  };

  /** @param {string} href */
  const extractVideoIdFromHref_ = href => {
    const m = String(href || '').match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    return m ? m[1] : '';
  };

  const isWatchAddress_ = () =>
    window.location.pathname.startsWith('/watch') || Boolean(U?.isLiveWatchRoute?.());

  /** @param {string} videoId */
  const isWatchDomStale_ = videoId => {
    if (!(videoId && isWatchAddress_())) return false;
    const flexy = document.querySelector('ytd-watch-flexy:not([hidden])');
    const flexyId = flexy?.getAttribute('video-id') || '';
    return Boolean(VIDEO_ID_RE.test(flexyId) && flexyId !== videoId);
  };

  /** @param {string} videoId */
  const isPlaylistPanelStale_ = videoId => {
    if (!videoId) return false;
    const rows = document.querySelectorAll(
      'ytd-playlist-panel-renderer:not([hidden]) ytd-playlist-panel-video-renderer[selected]'
    );
    for (const activeRow of rows) {
      if (activeRow.closest('[hidden]')) continue;
      const link = activeRow.querySelector('a#wc-endpoint, a[href*="v="]');
      const rowId = extractVideoIdFromHref_(link?.getAttribute('href') || '');
      if (rowId && rowId !== videoId) return true;
    }
    return false;
  };

  /**
   * Resolve a CSS custom property value into RGB, optionally ignoring root defaults.
   * @param {CSSStyleDeclaration} style
   * @param {CSSStyleDeclaration} rootStyle
   * @param {string} prop
   * @param {boolean} allowSameAsRoot
   * @returns {RgbColor | null}
   */
  const readPropRgb_ = (style, rootStyle, prop, allowSameAsRoot) => {
    const raw = style.getPropertyValue(prop).trim();
    if (!raw) return null;
    const resolved = resolveCssVar_(style, raw);
    if (!resolved) return null;
    if (!allowSameAsRoot) {
      const rootRaw = rootStyle.getPropertyValue(prop).trim();
      const rootResolved = rootRaw ? resolveCssVar_(rootStyle, rootRaw) : '';
      if (raw === rootRaw || (rootResolved && resolved === rootResolved)) return null;
    }
    return parseCssColor_(resolved);
  };

  /**
   * Scan swatch CSS properties on a style object, preferring chromatic over usable neutral.
   * @param {CSSStyleDeclaration} style
   * @param {CSSStyleDeclaration} rootStyle
   * @param {string[]} props
   * @param {boolean} allowNeutral
   * @param {boolean} allowActivePropNeutral
   * @returns {{ rgb: RgbColor, chromatic: boolean } | null}
   */
  const scanSwatchProps_ = (style, rootStyle, props, allowNeutral, allowActivePropNeutral) => {
    /** @type {RgbColor | null} */
    let neutralRgb = null;
    for (const prop of props) {
      const rgb = readPropRgb_(style, rootStyle, prop, true);
      if (!rgb) continue;
      if (isChromatic_(rgb)) return { rgb, chromatic: true };
      if (!allowNeutral || neutralRgb || !isUsableNeutral_(rgb)) continue;
      const isActiveProp = prop === '--yt-active-playlist-panel-background-color';
      if (
        isActiveProp ? allowActivePropNeutral : Boolean(readPropRgb_(style, rootStyle, prop, false))
      ) {
        neutralRgb = rgb;
      }
    }
    return neutralRgb ? { rgb: neutralRgb, chromatic: false } : null;
  };

  /**
   * Scan a visible playlist panel and its selected row for a swatch color.
   * @param {Element} panel
   * @param {CSSStyleDeclaration} rootStyle
   * @returns {{ rgb: RgbColor, chromatic: boolean } | null}
   */
  const scanPlaylistPanel_ = (panel, rootStyle) => {
    const panelRes = scanSwatchProps_(
      window.getComputedStyle(panel),
      rootStyle,
      PLAYLIST_PROPS,
      true,
      false
    );
    if (panelRes?.chromatic) return panelRes;
    let neutralRgb = panelRes ? panelRes.rgb : null;
    const activeRow = panel.querySelector('ytd-playlist-panel-video-renderer[selected]');
    if (!activeRow) return neutralRgb ? { rgb: neutralRgb, chromatic: false } : null;
    const rowStyle = window.getComputedStyle(activeRow);
    const rowRes = scanSwatchProps_(rowStyle, rootStyle, PLAYLIST_PROPS, true, true);
    if (rowRes?.chromatic) return rowRes;
    if (rowRes && !neutralRgb) neutralRgb = rowRes.rgb;
    const bg = parseCssColor_(rowStyle.backgroundColor);
    if (bg && isChromatic_(bg)) return { rgb: bg, chromatic: true };
    if (bg && !neutralRgb && isUsableNeutral_(bg)) neutralRgb = bg;
    return neutralRgb ? { rgb: neutralRgb, chromatic: false } : null;
  };

  /**
   * Read active playlist / queue swatch color when synchronized with active video.
   * @param {string} videoId
   * @returns {{ rgb: RgbColor, chromatic: boolean } | null}
   */
  const readPlaylistSwatch_ = videoId => {
    if (isPlaylistPanelStale_(videoId)) return null;
    const rootStyle = window.getComputedStyle(document.documentElement);
    /** @type {RgbColor | null} */
    let neutralRgb = null;
    for (const panel of document.querySelectorAll('ytd-playlist-panel-renderer:not([hidden])')) {
      if (panel.closest('[hidden]')) continue;
      const res = scanPlaylistPanel_(panel, rootStyle);
      if (res?.chromatic) return res;
      if (res && !neutralRgb) neutralRgb = res.rgb;
    }
    return neutralRgb ? { rgb: neutralRgb, chromatic: false } : null;
  };

  /**
   * Read swatch color from watch/shorts/app containers.
   * @param {string} videoId
   * @returns {{ rgb: RgbColor, chromatic: boolean } | null}
   */
  const readPageSwatch_ = videoId => {
    if (isWatchDomStale_(videoId)) return null;
    const isWatchRoute = isWatchAddress_();
    const rootStyle = window.getComputedStyle(document.documentElement);
    /** @type {RgbColor | null} */
    let neutralRgb = null;
    for (const sel of PAGE_SWATCH_SELECTORS) {
      if (!isWatchRoute && sel.startsWith('ytd-watch-flexy')) continue;
      const el = document.querySelector(sel);
      if (!el || el.closest('[hidden]')) continue;
      const res = scanSwatchProps_(
        window.getComputedStyle(el),
        rootStyle,
        SATURATED_PROPS,
        el.tagName !== 'YTD-APP',
        false
      );
      if (res?.chromatic) return res;
      if (res && !neutralRgb) neutralRgb = res.rgb;
    }
    return neutralRgb ? { rgb: neutralRgb, chromatic: false } : null;
  };

  /**
   * Read active video's color from YouTube's swatch variables or active queue row.
   * @param {string} [videoId]
   * @returns {RgbColor | null}
   */
  const readSwatchColor_ = (videoId = getVideoId_()) => {
    const playlist = readPlaylistSwatch_(videoId);
    if (playlist?.chromatic) return playlist.rgb;
    const page = readPageSwatch_(videoId);
    if (page?.chromatic) return page.rgb;
    return playlist?.rgb || page?.rgb || null;
  };

  /** @type {HTMLCanvasElement | null} */
  let sampleCanvas = null;

  /** @param {HTMLCanvasElement | HTMLVideoElement | HTMLImageElement} source @returns {RgbColor | null} */
  const drawAndSample_ = source => {
    if (!sampleCanvas) {
      sampleCanvas = document.createElement('canvas');
      sampleCanvas.width = 16;
      sampleCanvas.height = 16;
    }
    const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, 16, 16);
    ctx.drawImage(source, 0, 0, 16, 16);
    return extractDominantRgb_(ctx.getImageData(0, 0, 16, 16).data);
  };

  const sampleCanvasSource_ = withBoundary
    ? withBoundary(drawAndSample_, 'sampleCanvasSource')
    : drawAndSample_;

  /** @param {string} [videoId] @returns {RgbColor | null} */
  const readMediaColor_ = (videoId = getVideoId_()) => {
    if (isWatchDomStale_(videoId)) return null;
    const isWatchRoute = isWatchAddress_();
    const ambient = document.querySelector('#cinematics canvas');
    if (
      ambient instanceof HTMLCanvasElement &&
      !ambient.closest('[hidden]') &&
      (isWatchRoute || !ambient.closest('ytd-watch-flexy')) &&
      ambient.width > 0 &&
      ambient.height > 0
    ) {
      const rgb = sampleCanvasSource_(ambient);
      if (rgb) return rgb;
    }
    const video =
      U.getShortsPlayer?.()?.querySelector('video') ||
      document.querySelector('#movie_player video.video-stream, video.video-stream');
    if (
      video instanceof HTMLVideoElement &&
      !video.closest('[hidden]') &&
      (isWatchRoute || !video.closest('ytd-watch-flexy')) &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    ) {
      return sampleCanvasSource_(video);
    }
    return null;
  };

  /** @returns {string} */
  const getVideoId_ = () => {
    const id = U?.getVideoIdFromLocation?.() || '';
    return VIDEO_ID_RE.test(id) ? id : '';
  };

  /** @type {Map<string, RgbColor | null>} */
  const colorCache = new Map();
  /** @type {YouTubePlusFeatureContext | null} */
  let activeCtx = null;
  /** @type {RgbColor | null} */
  let lastRgb = null;
  /** @type {boolean | null} */
  let lastIsDark = null;
  let lastVideoId = '';
  let sampleEpoch = 0;
  /** @type {{ abort?: () => void } | null} */
  let activeRequest = null;
  let activeRequestVideoId = '';
  /** @type {MutationObserver | null} */
  let swatchObs = null;
  /** @type {(() => void) | null} */
  let observerDebounceRelease = null;
  let observedPanelCount = 0;

  /** @param {string} videoId @param {RgbColor | null} rgb */
  const cacheColor_ = (videoId, rgb) => {
    if (!videoId) return;
    if (colorCache.has(videoId)) colorCache.delete(videoId);
    colorCache.set(videoId, rgb);
    while (colorCache.size > MAX_CACHE) {
      const oldest = colorCache.keys().next().value;
      if (oldest) colorCache.delete(oldest);
    }
  };

  const clearAccentDom_ = () => {
    lastRgb = null;
    lastIsDark = null;
    const root = document.documentElement;
    if (!root) return;
    root.removeAttribute(ATTR);
    root.style.removeProperty('--yp-accent');
    root.style.removeProperty('--yp-accent-soft');
    root.style.removeProperty('--yp-text-on-accent');
  };

  /** @param {RgbColor | null} rgb */
  const applyAccentRgb_ = rgb => {
    if (!rgb) {
      clearAccentDom_();
      return;
    }
    const root = document.documentElement;
    if (!root) return;
    const isDark = root.hasAttribute('dark');
    if (
      lastRgb &&
      rgb.r === lastRgb.r &&
      rgb.g === lastRgb.g &&
      rgb.b === lastRgb.b &&
      isDark === lastIsDark &&
      root.hasAttribute(ATTR)
    ) {
      return;
    }
    lastRgb = rgb;
    lastIsDark = isDark;
    const { accent, soft, onAccent } = adaptAccentPalette_(rgb, isDark);
    root.setAttribute(ATTR, '');
    root.style.setProperty('--yp-accent', accent);
    root.style.setProperty('--yp-accent-soft', soft);
    root.style.setProperty('--yp-text-on-accent', onAccent);
  };

  /**
   * Fetch thumbnail via `GM_xmlhttpRequest` blob to sample pixels without CORS taint.
   * @param {string} videoId
   * @param {number} epoch
   * @param {(rgb: RgbColor | null, epoch: number) => void} onColor
   */
  const fetchThumbnailColor_ = (videoId, epoch, onColor) => {
    if (!VIDEO_ID_RE.test(videoId) || typeof GM_xmlhttpRequest !== 'function') return;
    activeRequest?.abort?.();
    activeRequestVideoId = videoId;
    let blobUrl = '';
    const revoke = () => {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        blobUrl = '';
      }
    };
    const handle = GM_xmlhttpRequest({
      method: 'GET',
      url: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      responseType: 'blob',
      timeout: 8000,
      onload: res => {
        activeRequest = null;
        activeRequestVideoId = '';
        if (res.status < 200 || res.status >= 300 || !(res.response instanceof Blob)) {
          onColor(null, epoch);
          return;
        }
        blobUrl = URL.createObjectURL(res.response);
        const img = new Image();
        img.onload = () => {
          const rgb = sampleCanvasSource_(img);
          revoke();
          onColor(rgb, epoch);
        };
        img.onerror = () => {
          revoke();
          onColor(null, epoch);
        };
        img.src = blobUrl;
      },
      onerror: () => {
        activeRequest = null;
        activeRequestVideoId = '';
        revoke();
        onColor(null, epoch);
      },
      ontimeout: () => {
        activeRequest = null;
        activeRequestVideoId = '';
        revoke();
        onColor(null, epoch);
      },
    });
    activeRequest = handle && typeof handle === 'object' ? handle : null;
  };

  /**
   * Sample video accent from swatch -> media pixels -> cache -> thumbnail fallback.
   * @param {boolean} allowThumbFallback
   * @returns {boolean}
   */
  const sample_ = allowThumbFallback => {
    if (!activeCtx) return false;
    const videoId = getVideoId_();
    const swatch = readSwatchColor_(videoId);
    if (swatch) {
      if (activeRequest) {
        activeRequest.abort?.();
        activeRequest = null;
        activeRequestVideoId = '';
      }
      sampleEpoch++;
      cacheColor_(videoId, swatch);
      applyAccentRgb_(swatch);
      return true;
    }
    const media = readMediaColor_(videoId);
    if (media) {
      cacheColor_(videoId, media);
      applyAccentRgb_(media);
      return true;
    }
    if (videoId && colorCache.has(videoId)) {
      const cached = colorCache.get(videoId) ?? null;
      applyAccentRgb_(cached);
      return Boolean(cached);
    }
    if (allowThumbFallback && videoId) {
      const epoch = ++sampleEpoch;
      fetchThumbnailColor_(videoId, epoch, (rgb, ep) => {
        if (!activeCtx || ep !== sampleEpoch) return;
        cacheColor_(videoId, rgb);
        applyAccentRgb_(rgb);
      });
    }
    return false;
  };

  /** @type {Array<() => void>} */
  let retryReleases = [];

  /** @param {string} [keepVideoId] */
  const cancelPending_ = (keepVideoId = '') => {
    if (typeof observerDebounceRelease === 'function') {
      observerDebounceRelease();
    }
    observerDebounceRelease = null;
    for (const release of retryReleases) {
      if (typeof release === 'function') release();
    }
    retryReleases = [];
    if (!keepVideoId || keepVideoId !== activeRequestVideoId) {
      activeRequest?.abort?.();
      activeRequest = null;
      activeRequestVideoId = '';
      sampleEpoch++;
    }
  };

  const attachSwatchObserver_ = () => {
    if (!swatchObs) return;
    swatchObs.disconnect();
    observedPanelCount = 0;
    const flexy = document.querySelector('ytd-watch-flexy');
    if (flexy) {
      swatchObs.observe(flexy, {
        attributes: true,
        attributeFilter: ['video-id', 'style', 'class', 'hidden'],
        subtree: false,
      });
    }
    const metadata = document.querySelector('ytd-watch-metadata');
    if (metadata) {
      swatchObs.observe(metadata, {
        attributes: true,
        attributeFilter: ['style', 'class'],
        subtree: false,
      });
    }
    const panels = document.querySelectorAll('ytd-playlist-panel-renderer');
    observedPanelCount = panels.length;
    for (const panel of panels) {
      swatchObs.observe(panel, {
        attributes: true,
        attributeFilter: ['selected', 'style', 'class', 'hidden'],
        subtree: true,
      });
    }
  };

  const scheduleObserverSample_ = () => {
    if (!activeCtx) return;
    if (typeof observerDebounceRelease === 'function') {
      observerDebounceRelease();
    }
    observerDebounceRelease = activeCtx.timeout(() => {
      observerDebounceRelease = null;
      sample_(false);
    }, 80);
  };

  const scheduleSample_ = () => {
    const videoId = getVideoId_();
    const isNewVideo = videoId !== lastVideoId;
    cancelPending_(videoId);
    if (isNewVideo) {
      lastVideoId = videoId;
      clearAccentDom_();
    }
    attachSwatchObserver_();
    const found = sample_(false);
    if (!activeCtx) return;
    if (!found && (!activeRequest || activeRequestVideoId !== videoId)) {
      sample_(true);
    }
    if (isNewVideo || !found) {
      for (const delay of [300, 900, 1800]) {
        retryReleases.push(
          activeCtx.timeout(() => {
            if (observedPanelCount === 0 && document.querySelector('ytd-playlist-panel-renderer')) {
              attachSwatchObserver_();
            }
            sample_(false);
          }, delay)
        );
      }
    }
  };

  const onThemeSync_ = () => {
    if (activeCtx && lastRgb) applyAccentRgb_(lastRgb);
  };

  const defineFeature = () =>
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?.define?.({
      id: 'adaptive-accent',
      settingsKey: 'styles.adaptiveAccent',
      routes: ROUTES,
      when: () => window.YouTubePlusSettingsStore?.get?.('enableStyles') !== false,
      start(/** @type {YouTubePlusFeatureContext} */ ctx) {
        activeCtx = ctx;
        ctx.style(STYLE_ID);
        ctx.onNavigate(() => scheduleSample_());
        ctx.listen(
          document,
          'loadeddata',
          ev => {
            if (ev.target instanceof HTMLVideoElement) sample_(false);
          },
          { capture: true, passive: true }
        );
        ctx.listen(window, 'youtube-plus-settings-updated', onThemeSync_, { passive: true });
        const root = document.documentElement;
        if (root && typeof MutationObserver !== 'undefined' && typeof ctx.observe === 'function') {
          // lint:custom:ignore registered through ctx.observe on the next line
          const obs = new MutationObserver(onThemeSync_);
          ctx.observe(obs);
          obs.observe(root, { attributes: true, attributeFilter: ['dark'], subtree: false });
          // lint:custom:ignore registered through ctx.observe on the next line
          swatchObs = new MutationObserver(scheduleObserverSample_);
          ctx.observe(swatchObs);
        }
        scheduleSample_();
      },
      stop() {
        cancelPending_();
        swatchObs = null;
        observedPanelCount = 0;
        activeCtx = null;
        lastVideoId = '';
        clearAccentDom_();
      },
    }) || null;

  Promise.resolve().then(() => {
    const feature = defineFeature();
    if (!feature) return;
    window.YouTubePlusFeatureRegistry?.SettingsHost?.onChange?.('enableStyles', () => {
      feature.sync();
    });
    U?.onDomReady?.(() => feature.sync());
  });

  // @test-only:start
  U?.exposeTestHooks?.('YouTubePlusAdaptiveAccent', {
    parseCssColor_,
    resolveCssVar_,
    rgbToHsl_,
    hslToRgb_,
    isChromatic_,
    isUsableNeutral_,
    adaptAccentPalette_,
    extractDominantRgb_,
    readSwatchColor_,
    readMediaColor_,
    sample_,
    clearAccentDom_,
    colorCache,
  });
  // @test-only:end
})();
