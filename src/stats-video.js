/**
 * Video statistics: the stats button, menu and results modal for watch, shorts
 * and channel pages. The channel overlay lives in stats-channel.js, which reads
 * the shared runtime helpers this file publishes on the facade just below.
 */

/**
 * @typedef {{
 *   likes: number | null,
 *   dislikes: number | null,
 *   rating: number | null
 * }} RydVotesAggregate
 */

/**
 * @typedef {{
 *   videoId?: string,
 *   title?: string,
 *   author?: string | null,
 *   authorHandle?: string | null,
 *   views?: number | null,
 *   likes?: number | null,
 *   dislikes?: number | null,
 *   rating?: number | null,
 *   thumbnail?: string | null,
 *   duration?: string | number | null,
 *   country?: string | null,
 *   monetized?: boolean | null,
 *   channelId?: string,
 *   comments?: number | null,
 *   commentsRounded?: boolean,
 *   subscribers?: string | number | null,
 *   liveViewer?: number | string | null,
 *   [key: string]: unknown
 * }} VideoStatsData
 */

/**
 * `rounded` is YouTube's own short form ("4.57M") when the last digits are hidden.
 * @typedef {{ value: number, rounded: string | null }} ChannelCount
 * @typedef {{
 *   subscribers: ChannelCount | null,
 *   views: ChannelCount | null,
 *   videos: ChannelCount | null
 * }} ChannelStatsData
 */

/**
 * @typedef {{
 *   views?: number | null,
 *   likes?: number | null,
 *   dislikes?: number | null,
 *   comments?: number | null,
 *   commentsRounded?: boolean,
 *   subscribers?: string | number | null,
 *   title?: string,
 *   author?: string | null,
 *   authorHandle?: string | null,
 *   thumbnail?: string | null,
 *   monetized?: boolean | null,
 *   country?: string | null,
 *   duration?: string | number | null,
 *   [key: string]: unknown
 * }} PageStatsData
 */

/**
 * @typedef {{
 *   monetization?: string | null,
 *   country?: string | null,
 *   duration?: string | null
 * }} ExtraMetadata
 */

/**
 * @typedef {{
 *   context: {
 *     client: {
 *       clientName: string,
 *       clientVersion: string,
 *       hl: string,
 *       gl: string
 *     }
 *   },
 *   videoId?: string,
 *   browseId?: string,
 *   continuation?: string,
 *   url?: string
 * }} InnerTubeRequestBody
 */

/**
 * @typedef {{
 *   method: string,
 *   headers: Record<string, string>,
 *   body: string
 * }} InnerTubeFetchOptions
 */

/**
 * @typedef {{
 *   views?: number | string | null,
 *   likes?: number | string | null,
 *   dislikes?: number | string | null,
 *   comments?: number | string | null,
 *   commentsRounded?: boolean,
 *   liveViewer?: number | string | null,
 *   title: string,
 *   thumbUrl: string,
 *   country?: string | null,
 *   monetized?: boolean | null,
 *   duration?: string | number | null,
 *   author?: string | null,
 *   authorHandle?: string | null
 * }} ExtractedVideoFields
 */

/**
 * @typedef {{
 *   label: string,
 *   value: number | null | undefined,
 *   exact: number | string | null | undefined,
 *   iconClass: string,
 *   iconSvg: string
 * }} VideoStatCardDef
 */

// Stats button and menu
(function () {
  const U = window.YouTubeUtils;
  const logS = window.YouTubePlusMakeLogS('Stats');

  /**
   * Fetch with a bounded deadline. The timer is cleared once the response
   * settles so no background timer outlives the request.
   * @param {string} url
   * @param {RequestInit} [options]
   * @param {number} [ms]
   * @returns {Promise<Response>}
   */
  function fetchWithDeadline_(url, options = {}, ms = 10000) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), ms) : null;
    return fetch(url, controller ? { ...options, signal: controller.signal } : options).finally(
      () => {
        if (timer !== null) clearTimeout(timer);
      }
    );
  }

  /**
   * @returns {HTMLElement}
   */
  function createTouchFeedbackShape_() {
    const touchFeedback = document.createElement('yt-touch-feedback-shape');
    const touchFeedbackDiv = document.createElement('div');
    touchFeedbackDiv.className =
      'yt-spec-touch-feedback-shape yt-spec-touch-feedback-shape--touch-response';
    touchFeedbackDiv.setAttribute('aria-hidden', 'true');

    const strokeDiv = document.createElement('div');
    strokeDiv.className = 'yt-spec-touch-feedback-shape__stroke';

    const fillDiv = document.createElement('div');
    fillDiv.className = 'yt-spec-touch-feedback-shape__fill';

    touchFeedbackDiv.appendChild(strokeDiv);
    touchFeedbackDiv.appendChild(fillDiv);
    touchFeedback.appendChild(touchFeedbackDiv);
    return touchFeedback;
  }

  /**
   * Read a design-system style bundle so a feature can inject it through its
   * own context when the matching UI is built.
   * @param {string} styleId
   * @returns {string}
   */
  function getStatsStyles_(styleId) {
    return window.YouTubePlusDesignSystem?.getStyle?.(styleId) || '';
  }

  /** @returns {string} Channel identifier */
  function getChannelIdentifier() {
    const [, legacy, name] =
      window.location.pathname.match(/^\/(?:@|(channel|c|user)\/)([^/]+)/) || [];
    // A handle may be in any script; the address carries it percent-encoded.
    if (!(name && /^[\w.%-]+$/.test(name))) return '';
    return legacy === 'c' || legacy === 'user' ? `${legacy}/${name}` : name;
  }

  /**
   * InnerTube API configuration.
   *
   * The InnerTube key is YouTube's public web-player API key, published by the
   * page window in `ytcfg`. It is read from there at runtime; when the page
   * does not expose it (or uses a different config shape) the InnerTube calls
   * are skipped instead of shipping a hardcoded key in the bundle.
   */

  /**
   * Resolve the InnerTube API key from YouTube's runtime config.
   * @returns {string} InnerTube API key, or an empty string when unavailable
   */
  function getInnerTubeApiKey() {
    try {
      // Read `ytcfg` from the PAGE window: the sandbox `window` does not
      // carry YouTube's page globals (same reason extractViews reads
      // `ytInitialPlayerResponse` through getPageGlobal()).
      const page = getPageGlobal();
      const cfg = page.ytcfg;
      if (cfg && typeof cfg.get === 'function') {
        const k = cfg.get('INNERTUBE_API_KEY');
        if (k && typeof k === 'string') return k;
      }
      if (cfg?.data_?.INNERTUBE_API_KEY) {
        return /** @type {string} */ (cfg.data_.INNERTUBE_API_KEY);
      }
      if (page.yt?.config_?.INNERTUBE_API_KEY) {
        return /** @type {string} */ (page.yt.config_.INNERTUBE_API_KEY);
      }
    } catch (_e) {
      logS(_e);
    }
    return '';
  }

  const INNERTUBE_CLIENT_VERSION_FALLBACK = '2.20250312.01.00';

  /**
   * Get the current InnerTube client version dynamically from YouTube's config,
   * falling back to a hardcoded value if runtime extraction fails.
   * @returns {string} InnerTube client version
   */
  function getInnerTubeClientVersion() {
    try {
      // Try to extract from YouTube's runtime config (PAGE window).
      const page = getPageGlobal();
      const cfg = page.ytcfg;
      if (cfg && typeof cfg.get === 'function') {
        const version = cfg.get('INNERTUBE_CLIENT_VERSION');
        if (version && typeof version === 'string') return version;
      }
      // Try ytcfg.data_ directly
      if (cfg?.data_?.INNERTUBE_CLIENT_VERSION) {
        return /** @type {string} */ (cfg.data_.INNERTUBE_CLIENT_VERSION);
      }
      // Try yt.config_
      if (page.yt?.config_?.INNERTUBE_CLIENT_VERSION) {
        return /** @type {string} */ (page.yt.config_.INNERTUBE_CLIENT_VERSION);
      }
    } catch (_e) {
      logS(_e);
      // Extraction failed, use fallback
    }
    return INNERTUBE_CLIENT_VERSION_FALLBACK;
  }

  /**
   * @param {string} videoId
   * @returns {InnerTubeRequestBody} Request body
   */
  function createInnerTubeRequestBody(videoId) {
    return {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: getInnerTubeClientVersion(),
          hl: 'en',
          gl: 'US',
        },
      },
      videoId,
    };
  }

  /**
   * @param {InnerTubeRequestBody} body
   * @returns {InnerTubeFetchOptions} Fetch options
   */
  function createInnerTubeFetchOptions(body) {
    return {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-YouTube-Client-Name': '1',
        'X-YouTube-Client-Version': getInnerTubeClientVersion(),
      },
      body: JSON.stringify(body),
    };
  }

  /**
   * Depth-first search through an InnerTube response graph, returning the
   * first value its `pick` selector resolves from a visited node.
   * @template T
   * @param {unknown} root
   * @param {(record: Record<string, unknown>) => T | null} pick
   * @returns {T|null}
   */
  function findInResponseGraph_(root, pick) {
    /** @type {unknown[]} */
    const stack = [root];
    const seen = new WeakSet();
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object' || seen.has(node)) continue;
      seen.add(node);
      const record = /** @type {Record<string, unknown>} */ (node);
      const hit = pick(record);
      if (hit) return hit;
      for (const key of Object.keys(record)) stack.push(record[key]);
    }
    return null;
  }

  /**
   * Post to one InnerTube endpoint as the English web client.
   * @param {string} endpoint
   * @param {{ browseId?: string, continuation?: string, url?: string }} params
   * @returns {Promise<Response | null>} null without an API key
   */
  async function postInnerTube_(endpoint, params) {
    const apiKey = getInnerTubeApiKey();
    if (!apiKey) return null;
    const { context } = createInnerTubeRequestBody('');
    return fetchWithDeadline_(
      U.buildInnerTubeUrl(endpoint, { key: apiKey }),
      createInnerTubeFetchOptions({ context, ...params }),
      10000
    );
  }

  /**
   * Modern channel headers leave the About panel out and carry the token that
   * loads it.
   * @param {unknown} header - `header` of the channel's browse response
   * @returns {string|null}
   */
  function findAboutToken_(header) {
    return findInResponseGraph_(header, record => {
      const token = /** @type {{ token?: unknown } | undefined} */ (record.continuationCommand)
        ?.token;
      return typeof token === 'string' && token ? token : null;
    });
  }

  /**
   * @param {string|null} continuation
   * @returns {Promise<{ status: number, about: Record<string, unknown>|null }>}
   */
  async function fetchAboutPanel_(continuation) {
    if (!continuation) return { status: 200, about: null };
    const response = await postInnerTube_('browse', { continuation });
    if (!response?.ok) return { status: response?.status || 0, about: null };
    const about = findInResponseGraph_(await response.json(), record => {
      const panel = record.aboutChannelViewModel;
      return panel && typeof panel === 'object'
        ? /** @type {Record<string, unknown>} */ (panel)
        : null;
    });
    return { status: response.status, about };
  }

  /**
   * Read a count from YouTube's English text ("4.57M subscribers", "No views").
   * @param {unknown} text
   * @returns {ChannelCount|null} null when the text carries no count
   */
  function parseChannelCount_(text) {
    if (typeof text !== 'string') return null;
    if (/^no /i.test(text)) return { value: 0, rounded: null };
    const match = text.match(/^([\d.,]+)([KMB])?(?:\s|$)/);
    if (!match) return null;
    const unit = { K: 1e3, M: 1e6, B: 1e9 }[match[2] || ''] || 1;
    const value = Math.round(Number(match[1].replace(/,/g, '')) * unit);
    if (!Number.isFinite(value)) return null;
    return { value, rounded: unit > 1 ? match[1] + match[2] : null };
  }

  // The whole channel answer weighs megabytes, its About panel some 40 KB:
  // remember the way to the panel for the refreshes of the open channel.
  let knownPanel = { id: '', token: '' };

  /**
   * @param {string} id
   * @returns {Promise<{ status: number, about: Record<string, unknown>|null }>}
   */
  async function fetchAboutById_(id) {
    if (knownPanel.id === id) {
      const known = await fetchAboutPanel_(knownPanel.token);
      if (known.about) return known;
      knownPanel = { id: '', token: '' };
    }
    let browseId = id;
    if (!/^UC[\w-]{22}$/.test(id)) {
      const response = await postInnerTube_('navigation/resolve_url', {
        url: `https://www.youtube.com/${id.includes('/') ? id : `@${id}`}`,
      });
      browseId = response?.ok ? (await response.json())?.endpoint?.browseEndpoint?.browseId : '';
      if (!browseId) return { status: response?.status || 0, about: null };
    }
    const response = await postInnerTube_('browse', { browseId });
    if (!response?.ok) return { status: response?.status || 0, about: null };
    const token = findAboutToken_((await response.json())?.header);
    const panel = await fetchAboutPanel_(token);
    if (panel.about && token) knownPanel = { id, token };
    return panel;
  }

  /**
   * Channel numbers as YouTube itself publishes them: views and videos to the
   * last digit, subscribers rounded to three.
   * @param {string} id - Channel id, handle without "@", or "c/name", "user/name"
   * @returns {Promise<{ ok: boolean, status: number, data: ChannelStatsData | null }>}
   */
  async function fetchChannelStats(id) {
    const { status, about } = await fetchAboutById_(id);
    const stats = {
      subscribers: parseChannelCount_(about?.subscriberCountText),
      views: parseChannelCount_(about?.viewCountText),
      videos: parseChannelCount_(about?.videoCountText),
    };
    const known = stats.subscribers || stats.views || stats.videos;
    return { ok: Boolean(known), status, data: known ? stats : null };
  }

  // Shared with stats-channel.js: the banner counter shows the same channel and
  // the same numbers as the window.
  if (typeof window !== 'undefined') {
    window.YouTubePlusStats = Object.assign(window.YouTubePlusStats || {}, {
      fetchChannelStats,
      getChannelIdentifier,
    });
  }
  // Dock click registration key + stable per-button closure, so
  // repeated mountDock calls dedup to a single live registration.
  let statsDockKey = /** @type {symbol | null} */ (null);
  /** @type {WeakMap<HTMLElement, (e: Event) => void>} */
  const statsClickHandlers = new WeakMap();

  if (window.__ytpVideoStatsModuleInit) return;

  /** @type {YouTubePlusFeatureContext | null} */
  let videoStatsCtx = null;
  /** @type {((ctx: YouTubePlusFeatureContext) => void) | null} */
  let videoStatsEnter = null;
  /** @type {(() => void) | null} */
  let videoStatsExit = null;

  // Unified listener registration helper: uses cleanupManager, or falls back to
  // addEventListener. Declared at module scope (not inside initVideoStats)
  // because the module-scope registration below also uses it.
  /**
   * @param {EventTarget} target
   * @param {string} type
   * @param {EventListenerOrEventListenerObject} handler
   * @param {AddEventListenerOptions | boolean} [opts]
   */
  // Shared helper: delegates to YouTubeUtils.
  const registerListenerSafe =
    /** @type {(target: EventTarget, type: string, handler: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions | boolean) => symbol | null} */ (
      U.registerListenerSafe
    );

  /** @type {YouTubePlusFeatureDescriptor | null} */
  let DESCRIPTOR = null;

  // Locale-aware counter parsing. Handles localized display forms
  // ("1.234.567 Aufrufe", "1,2 тыс. просмотров", "1.2K", "1,2 млн", "0")
  // and returns an exact integer. Returns 0 for a real "0": the caller must
  // distinguish "no data" by a null/undefined check, never by truthiness.
  // Returns null when nothing numeric can be extracted.
  //
  // YouTube emits different single-letter suffixes per interface language
  // (Turkish "B" = bin, Indonesian "M" = miliar, Vietnamese "N/Tr/T"), and
  // Hindi counts scale by लाख/करोड़, which one shared table cannot resolve,
  // so the document language picks the table. The EN-style K/M/B fallback
  // applies only to English and unknown locales; unambiguous markers
  // (млн/тыс/Mio./mln/千/万/萬/만/億/亿/억…) stay in the shared fallback.
  /** @type {Record<string, Array<[RegExp, number]>>} */
  const LANG_SUFFIX_MARKERS_ = {
    en: [
      [/\bthousand\b/i, 1e3],
      [/\bmillion\b/i, 1e6],
      [/\bbillion\b/i, 1e9],
    ],
    ru: [
      [/млрд/i, 1e9],
      [/млн/i, 1e6],
      [/тыс\.?/i, 1e3],
    ],
    uk: [
      [/млрд/i, 1e9],
      [/млн/i, 1e6],
      [/тис\.?/i, 1e3],
    ],
    be: [
      [/млрд/i, 1e9],
      [/млн/i, 1e6],
      [/тыс\.?/i, 1e3],
    ],
    de: [
      [/mrd\.?/i, 1e9],
      [/mio\.?/i, 1e6],
      [/tsd\.?/i, 1e3],
    ],
    fr: [
      [/(?<=\d)\s*md\.?\b/i, 1e9],
      [/(?<=\d)\s*m\.?\b/i, 1e6],
      [/(?<=\d)\s*k\.?\b/i, 1e3],
    ],
    es: [
      // "1,2 mil M" is mil millones (1e9), which must win over plain "mil".
      [/\bmil\s*m\b/i, 1e9],
      [/\bmm\b/i, 1e9],
      [/\bmil\b/i, 1e3],
      [/(?<=\d)\s*m\.?\b/i, 1e6],
    ],
    pt: [
      [/\bbi\b/i, 1e9],
      [/\bmi\b/i, 1e6],
      [/\bmil\b/i, 1e3],
    ],
    it: [
      [/\bmrd\b|\bmld\b/i, 1e9],
      [/\bmln\b/i, 1e6],
      [/\bmila\b/i, 1e3],
    ],
    pl: [
      [/\bmld\b/i, 1e9],
      [/\bmln\b/i, 1e6],
      [/tys\.?/i, 1e3],
    ],
    nl: [
      [/\bmld\b/i, 1e9],
      [/\bmln\b/i, 1e6],
      [/(?<=\d)\s*k\.?\b/i, 1e3],
      [/\bdzd\.?/i, 1e3],
    ],
    ja: [
      [/億/i, 1e8],
      [/万/i, 1e4],
      [/千/i, 1e3],
    ],
    ko: [
      [/억/i, 1e8],
      [/만/i, 1e4],
      [/천/i, 1e3],
    ],
    'zh-cn': [
      [/亿/i, 1e8],
      [/万/i, 1e4],
      [/千/i, 1e3],
    ],
    'zh-tw': [
      [/億/i, 1e8],
      [/萬/i, 1e4],
      [/千/i, 1e3],
    ],
    tr: [
      [/(?<=\d)\s*mr\.?\b/i, 1e9],
      [/(?<=\d)\s*mn\.?\b/i, 1e6],
      [/(?<=\d)\s*b\b/i, 1e3],
      [/\bbin\b/i, 1e3],
    ],
    id: [
      [/(?<=\d)\s*m\.?\b/i, 1e9],
      [/\bjt\b/i, 1e6],
      [/\brb\b/i, 1e3],
    ],
    vi: [
      [/(?<=\d)\s*tr\b/i, 1e6],
      [/(?<=\d)\s*t\.?\b/i, 1e9],
      [/(?<=\d)\s*n\b/i, 1e3],
    ],
    hi: [
      [/करोड़/i, 1e7],
      [/लाख/i, 1e5],
      // Both the precomposed (ज़) and the combining-nukta spelling occur.
      [/हज़ार|हज़ार|हजार/i, 1e3],
    ],
    ar: [
      [/مليار/i, 1e9],
      [/مليون/i, 1e6],
      [/ألف/i, 1e3],
    ],
    bg: [
      [/млрд/i, 1e9],
      [/млн/i, 1e6],
      [/хил\.?/i, 1e3],
    ],
    kk: [
      [/млрд/i, 1e9],
      [/млн/i, 1e6],
      [/мың/i, 1e3],
    ],
    ky: [
      [/млрд/i, 1e9],
      [/млн/i, 1e6],
      [/миң/i, 1e3],
    ],
    uz: [
      [/mlrd/i, 1e9],
      [/mln/i, 1e6],
      [/ming/i, 1e3],
    ],
    az: [
      [/mlrd/i, 1e9],
      [/mln/i, 1e6],
      [/min/i, 1e3],
    ],
  };

  /** Shared fallback: unambiguous multi-letter markers, same for every language. */
  /** @type {Array<[RegExp, number]>} */
  const SHARED_SUFFIX_MARKERS_ = [
    [/billion/i, 1e9],
    [/million/i, 1e6],
    [/thousand/i, 1e3],
    [/млрд/i, 1e9],
    [/млн/i, 1e6],
    [/тыс\.?|тис\.?/i, 1e3],
    [/mrd\.?/i, 1e9],
    [/mio\.?/i, 1e6],
    [/\bbln\b/i, 1e9],
    [/\bmln\b/i, 1e6],
    [/\bmil\b/i, 1e3],
    [/\bkk\b/i, 1e3],
    [/千/i, 1e3],
    [/万|萬/i, 1e4],
    [/만/i, 1e4],
    [/億|亿/i, 1e8],
    [/억/i, 1e8],
  ];

  /** Interface language for suffix resolution, normalized to a table key. */
  function resolveCountLangKey_() {
    const raw = String(document?.documentElement?.lang || '').toLowerCase();
    if (!raw) return '';
    if (raw.startsWith('zh')) {
      return raw.includes('tw') || raw.includes('hant') ? 'zh-tw' : 'zh-cn';
    }
    return raw.split('-')[0];
  }

  /**
   * The PAGE window (userscript sandboxes wrap it; unsafeWindow is the real
   * one), where player data lives, not in the sandbox. Same pattern as
   * pip.js/download.js.
   * @returns {Window & typeof globalThis}
   */
  function getPageGlobal() {
    try {
      if (typeof unsafeWindow !== 'undefined') {
        const unwrapped = /** @type {{ wrappedJSObject?: unknown }} */ (unsafeWindow)
          .wrappedJSObject;
        if (unwrapped && typeof unwrapped === 'object')
          return /** @type {Window & typeof globalThis} */ (unwrapped);
        return unsafeWindow;
      }
    } catch (_e) {
      logS(_e);
    }
    return window;
  }

  /**
   * Player-supplied details are accepted only for the video currently on
   * screen, so a stale response for an earlier video cannot feed the current
   * card.
   * @param {PlayerResponseData['videoDetails'] | null | undefined} details
   * @param {string|null} currentVideoId
   * @returns {boolean}
   */
  function isOwnVideoDetails_(details, currentVideoId) {
    if (!details || typeof details !== 'object') return false;
    if (details.viewCount == null || details.viewCount === '') return false;
    return typeof details.videoId === 'string' && details.videoId === currentVideoId;
  }

  /**
   * Largest thousand-grouped integer in a string ("along with 12,345
   * others" → 12345), or null. Numbers without a separator group are
   * ignored so a fractional display value ("1,2 लाख") never becomes a
   * fake count.
   * @param {unknown} rawText
   * @returns {number|null}
   */
  function extractLargestInteger_(rawText) {
    if (rawText == null) return null;
    const runs = String(rawText).match(
      /\d{1,3}(?:[\s\u00a0\u202f,.']\d{3})+(?![\d\u00a0\u202f,.'])/g
    );
    if (!runs) return null;
    let best = null;
    for (const run of runs) {
      const num = Number(run.replace(/[\s\u00a0\u202f,.']/g, ''));
      if (Number.isFinite(num) && (best === null || num > best)) best = num;
    }
    return best;
  }

  /**
   * @param {string|null|undefined} rawText
   * @returns {string|null}
   */
  function normalizeLocalizedDigits_(rawText) {
    if (rawText == null) return null;
    const text = String(rawText)
      .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06f0-\u06f9]/g, d => String(d.charCodeAt(0) - 0x06f0))
      .replace(/\u066b/g, '.')
      .replace(/\u066c/g, ',')
      .trim();
    return text || null;
  }

  /**
   * @param {string} text
   * @param {Array<[RegExp, number]>} [markers]
   * @returns {{ multiplier: number, cleanText: string } | null}
   */
  function matchSuffixMarker_(text, markers) {
    for (const [re, mult] of markers || []) {
      if (re.test(text)) {
        return { multiplier: mult, cleanText: text.replace(re, ' ') };
      }
    }
    return null;
  }

  /**
   * @param {string} text
   * @returns {{ multiplier: number, cleanText: string }}
   */
  function resolveSingleLetterMultiplier_(text) {
    const letter = text.match(/(\d)\s*([kmb])\b/i);
    if (letter && letter.index != null) {
      const unit = letter[2].toLowerCase();
      const multiplier = unit === 'k' ? 1e3 : unit === 'm' ? 1e6 : 1e9;
      const cleanText =
        text.slice(0, letter.index + 1) + text.slice(letter.index + letter[0].length);
      return { multiplier, cleanText };
    }
    return { multiplier: 1, cleanText: text };
  }

  /**
   * @param {string} text
   * @param {string} langKey
   * @returns {{ multiplier: number, cleanText: string }}
   */
  function resolveCountMultiplier_(text, langKey) {
    const langMarkers = LANG_SUFFIX_MARKERS_[langKey];
    const matched =
      matchSuffixMarker_(text, langMarkers) || matchSuffixMarker_(text, SHARED_SUFFIX_MARKERS_);
    if (matched) return matched;

    if (!langMarkers || langKey === 'en') {
      return resolveSingleLetterMultiplier_(text);
    }
    return { multiplier: 1, cleanText: text };
  }

  /**
   * @param {string} run
   * @returns {string}
   */
  function normalizeNumericRun_(run) {
    const hasComma = run.includes(',');
    const hasDot = run.includes('.');
    if (hasComma && hasDot) {
      if (run.lastIndexOf(',') > run.lastIndexOf('.')) {
        return run.replace(/\./g, '').replace(',', '.');
      }
      return run.replace(/,/g, '');
    }
    if (hasComma || hasDot) {
      const sep = hasComma ? ',' : '.';
      const parts = run.split(sep);
      const grouped = parts.length > 2 || (parts.length === 2 && parts[1].length === 3);
      return grouped ? parts.join('') : run.replace(sep, '.');
    }
    return run;
  }

  /**
   * @param {string|null|undefined} rawText
   * @returns {number|null}
   */
  function parseLocalizedCount_(rawText) {
    const text = normalizeLocalizedDigits_(rawText);
    if (!text) return null;

    const { multiplier, cleanText } = resolveCountMultiplier_(text, resolveCountLangKey_());
    const runs = cleanText.match(/\d[\d.,\s]*\d|\d/g);
    if (!runs || runs.length === 0) return null;
    const run = runs.sort((a, b) => b.length - a.length)[0].replace(/\s+/g, '');

    const normalized = normalizeNumericRun_(run);
    const num = Number(normalized);
    if (!Number.isFinite(num)) return null;
    return Math.round(num * multiplier);
  }

  /**
   * Whether a count is written with a unit ("2.4M"), so its last digits are unknown.
   * @param {string|null|undefined} rawText
   * @returns {boolean}
   */
  function isShortenedCount_(rawText) {
    const text = normalizeLocalizedDigits_(rawText);
    return text ? resolveCountMultiplier_(text, resolveCountLangKey_()).multiplier > 1 : false;
  }

  const initVideoStats = () => {
    if (window.__ytpVideoStatsModuleInit) return;
    window.__ytpVideoStatsModuleInit = true;
    const _setSafeHTML = U.setSafeHTML;
    const setTimeout_ = setTimeout.bind(window);

    // Shared helpers from YouTubeUtils
    const utils = U;
    const $ = utils.$;
    const $$ = utils.$$;

    // Shared translation helper, declared before "inject now" so
    // addSettingsUI() doesn't hit TDZ on `t`.
    const t = U.t;

    // Settings state needed by addSettingsUI(), which runs via retry scheduler
    // even on Studio (before the isStudioPage guard returns).
    const SETTINGS_KEY = 'enableStatsButton';
    const STATS_ICON_ID = 'yp-stats-universal-icon';
    const STATS_ICON_SELECTOR = `#${STATS_ICON_ID}, .shortsStats, .videoStats:not(.vision-dock-btn)[data-yp-stats-icon="true"], .videoStats:not(.vision-dock-btn)`;

    /** @returns {boolean} the stats-button flag from the settings store */
    const isStatsButtonEnabled = () =>
      window.YouTubePlusSettingsStore?.get?.(SETTINGS_KEY) !== false;

    let statsButtonEnabled = isStatsButtonEnabled();

    let statsInitialized = false;

    const isStatsRelevant = () => {
      const path = location.pathname || '';
      if (path === '/watch' || path.startsWith('/shorts') || U.isLiveWatchRoute?.()) return true;
      return U.isChannelPage?.(location.href);
    };

    // Shared translation helper from YouTubeUtils
    const escapeHtml = window.YouTubeSafeDOM?.escapeHTML || window.YouTubeUtils?.escapeHTML;

    let previousUrl = location.href;
    let isChecking = false;
    const channelFeatures = {
      hasStreams: false,
      hasShorts: false,
    };

    /** @type {StatsRateLimiter} */
    const rateLimiter = {
      requests: new Map(),
      maxRequests: 10,
      maxKeys: 100,
      timeWindow: 60000, // 1 minute

      /**
       * Check if request is allowed
       * @param {string} key - Request identifier
       * @returns {boolean} Whether request is allowed
       */
      canRequest: (/** @type {string} */ key) => {
        const now = Date.now();
        const requests = rateLimiter.requests.get(key) || [];

        // Remove old requests outside time window
        const recentRequests = requests.filter(
          (/** @type {number} */ time) => now - time < rateLimiter.timeWindow
        );

        if (recentRequests.length >= rateLimiter.maxRequests) {
          window.YouTubePlusLogger?.warn?.(
            'Stats',
            `Rate limit exceeded for ${key}. Max ${rateLimiter.maxRequests} requests per minute.`
          );
          return false;
        }

        recentRequests.push(now);
        rateLimiter.requests.set(key, recentRequests);

        // Evict oldest keys if map grows too large
        if (rateLimiter.requests.size > rateLimiter.maxKeys) {
          const firstKey = rateLimiter.requests.keys().next().value;
          if (typeof firstKey === 'string') {
            rateLimiter.requests.delete(firstKey);
          }
        }
        return true;
      },

      /**
       * Clear rate limiter state
       */
      clear: () => {
        rateLimiter.requests.clear();
      },
    };

    /**
     * Inject video stats CSS once
     * @returns {void}
     * @private
     */
    function addStyles() {
      videoStatsCtx?.style('stats', getStatsStyles_('stats'));
    }

    let statsModalStylesAdded = false;

    /**
     * Inject the stats modal CSS right before the modal is inserted, so a
     * page that never opens it costs nothing for its rules.
     * @returns {void}
     */
    function ensureStatsModalStyles() {
      if (statsModalStylesAdded || !videoStatsCtx) return;
      statsModalStylesAdded = true;
      // The window shares its glass with the other windows.
      window.YouTubeUtils?.StyleManager?.add?.('ui', getStatsStyles_('ui'));
      videoStatsCtx.style('stats-modal', getStatsStyles_('stats-modal'));
    }

    /**
     * Validate if a string is a valid YouTube video ID
     * @param {string} id - Video ID to validate
     * @returns {boolean} True if valid
     */
    // Local validation; YouTubeSafeDOM.isValidVideoId is the primary implementation.
    const isValidVideoId = /** @type {(id: string | null) => boolean} */ (
      window.YouTubeSafeDOM?.isValidVideoId ||
        /** @type {(id: string | null) => boolean} */ (
          id => !!id && /^[a-zA-Z0-9_-]{11}$/.test(/** @type {string} */ (id))
        )
    );

    /**
     * Watch URL for a video ID taken from the current page.
     * @returns {string|null} Full YouTube watch URL or null
     */
    function getVideoIdFromParams() {
      const videoId = U.getVideoIdFromUrl(window.location.href);
      return isValidVideoId(videoId) ? `https://www.youtube.com/watch?v=${videoId}` : null;
    }

    /**
     * Shorts URL for a video ID taken from the given shorts URL.
     * @param {string} url
     * @returns {string|null} Full YouTube shorts URL or null
     */
    function getVideoIdFromShorts(url) {
      const videoId = U.getVideoIdFromUrl(url);
      if (isValidVideoId(videoId)) {
        return `https://www.youtube.com/shorts/${videoId}`;
      }
      return null;
    }

    /**
     * Determine the current YouTube video URL from query params or shorts path
     * @returns {string|null} Full YouTube video/shorts URL or null
     */
    function getCurrentVideoUrl() {
      const url = window.location.href;

      // Validate the host is YouTube itself or a subdomain, not a look-alike.
      if (!/(^|\.)youtube\.com$/.test(window.location.hostname || '')) {
        return null;
      }

      // Shorts pages keep the /shorts/ form; everything else uses ?v=
      if ((window.location.pathname || '').startsWith('/shorts/')) {
        return getVideoIdFromShorts(url);
      }

      return getVideoIdFromParams();
    }

    /**
     * @param {string} url - URL to validate
     * @returns {boolean} True if valid YouTube URL
     */
    function validateYouTubeUrl(url) {
      if (!url || typeof url !== 'string') {
        return false;
      }

      try {
        const parsedUrl = new URL(url);
        if (parsedUrl.hostname !== 'www.youtube.com' && parsedUrl.hostname !== 'youtube.com') {
          window.YouTubePlusLogger?.warn?.('Stats', 'Invalid domain for channel check');
          return false;
        }
        return true;
      } catch (error) {
        logS(error);
        U.logError?.('Stats', 'Invalid URL for channel check', error);
        return false;
      }
    }

    /**
     * Fetch channel page HTML with timeout
     * @param {string} url - URL to fetch
     * @returns {Promise<string|null>} HTML content or null on error
     */
    async function fetchChannelHtml(url) {
      // Validate URL is from YouTube domain before fetching
      try {
        const parsed = new URL(url);
        const hostname = parsed.hostname.toLowerCase();
        if (
          hostname !== 'www.youtube.com' &&
          hostname !== 'youtube.com' &&
          hostname !== 'm.youtube.com'
        ) {
          window.YouTubePlusLogger?.warn?.('Stats', 'Blocked fetch to non-YouTube URL:', hostname);
          return null;
        }
      } catch (_e) {
        logS(_e);
        return null;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout_(() => controller.abort(), 10000); // 10 second timeout

      try {
        const response = await fetch(url, {
          credentials: 'same-origin',
          signal: controller.signal,
          headers: {
            Accept: 'text/html',
          },
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          window.YouTubePlusLogger?.warn?.(
            'Stats',
            `HTTP ${response.status} when checking channel tabs`
          );
          return null;
        }

        const html = await response.text();

        // Limit response size to prevent memory issues
        if (html.length > 5000000) {
          // 5MB limit
          window.YouTubePlusLogger?.warn?.('Stats', 'Response too large, skipping parse');
          return null;
        }

        return html;
      } catch (error) {
        logS(error);
        if (error instanceof Error && error.name === 'AbortError') {
          window.YouTubePlusLogger?.warn?.('Stats', 'Channel check timed out');
        }
        throw error;
      }
    }

    /**
     * Extract YouTube initial data from HTML
     * @param {string} html - HTML content
     * @returns {ChannelBrowseData | null} Parsed YouTube data or null
     */
    function extractYouTubeData(html) {
      const match = html.match(/var ytInitialData = (.+?);<\/script>/);

      if (!match?.[1]) {
        return null;
      }

      try {
        return JSON.parse(match[1]);
      } catch (parseError) {
        logS(parseError);
        U.logError?.('Stats', 'Failed to parse ytInitialData', parseError);
        return null;
      }
    }

    /**
     * Extract tab URL from tab renderer
     * @param {ChannelTabRenderer} tab
     * @returns {string|null} Tab URL or null
     */
    function getTabUrl(tab) {
      return tab?.tabRenderer?.endpoint?.commandMetadata?.webCommandMetadata?.url || null;
    }

    /**
     * Check if tab matches a URL pattern
     * @param {string} url - Tab URL
     * @param {RegExp} pattern - Pattern to match
     * @returns {boolean} True if matches
     */
    function tabMatches(url, pattern) {
      return typeof url === 'string' && pattern.test(url);
    }

    /**
     * Analyze channel tabs for presence of streams and shorts
     * @param {ChannelBrowseData} data
     * @returns {{hasStreams: boolean, hasShorts: boolean}} Tab analysis result
     */
    /**
     * Check if tab is a streams tab
     * @param {string} tabUrl
     * @returns {boolean} True if streams tab
     */
    function isStreamsTab(tabUrl) {
      return tabMatches(tabUrl, /\/streams$/);
    }

    /**
     * Check if tab is a shorts tab
     * @param {string} tabUrl
     * @returns {boolean} True if shorts tab
     */
    function isShortsTab(tabUrl) {
      return tabMatches(tabUrl, /\/shorts$/);
    }

    /**
     * Check if both streams and shorts are found
     * @param {boolean} hasStreams - Has streams flag
     * @param {boolean} hasShorts - Has shorts flag
     * @returns {boolean} True if both found
     */
    function hasBothContentTypes(hasStreams, hasShorts) {
      return hasStreams && hasShorts;
    }

    /**
     * Update content type flags based on tab URL
     * @param {string} tabUrl
     * @param {ChannelFeatureFlags} flags - Flags object with hasStreams and hasShorts
     */
    function updateContentTypeFlags(
      /** @type {string} */ tabUrl,
      /** @type {ChannelFeatureFlags} */ flags
    ) {
      if (!flags.hasStreams && isStreamsTab(tabUrl)) {
        flags.hasStreams = true;
      }
      if (!flags.hasShorts && isShortsTab(tabUrl)) {
        flags.hasShorts = true;
      }
    }

    /**
     * Analyze channel tabs to determine available content types
     * @param {ChannelBrowseData} data
     * @returns {{hasStreams: boolean, hasShorts: boolean}} Analysis result
     */
    function analyzeChannelTabs(data) {
      const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
      const flags = { hasStreams: false, hasShorts: false };

      for (const tab of tabs) {
        const tabUrl = getTabUrl(tab);
        if (!tabUrl) continue;

        updateContentTypeFlags(tabUrl, flags);

        // Early exit if both found
        if (hasBothContentTypes(flags.hasStreams, flags.hasShorts)) break;
      }

      return flags;
    }

    /**
     * Refresh stats menu after checking tabs
     */
    function refreshStatsMenu() {
      const existingMenu = document.querySelector('.stats-menu-container');
      if (existingMenu) {
        removeStatsNode_(existingMenu);
        createStatsMenu();
      }
    }

    /**
     * Check channel tabs with rate limiting and enhanced security
     * @param {string} url - Channel URL to check
     * @returns {Promise<void>}
     */
    async function checkChannelTabs(url) {
      if (isChecking) return;

      // Validate URL
      if (!validateYouTubeUrl(url)) {
        return;
      }

      // Rate limiting
      if (!rateLimiter.canRequest('checkChannelTabs')) {
        return;
      }

      isChecking = true;
      try {
        const html = await fetchChannelHtml(url);
        if (!html) return;

        const data = extractYouTubeData(html);
        if (!data) return;

        const flags = analyzeChannelTabs(data);
        if (flags.hasStreams || flags.hasShorts) {
          window.YouTubePlusLogger?.info?.('Stats', 'Channel tabs:', {
            hasStreams: flags.hasStreams,
            hasShorts: flags.hasShorts,
          });
        }

        refreshStatsMenu();
      } catch (error) {
        logS(error);
        U.logError?.('Stats', 'Channel tab check failed', error);
      } finally {
        isChecking = false;
      }
    }

    /**
     * Check for URL changes with debouncing. The channel tab analysis belongs
     * to `handleNavigate`, which also runs on every finished navigation; this
     * path only refreshes the button so a transition never checks twice.
     */
    const runUrlChangeCheck = () => {
      const currentUrl = location.href;
      if (currentUrl !== previousUrl) {
        previousUrl = currentUrl;
        checkAndInsertIcon();
      }
    };

    const checkUrlChange = U.debounce(runUrlChangeCheck, 300);

    function createStatsIcon() {
      const icon = document.createElement('button');
      icon.type = 'button';
      // universal icon matching YouTube player buttons
      icon.className = 'ytp-button videoStats yp-stats-button';
      icon.id = STATS_ICON_ID;
      icon.setAttribute('data-yp-stats-icon', 'true');
      icon.setAttribute('data-yp-tip', U.t?.('videoStats') || 'Video Stats');
      icon.setAttribute('aria-label', U.t?.('videoStats') || 'Video Stats');
      _setSafeHTML(icon, BAR_CHART_ICON_SVG);

      window.YouTubePlusCleanupManager?.registerListener?.(
        icon,
        'click',
        e => {
          e.preventDefault();
          e.stopPropagation();
          const videoUrl = getCurrentVideoUrl();
          if (videoUrl) {
            const videoId = U.getVideoIdFromUrl(videoUrl);
            if (videoId) {
              openStatsModal('video', videoId);
            }
          }
        },
        undefined,
        false
      );

      return icon;
    }

    /**
     * Find target container for stats button
     * @returns {Element|null}
     */
    function findStatsMountTarget() {
      const isShorts = (window.location.pathname || '').startsWith('/shorts');
      if (isShorts) {
        const dlBtn = document.querySelector('.yp-shorts-download');
        if (dlBtn?.parentElement) return dlBtn.parentElement;
        const root = U.getShortsReel();
        if (!root) return null;
        const likeEl = root.querySelector(
          'like-button-view-model, #like-button, button[aria-label*="Like" i]:not([aria-label*="Dislike" i]):not(.yp-shorts-dislike-btn), button[aria-label*="Нравится" i]:not([aria-label*="Не нравится" i])'
        );
        const likeAnchor =
          likeEl?.closest?.(
            'like-button-view-model, #like-button, reel-action-view-model, ytw-reel-action-view-model, [class*="ReelActionViewModel"]'
          ) || likeEl;
        if (likeAnchor?.parentElement) return likeAnchor.parentElement;
        return root.querySelector(
          'ytwReelActionBarViewModelHostDesktop, ytwReelActionBarViewModelHost, [class*="ytwReelActionBarViewModelHost"], reel-action-bar-view-model, ytd-reel-player-overlay-renderer #actions, #actions'
        );
      }

      const controls = $('.ytp-right-controls');
      const isWatch = window.YouTubeUtils?.isWatchPage?.(window.location.href) ?? false;
      if (controls && isWatch) return controls;

      return null;
    }

    /**
     * Disconnect a stats node's tracked listeners/observers before removing it.
     * @param {Element | null | undefined} el
     */
    function removeStatsNode_(el) {
      if (!el) return;
      window.YouTubePlusCleanupManager?.disconnectForElement?.(el);
      el.remove();
    }

    function clearStatsIcons_() {
      document.querySelectorAll(STATS_ICON_SELECTOR).forEach(removeStatsNode_);
    }

    /**
     * @param {NodeListOf<Element> | Element[]} existingIcons
     * @param {Element | null} keepIcon
     */
    function removeDuplicateStatsIcons_(existingIcons, keepIcon) {
      if (existingIcons.length <= 1) return;
      existingIcons.forEach(icon => {
        if (icon !== keepIcon) {
          removeStatsNode_(icon);
        }
      });
    }

    /**
     * @param {Element} statsIcon
     * @param {Element} target
     * @param {boolean} isShorts
     */
    function positionStatsIcon_(statsIcon, target, isShorts) {
      if (isShorts) {
        const dlBtn = target.querySelector('.yp-shorts-download');
        if (dlBtn) {
          if (dlBtn.nextElementSibling !== statsIcon) {
            dlBtn.insertAdjacentElement('afterend', statsIcon);
          }
          return;
        }
      }
      if (statsIcon.parentNode !== target) {
        target.insertBefore(statsIcon, target.firstChild);
      }
    }

    /**
     * Insert the universal stats icon into player controls or Shorts action bar
     * @returns {void}
     */
    function insertUniversalIcon() {
      if (!statsButtonEnabled) return;

      const target = findStatsMountTarget();
      if (!target) {
        clearStatsIcons_();
        return;
      }

      // In Vision the button is in the dock over the video.
      if (window.YouTubePlusDesignSystem?.getThemeVariant?.() === 'vision') {
        clearStatsIcons_();
        return;
      }

      const existingIcons = Array.from(document.querySelectorAll(STATS_ICON_SELECTOR));
      let statsIcon = /** @type {HTMLElement | null} */ (document.getElementById(STATS_ICON_ID));
      if (!statsIcon && existingIcons.length > 0) {
        statsIcon = /** @type {HTMLElement} */ (existingIcons[0]);
      }
      removeDuplicateStatsIcons_(existingIcons, statsIcon);

      if (!statsIcon) {
        statsIcon = createStatsIcon();
      }
      const isShorts = (window.location.pathname || '').startsWith('/shorts');
      statsIcon.id = STATS_ICON_ID;
      statsIcon.className = isShorts
        ? 'shortsStats yp-stats-button'
        : 'ytp-button videoStats yp-stats-button';
      statsIcon.setAttribute('data-yp-stats-icon', 'true');

      positionStatsIcon_(statsIcon, target, isShorts);
    }

    // YouTube's own button look under its older and its current class names.
    const NATIVE_BUTTON_CLASSES =
      'yt-spec-button-shape-next yt-spec-button-shape-next--outline yt-spec-button-shape-next--mono yt-spec-button-shape-next--size-m ' +
      'ytSpecButtonShapeNextHost ytSpecButtonShapeNextTonal ytSpecButtonShapeNextMono ytSpecButtonShapeNextSizeM';

    /**
     * Build a YouTube-style button with SVG icon and text
     * @param {string} text - Button label
     * @param {string} svgPath - SVG path data
     * @param {string} viewBox - SVG viewBox
     * @param {string} className - Base CSS class name
     * @param {() => void} onClick - Click handler
     * @returns {HTMLElement} button-view-model element
     */
    function createButton(
      /** @type {string} */ text,
      /** @type {string} */ svgPath,
      /** @type {string} */ viewBox,
      /** @type {string} */ className,
      /** @type {() => void} */ onClick
    ) {
      const buttonViewModel = document.createElement('button-view-model');
      buttonViewModel.className = `yt-spec-button-view-model ${className}-view-model`;

      const button = document.createElement('button');
      button.className = `${NATIVE_BUTTON_CLASSES} ${className}-button`;
      button.setAttribute('aria-disabled', 'false');
      button.setAttribute('aria-label', text);
      button.classList.add('yp-stats-btn');

      window.YouTubePlusCleanupManager?.registerListener?.(
        button,
        'click',
        (/** @type {MouseEvent} */ e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick();
        },
        undefined,
        false
      );

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', viewBox);
      svg.classList.add('yp-stats-icon');

      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', svgPath);
      svg.appendChild(path);

      const buttonText = document.createElement('div');
      buttonText.className = `yt-spec-button-shape-next__button-text-content ${className}-text`;
      buttonText.textContent = text;
      buttonText.classList.add('yp-stats-btn-text');

      const touchFeedback = createTouchFeedbackShape_();
      touchFeedback.classList.add('yp-stats-touch-feedback');

      button.appendChild(svg);
      button.appendChild(buttonText);
      button.appendChild(touchFeedback);
      buttonViewModel.appendChild(button);

      return buttonViewModel;
    }

    /**
     * Fetch video stats from InnerTube API (more complete data)
     * @param {string} videoId
     * @returns {Promise<VideoStatsData|null>} Video stats with views, likes, country, monetization
     */
    /**
     * Extract best thumbnail URL from details
     * @param {PlayerResponseData['videoDetails']} details
     * @returns {string|null} Thumbnail URL
     */
    function extractThumbnailUrl(details) {
      const thumbnails = details?.thumbnail?.thumbnails;
      return thumbnails?.[thumbnails.length - 1]?.url || null;
    }

    /**
     * Parse video stats from InnerTube response
     * @param {PlayerResponseData} data - InnerTube response data
     * @returns {VideoStatsData} Parsed video stats
     */
    function parseVideoStatsFromResponse(data) {
      const details = data?.videoDetails || {};
      const microformat = data?.microformat?.playerMicroformatRenderer || {};

      // Extract channel handle from ownerProfileUrl (e.g. "/@handle" → "@handle")
      const ownerProfileUrl = microformat.ownerProfileUrl || microformat.ownerUrls?.[0] || '';
      const handleMatch = ownerProfileUrl.match(/\/@([\w.-]+)/);
      const authorHandle = handleMatch ? `@${handleMatch[1]}` : null;

      return {
        videoId: details.videoId,
        title: details.title,
        author: details.author || null,
        authorHandle: authorHandle,
        views: details.viewCount ? parseInt(details.viewCount, 10) : null,
        likes: null, // Will be fetched separately
        thumbnail: extractThumbnailUrl(details),
        duration: details.lengthSeconds,
        country: null, // Fetched separately from channel browse (availableCountries is geo-restriction, not creator country)
        monetized: microformat.isFamilySafe !== undefined,
        channelId: details.channelId,
      };
    }

    /**
     * Fetch the channel creator's country from InnerTube browse API
     * @param {string} channelId - YouTube channel ID (UCxxxx)
     * @returns {Promise<string|null>} Country code/name or null
     */
    async function fetchChannelCountryFromInnerTube(channelId) {
      if (!channelId) return null;
      try {
        const response = await postInnerTube_('browse', { browseId: channelId });
        if (!response?.ok) return null;
        const data = await response.json();
        // Try multiple header paths: YouTube returns c4TabbedHeaderRenderer for
        // older-UI channels and pageHeaderRenderer for newer-UI channels.
        // Also check frameworkUpdates mutations for new-UI country metadata.
        const country =
          data?.header?.c4TabbedHeaderRenderer?.country ||
          data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.find?.(
            (/** @type {{ text?: { content?: string } } | undefined} */ p) =>
              p?.text?.content?.length === 2
          )?.text?.content ||
          (() => {
            const mutations = data?.frameworkUpdates?.entityBatchUpdate?.mutations || [];
            for (const m of mutations) {
              const c =
                m?.payload?.channelHeaderMetadataEntityViewModel?.country ||
                m?.payload?.channelBasicInfoEntityViewModel?.country;
              if (c) return c;
            }
            return null;
          })();
        if (country) return country;

        const aboutCountry = (await fetchAboutPanel_(findAboutToken_(data.header))).about?.country;
        return typeof aboutCountry === 'string' && aboutCountry ? aboutCountry : null;
      } catch (_e) {
        logS(_e);
        return null;
      }
    }

    /**
     * @param {string} videoId
     * @returns {Promise<VideoStatsData|null>} Video stats or null
     */
    async function fetchVideoStatsInnerTube(videoId) {
      if (!videoId) return null;

      try {
        const apiKey = getInnerTubeApiKey();
        if (!apiKey) {
          window.YouTubePlusLogger?.warn?.(
            'Stats',
            'InnerTube API key is unavailable from ytcfg; skipping the stats request'
          );
          return null;
        }
        const url = U.buildInnerTubeUrl('player', { key: apiKey });
        const response = await fetchWithDeadline_(
          url,
          createInnerTubeFetchOptions(createInnerTubeRequestBody(videoId)),
          10000
        );

        if (!response.ok) {
          window.YouTubePlusLogger?.warn?.('Stats', `InnerTube API failed:`, response.status);
          return null;
        }

        const data = await response.json();
        const stats = parseVideoStatsFromResponse(data);

        // Fetch the creator country from YouTube's own browse API only.
        if (stats.channelId) {
          stats.country = await fetchChannelCountryFromInnerTube(stats.channelId);
        }

        return stats;
      } catch (error) {
        logS(error);
        window.YouTubePlusLogger?.error?.('Stats', 'InnerTube fetch error:', error);
        return null;
      }
    }

    /**
     * Fetch video or channel stats from API (combines InnerTube + RYD)
     * @param {string} type - 'video' or 'channel'
     * @param {string} id - Video ID or Channel ID
     * @returns {Promise<{ ok: boolean, status: number, data: VideoStatsData | ChannelStatsData | null, url?: string }>} Stats data or null on error
     */
    async function fetchStats(type, id) {
      if (!id) return { ok: false, status: 0, data: null };

      try {
        if (type === 'video') {
          // Use InnerTube API for video data
          const videoData = await fetchVideoStatsInnerTube(id);
          if (!videoData) {
            return { ok: false, status: 404, data: null };
          }

          // Fetch likes/dislikes from RYD API
          const dislikeData = await fetchDislikesData(id);
          if (dislikeData) {
            videoData.likes = dislikeData.likes;
            videoData.dislikes = dislikeData.dislikes;
            videoData.rating = dislikeData.rating;
          }

          return { ok: true, status: 200, data: videoData };
        }

        return await fetchChannelStats(id);
      } catch (error) {
        logS(error);
        U.logError?.('Stats', `Failed to fetch ${type} stats`, error);
        return { ok: false, status: 0, data: null };
      }
    }

    /**
     * Attempt to read basic video stats from the current page DOM as a fallback
     * Returns an object with views, likes, comments, subscribers when available
     */
    /**
     * @param {PlayerResponseData['videoDetails'] | null | undefined} details
     * @param {string|null} currentVideoId
     * @returns {number|null}
     */
    function extractViewsFromDetails_(details, currentVideoId) {
      if (!isOwnVideoDetails_(details, currentVideoId)) return null;
      const count = Number(details?.viewCount);
      return Number.isFinite(count) ? count : null;
    }

    /**
     * @param {(Window & typeof globalThis & { ytInitialPlayerResponse?: PlayerResponseData }) | null | undefined} pageGlobal
     * @param {string|null} currentVideoId
     * @returns {number|null}
     */
    function extractViewsFromPlayer_(pageGlobal, currentVideoId) {
      const doc = pageGlobal?.document || document;
      const playerId = U.isShortsRoute?.() ? 'shorts-player' : 'movie_player';
      const playerEl = /** @type {(HTMLElement & { wrappedJSObject?: unknown }) | null} */ (
        doc.getElementById?.(playerId) || document.getElementById(playerId)
      );
      const livePlayer =
        /** @type {(HTMLElement & { getPlayerResponse?: () => PlayerResponseData | null | undefined }) | null} */ (
          playerEl?.wrappedJSObject || playerEl
        );
      let liveDetails = null;
      try {
        liveDetails = livePlayer?.getPlayerResponse?.()?.videoDetails;
      } catch (_e) {
        // page player object denied or not ready (cross-context access)
        logS(_e);
      }
      const liveViews = extractViewsFromDetails_(liveDetails, currentVideoId);
      if (liveViews != null) return liveViews;

      const initialDetails = pageGlobal?.ytInitialPlayerResponse?.videoDetails;
      return extractViewsFromDetails_(initialDetails, currentVideoId);
    }

    /**
     * The number on a button of the Shorts action bar. The button shows a short
     * form ("9.3K"); its label often has the whole number.
     * @param {Element | null | undefined} item
     * @returns {{ count: number, rounded: boolean } | null}
     */
    function readShortsCount_(item) {
      const shown = item?.textContent;
      const count = parseLocalizedCount_(shown);
      if (count == null) return null;
      if (!isShortenedCount_(shown)) return { count, rounded: false };
      const label = item?.querySelector('button')?.getAttribute('aria-label');
      const exact = extractLargestInteger_(label);
      return exact != null && exact >= count * 0.9
        ? { count: exact, rounded: false }
        : { count, rounded: true };
    }

    /**
     * The numbers of the short on screen. The page of the last video stays in
     * the document with its own title and counts, so only the short is read.
     * @returns {PageStatsData|null}
     */
    function getShortsPageStats_() {
      const reel = U.getShortsReel();
      if (!reel) return null;
      const bar = reel.querySelector('reel-action-bar-view-model');
      const views = extractViewsFromPlayer_(getPageGlobal(), U.getVideoIdFromLocation?.() ?? null);
      const likes = readShortsCount_(bar?.querySelector('like-button-view-model'));
      // The comments button is the first plain button of the bar.
      const comments = readShortsCount_(bar?.querySelector(':scope > button-view-model'));
      const title = reel.querySelector('yt-shorts-video-title-view-model')?.textContent?.trim();
      return {
        ...(views == null ? {} : { views }),
        ...(likes && { likes: likes.count }),
        ...(comments && { comments: comments.count, commentsRounded: comments.rounded }),
        ...(title && { title }),
      };
    }

    /**
     * Get video stats from current page DOM
     * Refactored to use helper functions and reduce complexity
     * @returns {PageStatsData|null} Stats object or null
     */
    function getPageVideoStats() {
      if (U.isShortsRoute?.()) return getShortsPageStats_();
      // Extraction is DOM-based, with exact numbers taken from the player response when available.
      const fallbackHelpers = {
        extractViews() {
          const currentVideoId = U.getVideoIdFromLocation?.();
          const viewsFromPlayer = extractViewsFromPlayer_(getPageGlobal(), currentVideoId);
          if (viewsFromPlayer != null) return { views: viewsFromPlayer };

          const el = $('yt-view-count-renderer, #count .view-count');
          const text = el?.textContent ? el.textContent.trim() : '';
          const views = parseLocalizedCount_(text);
          return views == null ? {} : { views };
        },
        extractLikes() {
          const btn =
            $('like-button-view-model button[aria-label]') ||
            $('#segmented-like-button button[aria-label]') ||
            $('ytd-toggle-button-renderer button[aria-label]') ||
            $('ytd-toggle-button-renderer[is-icon-button] yt-formatted-string') ||
            $(
              '#top-level-buttons-computed ytd-toggle-button-renderer:first-child yt-formatted-string'
            );
          const label = btn?.getAttribute?.('aria-label') || '';
          const exact = extractLargestInteger_(label);
          if (exact != null) return { likes: exact };
          const text = btn?.textContent ? btn.textContent.trim() : '';
          const likes = parseLocalizedCount_(text);
          return likes == null ? {} : { likes };
        },
        extractDislikes() {
          return {};
        },
        extractComments() {
          const header = $(
            '#count > ytd-comment-thread-renderer, ytd-comments-header-renderer #count'
          );
          const exact = parseLocalizedCount_(header?.textContent);
          if (exact != null) return { comments: exact };
          // The header has only its title until the comments load. The comments
          // panel has the number from the start, rounded ("2.4M"). After a
          // navigation it belongs to the video just left until the watch page
          // carries the new id.
          const watch = $('ytd-watch-flexy');
          const videoId = U.getVideoIdFromLocation?.();
          if (!videoId || watch?.getAttribute('video-id') !== videoId) return {};
          const text = $(
            'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"] #contextual-info'
          )?.textContent;
          const comments = parseLocalizedCount_(text);
          return comments == null ? {} : { comments, commentsRounded: isShortenedCount_(text) };
        },
        extractSubscribers() {
          const el = $('#owner-sub-count, #subscriber-count');
          const text = el?.textContent ? el.textContent.trim() : '';
          return text ? { subscribers: text } : {};
        },
        extractThumbnail() {
          const meta = /** @type {{ href?: string, content?: string } | null} */ (
            $('link[rel="image_src"]') || $('meta[property="og:image"]')
          );
          const url = meta && (meta.href || meta.content) ? meta.href || meta.content : null;
          return url ? { thumbnail: url } : {};
        },
        extractTitle() {
          const el = $('h1.title yt-formatted-string') || $('h1');
          const text = el?.textContent ? el.textContent.trim() : '';
          return text ? { title: text } : {};
        },
        extractAuthor() {
          const handleEl =
            $('ytd-video-owner-renderer #channel-handle') ||
            $('ytd-video-owner-renderer yt-formatted-string.ytd-channel-name a') ||
            $('#owner ytd-channel-name a') ||
            $('ytd-video-owner-renderer #owner-name a');
          const handleText = handleEl?.textContent?.trim() || '';
          const handle = handleText.startsWith('@') ? handleText : null;
          const nameEl =
            $('ytd-video-owner-renderer #channel-name') ||
            $('ytd-video-owner-renderer #owner-name');
          const authorName = nameEl?.textContent?.trim() || null;
          if (handle || authorName) {
            return { authorHandle: handle, author: authorName };
          }
          return {};
        },
      };

      const result = Object.assign(
        {},
        fallbackHelpers.extractViews(),
        fallbackHelpers.extractLikes(),
        fallbackHelpers.extractDislikes(),
        fallbackHelpers.extractComments(),
        fallbackHelpers.extractSubscribers(),
        fallbackHelpers.extractThumbnail(),
        fallbackHelpers.extractTitle(),
        fallbackHelpers.extractAuthor()
      );

      return Object.keys(result).length > 0 ? result : null;
    }

    /**
     * Core stats card renderer: assembles icon, label, value and exact into one HTML structure.
     * @param {string} iconHtml - Complete icon div HTML or empty string
     * @param {string} labelHtml - Label div HTML or empty string
     * @param {string} valueHtml - Value div HTML or empty string
     * @param {string} exactHtml - Exact div HTML or empty string
     * @returns {string} Complete stats-card HTML fragment
     * @private
     */
    function _buildStatCard(iconHtml, labelHtml, valueHtml, exactHtml) {
      return `
        <div class="stats-card">
          ${iconHtml}
          <div class="stats-info">
            ${labelHtml}
            ${valueHtml}
            ${exactHtml}
          </div>
        </div>
      `;
    }

    /**
     * Build a single stats card HTML fragment for a page fallback metric
     * @param {number | string | null | undefined} value - Metric value
     * @param {string} labelKey - Translation key for the label
     * @param {string} iconClass - CSS class for the icon background
     * @param {string} iconSvg - SVG markup for the icon
     * @returns {string} HTML fragment or empty string when value missing
     * @private
     */
    function buildPageStatCard(
      /** @type {number | string | null | undefined} */ value,
      /** @type {string} */ labelKey,
      /** @type {string} */ iconClass,
      /** @type {string} */ iconSvg,
      rounded = false
    ) {
      if (value === undefined || value === null) return '';
      const iconHtml = `<div class="stats-icon ${iconClass}">${iconSvg}</div>`;
      const labelHtml = `<div class="stats-label">${escapeHtml(t(labelKey))}</div>`;
      const valueHtml = `<div class="stats-value">${formatNumber(Number(value))}</div>`;
      const exactHtml = `<div class="stats-exact">${rounded ? '—' : (value || 0).toLocaleString()}</div>`;
      return _buildStatCard(iconHtml, labelHtml, valueHtml, exactHtml);
    }

    /**
     * Build stat cards for all metrics
     * @param {PageStatsData} pageStats - Page statistics
     * @returns {Array<string>} Array of card HTML strings
     * @private
     */
    /** Shared globe artwork for country meta cards. */
    const GLOBE_ICON_SVG =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>';

    // Shared stat-card icon artwork (single set reused by page + video cards).
    const STAT_ICON_SVGS = {
      views:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>',
      likes:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"></path></svg>',
      dislikes:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"></path></svg>',
      comments:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>',
    };

    function buildStatCards(/** @type {PageStatsData} */ pageStats) {
      const cardConfigs = [
        {
          value: pageStats.views,
          key: 'views',
          icon: 'stats-icon-views',
          svg: STAT_ICON_SVGS.views,
        },
        {
          value: pageStats.likes,
          key: 'likes',
          icon: 'stats-icon-likes',
          svg: STAT_ICON_SVGS.likes,
        },
        {
          value: pageStats.dislikes,
          key: 'dislikes',
          icon: 'stats-icon-dislikes',
          svg: STAT_ICON_SVGS.dislikes,
        },
        {
          value: pageStats.comments,
          key: 'comments',
          icon: 'stats-icon-comments',
          svg: STAT_ICON_SVGS.comments,
          rounded: pageStats.commentsRounded,
        },
      ];

      return cardConfigs
        .map(config =>
          buildPageStatCard(config.value, config.key, config.icon, config.svg, config.rounded)
        )
        .filter(card => card);
    }

    // getThumbnailUrl is defined once below (after getFirstAvailableField): the
    // active signature is (stats, id).

    /**
     * Build complete HTML with thumbnail layout
     * @param {string} titleHtml
     * @param {string} thumbUrl - Thumbnail URL
     * @param {string} gridHtml
     * @param {ExtraMetadata} extras
     * @returns {string} Complete HTML
     * @private
     */
    function buildThumbnailLayout(
      /** @type {string} */ titleHtml,
      /** @type {string} */ thumbUrl,
      /** @type {string} */ gridHtml,
      /** @type {ExtraMetadata} */ extras
    ) {
      const extraCards = buildMetaCardsHtml(/** @type {VideoStatsData} */ ({}), extras);
      const leftHtml = `<div class="stats-thumb-left"><img class="stats-thumb-img" src="${thumbUrl}" alt="thumbnail"><div class="stats-thumb-extras stats-thumb-extras--wrap">${extraCards}</div></div>`;
      return `${titleHtml}<div class="stats-thumb-row">${leftHtml}${gridHtml}</div>`;
    }

    /**
     * Render page statistics fallback view
     * @param {HTMLElement} container - Container element
     * @param {PageStatsData} pageStats - Page statistics
     * @param {string} id - Video ID
     */
    function renderPageFallback(
      /** @type {HTMLElement} */ container,
      /** @type {PageStatsData} */ pageStats,
      /** @type {string} */ id
    ) {
      // Build stat cards
      const cards = buildStatCards(pageStats);
      const gridHtml = `<div class="stats-grid">${cards.join('')}</div>`;

      // Get title and escape for XSS prevention
      const title = pageStats?.title || document.title || '';
      const safeTitle = escapeHtml(title);
      const titleHtml = safeTitle
        ? `<div class="stats-thumb-title-centered">${safeTitle}</div>`
        : '';

      // getThumbnailUrl signature is (stats, id): pass pageStats first, id second.
      const thumbUrl = getThumbnailUrl(pageStats, id);
      const extras = getVideoExtras(null, pageStats);

      // Render appropriate layout
      if (thumbUrl) {
        _setSafeHTML(container, buildThumbnailLayout(titleHtml, thumbUrl, gridHtml, extras));
      } else {
        _setSafeHTML(container, `${titleHtml}${gridHtml}`);
      }
    }

    /**
     * Format number with K/M/B suffixes
     * @param {number} num - Number to format
     * @returns {string} Formatted number
     */
    function formatNumber(num) {
      if (!num || Number.isNaN(num)) return '0';
      const absNum = Math.abs(num);

      if (absNum >= 1e9) {
        return `${(num / 1e9).toFixed(1)}B`;
      }
      if (absNum >= 1e6) {
        return `${(num / 1e6).toFixed(1)}M`;
      }
      if (absNum >= 1e3) {
        return `${(num / 1e3).toFixed(1)}K`;
      }
      return num.toLocaleString();
    }

    /**
     * Create a stats card HTML fragment
     * @param {string} labelKey
     * @param {number|null} value
     * @param {number|string|null} [exact]
     * @param {string} [iconClass]
     * @param {string} [iconSvg]
     * @returns {string}
     */
    function makeStatsCard(labelKey, value, exact = null, iconClass = '', iconSvg = '') {
      const display = value == null ? t('unknown') : formatNumber(value);
      let exactText = '—';
      if (exact !== null && exact !== undefined) {
        const numExact = Number(exact);
        exactText = !Number.isNaN(numExact) ? Math.floor(numExact).toLocaleString() : String(exact);
      }
      const iconHtml = `<div class="stats-icon ${iconClass}">${iconSvg}</div>`;
      const labelHtml = `<div class="stats-label">${escapeHtml(t(labelKey))}</div>`;
      const valueHtml = `<div class="stats-value">${display}</div>`;
      const exactHtml = `<div class="stats-exact">${exactText}</div>`;
      return _buildStatCard(iconHtml, labelHtml, valueHtml, exactHtml);
    }

    /**
     * @param {Record<string, unknown> | null | undefined} stats
     * @param {string[]} fields - Field names to check
     * @returns {unknown} First available value or null
     */
    function getFirstAvailableField(
      /** @type {Record<string, unknown> | null | undefined} */ stats,
      /** @type {string[]} */ ...fields
    ) {
      for (const field of fields) {
        if (stats?.[field] != null) return stats[field];
      }
      return null;
    }

    /**
     * @param {Record<string, unknown> | null | undefined} stats
     * @param {string} id - Video ID
     * @returns {string} Thumbnail URL
     */
    function getThumbnailUrl(
      /** @type {Record<string, unknown> | null | undefined} */ stats,
      /** @type {string} */ id
    ) {
      const raw = typeof stats?.thumbnail === 'string' ? stats.thumbnail : null;
      if (raw) {
        // Validate thumbnail URL is from a trusted domain to prevent attribute injection
        try {
          const parsed = new URL(raw);
          const h = parsed.hostname;
          if (
            parsed.protocol === 'https:' &&
            (h === 'ytimg.com' ||
              h.endsWith('.ytimg.com') ||
              h === 'ggpht.com' ||
              h.endsWith('.ggpht.com') ||
              h === 'googleusercontent.com' ||
              h.endsWith('.googleusercontent.com') ||
              h === 'youtube.com' ||
              h.endsWith('.youtube.com'))
          ) {
            return raw;
          }
        } catch (_e) {
          logS(_e);
          // Invalid URL - fall through to constructed URL
        }
      }
      return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '';
    }

    /**
     * @param {Record<string, unknown> | null | undefined} stats - Stats data
     * @param {string} id - Video ID
     * @returns {ExtractedVideoFields} Extracted fields
     */
    function extractVideoFields(
      /** @type {Record<string, unknown> | null | undefined} */ stats,
      /** @type {string} */ id
    ) {
      return {
        views: /** @type {number | string | null} */ (
          getFirstAvailableField(stats, 'liveViews', 'views', 'viewCount')
        ),
        likes: /** @type {number | string | null} */ (
          getFirstAvailableField(stats, 'liveLikes', 'likes', 'likeCount')
        ),
        dislikes: /** @type {number | string | null} */ (
          getFirstAvailableField(stats, 'dislikes', 'liveDislikes', 'dislikeCount')
        ),
        comments: /** @type {number | string | null} */ (
          getFirstAvailableField(stats, 'liveComments', 'comments', 'commentCount')
        ),
        commentsRounded: stats?.commentsRounded === true,
        liveViewer: /** @type {number | string | null} */ (
          getFirstAvailableField(stats, 'liveViewer', 'live_viewers')
        ),
        title: (typeof stats?.title === 'string' && stats.title) || document.title || '',
        thumbUrl: getThumbnailUrl(stats, id),
        country: /** @type {string | null} */ (getFirstAvailableField(stats, 'country')),
        monetized: typeof stats?.monetized === 'boolean' ? stats.monetized : null,
        duration: /** @type {string | number | null} */ (getFirstAvailableField(stats, 'duration')),
        author: /** @type {string | null} */ (getFirstAvailableField(stats, 'author')),
        authorHandle: /** @type {string | null} */ (getFirstAvailableField(stats, 'authorHandle')),
      };
    }

    /**
     * Merge API-provided video stats with page-derived stats
     * Simplified to use helper function for field extraction
     * @param {VideoStatsData|null|undefined} apiStats
     * @param {PageStatsData|null|undefined} pageStats
     * @returns {VideoStatsData} Merged stats
     */
    function mergeVideoStats(
      /** @type {VideoStatsData|null|undefined} */ apiStats,
      /** @type {PageStatsData|null|undefined} */ pageStats
    ) {
      if (!pageStats) return apiStats || {};

      const getValue = (/** @type {string[]} */ ...fields) => {
        for (const field of fields) {
          if (apiStats?.[field] != null) return apiStats[field];
        }
        for (const field of fields) {
          if (pageStats?.[field] != null) return pageStats[field];
        }
        return null;
      };

      return {
        ...apiStats,
        views: /** @type {number | null} */ (getValue('views', 'viewCount')),
        likes: /** @type {number | null} */ (getValue('likes', 'likeCount')),
        dislikes: /** @type {number | null} */ (getValue('dislikes')),
        comments: /** @type {number | null} */ (getValue('comments', 'commentCount')),
        commentsRounded:
          (apiStats?.comments ?? apiStats?.commentCount) == null &&
          pageStats.commentsRounded === true,
        thumbnail: /** @type {string | null} */ (getValue('thumbnail')),
        title: /** @type {string | undefined} */ (getValue('title')),
        liveViewer: /** @type {number | string | null} */ (getValue('liveViewer')),
        // Preserve extra metadata when available (duration, country, monetization)
        duration: /** @type {string | number | null} */ (getValue('duration')),
        country: /** @type {string | null} */ (getValue('country')),
        monetized: /** @type {boolean | null} */ (
          getValue('monetized', 'isMonetized', 'monetization')
        ),
        author: /** @type {string | null} */ (getValue('author')),
        authorHandle: /** @type {string | null} */ (getValue('authorHandle')),
      };
    }

    /**
     * Extract extra metadata (duration, monetization, country) from API or page
     * @param {VideoStatsData|null|undefined} apiStats
     * @param {PageStatsData|null|undefined} pageStats
     * @returns {ExtraMetadata} Metadata
     */
    function getVideoExtras(
      /** @type {VideoStatsData|null|undefined} */ apiStats,
      /** @type {PageStatsData|null|undefined} */ pageStats
    ) {
      // Metadata comes from the stats objects themselves.
      const rawDuration = apiStats?.duration ?? pageStats?.duration ?? null;
      const duration = rawDuration != null ? String(rawDuration) : null;
      const rawCountry = apiStats?.country ?? pageStats?.country ?? null;
      const country = rawCountry != null ? String(rawCountry) : null;

      // Monetization can be boolean or descriptive string
      let monetization = null;
      if (apiStats?.monetized != null) {
        monetization = apiStats.monetized === true ? t('yes') : t('no');
      } else if (pageStats?.monetized != null) {
        monetization = pageStats.monetized === true ? t('yes') : t('no');
      }

      return { duration, country, monetization };
    }

    /**
     * Shared close behavior for stats modal close buttons.
     * prefer the overlay's bound close fn, fall back to removing it.
     * @param {Event} e
     * @param {HTMLElement} overlay
     */
    const closeOverlayFromEvent = (e, overlay) => {
      e.preventDefault();
      e.stopPropagation();
      dismissStatsModal_(overlay);
    };

    /** @param {HTMLElement} overlay */
    const dismissStatsModal_ = overlay => {
      const dialog = /** @type {HTMLDialogElement} */ (overlay);
      const motion = window.YouTubePlusMotion;
      if (motion?.dismiss) motion.dismiss(dialog, null, dialog.firstElementChild);
      else if (dialog.open) dialog.close();
    };

    /**
     * Open stats modal with live data display
     * @param {string} type - 'video' or 'channel'
     * @param {string} id - Video ID or Channel ID
     */
    /**
     * @param {HTMLElement} overlay - Overlay element to close
     * @returns {HTMLElement} Close button
     */
    function createStatsModalCloseButton(overlay) {
      const closeBtn = document.createElement('button');
      closeBtn.className = 'stats-modal-close thumbnail-modal-action-btn yp-settings-close';
      closeBtn.setAttribute('data-shared-close-button', 'yp-close-settings');
      _setSafeHTML(
        closeBtn,
        `
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path></svg>
        `
      );
      closeBtn.setAttribute('data-yp-tip', t('closeButton') || t('close'));
      closeBtn.setAttribute('aria-label', t('closeButton') || t('close'));
      window.YouTubePlusCleanupManager?.registerListener?.(
        closeBtn,
        'click',
        (/** @type {MouseEvent} */ e) => closeOverlayFromEvent(e, overlay),
        undefined,
        false
      );
      return closeBtn;
    }

    /**
     * @param {string} type - Stats type (video/channel)
     * @returns {HTMLElement} Loading spinner
     */
    function createLoadingSpinner(type) {
      const loader = document.createElement('div');
      loader.className = `stats-loader stats-loader--${type}`;
      _setSafeHTML(
        loader,
        `
      <svg class="stats-spinner" viewBox="0 0 50 50">
        <circle cx="25" cy="25" r="20" fill="none" stroke="currentColor" stroke-width="4"></circle>
      </svg>
      <p>${escapeHtml(t('loadingStats'))}</p>
    `
      );
      return loader;
    }

    /**
     * @param {HTMLElement} overlay - Overlay element
     * @param {string} type - Stats type (video/channel)
     * @returns {{body: HTMLElement, container: HTMLElement}} Modal elements
     */
    function createStatsModalStructure(overlay, type) {
      const container = document.createElement('div');
      container.className = `stats-modal-container stats-modal-container--${type}`;
      const titleKey = type === 'channel' ? 'channelStatsTitle' : 'videoStats';
      const modalTitle = t(titleKey) || (type === 'channel' ? 'Channel stats' : 'Video Statistics');
      overlay.setAttribute('aria-label', modalTitle);

      const content = document.createElement('div');
      content.className = 'stats-modal-content yp-mat-thick';

      // Classic Header (Concept B)
      const classicHeader = document.createElement('div');
      classicHeader.className = 'stats-classic-header';
      _setSafeHTML(
        classicHeader,
        `
        <div class="stats-classic-title-group">
          <div class="stats-classic-icon">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>
          </div>
          <span class="stats-classic-title">${escapeHtml(modalTitle)}</span>
          <span class="stats-classic-channel-badge" id="stats-classic-channel-badge"></span>
        </div>
        <button class="stats-classic-close-btn" data-yp-tip="${escapeHtml(t('closeButton') || t('close') || 'Close')}" aria-label="${escapeHtml(t('closeButton') || t('close') || 'Close')}">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      `
      );
      const classicCloseBtn = classicHeader.querySelector('.stats-classic-close-btn');
      if (classicCloseBtn) {
        window.YouTubePlusCleanupManager?.registerListener?.(
          classicCloseBtn,
          'click',
          (/** @type {Event} */ e) => closeOverlayFromEvent(e, overlay),
          undefined,
          false
        );
      }

      const body = document.createElement('div');
      body.className = 'stats-modal-body';
      body.appendChild(createLoadingSpinner(type));

      content.appendChild(classicHeader);
      content.appendChild(body);

      const wrapper = document.createElement('div');
      wrapper.className = 'thumbnail-modal-wrapper';

      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'thumbnail-modal-actions';
      actionsDiv.appendChild(createStatsModalCloseButton(overlay));

      wrapper.appendChild(content);
      wrapper.appendChild(actionsDiv);
      container.appendChild(wrapper);

      return { body, container };
    }

    /**
     * @param {HTMLElement} overlay - Overlay element
     * @returns {void}
     */
    function setupModalEventHandlers(overlay) {
      // The browser owns Escape, inertness, focus containment and focus return.
      window.YouTubePlusCleanupManager?.registerListener?.(
        overlay,
        'close',
        () => overlay.remove(),
        undefined,
        false
      );
      window.YouTubePlusCleanupManager?.registerListener?.(
        overlay,
        'cancel',
        (/** @type {Event} */ event) =>
          window.YouTubePlusMotion?.dismiss?.(
            /** @type {HTMLDialogElement} */ (overlay),
            event,
            overlay.firstElementChild
          ),
        undefined,
        false
      );

      // The dialog box is padding-free, so a backdrop click targets it directly.
      window.YouTubePlusCleanupManager?.registerListener?.(
        overlay,
        'click',
        (/** @type {MouseEvent} */ event) => {
          if (event.target === overlay) dismissStatsModal_(overlay);
        },
        undefined,
        false
      );
    }

    /**
     * @param {HTMLElement} body - Body element
     * @param {{ status?: number, url?: string } | null | undefined} result - Fetch result
     * @returns {void}
     */
    function renderErrorMessage(body, result) {
      const statusText = result?.status ? ` (${result.status})` : '';
      const endpointHint = result?.url ? `<div class="stats-result-url">${result.url}</div>` : '';
      _setSafeHTML(
        body,
        `
        <div class="stats-error">
          <svg class="stats-error-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <p>${escapeHtml(t('failedToLoadStats'))}${statusText}</p>
          ${endpointHint}
        </div>
      `
      );
    }

    /**
     * @param {HTMLElement} body - Body element
     * @param {string} type - Stats type (video/channel)
     * @param {{ status?: number, url?: string } | null | undefined} result - Fetch result
     * @param {string} id - Video/channel ID
     * @returns {void}
     */
    function handleFailedFetch(body, type, result, id) {
      // The page describes a video; it cannot stand in for channel numbers.
      const pageStats = type === 'video' ? getPageVideoStats() : null;
      if (pageStats) {
        renderPageFallback(body, pageStats, id);
      } else {
        renderErrorMessage(body, result);
      }
    }

    /**
     * @param {HTMLElement} body - Body element
     * @param {string} type - Stats type (video/channel)
     * @param {VideoStatsData | ChannelStatsData | null} stats
     * @param {string} id - Video/channel ID
     * @returns {void}
     */
    function displayStatsBasedOnType(body, type, stats, id) {
      if (type === 'video') {
        const pageStats = getPageVideoStats();
        const merged = mergeVideoStats(/** @type {VideoStatsData | null} */ (stats), pageStats);
        displayVideoStats(body, merged, id);
      } else {
        displayChannelStats(body, /** @type {ChannelStatsData | null} */ (stats));
      }
      window.YouTubePlusMotion?.wave(body.querySelectorAll('.stats-card'));
    }

    /**
     * @param {string} type - Stats type (video/channel)
     * @param {string} id - Video/channel ID
     * @param {Element | null} [anchor] - Dock button the window grows out of
     * @returns {Promise<void>}
     */
    async function openStatsModal(type, id, anchor) {
      if (!(type && id)) {
        window.YouTubePlusLogger?.error?.('Stats', 'Invalid parameters for modal');
        return;
      }

      ensureStatsModalStyles();

      // Remove existing overlays
      $$('.stats-modal-overlay').forEach(el => el.remove());

      // Create modal structure
      const overlay = document.createElement('dialog');
      overlay.className = 'stats-modal-overlay yp-modal-dialog';

      const { body, container } = createStatsModalStructure(overlay, type);
      overlay.appendChild(container);

      setupModalEventHandlers(overlay);
      document.body.appendChild(overlay);
      overlay.showModal();
      const motion = window.YouTubePlusMotion;
      // The dialog's own CSS fade would run beside it and switch the glass off.
      if (anchor) motion?.stop(overlay, { css: true });
      motion?.enter(anchor ? container : overlay, 'modal', anchor);

      // Fetch and display stats
      const result = await fetchStats(type, id);

      if (!result?.ok) {
        handleFailedFetch(body, type, result, id);
        return;
      }

      displayStatsBasedOnType(body, type, result.data, id);
    }

    /**
     * Display video statistics
     * @param {HTMLElement} container - Container element
     * @param {VideoStatsData} stats
     */
    /**
     * @param {ExtractedVideoFields} fields
     * @returns {VideoStatCardDef[]} Card definitions
     */
    function getVideoStatDefinitions(fields) {
      const { views, likes, dislikes, comments, commentsRounded } = fields;
      return [
        {
          label: 'views',
          value: typeof views === 'number' ? views : null,
          exact: typeof views === 'number' ? views : null,
          iconClass: 'stats-icon-views',
          iconSvg: STAT_ICON_SVGS.views,
        },
        {
          label: 'likes',
          value: typeof likes === 'number' ? likes : null,
          exact: typeof likes === 'number' ? likes : null,
          iconClass: 'stats-icon-likes',
          iconSvg: STAT_ICON_SVGS.likes,
        },
        {
          label: 'dislikes',
          value: typeof dislikes === 'number' ? dislikes : null,
          exact: typeof dislikes === 'number' ? dislikes : null,
          iconClass: 'stats-icon-dislikes',
          iconSvg: STAT_ICON_SVGS.dislikes,
        },
        {
          label: 'comments',
          value: typeof comments === 'number' ? comments : null,
          exact: typeof comments === 'number' && !commentsRounded ? comments : null,
          iconClass: 'stats-icon-comments',
          iconSvg: STAT_ICON_SVGS.comments,
        },
      ];
    }

    /**
     * Create live viewer stats card if available
     * @param {number | string | null | undefined} liveViewer - Live viewer count
     * @returns {string} HTML string or empty string
     */
    function createLiveViewerCard(liveViewer) {
      if (liveViewer === undefined || liveViewer === null) return '';
      const numViewer = typeof liveViewer === 'number' ? liveViewer : null;
      return makeStatsCard(
        'liveViewers',
        numViewer,
        numViewer,
        'stats-icon-viewers',
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>`
      );
    }

    /**
     * Build a meta card HTML structure (icon + label + value)
     * @param {string} iconClass - CSS class for icon div
     * @param {string} iconContent - HTML content for icon (SVG or img)
     * @param {string} label - Card label text
     * @param {string} value - Card value text
     * @param {string} [extraIconAttrs=''] - Additional attributes for icon div (e.g., 'data-fallback-icon="globe"')
     * @returns {string} HTML string
     */
    function _buildMetaCard(iconClass, iconContent, label, value, extraIconAttrs = '') {
      const iconDiv = extraIconAttrs
        ? `<div class="stats-icon ${iconClass}" ${extraIconAttrs}>${iconContent}</div>`
        : `<div class="stats-icon ${iconClass}">${iconContent}</div>`;
      return `<div class="stats-card stats-card--compact">${iconDiv}<div class="stats-info"><div class="stats-label">${label}</div><div class="stats-value">${value}</div></div></div>`;
    }

    /**
     * @param {ExtraMetadata} extras - Video extras
     * @param {VideoStatsData} [stats]
     * @returns {string} HTML string
     */
    function createMonetizationCard(extras, stats) {
      const monetizationValue = extras.monetization || t('unknown');
      const isMonetized = extras.monetization === t('yes') || stats?.monetized === true;
      // Maps to design tokens: chart-2 (likes) and chart-3 (dislikes)
      // (SVG stroke attributes don't support CSS var() in all contexts, using hex values)
      const monIcon = isMonetized
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg>`
        : `<svg viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;
      return _buildMetaCard(
        'stats-icon-subscribers',
        monIcon,
        t('monetization'),
        monetizationValue
      );
    }

    /**
     * Create country meta card with flag
     * @param {ExtraMetadata} extras - Video extras
     * @returns {string} HTML string
     */
    function createCountryCard(extras) {
      const countryValue = escapeHtml(extras.country || t('unknown'));
      // Country codes must be exactly 2 uppercase letters (ISO 3166-1 alpha-2)
      const rawCode =
        extras.country && extras.country !== t('unknown') ? extras.country.toUpperCase() : '';
      const countryCode = /^[A-Z]{2}$/.test(rawCode) ? rawCode : '';
      const globeIcon = GLOBE_ICON_SVG;

      if (countryCode) {
        const flagUrl = `https://cdn.jsdelivr.net/gh/lipis/flag-icons@7.3.2/flags/4x3/${countryCode.toLowerCase()}.svg`;
        const flagImg = `<img class="country-flag" src="${flagUrl}" alt="${countryCode}" width="32" height="24"/>`;
        return _buildMetaCard(
          'stats-icon-views',
          flagImg,
          t('country'),
          countryCode,
          'data-fallback-icon="globe"'
        );
      }
      return _buildMetaCard('stats-icon-views', globeIcon, t('country'), countryValue);
    }

    /**
     * Create duration meta card
     * @param {ExtraMetadata} extras - Video extras
     * @returns {string} HTML string
     */
    /**
     * Zero-pad a number to two digits (helper for duration formatting).
     * @param {number} n
     * @returns {string}
     */
    function padTwo(/** @type {number} */ n) {
      return String(n).padStart(2, '0');
    }

    function secToHms(/** @type {number} */ sec) {
      sec = Math.max(0, Math.floor(Number(sec) || 0));
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = sec % 60;
      if (h > 0) return `${h}:${padTwo(m)}:${padTwo(s)}`;
      return `${m}:${padTwo(s)}`;
    }

    function parseIso8601DurationToSeconds(/** @type {string} */ s) {
      const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(s);
      if (!match) return null;
      const [, hStr, mStr, sStr] = match;
      if (!(hStr || mStr || sStr)) return null;
      const h = hStr ? parseInt(hStr, 10) : 0;
      const m = mStr ? parseInt(mStr, 10) : 0;
      const sec = sStr ? parseInt(sStr, 10) : 0;
      return h * 3600 + m * 60 + sec;
    }

    function formatColonDuration(/** @type {string} */ s) {
      const colonParts = s.split(':');
      if (colonParts.length !== 2 && colonParts.length !== 3) return null;
      const allDigits = colonParts.every(part => part.length > 0 && /^\d+$/.test(part));
      if (!(allDigits && colonParts.slice(1).every(part => part.length <= 2))) return null;
      const parts = colonParts.map(p => {
        const trimmed = p.replace(/^0+/, '');
        return trimmed === '' ? '0' : trimmed;
      });
      if (parts.length === 2) {
        const [mm, ss] = parts;
        return `${Number(mm)}:${padTwo(Number(ss))}`;
      }
      const [hh, mm, ss] = parts;
      return `${Number(hh)}:${padTwo(Number(mm))}:${padTwo(Number(ss))}`;
    }

    function formatStringDuration(/** @type {string} */ s) {
      if (/^\d+$/.test(s)) return secToHms(Number(s));

      // ISO 8601 duration PT#H#M#S
      if (s.length > 2 && s[0].toUpperCase() === 'P' && s[1].toUpperCase() === 'T') {
        const total = parseIso8601DurationToSeconds(s);
        if (total !== null) return secToHms(total);
      }

      // Already colon formatted like M:SS or H:MM:SS
      const colon = formatColonDuration(s);
      if (colon) return colon;

      // fallback: return as-is (useful when API already provides formatted text)
      return s || null;
    }

    function formatDuration(/** @type {number|string|null|undefined} */ value) {
      if (value == null) return null;

      // number -> seconds
      if (typeof value === 'number' && Number.isFinite(value)) return secToHms(value);

      // numeric string
      if (typeof value === 'string') return formatStringDuration(value.trim());

      return null;
    }
    function createDurationCard(/** @type {ExtraMetadata} */ extras) {
      const raw = extras?.duration ?? null;
      const formatted = formatDuration(raw);
      const durationValue = formatted || (raw ? String(raw) : null) || t('unknown');
      const durationIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`;
      return _buildMetaCard('stats-icon-videos', durationIcon, t('duration'), durationValue);
    }

    /**
     * @param {VideoStatsData} stats
     * @param {ExtraMetadata} extras - Video extras
     * @returns {string} HTML string
     */
    function buildMetaCardsHtml(
      /** @type {VideoStatsData} */ stats,
      /** @type {ExtraMetadata} */ extras
    ) {
      const cards = [
        createMonetizationCard(extras, stats),
        createCountryCard(extras),
        createDurationCard(extras),
      ];
      return cards.filter(Boolean).join('');
    }

    /**
     * @param {VideoStatCardDef[]} defs
     * @param {string} label
     * @returns {string}
     */
    function buildCardFromDef_(defs, label) {
      const def = defs.find(d => d.label === label);
      if (!def) return '';
      return makeStatsCard(
        def.label,
        def.value ?? null,
        def.exact ?? null,
        def.iconClass,
        def.iconSvg
      );
    }

    /**
     * @param {VideoStatCardDef[]} defs
     * @param {number | string | null | undefined} liveViewer
     * @returns {string}
     */
    function buildMainStatsGridHtml_(defs, liveViewer) {
      const viewsHtml = buildCardFromDef_(defs, 'views');
      const likesHtml = buildCardFromDef_(defs, 'likes');
      const dislikesHtml = buildCardFromDef_(defs, 'dislikes');
      const commentsHtml = buildCardFromDef_(defs, 'comments');
      const pairHtml =
        likesHtml || dislikesHtml
          ? `<div class="stats-card-pair">${likesHtml}${dislikesHtml}</div>`
          : '';
      const parts = [viewsHtml, pairHtml, commentsHtml].filter(Boolean);
      const liveViewerCard = createLiveViewerCard(liveViewer);
      if (liveViewerCard) parts.push(liveViewerCard);
      return `<div class="stats-grid">${parts.join('')}</div>`;
    }

    /**
     * @param {unknown} author
     * @param {unknown} authorHandle
     * @returns {{ authorBigHtml: string, safeAuthor: string, safeHandle: string }}
     */
    function buildAuthorBigHtml_(author, authorHandle) {
      const safeAuthor = author ? escapeHtml(String(author)) : '';
      const safeHandle = authorHandle ? escapeHtml(String(authorHandle)) : '';
      if (!(safeHandle || safeAuthor)) return { authorBigHtml: '', safeAuthor, safeHandle };

      const inner = safeHandle
        ? `<a class="stats-author-handle-big" href="https://www.youtube.com/${encodeURIComponent(
            String(authorHandle)
          )}" target="_blank" rel="noopener noreferrer">${safeHandle}</a>`
        : `<span class="stats-author-name-big">${safeAuthor}</span>`;
      return {
        authorBigHtml: `<div class="stats-author-big">${inner}</div>`,
        safeAuthor,
        safeHandle,
      };
    }

    /**
     * @param {HTMLElement} container
     * @param {string} safeHandle
     * @param {string} safeAuthor
     */
    function updateClassicChannelBadge_(container, safeHandle, safeAuthor) {
      if (!(safeHandle || safeAuthor)) return;
      const badgeEl = container
        .closest('.stats-modal-content')
        ?.querySelector('#stats-classic-channel-badge');
      if (badgeEl) {
        badgeEl.textContent = safeHandle || `@${safeAuthor}`;
        /** @type {HTMLElement} */ (badgeEl).style.display = 'inline-block';
      }
    }

    /**
     * @param {ExtractedVideoFields} fields
     * @param {VideoStatsData} stats
     * @param {string} sideColumnHtml
     * @returns {string}
     */
    function buildVideoStatsLayoutHtml_(fields, stats, sideColumnHtml) {
      const { title, thumbUrl } = fields;
      const safeTitle = escapeHtml(title);
      const titleHtml = safeTitle
        ? `<div class="stats-thumb-title-centered">${safeTitle}</div>`
        : '';
      if (!thumbUrl) {
        return `${titleHtml}${sideColumnHtml}`;
      }
      const extras = getVideoExtras(stats, null);
      const metaCardsHtml = buildMetaCardsHtml(stats, extras);
      const metaExtrasHtml = metaCardsHtml
        ? `<div class="stats-thumb-extras stats-thumb-extras--wrap">${metaCardsHtml}</div>`
        : '';
      const leftHtml = `<div class="stats-thumb-left"><img class="stats-thumb-img" src="${thumbUrl}" alt="thumbnail">${metaExtrasHtml}</div>`;
      return `${titleHtml}<div class="stats-thumb-row">${leftHtml}${sideColumnHtml}</div>`;
    }

    /**
     * Remember the value of every card before a re-render. A first render has
     * no cards yet, so the map is empty and nothing rolls.
     * @param {HTMLElement} container
     * @returns {Map<string, string>}
     */
    function snapshotStatsValues_(container) {
      const values = new Map();
      container.querySelectorAll('.stats-card').forEach((card, index) => {
        const label = card.querySelector('.stats-label')?.textContent || '';
        const value = card.querySelector('.stats-value')?.textContent || '';
        values.set(`${label}#${index}`, value);
      });
      return values;
    }

    /**
     * Roll only the values that changed since the last render.
     * @param {HTMLElement} container
     * @param {Map<string, string>} before
     */
    function rollUpdatedStatsValues_(container, before) {
      const motion = window.YouTubePlusMotion;
      if (!(motion?.live?.() && before.size)) return;
      container.querySelectorAll('.stats-card').forEach((card, index) => {
        const label = card.querySelector('.stats-label')?.textContent || '';
        const valueEl = card.querySelector('.stats-value');
        if (!valueEl) return;
        const last = before.get(`${label}#${index}`);
        const next = valueEl.textContent || '';
        if (last === undefined || last === next) return;
        motion.roll(valueEl, next);
      });
    }

    /**
     * @param {HTMLElement} container - Container element
     * @param {VideoStatsData} stats
     * @param {string} id - Video ID
     */
    function displayVideoStats(container, stats, id) {
      const fields = extractVideoFields(stats, id);
      const { liveViewer, author, authorHandle } = fields;
      const defs = getVideoStatDefinitions(fields);

      const gridHtml = buildMainStatsGridHtml_(defs, liveViewer);
      const { authorBigHtml, safeAuthor, safeHandle } = buildAuthorBigHtml_(author, authorHandle);
      const sideColumnHtml = `<div class="stats-side-column">${gridHtml}${authorBigHtml}</div>`;

      const before = snapshotStatsValues_(container);
      _setSafeHTML(container, buildVideoStatsLayoutHtml_(fields, stats, sideColumnHtml));
      rollUpdatedStatsValues_(container, before);
      updateClassicChannelBadge_(container, safeHandle, safeAuthor);
      setupFlagImageErrorHandlers(container);
    }

    /**
     * Setup error handlers for country flag images to prevent XSS
     * @param {HTMLElement} container - Container element
     */
    function setupFlagImageErrorHandlers(container) {
      const flagImages = $$('.country-flag', container);
      const globeIcon = GLOBE_ICON_SVG;

      flagImages.forEach((/** @type {Element} */ img) => {
        window.YouTubePlusCleanupManager?.registerListener?.(
          img,
          'error',
          /** @this {HTMLImageElement} */
          function () {
            const iconContainer = /** @type {HTMLElement | null} */ (this.parentElement);
            if (iconContainer && iconContainer.dataset.fallbackIcon === 'globe') {
              this.style.display = 'none';
              _setSafeHTML(iconContainer, globeIcon);
            }
          },
          { once: true },
          false
        );
      });
    }

    /**
     * The two lines of a channel card.
     * @param {ChannelCount | null | undefined} count
     * @returns {string}
     */
    function channelCountHtml_(count) {
      const short = count ? count.rounded || formatNumber(count.value) : t('unknown');
      const exact = count && !count.rounded ? count.value.toLocaleString() : '—';
      return `<div class="stats-value">${escapeHtml(short)}</div>
            <div class="stats-exact">${escapeHtml(exact)}</div>`;
    }

    /**
     * @param {HTMLElement} container - Container element
     * @param {ChannelStatsData | null} stats
     */
    function displayChannelStats(container, stats) {
      const before = snapshotStatsValues_(container);
      _setSafeHTML(
        container,
        `
      <div class="stats-grid">
        <div class="stats-card">
          <div class="stats-icon stats-icon-subscribers">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
              <circle cx="9" cy="7" r="4"></circle>
              <path d="M23 21v-2a4 4 0 0 0-3-3.87"></path>
              <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
            </svg>
          </div>
          <div class="stats-info">
            <div class="stats-label">${escapeHtml(t('subscribers'))}</div>
            ${channelCountHtml_(stats?.subscribers)}
          </div>
        </div>

        <div class="stats-card">
          <div class="stats-icon stats-icon-views">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
              <circle cx="12" cy="12" r="3"></circle>
            </svg>
          </div>
          <div class="stats-info">
            <div class="stats-label">${escapeHtml(t('totalViews'))}</div>
            ${channelCountHtml_(stats?.views)}
          </div>
        </div>

        <div class="stats-card">
          <div class="stats-icon stats-icon-videos">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polygon points="23 7 16 12 23 17 23 7"></polygon>
              <rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>
            </svg>
          </div>
          <div class="stats-info">
            <div class="stats-label">${escapeHtml(t('totalVideos'))}</div>
            ${channelCountHtml_(stats?.videos)}
          </div>
        </div>
      </div>
      `
      );
      rollUpdatedStatsValues_(container, before);
    }

    function createStatsMainButtonViewModel_() {
      const mainButtonViewModel = document.createElement('button-view-model');
      mainButtonViewModel.className = 'yt-spec-button-view-model main-stats-view-model';

      const mainButton = document.createElement('button');
      mainButton.className = `${NATIVE_BUTTON_CLASSES} main-stats-button`;
      mainButton.setAttribute('aria-disabled', 'false');
      mainButton.setAttribute('aria-label', t('stats'));
      if (mainButton.style) {
        mainButton.style.display = 'flex';
        mainButton.style.alignItems = 'center';
        mainButton.style.justifyContent = 'center';
        mainButton.style.gap = '8px';
      }

      const iconWrap = document.createElement('span');
      _setSafeHTML(
        iconWrap,
        '<svg viewBox="0 0 512 512" width="20" height="20" fill="currentColor"><path d="M500 89c13.8-11 16-31.2 5-45s-31.2-16-45-5L319.4 151.5 211.2 70.4c-11.7-8.8-27.8-8.5-39.2 .6L12 199c-13.8 11-16 31.2-5 45s31.2 16 45 5L192.6 136.5l108.2 81.1c11.7 8.8 27.8 8.5 39.2-.6L500 89zM160 256l0 192c0 17.7 14.3 32 32 32s32-14.3 32-32l0-192c0-17.7-14.3-32-32-32s-32 14.3-32 32zM32 352l0 96c0 17.7 14.3 32 32 32s32-14.3 32-32l0-96c0-17.7-14.3-32-32-32s-32 14.3-32 32zm288-64c-17.7 0-32 14.3-32 32l0 128c0 17.7 14.3 32 32 32s32-14.3 32-32l0-128c0-17.7-14.3-32-32-32zm96-32l0 192c0 17.7 14.3 32 32 32s32-14.3 32-32l0-192c0-17.7-14.3-32-32-32s-32 14.3-32 32z"/></svg>'
      );
      const svg = iconWrap.firstElementChild;

      const buttonText = document.createElement('div');
      buttonText.className = 'yt-spec-button-shape-next__button-text-content main-stats-text';
      buttonText.textContent = t('stats');
      if (buttonText.style) {
        buttonText.style.display = 'flex';
        buttonText.style.alignItems = 'center';
      }

      const touchFeedback = createTouchFeedbackShape_();
      if (touchFeedback.style) touchFeedback.style.borderRadius = 'inherit';

      if (svg) {
        mainButton.appendChild(svg);
      }
      mainButton.appendChild(buttonText);
      mainButton.appendChild(touchFeedback);
      mainButtonViewModel.appendChild(mainButton);
      return mainButtonViewModel;
    }

    /**
     * @param {string} label
     * @param {string} pathData
     * @param {string} viewBox
     * @param {string} className
     * @returns {HTMLElement}
     */
    function createStatsMenuButtonContainer_(label, pathData, viewBox, className) {
      const container = document.createElement('div');
      container.className = `stats-menu-button ${className}-container`;
      const btn = createButton(label, pathData, viewBox, className, () => {
        const channelId = getChannelIdentifier();
        if (channelId) {
          openStatsModal('channel', channelId);
        }
      });
      container.appendChild(btn);
      return container;
    }

    function createStatsHorizontalMenu_() {
      const horizontalMenu = document.createElement('div');
      horizontalMenu.className = 'stats-horizontal-menu';

      horizontalMenu.appendChild(
        createStatsMenuButtonContainer_(
          t('channel'),
          'M64 48c-8.8 0-16 7.2-16 16l0 288c0 8.8 7.2 16 16 16l512 0c8.8 0 16-7.2 16-16l0-288c0-8.8-7.2-16-16-16L64 48zM0 64C0 28.7 28.7 0 64 0L576 0c35.3 0 64 28.7 64 64l0 288c0 35.3-28.7 64-64 64L64 416c-35.3 0-64-28.7-64-64L0 64zM120 464l400 0c13.3 0 24 10.7 24 24s-10.7 24-24 24l-400 0c-13.3 0-24-10.7-24-24s10.7-24 24-24z',
          '0 0 640 512',
          'channel-stats'
        )
      );

      if (channelFeatures.hasStreams) {
        horizontalMenu.appendChild(
          createStatsMenuButtonContainer_(
            t('live'),
            'M99.8 69.4c10.2 8.4 11.6 23.6 3.2 33.8C68.6 144.7 48 197.9 48 256s20.6 111.3 55 152.8c8.4 10.2 7 25.3-3.2 33.8s-25.3 7-33.8-3.2C24.8 389.6 0 325.7 0 256S24.8 122.4 66 72.6c8.4-10.2 23.6-11.6 33.8-3.2zm376.5 0c10.2-8.4 25.3-7 33.8 3.2c41.2 49.8 66 113.8 66 183.4s-24.8 133.6-66 183.4c-8.4 10.2-23.6 11.6-33.8 3.2s-11.6-23.6-3.2-33.8c34.3-41.5 55-94.7 55-152.8s-20.6-111.3-55-152.8c-8.4-10.2-7-25.3 3.2-33.8zM248 256a40 40 0 1 1 80 0 40 40 0 1 1 -80 0zm-61.1-78.5C170 199.2 160 226.4 160 256s10 56.8 26.9 78.5c8.1 10.5 6.3 25.5-4.2 33.7s-25.5 6.3-33.7-4.2c-23.2-29.8-37-67.3-37-108s13.8-78.2 37-108c8.1-10.5 23.2-12.3 33.7-4.2s12.3 23.2 4.2 33.7zM427 148c23.2 29.8 37 67.3 37 108s-13.8 78.2-37 108c-8.1 10.5-23.2 12.3-33.7 4.2s-12.3-23.2-4.2-33.7C406 312.8 416 285.6 416 256s-10-56.8-26.9-78.5c-8.1-10.5-6.3-25.5 4.2-33.7s25.5-6.3 33.7 4.2z',
            '0 0 576 512',
            'live-stats'
          )
        );
      }

      if (channelFeatures.hasShorts) {
        horizontalMenu.appendChild(
          createStatsMenuButtonContainer_(
            t('shorts'),
            'M80 48c-8.8 0-16 7.2-16 16l0 384c0 8.8 7.2 16 16 16l224 0c8.8 0 16-7.2 16-16l0-384c0-8.8-7.2-16-16-16L80 48zM16 64C16 28.7 44.7 0 80 0L304 0c35.3 0 64 28.7 64 64l0 384c0 35.3-28.7 64-64 64L80 512c-35.3 0-64-28.7-64-64L16 64zM160 400l64 0c8.8 0 16 7.2 16 16s-7.2 16-16 16l-64 0c-8.8 0-16-7.2-16-16s7.2-16 16-16z',
            '0 0 384 512',
            'shorts-stats'
          )
        );
      }

      return horizontalMenu;
    }

    // YouTube renamed the class; the older name covers pages that still carry it.
    const CHANNEL_ACTION_SELECTOR =
      '.yt-flexible-actions-view-model-wiz__action:not(.stats-menu-container), .ytFlexibleActionsViewModelAction:not(.stats-menu-container)';

    /**
     * Where the menu goes. Asked of the document, not of the DOM cache: a miss
     * remembered from before the header rendered would hide the header.
     * @returns {HTMLElement | null}
     */
    function resolveActionContainer_() {
      const modernContainer = /** @type {HTMLElement | null} */ (
        document.querySelector(
          '#owner #top-row #buttons, #top-row #owner #buttons, #buttons.ytd-video-owner-renderer'
        )
      );
      return (
        modernContainer ||
        document.querySelector(CHANNEL_ACTION_SELECTOR)?.parentElement ||
        /** @type {HTMLElement | null} */ (document.querySelector('#subscribe-button + #buttons'))
      );
    }

    /**
     * Create and insert the stats horizontal menu below the video owner actions
     * @returns {HTMLElement|undefined} The inserted menu container or undefined
     */
    function createStatsMenu() {
      if (!statsButtonEnabled || document.querySelector('.stats-menu-container')) return undefined;

      const containerDiv = document.createElement('div');
      containerDiv.className = 'yt-flexible-actions-view-model-wiz__action stats-menu-container';
      containerDiv.appendChild(createStatsMainButtonViewModel_());
      containerDiv.appendChild(createStatsHorizontalMenu_());

      const actionContainer = resolveActionContainer_();
      if (actionContainer) {
        actionContainer.appendChild(containerDiv);
      }

      return containerDiv;
    }

    /**
     * Insert the stats menu if the owner action container exists and no menu is present
     * @returns {void}
     */
    function checkAndAddMenu() {
      if (!statsButtonEnabled || document.querySelector('.stats-menu-container')) return;
      if (resolveActionContainer_()) createStatsMenu();
    }

    /**
     * Ensure the universal stats icon is present in the masthead
     * @returns {void}
     */
    function checkAndInsertIcon() {
      if (!statsButtonEnabled) return;
      addStyles();
      insertUniversalIcon();
    }

    /**
     * Initialize the video stats module: channel-tab analysis only. Styles,
     * icon, menu and navigation listeners are acquired through the feature's
     * context on each route entry.
     * @returns {void}
     */
    function init() {
      if (U.isStudioPage?.()) return;
      if (U.isChannelPage?.(location.href)) {
        checkChannelTabs(location.href);
      }
    }

    const scheduleInit = () => {
      if (statsInitialized || !isStatsRelevant()) return;
      statsInitialized = true;

      const run = () => {
        try {
          init();
        } catch (e) {
          logS(e);
          statsInitialized = false;
          throw e;
        }
      };

      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(run, { timeout: 2000 });
      } else {
        setTimeout(run, 0);
      }
    };

    const handleNavigate = () => {
      scheduleInit();
      if (!(statsInitialized && statsButtonEnabled)) return;
      checkAndInsertIcon();
      checkAndAddMenu();
      if (U.isChannelPage?.(location.href)) {
        checkChannelTabs(location.href);
      }
    };

    const handleAction = (/** @type {Event} */ event) => {
      scheduleInit();
      if (!(statsInitialized && statsButtonEnabled)) return;
      const ev = /** @type {CustomEvent<{ actionName?: string }>} */ (event);
      if (ev.detail && ev.detail.actionName === 'yt-reload-continuation-items-command') {
        checkAndInsertIcon();
        checkAndAddMenu();
      }
    };

    // Route-scoped stats button and menu: styles, insertion and the listeners
    // that keep them in sync. The feature acquires these through its context,
    // so leaving a listed route releases them.
    videoStatsEnter = ctx => {
      videoStatsCtx = ctx;
      addStyles();
      scheduleInit();
      // The stats-button flag is written by the settings modal's general
      // handler and the feature lifecycle restarts this feature on the change,
      // so re-read it on every entry instead of tracking it locally.
      statsButtonEnabled = isStatsButtonEnabled();
      if (statsButtonEnabled) {
        checkAndInsertIcon();
        checkAndAddMenu();
      }
      // The channel header renders after the feature starts, and again for
      // another channel; its actions are the place of the menu.
      const coordinator = window.YouTubePlusMutationCoordinator;
      coordinator?.subscribeRoot?.('videoStats::channelActions', checkAndAddMenu, {
        // An action gets its class after it is inserted; its button comes last.
        selector: `${CHANNEL_ACTION_SELECTOR}, yt-flexible-actions-view-model button`,
        childList: true,
        subtree: true,
        attributes: false,
      });
      ctx.onDispose(() => coordinator?.unsubscribe?.('videoStats::channelActions'));
      ctx.onNavigate(checkUrlChange);
      ctx.onNavigate(handleNavigate);
      ctx.listen(document, 'yt-action', handleAction, { passive: true });
    };

    videoStatsExit = () => {
      clearStatsIcons_();
      $$('.stats-menu-container').forEach(removeStatsNode_);
      statsInitialized = false;
      statsModalStylesAdded = false;
      videoStatsCtx = null;
    };

    if (typeof window !== 'undefined') {
      window.YouTubePlusStats = Object.assign(window.YouTubePlusStats || {}, {
        openStatsModal,
        initVideoStats,
        ensureShortsStatsButton: checkAndInsertIcon,
        // exported for direct test-table coverage and for any
        // caller that needs locale-aware count parsing.
        parseLocalizedCount: parseLocalizedCount_,
        // Player/DOM extraction surface: the like-button aria-label and the
        // live-player precedence are otherwise unreachable from unit tests.
        getPageVideoStats,
      });
      // @test-only:start
      U.exposeTestHooks?.('YouTubePlusStats', { displayVideoStats, displayChannelStats });
      // @test-only:end
    }
  }; // end initVideoStats

  // FeatureRegistry descriptor: stats (Vision dock surface)
  /** Shared bar-chart artwork: dock descriptor + page icon both use it. */
  const BAR_CHART_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>';

  /** @type {(anchor?: Element) => boolean} */
  const openPageStats = anchor => {
    const videoId = U.getVideoIdFromUrl(window.location.href);
    if (!videoId) return false;
    if (typeof window.YouTubePlusStats?.openStatsModal !== 'function') initVideoStats();
    if (typeof window.YouTubePlusStats?.openStatsModal !== 'function') return false;
    window.YouTubePlusStats.openStatsModal('video', videoId, anchor);
    return true;
  };

  DESCRIPTOR = Object.freeze({
    id: 'stats',
    titleKey: 'videoStats',
    fallbackTitle: 'Stats',
    settingsKey: 'enableStatsButton',
    iconSVG: BAR_CHART_ICON_SVG,
    command: (/** @type {unknown} */ _shim) => openPageStats(),
    mountDock(/** @type {HTMLElement} */ player, /** @type {HTMLElement} */ dock) {
      void player;
      const isEnabled = () => window.YouTubePlusSettingsStore?.get?.('enableStatsButton') !== false;
      if (!isEnabled()) {
        // Release the existing registration before removing the button.
        if (statsDockKey) {
          window.YouTubePlusCleanupManager?.unregisterListener?.(statsDockKey);
          statsDockKey = null;
        }
        dock.querySelector('#yp-vision-stats-btn')?.remove();
        return () => {};
      }
      let btn = /** @type {HTMLButtonElement|null} */ (dock.querySelector('#yp-vision-stats-btn'));
      if (!btn) {
        btn = /** @type {HTMLButtonElement} */ (document.createElement('button'));
        btn.type = 'button';
        btn.className = 'vision-dock-btn yp-vision-stats-btn yp-stats-button';
        btn.id = 'yp-vision-stats-btn';
        const title = U.t?.('videoStats') || 'Stats';
        btn.setAttribute('data-yp-tip', title);
        btn.setAttribute('aria-label', title);
        btn.setAttribute('tabindex', '0');
        btn.setAttribute('role', 'button');
        U.renderTemplateClone?.(btn, BAR_CHART_ICON_SVG);
        dock.appendChild(btn);
      }
      // stable per-button closure so re-mounts dedup to one registration.
      const anchor = btn;
      let clickFn = statsClickHandlers.get(btn);
      if (!clickFn) {
        clickFn = /** @type {(e: Event) => void} */ (
          e => {
            e.preventDefault();
            e.stopPropagation();
            openPageStats(anchor);
          }
        );
        statsClickHandlers.set(btn, clickFn);
      }
      statsDockKey = window.YouTubePlusCleanupManager?.registerListener?.(
        btn,
        'click',
        clickFn,
        undefined,
        false
      );
      // Idempotent dispose; the host calls it on remove/unmount/replace.
      return () => {
        if (statsDockKey) {
          window.YouTubePlusCleanupManager?.unregisterListener?.(statsDockKey);
          statsDockKey = null;
        }
      };
    },
  });

  if (typeof window !== 'undefined') {
    window.YouTubePlusStats = Object.assign(window.YouTubePlusStats || {}, {
      DESCRIPTOR,
      // Pure parser exported at module scope, testable without initVideoStats.
      parseLocalizedCount: parseLocalizedCount_,
    });
    window.YouTubeStats = window.YouTubePlusStats;
    window.YouTubePlusFeatureRegistry?.register?.(DESCRIPTOR);
  }

  // ── Shared RYD fetch service ──
  // Registered at module scope so every consumer (enhanced dislike buttons,
  // stats modal) can use it once this module loads, independent of
  // route-gated initVideoStats and feature toggles. Consumers resolve it
  // lazily at call time; no hidden local copy of the transport is kept.
  //
  // Contract in-flight dedupe per video ID (concurrent consumers
  // share ONE network call), a shared 8s fetch deadline whose timer is
  // cleared in finally, a bounded TTL cache (cap 100, FIFO eviction plus an
  // expired-entry sweep), and strict validation that keeps real zeros apart
  // from unknown/error. A failed, hung or shapeless response resolves to
  // null and is never cached; per-consumer abandonment is safe (the shared
  // promise is never aborted by one consumer).
  const DISLIKES_TTL_MS = 30000;
  const DISLIKES_CACHE_CAP = 100;
  const DISLIKES_FETCH_DEADLINE_MS = 8000;
  const inFlightDislikes = new Map();
  const dislikesCache = new Map();

  /** @param {unknown} v @returns {number|null} */
  const toFiniteNumber_ = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  /** @param {unknown} v @returns {number|null} finite non-negative count */
  const toCount_ = v => {
    const n = toFiniteNumber_(v);
    return n !== null && n >= 0 ? n : null;
  };

  /**
   * Bounded-cache eviction sweep expired entries on every insert,
   * then drop the oldest inserts (Map iteration is insertion-ordered) until
   * under the cap. All growth sources stay bounded, including mass
   * navigation, and expired entries never linger past the next write.
   * @returns {void}
   */
  function evictDislikesCache_() {
    const now = Date.now();
    for (const [key, entry] of dislikesCache) {
      if (now >= entry.expiresAt) dislikesCache.delete(key);
    }
    while (dislikesCache.size >= DISLIKES_CACHE_CAP) {
      const oldest = dislikesCache.keys().next();
      if (oldest.done) break;
      dislikesCache.delete(oldest.value);
    }
  }

  /**
   * Validate a raw RYD payload. Valid zeros stay zeros; strings/objects/
   * missing fields are unknown (null) per field, never coerced into a
   * count. Returns null for shapeless bodies or payloads with no known
   * field at all, never a silent empty success.
   * @param {unknown} data
   * @returns {{likes: number | null; dislikes: number | null; rating: number | null} | null}
   */
  function parseRydVotes_(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const row = /** @type {Record<string, unknown>} */ (data);
    const result = {
      likes: toCount_(row.likes),
      dislikes: toCount_(row.dislikes),
      rating: toFiniteNumber_(row.rating),
    };
    if (result.likes === null && result.dislikes === null && result.rating === null) return null;
    return result;
  }

  /**
   * Fetch the RYD aggregate for one video. Resolves to
   * `{likes, dislikes, rating}` with valid numbers kept as-is (real zeros
   * stay zeros) and unknown fields as null; resolves to null when the
   * response is an error, hangs past the deadline or has no known field,
   * never a silent empty success.
   * @param {string} videoId
   * @returns {Promise<{likes: number | null; dislikes: number | null; rating: number | null} | null>}
   */
  /**
   * GM_xmlhttpRequest transport (Tampermonkey/Violentmonkey/Greasemonkey).
   * @param {string} videoId
   * @returns {Promise<{likes: number | null; dislikes: number | null; rating: number | null} | null>}
   */
  function fetchRydVotesGM_(/** @type {string} */ videoId) {
    return new Promise((resolve, reject) => {
      const timeoutId = setTimeout(
        () => reject(new Error('RYD request deadline')),
        DISLIKES_FETCH_DEADLINE_MS
      );
      const done = /** @type {(v: RydVotesAggregate | null) => void} */ (
        value => {
          clearTimeout(timeoutId);
          resolve(value);
        }
      );
      GM_xmlhttpRequest({
        method: 'GET',
        url: `https://returnyoutubedislikeapi.com/votes?videoId=${encodeURIComponent(videoId)}`,
        timeout: DISLIKES_FETCH_DEADLINE_MS,
        headers: { Accept: 'application/json' },
        /** @param {GMResponseLike} r */
        onload: r => {
          clearTimeout(timeoutId);
          // A non-2xx response is unknown, never a zero aggregate.
          if (r.status >= 200 && r.status < 300) {
            let parsed;
            try {
              parsed = JSON.parse(r.responseText || 'null');
            } catch (parseErr) {
              logS(parseErr);
              done(null);
              return;
            }
            done(parseRydVotes_(parsed));
          } else {
            reject(new Error(`HTTP ${r.status}`));
          }
        },
        /** @param {unknown} err */
        onerror: err => {
          clearTimeout(timeoutId);
          reject(err || new Error('network'));
        },
        ontimeout: () => {
          clearTimeout(timeoutId);
          reject(new Error('RYD request timeout'));
        },
      });
    }).then(
      aggregate => aggregate,
      e => {
        // A deadline/HTTP/network rejection is unknown, never a zero.
        logS(e);
        return null;
      }
    );
  }

  /**
   * fetch transport with an AbortController deadline (managers without GM).
   * @param {string} videoId
   * @returns {Promise<{likes: number | null; dislikes: number | null; rating: number | null} | null>}
   */
  async function fetchRydVotesHttp_(/** @type {string} */ videoId) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), DISLIKES_FETCH_DEADLINE_MS)
      : null;
    try {
      const response = await fetch(
        `https://returnyoutubedislikeapi.com/votes?videoId=${encodeURIComponent(videoId)}`,
        controller ? { signal: controller.signal } : undefined
      );
      // A non-2xx response is unknown, never a zero aggregate.
      if (!response.ok) return null;

      return parseRydVotes_(await response.json());
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  }

  async function fetchDislikesData(/** @type {string} */ videoId) {
    if (!videoId) return null;

    // TTL cache: a fresh aggregate is served without a network call; an
    // expired one is evicted.
    const cached = dislikesCache.get(videoId);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    dislikesCache.delete(videoId);

    // In-flight dedupe: concurrent consumers share one shared promise.
    const inflight = inFlightDislikes.get(videoId);
    if (inflight) return inflight;

    const promise = (async () => {
      // defer until browser is idle (non-critical enrichment data)
      await new Promise(resolve => {
        if (typeof requestIdleCallback === 'function') {
          requestIdleCallback(resolve, { timeout: 3000 });
        } else {
          setTimeout(resolve, 0);
        }
      });
      try {
        // One result store; both transports stay available: GM_xmlhttpRequest
        // where the manager provides it, plain fetch otherwise. Each carries
        // its own deadline; the timer is cleared in finally.
        const aggregate =
          typeof GM_xmlhttpRequest === 'function'
            ? await fetchRydVotesGM_(videoId)
            : await fetchRydVotesHttp_(videoId);
        return aggregate;
      } catch (error) {
        logS(error);
        window.YouTubePlusLogger?.error?.('Stats', 'Failed to fetch dislikes:', error);
        return null;
      } finally {
        inFlightDislikes.delete(videoId);
      }
    })();

    inFlightDislikes.set(videoId, promise);
    const result = await promise;
    // Only verified aggregates are cached; failures/unknown retry on the next
    // consumer action.
    if (result) {
      evictDislikesCache_();
      dislikesCache.set(videoId, {
        value: result,
        expiresAt: Date.now() + DISLIKES_TTL_MS,
      });
    }
    return result;
  }

  if (typeof window !== 'undefined') {
    window.YouTubePlusStats = Object.assign(window.YouTubePlusStats || {}, {
      initVideoStats,
      /** The shared RYD fetch service. */
      getDislikesData: fetchDislikesData,
      /** Bounded-cache/in-flight observability for tests and benchmarks. */
      getDislikesServiceStats: () => ({
        cached: dislikesCache.size,
        inFlight: inFlightDislikes.size,
        cap: DISLIKES_CACHE_CAP,
      }),
    });
  }

  // The settings-modal listener stays at module scope so the experimental
  // toggle is wired on any page, matching where the settings UI opens.
  registerListenerSafe(document, 'youtube-plus-settings-modal-opened', initVideoStats, {
    once: false,
  });

  const videoStatsFeature = window.YouTubePlusFeatureRegistry?.FeatureLifecycle?.define?.({
    id: 'videoStats',
    settingsKey: 'enableStatsButton',
    // Stats buttons and menus render on video and channel pages only.
    routes: ['watch', 'shorts', 'channel'],
    start(/** @type {YouTubePlusFeatureContext} */ ctx) {
      videoStatsCtx = ctx;
      initVideoStats();
      videoStatsEnter?.(ctx);
      ctx.listen(document, 'yp-theme-variant-changed', () =>
        window.YouTubePlusStats?.ensureShortsStatsButton?.()
      );
    },
    stop() {
      videoStatsExit?.();
    },
  });

  // Starts on a listed page, then follows navigation between routes.
  U.onDomReady(() => videoStatsFeature?.sync());
})();
