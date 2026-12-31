// Every pre-3.0 storage key name lives here. Modules read old values through the
// accessors; the one-time migrations run from `runPending()` on the host that owns
// the shared settings blob.
//
// @legacy-until 4.0.0: when the version reaches 4.0.0 this file and every key
// it lists must be gone (scripts/check-legacy-keys.js enforces it).
(function () {
  const logS = window.YouTubePlusMakeLogS('Migrations');

  /**
   * Inventory of pre-3.0 keys. `{id}` marks a per-item suffix. The block is
   * parsed by scripts/check-legacy-keys.js to enforce the removal deadline and
   * the lint rule, so keep one `name: 'value',` entry per line.
   */
  const LEGACY_KEYS = Object.freeze({
    allSettingsV2: 'youtube_plus_all_settings_v2',
    music: 'youtube-plus-music-settings',
    adblocker: 'youtube_adblocker_settings',
    pip: 'youtube_pip_settings',
    screenshot: 'youtube_screenshot_settings',
    timecode: 'youtube_timecode_settings',
    timecodeItems: 'yt_tc_{id}',
    endscreen: 'youtube_endscreen_settings',
    shorts: 'youtube_shorts_keyboard_settings',
    playlistSearch: 'youtube_playlist_search_settings',
    statsButton: 'youtube_stats_button_enabled',
    channelStats: 'youtube_channel_stats_settings',
    speed: 'youtube_playback_speed',
    resume: 'youtube_resume_times_v1',
    quality: 'youtube_plus_manual_playback_quality',
    helpShown: 'shorts_keyboard_help_shown',
    downloadHistory: 'ytp-download-history',
    ownerSecret: 'ytp_owner_secret',
    comment: 'youtube_comment_manager_settings',
    playall: 'ytp-random-{id}',
    channelInterval: 'youtubeEnhancerInterval',
    channelOpacity: 'youtubeEnhancerOpacity',
    channelFontSize: 'youtubeEnhancerFontSize',
    channelFontFamily: 'youtubeEnhancerFontFamily',
    channelShowSubscribers: 'show-subscribers',
    channelShowViews: 'show-views',
    channelShowVideos: 'show-videos',
  });

  /** Marks a browser profile as already migrated. Bumped if a step changes. */
  const MARKER_KEY = 'ytp_migrations_v1';
  const MARKER_VERSION = 1;

  /** @returns {YouTubePlusSettingsStore | null} */
  const store = () => window.YouTubePlusSettingsStore ?? null;

  /**
   * Resolve a logical key name (plus an optional per-item suffix) to the
   * concrete storage key. Callers keep their own storage call, so their
   * parsing and error reporting stay exactly where they were.
   * @param {string} name
   * @param {string|number} [id]
   * @returns {string|null}
   */
  function keyOf(name, id) {
    const pattern = /** @type {Record<string, string>} */ (LEGACY_KEYS)[name];
    if (typeof pattern !== 'string') return null;
    return pattern.includes('{id}')
      ? pattern.replace('{id}', id == null ? '' : String(id))
      : pattern;
  }

  /** @returns {Record<string, unknown> | null} the migration marker */
  function readMarker_() {
    const value = store()?.readGmValue?.(MARKER_KEY);
    return value && typeof value === 'object'
      ? /** @type {Record<string, unknown>} */ (value)
      : null;
  }

  /**
   * Whether this host may create the shared blob, i.e. whether the one-time
   * migrations apply here. Other hosts read legacy values lazily instead.
   * @returns {boolean}
   */
  function ownsBlob() {
    const s = store();
    return Boolean(s && typeof s.ownsSharedSettings === 'function' && s.ownsSharedSettings());
  }

  // REGISTRY
  // Every legacy key and where its value goes. `run` marks the steps that are
  // performed once, eagerly, by runPending() on the owning host; steps without
  // `run` are read lazily by their owner through the accessors above (that read
  // is itself one-time: the owner writes the new location on first use).
  /** @type {ReadonlyArray<{id: string, from: string[], to: string, owner: string, run?: () => unknown}>} */
  const REGISTRY = Object.freeze([
    {
      id: 'settings-v2',
      from: ['allSettingsV2'],
      to: 'youtube_plus_settings',
      owner: 'settings-store',
      run: () => store()?.load(),
    },
    {
      id: 'module-flags',
      from: [
        'timecode',
        'endscreen',
        'shorts',
        'playlistSearch',
        'adblocker',
        'pip',
        'statsButton',
        'channelStats',
      ],
      to: 'main feature flags',
      owner: 'settings-store',
      run: () => store()?.load(),
    },
    {
      id: 'music',
      from: ['music'],
      to: 'modules.music',
      owner: 'settings-store',
      run: () => store()?.getMusicSettings(),
    },
    // Module namespaces: the module's own key becomes modules.<name>.
    { id: 'adblocker-settings', from: ['adblocker'], to: 'modules.adblocker', owner: 'adblocker' },
    { id: 'pip-settings', from: ['pip'], to: 'modules.pip', owner: 'pip' },
    {
      id: 'screenshot-settings',
      from: ['screenshot'],
      to: 'modules.screenshot',
      owner: 'screenshot',
    },
    { id: 'timecode-settings', from: ['timecode'], to: 'modules.timecode', owner: 'timecode' },
    { id: 'shorts-settings', from: ['shorts'], to: 'modules.shorts', owner: 'shorts' },
    {
      id: 'channel-stats-settings',
      from: ['channelStats'],
      to: 'modules.channelStats',
      owner: 'stats-channel',
    },
    {
      id: 'channel-stats-overlay-keys',
      from: [
        'channelInterval',
        'channelOpacity',
        'channelFontSize',
        'channelFontFamily',
        'channelShowSubscribers',
        'channelShowViews',
        'channelShowVideos',
      ],
      to: 'modules.channelStats',
      owner: 'stats-channel',
    },
    {
      id: 'playback-quality',
      from: ['quality'],
      to: 'modules.enhanced.playbackQuality',
      owner: 'enhanced',
    },
    { id: 'playback-speed', from: ['speed'], to: 'modules.speed', owner: 'speedcontrol' },
    // Standalone keys: their owner reads the legacy value on first use.
    { id: 'resume', from: ['resume'], to: 'ytp_resume_v1', owner: 'time' },
    { id: 'shorts-help', from: ['helpShown'], to: 'modules.shorts.helpShown', owner: 'shorts' },
    {
      id: 'download-history',
      from: ['downloadHistory'],
      to: 'ytp_download_history_v1',
      owner: 'download',
    },
    {
      id: 'owner-secret',
      from: ['ownerSecret'],
      to: 'ytp_owner_capability_secret',
      owner: 'voting',
    },
    { id: 'comment-enabled', from: ['comment'], to: 'modules.comment', owner: 'comment' },
    { id: 'timecodes', from: ['timecodeItems'], to: 'ytp_timecodes_v1', owner: 'timecode' },
    { id: 'playall-markers', from: ['playall'], to: 'ytp_playall_v1', owner: 'playall' },
  ]);

  /**
   * Run the eager migrations once on the owning host. Idempotent steps and a
   * marker keep a second call (or a repeated page load) free of work.
   * @returns {boolean} true when this call performed the migrations
   */
  function runPending() {
    const s = store();
    if (!(s && ownsBlob())) return false;
    const marker = readMarker_();
    if (marker && marker.version === MARKER_VERSION) return false;
    /** @type {string[]} */
    const ran = [];
    for (const step of REGISTRY) {
      if (typeof step.run !== 'function') continue;
      try {
        step.run();
        ran.push(step.id);
      } catch (e) {
        logS(e);
      }
    }
    s.writeGmValue?.(MARKER_KEY, {
      version: MARKER_VERSION,
      steps: ran,
      at: Date.now(),
    });
    return true;
  }

  /** @returns {string[]} ids recorded by runPending() on this profile */
  function appliedIds() {
    const marker = readMarker_();
    return marker && Array.isArray(marker.steps)
      ? /** @type {string[]} */ (marker.steps.filter(s => typeof s === 'string'))
      : [];
  }

  const api = Object.freeze({
    LEGACY_KEYS,
    MARKER_KEY,
    REGISTRY,
    keyOf,
    runPending,
    appliedIds,
  });

  // Published on the shared utils surface rather than as its own window global:
  // the foreign host's global budget is full, and utils is the module every
  // caller already has in hand.
  if (window.YouTubeUtils) {
    window.YouTubeUtils.migrations = /** @type {YouTubePlusMigrations} */ (api);
  }

  // Run the one-time eager migrations on the host that owns the shared blob.
  // Every other host reads old values lazily through the accessors above.
  runPending();
})();
