/**
 * Standalone `ytp_*_v1` keys: lazy migration from the legacy localStorage
 * shapes, per-record limits with oldest-first eviction, idempotent re-runs and
 * corrupt payloads that must never throw. GM storage is unavailable in jsdom,
 * so the store falls back to the same key names in localStorage.
 * @jest-environment jsdom
 */

describe('standalone ytp_* keys', () => {
  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    localStorage.clear();
    delete window._timecodeModuleInitialized;
    delete window.YouTubePlusTimecode;
    delete window.YouTubePlusPlayall;
    global.mockLocation({
      hostname: 'www.youtube.com',
      pathname: '/watch',
      href: 'https://www.youtube.com/watch?v=vid1',
    });
  });

  describe('timecodes (ytp_timecodes_v1)', () => {
    const boot = () => {
      require('../src/utils.js');
      require('../src/safe-dom.js');
      require('../src/settings-store.js');
      require('../src/migrations.js');
      window.YouTubeUtils.NotificationManager = { show: jest.fn() };
      window.YouTubeUtils.confirmDialog = jest.fn(() => Promise.resolve(true));
      document.body.appendChild(document.createElement('ytd-app'));
      require('../src/timecode.js');
      return window.YouTubePlusTimecode.testHooks;
    };

    test('migrates a legacy per-video key on first read and keeps it', () => {
      localStorage.setItem('yt_tc_vid1', JSON.stringify([{ t: 10, l: 'Intro' }]));
      const hooks = boot();

      expect(hooks.loadTimecodesFromStorage()).toEqual([
        { time: 10, label: 'Intro', isChapter: undefined, isUserAdded: undefined },
      ]);

      const stored = JSON.parse(localStorage.getItem('ytp_timecodes_v1'));
      expect(stored.videos.vid1.items).toEqual([{ t: 10, l: 'Intro' }]);
      // The legacy key is read-only for the migration.
      expect(localStorage.getItem('yt_tc_vid1')).not.toBeNull();
    });

    test('once migrated, the standalone key wins over a later legacy edit', () => {
      localStorage.setItem('yt_tc_vid1', JSON.stringify([{ t: 10, l: 'Intro' }]));
      const hooks = boot();
      hooks.loadTimecodesFromStorage();

      localStorage.setItem('yt_tc_vid1', JSON.stringify([{ t: 99, l: 'Changed' }]));
      expect(hooks.loadTimecodesFromStorage()).toEqual([
        { time: 10, label: 'Intro', isChapter: undefined, isUserAdded: undefined },
      ]);
    });

    test('caps stored videos at 500 and evicts the oldest', () => {
      const hooks = boot();
      for (let i = 0; i < 501; i++) {
        window.YouTubeUtils.getVideoIdFromLocation = () => `vid${i}`;
        hooks.saveTimecodesToStorage([{ time: i + 1 }]);
      }

      const stored = JSON.parse(localStorage.getItem('ytp_timecodes_v1'));
      expect(Object.keys(stored.videos)).toHaveLength(500);
      expect(stored.videos.vid0).toBeUndefined();
      expect(stored.videos.vid500).toBeDefined();
    });

    test('a corrupt legacy payload is treated as missing', () => {
      localStorage.setItem('yt_tc_vid1', 'not json');
      const hooks = boot();
      expect(hooks.loadTimecodesFromStorage()).toBeNull();
    });
  });

  describe('play-all markers (ytp_playall_v1)', () => {
    const boot = () => {
      require('../src/utils.js');
      require('../src/settings-store.js');
      require('../src/migrations.js');
      require('../src/playall.js');
      return window.YouTubePlusPlayall.testHooks;
    };

    test('migrates a legacy per-playlist marker map on first read', () => {
      localStorage.setItem('ytp-random-L1', JSON.stringify({ v1: true, v2: false }));
      const hooks = boot();

      expect(hooks.getMarkedList('L1')).toEqual({ v1: true, v2: false });

      const stored = JSON.parse(localStorage.getItem('ytp_playall_v1'));
      expect(stored.lists.L1.marked).toEqual({ v1: true, v2: false });
      expect(localStorage.getItem('ytp-random-L1')).not.toBeNull();
    });

    test('caps remembered playlists at 50, evicting the oldest', () => {
      const hooks = boot();
      for (let i = 0; i < 51; i++) hooks.setMarkedList(`list${i}`, { [`v${i}`]: true });

      const stored = JSON.parse(localStorage.getItem('ytp_playall_v1'));
      expect(Object.keys(stored.lists)).toHaveLength(50);
      expect(stored.lists.list0).toBeUndefined();
      expect(stored.lists.list50).toBeDefined();
    });

    test('a corrupt store payload degrades to empty', () => {
      localStorage.setItem('ytp_playall_v1', 'not json');
      const hooks = boot();
      expect(hooks.getMarkedList('L1')).toEqual({});
    });
  });
});
