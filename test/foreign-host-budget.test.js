/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://myactivity.google.com/page?hl=en&page=youtube_comments"}
 *
 * Pins the global surface the bundle may create on the foreign host. The
 * browser suite (e2e/foreign-host.spec.js) asserts the same budget; this test
 * reproduces it without a browser by loading exactly the manifest-gated
 * modules in build order.
 */
const { createHostPolicy } = require('../src/host-policy.js');
const manifest = require('../build.order.json');

/** @param {Array<string | { name: string, hosts: string[] }>} list */
function hostTable(list) {
  /** @type {Record<string, string[]>} */
  const table = {};
  for (const entry of list) {
    if (typeof entry === 'string') table[entry] = ['youtube'];
    else table[entry.name] = entry.hosts;
  }
  return table;
}

describe('foreign host global budget', () => {
  test('myactivity publishes no more than 19 YouTube globals', () => {
    window.YouTubePlusHostPolicy = createHostPolicy(hostTable(manifest));
    for (const entry of manifest) {
      const name = typeof entry === 'string' ? entry : entry.name;
      if (window.YouTubePlusHostPolicy.runs(name)) require(`../src/${name}`);
    }

    const globals = Object.keys(window).filter(k =>
      /^(YouTubePlus|youtubePlus|YouTube[A-Z])/.test(k)
    );

    expect(globals).not.toContain('YouTubePlusScrollManager');
    expect(globals.length).toBeLessThanOrEqual(19);
  });
});
