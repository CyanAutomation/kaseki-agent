const { TestEnvironment } = require('jest-environment-node');

// jsdom 31 depends on ESM packages. Load it in the host Node runtime, which
// supports require(esm), and keep the rest of the Jest test setup unchanged.
const jsdom = require('jsdom');

module.exports = class WebConsoleEnvironment extends TestEnvironment {
  async setup() {
    await super.setup();
    this.global.webConsoleJsdom = jsdom;
  }

  async teardown() {
    delete this.global.webConsoleJsdom;
    await super.teardown();
  }
};
