/**
 * @jest-environment <rootDir>/test/jsdom-environment.js
 */

const fs = require('node:fs');
const path = require('node:path');
const jsdom = globalThis.nodeJsdom;

const ROOT = path.resolve(__dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'youtube.user.js');

describe('build order and global encapsulation runtime tests', () => {
  test('all modules load without errors in build.order.json sequence', async () => {
    const order = JSON.parse(fs.readFileSync(path.join(ROOT, 'build.order.json'), 'utf8'));
    const dom = new jsdom.JSDOM('<!DOCTYPE html><html><body></body></html>', {
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      runScripts: 'dangerously',
    });
    const win = dom.window;

    const consoleErrors = [];
    win.console.error = (...args) => {
      consoleErrors.push(args);
    };

    for (const entry of order) {
      const name = typeof entry === 'string' ? entry : entry.name;
      const raw = fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
      const message = JSON.stringify(`[YouTube+] ${name} failed to initialize`);
      const wrapped = `try {\n${raw}\n} catch (err) {\n  console.error(${message}, err);\n}`;
      win.eval(wrapped);
    }

    const initFailures = consoleErrors.filter(args =>
      String(args[0] || '').includes('failed to initialize')
    );
    expect(initFailures).toEqual([]);
    // styles.js declares the Animations feature on a microtask, once the
    // feature registry exists; let it drain before tearing the window down.
    await new Promise(resolve => setTimeout(resolve, 0));
    dom.window.close();
  });

  test('error boundary attaches no global error or unhandledrejection listeners to window', () => {
    const dom = new jsdom.JSDOM('<!DOCTYPE html><html><body></body></html>', {
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      runScripts: 'dangerously',
    });
    const win = dom.window;

    const registeredGlobalEvents = [];
    const origAddEventListener = win.addEventListener;
    win.addEventListener = function (type, listener, options) {
      registeredGlobalEvents.push(type);
      return origAddEventListener.call(this, type, listener, options);
    };

    const ebCode = fs.readFileSync(path.join(ROOT, 'src', 'error-boundary.js'), 'utf8');
    win.eval(ebCode);

    expect(registeredGlobalEvents).not.toContain('error');
    expect(registeredGlobalEvents).not.toContain('unhandledrejection');

    expect(win.YouTubePlusErrorBoundary).toBeDefined();
    const statsBefore = win.YouTubePlusErrorBoundary.getErrorStats();
    win.dispatchEvent(
      new win.ErrorEvent('error', {
        error: new Error('synthetic unhandled error'),
        message: 'synthetic unhandled error',
      })
    );
    const statsAfter = win.YouTubePlusErrorBoundary.getErrorStats();
    expect(statsAfter.totalErrors).toBe(statsBefore.totalErrors);

    dom.window.close();
  });

  test('no top-level internal helper functions leak onto the global window object', () => {
    if (!fs.existsSync(BUNDLE_PATH)) {
      const { execFileSync } = require('node:child_process');
      execFileSync(process.execPath, ['build.js', '--readable-release'], {
        cwd: ROOT,
        stdio: 'inherit',
      });
    }

    const srcFiles = fs.readdirSync(path.join(ROOT, 'src')).filter(f => f.endsWith('.js'));

    const topLevelFns = new Set();
    for (const file of srcFiles) {
      const content = fs.readFileSync(path.join(ROOT, 'src', file), 'utf8');
      const matches = content.match(/^function\s+([A-Za-z0-9_]+)\s*\(/gm);
      if (matches) {
        for (const match of matches) {
          const name = match.replace(/^function\s+/, '').replace(/\s*\($/, '');
          topLevelFns.add(name);
        }
      }
    }

    const dom = new jsdom.JSDOM('<!DOCTYPE html><html><body></body></html>', {
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      runScripts: 'dangerously',
    });
    const win = dom.window;

    const bundleCode = fs.readFileSync(BUNDLE_PATH, 'utf8');
    win.eval(bundleCode);

    const leaked = Array.from(topLevelFns).filter(fnName => typeof win[fnName] === 'function');

    expect(leaked).toEqual([]);
    // NOTE: the injected Tabview core schedules config work on a microtask; the
    // window must not be closed before it drains, or the core reads `document`
    // off a torn-down realm. Leaving the jsdom window open is harmless here.
  });
});
