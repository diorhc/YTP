/**
 * The standard jsdom environment plus jsdom itself as `globalThis.nodeJsdom`,
 * for suites that build windows of their own. Its parser ships as ES modules
 * only: Node can `require` that here, the Jest module registry inside a test
 * cannot.
 */
const { TestEnvironment } = require('jest-environment-jsdom');
const jsdom = require('jsdom');

module.exports = class extends TestEnvironment {
  async setup() {
    await super.setup();
    this.global.nodeJsdom = jsdom;
  }
};
