/**
 * Update notice + the manual "Check for updates" button: one request per
 * click, no interval, no cached result.
 * @jest-environment jsdom
 */

const SCRIPT_URL = 'https://greasyfork.org/en/scripts/537017-youtube';
const META_URL = 'https://update.greasyfork.org/scripts/537017/YouTube%20%2B.meta.js';
const DOWNLOAD_URL = 'https://update.greasyfork.org/scripts/537017/YouTube%20%2B.user.js';

/**
 * @param {{
 *   previous: unknown,
 *   current?: string,
 *   updateURL?: string,
 *   downloadURL?: string,
 *   respond?: (options: any) => void,
 *   gmMissing?: boolean,
 * }} options
 */
const loadModule = ({
  previous,
  current = '3.1.0',
  updateURL,
  downloadURL,
  respond,
  gmMissing = false,
}) => {
  jest.resetModules();
  document.body.innerHTML =
    '<button id="ytp-check-update"></button><span class="yp-about-update-status"></span>';

  const show = jest.fn();
  const openSafe = jest.fn();
  const writeGmValue = jest.fn(() => true);
  const removeItem = jest.fn();
  const request = jest.fn(options => respond?.(options));

  Object.defineProperty(window, 'YouTubeUtils', {
    configurable: true,
    writable: true,
    value: {
      storage: { removeItem },
      NotificationManager: { show },
      t: jest.fn((key, params = {}) => `${key}:${params.version || ''}`),
      openSafe,
      registerListenerSafe: (target, type, handler) => target.addEventListener(type, handler),
      getScriptVersion: () => current,
    },
  });

  Object.defineProperty(window, 'YouTubePlusSettingsStore', {
    configurable: true,
    writable: true,
    value: {
      readGmValue: jest.fn(() => previous),
      writeGmValue,
    },
  });

  if (updateURL || downloadURL) {
    globalThis.GM_info = { script: { updateURL, downloadURL } };
  } else {
    // @ts-expect-error test-only global
    delete globalThis.GM_info;
  }

  if (gmMissing) {
    // @ts-expect-error test-only global
    delete globalThis.GM_xmlhttpRequest;
  } else {
    globalThis.GM_xmlhttpRequest = request;
  }

  require('../src/update.js');
  return { show, openSafe, writeGmValue, removeItem, request };
};

const status = () => document.querySelector('.yp-about-update-status')?.textContent || '';
const button = () => document.getElementById('ytp-check-update');
const installButton = () => document.querySelector('.yp-about-update-status button');

afterEach(() => {
  // @ts-expect-error test-only global
  delete globalThis.GM_info;
});

describe('update notice', () => {
  test('a fresh profile stores the version without a notification', () => {
    const { show, writeGmValue, removeItem } = loadModule({ previous: null });

    expect(show).not.toHaveBeenCalled();
    expect(writeGmValue).toHaveBeenCalledWith('ytp_last_seen_version', '3.1.0');
    expect(removeItem).toHaveBeenCalledWith('youtube_plus_update_check');
    expect(removeItem).toHaveBeenCalledWith('ytp_update_check_v1');
  });

  test('a newer version shows one notification that opens the script page', () => {
    const { show, openSafe, writeGmValue } = loadModule({
      previous: '3.0.9',
      current: '3.1.0',
    });

    expect(show).toHaveBeenCalledTimes(1);
    const [message, options] = show.mock.calls[0];
    expect(message).toContain('3.1.0');
    expect(options.action.text).toContain('openGreasyForkButton');
    options.action.callback();
    expect(openSafe).toHaveBeenCalledWith(SCRIPT_URL);
    expect(writeGmValue).toHaveBeenCalledWith('ytp_last_seen_version', '3.1.0');
  });

  test('the same version stays silent', () => {
    const { show, writeGmValue } = loadModule({ previous: '3.1.0', current: '3.1.0' });

    expect(show).not.toHaveBeenCalled();
    expect(writeGmValue).not.toHaveBeenCalled();
  });

  test('an older running version does not notify', () => {
    const { show, writeGmValue } = loadModule({ previous: '3.2.0', current: '3.1.0' });

    expect(show).not.toHaveBeenCalled();
    expect(writeGmValue).not.toHaveBeenCalled();
  });
});

describe('manual update check', () => {
  test('does not request anything before the button is clicked', () => {
    const { request } = loadModule({
      previous: '3.1.0',
      respond: () => {
        /* no response: the request must not exist before the click */
      },
    });
    expect(request).not.toHaveBeenCalled();
    expect(status()).toBe('');
  });

  test('a newer metadata version offers the install button', () => {
    const { request, openSafe } = loadModule({
      previous: '3.1.0',
      current: '3.1.0',
      respond: options =>
        options.onload({ status: 200, responseText: '// ==UserScript==\n// @version 3.4.0\n' }),
    });

    window.YouTubePlusUpdate.check();

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].url).toBe(META_URL);
    expect(status()).toContain('updateAvailable');
    expect(status()).toContain('3.4.0');
    expect(installButton()).not.toBeNull();

    installButton().click();
    expect(openSafe).toHaveBeenCalledWith(DOWNLOAD_URL);
  });

  test('the same version reports up to date', () => {
    loadModule({
      previous: '3.1.0',
      current: '3.1.0',
      respond: options => options.onload({ status: 200, responseText: '// @version 3.1.0\n' }),
    });

    window.YouTubePlusUpdate.check();

    expect(status()).toContain('upToDate');
    expect(installButton()).toBeNull();
  });

  test('network failure, timeout and a missing @version all fail', () => {
    for (const respond of [
      options => options.onerror(new Error('offline')),
      options => options.ontimeout(),
      options => options.onload({ status: 200, responseText: 'no version here' }),
      options => options.onload({ status: 500, responseText: '// @version 9.0.0\n' }),
    ]) {
      loadModule({ previous: '3.1.0', respond });
      window.YouTubePlusUpdate.check();
      expect(status()).toContain('updateCheckFailed');
    }
  });

  test('a missing manager transport reports a failure without throwing', () => {
    const { request } = loadModule({ previous: '3.1.0', gmMissing: true });
    window.YouTubePlusUpdate.check();
    expect(request).not.toHaveBeenCalled();
    expect(status()).toContain('updateCheckFailed');
  });

  test('a foreign manager URL falls back to the GreasyFork metadata host', () => {
    const { request } = loadModule({
      previous: '3.1.0',
      updateURL: 'https://evil.example/meta.js',
      downloadURL: 'https://evil.example/user.js',
      respond: options => options.onload({ status: 200, responseText: '// @version 3.1.0\n' }),
    });

    window.YouTubePlusUpdate.check();
    expect(request.mock.calls[0][0].url).toBe(META_URL);
    expect(status()).toContain('upToDate');
  });

  test('a second click while a request is in flight is ignored', () => {
    let pending;
    const { request } = loadModule({
      previous: '3.1.0',
      respond: options => {
        pending = options;
      },
    });

    window.YouTubePlusUpdate.check();
    window.YouTubePlusUpdate.check();
    expect(request).toHaveBeenCalledTimes(1);
    expect(button().disabled).toBe(true);
    expect(status()).toContain('checkingUpdates');

    pending.onload({ status: 200, responseText: '// @version 3.1.0\n' });
    expect(button().disabled).toBe(false);
    expect(status()).toContain('upToDate');
  });
});
