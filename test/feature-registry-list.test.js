/**
 * FeatureLifecycle.list is the registry's introspection surface; it must name
 * every defined feature until _reset. Real modules, no mocks.
 * @jest-environment jsdom
 */

function loadChain() {
  require('../src/cleanup-manager.js');
  require('../src/utils.js');
  require('../src/settings-store.js');
  require('../src/migrations.js');
  require('../src/safe-dom.js');
  require('../src/event-delegation.js');
  require('../src/i18n.js');
  require('../src/feature-registry.js');
  require('../src/styles.js');
}

describe('FeatureLifecycle.list', () => {
  beforeEach(() => {
    jest.resetModules();
    localStorage.clear();
    global.mockLocation({ hostname: 'www.youtube.com', pathname: '/watch' });
    loadChain();
  });

  afterEach(() => {
    window.YouTubePlusFeatureRegistry?.FeatureLifecycle?._reset?.();
  });

  test('names every defined feature and forgets them on reset', () => {
    const lifecycle = window.YouTubePlusFeatureRegistry.FeatureLifecycle;
    // styles.js declares the Animations feature; start from an empty registry.
    lifecycle._reset();
    lifecycle.define({
      id: 'first',
      start() {
        /* nothing to mount for list introspection */
      },
    });
    lifecycle.define({
      id: 'second',
      start() {
        /* nothing to mount for list introspection */
      },
    });
    expect(lifecycle.list()).toEqual(['first', 'second']);
    lifecycle._reset();
    expect(lifecycle.list()).toEqual([]);
    expect(window.YouTubePlusFeatureRegistry.list()).toEqual([]);
  });
});
