/**
 * The 4.0.0 deadline for the pre-3.0 key layer.
 *
 * scripts/check-legacy-keys.js parses the LEGACY_KEYS inventory out of
 * src/migrations.js, enforces that the layer still exists below 4.0.0, and
 * enforces its removal at or above 4.0.0. It also exports the scanner that the
 * custom lint rule uses, so the rule and the deadline share one definition.
 */

const path = require('node:path');

const {
  DEADLINE_VERSION,
  compareVersions,
  parseVersion,
  parseLegacyKeys,
  loadLegacyKeys,
  findUsages,
  findLegacyKeyUsages,
  checkDeadline,
} = require('../scripts/check-legacy-keys');

const ROOT = path.resolve(__dirname, '..');

describe('legacy key deadline gate', () => {
  test('the current repository satisfies the deadline', () => {
    expect(checkDeadline()).toEqual([]);
    expect(DEADLINE_VERSION).toBe('4.0.0');
  });

  test('the inventory parses out of src/migrations.js', () => {
    const keys = loadLegacyKeys();
    expect(keys.length).toBeGreaterThanOrEqual(20);
    const byName = Object.fromEntries(keys.map(key => [key.name, key.pattern]));
    expect(byName.adblocker).toBe('youtube_adblocker_settings');
    expect(byName.timecodeItems).toBe('yt_tc_{id}');
    expect(byName.playall).toBe('ytp-random-{id}');
  });

  test('parseLegacyKeys ignores unrelated blocks and tolerates a missing block', () => {
    expect(parseLegacyKeys('const other = {\n  a: 1,\n};')).toEqual([]);
    expect(parseLegacyKeys("const LEGACY_KEYS = {\n  one: 'k1',\n  two: 'k2',\n};")).toEqual([
      { name: 'one', pattern: 'k1' },
      { name: 'two', pattern: 'k2' },
    ]);
  });

  test('version comparison and parsing', () => {
    expect(parseVersion('4.0.0')).toEqual([4, 0, 0]);
    expect(parseVersion('v3.1')).toEqual([3, 1, 0]);
    expect(parseVersion('dev')).toEqual([0, 0, 0]);
    expect(compareVersions('3.1.0', '4.0.0')).toBe(-1);
    expect(compareVersions('4.0.0', '4.0.0')).toBe(0);
    expect(compareVersions('4.1.0', '4.0.0')).toBe(1);
  });

  test('findUsages matches exact quoted literals only', () => {
    const key = { name: 'pip', pattern: 'youtube_pip_settings' };
    expect(findUsages("const k = 'youtube_pip_settings';", key)).toHaveLength(1);
    expect(findUsages('const k = "youtube_pip_settings";', key)).toHaveLength(1);
    expect(findUsages('const k = `youtube_pip_settings`;', key)).toHaveLength(1);
    // Prose in a comment is not a key literal.
    expect(findUsages('// the youtube_pip_settings key', key)).toHaveLength(0);
    expect(findUsages("const k = 'youtube_pip_settings_extra';", key)).toHaveLength(0);
  });

  test('a per-item pattern needs an interpolated template, not the URL parameter', () => {
    const key = { name: 'playall', pattern: 'ytp-random-{id}' };
    // Built from a char code so the fixture is not itself a template literal.
    const dollar = String.fromCharCode(36);
    const interpolated = `const k = \`ytp-random-${dollar}{listId}\`;`;
    expect(findUsages(interpolated, key)).toHaveLength(1);
    // The `ytp-random` / `ytp-random-initial` query parameters are not keys.
    expect(findUsages("params.set('ytp-random', mode);", key)).toHaveLength(0);
    expect(findUsages("params.set('ytp-random-initial', '1');", key)).toHaveLength(0);
  });

  test('no src file outside the two owners names a registered key', () => {
    const usages = findLegacyKeyUsages({ exclude: ['migrations.js', 'settings-store.js'] });
    expect(usages).toEqual([]);
  });

  test('the CLI reports the inventory and passes below the deadline', () => {
    const { execFileSync } = require('node:child_process');
    const script = path.join(ROOT, 'scripts', 'check-legacy-keys.js');
    const listed = execFileSync(process.execPath, [script, '--list'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(listed).toContain('youtube_pip_settings');

    const gate = execFileSync(process.execPath, [script], { cwd: ROOT, encoding: 'utf8' });
    expect(gate).toContain('deadline (4.0.0) not reached');
  });
});
