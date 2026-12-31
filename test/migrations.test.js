/**
 * @jest-environment jsdom
 *
 * The pre-3.0 key registry. src/migrations.js is the single owner of every old
 * storage key name: modules resolve a key with `keyOf` (and keep their own
 * storage call), and the one-time eager migrations run from `runPending()` on
 * the host that owns the shared blob.
 *
 * Contracts under test:
 *   - The inventory parses, is frozen, and agrees with the store's own core key
 *     lists, so the two cannot drift.
 *   - `keyOf` resolves plain names and per-item patterns, and rejects unknown
 *     names.
 *   - Every registered key appears in the migration registry.
 *   - `runPending` runs once on the owning host and is a no-op elsewhere.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BLOB = 'ytp_settings_v3';

/** @param {Record<string, string>} [initial] */
function installGm(initial) {
  const store = new Map(Object.entries(initial || {}));
  globalThis.GM_getValue = (key, def) => (store.has(key) ? store.get(key) : def);
  globalThis.GM_setValue = (key, value) => {
    store.set(key, value);
  };
  globalThis.GM_addValueChangeListener = () => 1;
  return store;
}

/** @param {boolean} owns */
function installPolicy(owns) {
  window.YouTubePlusHostPolicy = {
    hostClass: () => 'youtube',
    ownsSharedSettings: () => owns,
    table: {},
    runs: () => true,
  };
}

/** @param {Record<string, unknown>} modules */
function blobOf(modules) {
  return JSON.stringify({ version: 3, main: {}, modules });
}

function loadMigrations() {
  require('../src/cleanup-manager.js');
  require('../src/utils.js');
  require('../src/settings-store.js');
  require('../src/migrations.js');
  return window.YouTubeUtils.migrations;
}

describe('legacy key registry', () => {
  beforeEach(() => {
    jest.resetModules();
    delete window.YouTubeUtils;
    delete window.YouTubePlusSettingsStore;
    delete window.YouTubePlusHostPolicy;
    delete window._ytpSettingsStoreGmListenerId;
    localStorage.clear();
  });

  afterEach(() => {
    delete globalThis.GM_getValue;
    delete globalThis.GM_setValue;
    delete globalThis.GM_addValueChangeListener;
    delete window.YouTubePlusHostPolicy;
    localStorage.clear();
  });

  test('publishes the registry on the shared utils surface, not a new global', () => {
    installPolicy(false);
    const M = loadMigrations();

    expect(M).toBeDefined();
    expect(window.YouTubePlusMigrations).toBeUndefined();
    expect(window.YouTubeUtils.migrations).toBe(M);
  });

  test('the inventory is frozen and every entry is a storage key literal', () => {
    installPolicy(false);
    const { LEGACY_KEYS } = loadMigrations();

    expect(Object.isFrozen(LEGACY_KEYS)).toBe(true);
    const names = Object.keys(LEGACY_KEYS);
    expect(names.length).toBeGreaterThanOrEqual(20);
    for (const name of names) {
      expect(typeof LEGACY_KEYS[name]).toBe('string');
      expect(LEGACY_KEYS[name]).not.toHaveLength(0);
    }
  });

  test('keyOf resolves plain names, substitutes the item suffix and rejects unknown names', () => {
    installPolicy(false);
    const M = loadMigrations();

    expect(M.keyOf('adblocker')).toBe('youtube_adblocker_settings');
    expect(M.keyOf('timecodeItems', 'abc123')).toBe('yt_tc_abc123');
    expect(M.keyOf('playall', 'PL42')).toBe('ytp-random-PL42');
    expect(M.keyOf('music')).toBe('youtube-plus-music-settings');
    expect(M.keyOf('not-a-key')).toBeNull();
    expect(M.keyOf(/** @type {any} */ (undefined))).toBeNull();
  });

  test('the registry covers every registered key', () => {
    installPolicy(false);
    const M = loadMigrations();

    const covered = new Set(M.REGISTRY.flatMap(step => step.from));
    for (const name of Object.keys(M.LEGACY_KEYS)) {
      expect(covered.has(name)).toBe(true);
    }
    for (const step of M.REGISTRY) {
      expect(typeof step.id).toBe('string');
      expect(typeof step.to).toBe('string');
      expect(typeof step.owner).toBe('string');
    }
  });

  test('the inventory agrees with the store core key lists', () => {
    installPolicy(true);
    const M = loadMigrations();
    const internals = window.YouTubePlusSettingsStore._internals;

    expect(M.LEGACY_KEYS.allSettingsV2).toBe(internals.STORAGE_KEYS.all);
    expect(M.LEGACY_KEYS.music).toBe(internals.STORAGE_KEYS.music);
    const registeredKeys = new Set(Object.values(M.LEGACY_KEYS));
    for (const { legacyKey } of internals.LEGACY_FLAG_KEYS) {
      expect(registeredKeys.has(legacyKey)).toBe(true);
    }
  });

  test('the file declares the removal deadline and the repo is below it', () => {
    const source = fs.readFileSync(path.join(ROOT, 'src', 'migrations.js'), 'utf8');
    const version = require('../package.json').version;

    expect(source).toContain('@legacy-until 4.0.0');
    expect(Number.parseInt(version, 10)).toBeLessThan(4);
  });

  describe('runPending', () => {
    test('runs the eager steps once on the owning host and marks the profile', () => {
      localStorage.setItem('youtube_adblocker_settings', JSON.stringify({ enableLogging: true }));
      const gm = installGm({ [BLOB]: blobOf({}) });
      installPolicy(true);

      const M = loadMigrations();

      expect(M.appliedIds()).toContain('settings-v2');
      expect(M.appliedIds()).toContain('music');

      // The marker is stored, so a second call is a no-op.
      expect(M.runPending()).toBe(false);
      expect(gm.has('ytp_migrations_v1')).toBe(true);
    });

    test('is a no-op on a host that does not own the blob', () => {
      const gm = installGm({});
      installPolicy(false);

      const M = loadMigrations();

      expect(M.appliedIds()).toEqual([]);
      expect(M.runPending()).toBe(false);
      expect(gm.has('ytp_migrations_v1')).toBe(false);
    });

    test('a broken eager step never throws and does not lose the others', () => {
      const gm = installGm({ [BLOB]: 'not json{' });
      installPolicy(true);

      expect(() => loadMigrations()).not.toThrow();
      const M = window.YouTubeUtils.migrations;
      expect(M.appliedIds()).toContain('music');
      expect(gm.has('ytp_migrations_v1')).toBe(true);
    });
  });
});
