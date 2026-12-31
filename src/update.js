// Update Notice + manual update check.
//
// The manager owns updates (@updateURL). This module (a) shows one "what's new"
// notification when the running version changed, and (b) answers the explicit
// "Check for updates" button in the About section. There is no background
// polling and no interval: one request per click. Only the time of the last
// answer is kept, for the About screen.
(function () {
  const U = window.YouTubeUtils;
  const store = window.YouTubePlusSettingsStore;
  const LAST_SEEN_KEY = 'ytp_last_seen_version';
  const LAST_CHECK_KEY = 'ytp_update_last_check_v1';
  const SCRIPT_URL = 'https://greasyfork.org/en/scripts/537017-youtube';
  const DEFAULT_META_URL = 'https://update.greasyfork.org/scripts/537017/YouTube%20%2B.meta.js';
  const DEFAULT_DOWNLOAD_URL = 'https://update.greasyfork.org/scripts/537017/YouTube%20%2B.user.js';
  const CHECK_TIMEOUT_MS = 10000;

  // Keys of the retired in-script update checker. Nothing reads them; the
  // userscript manager owns update state now.
  U.storage.removeItem('youtube_plus_update_check');
  U.storage.removeItem('ytp_update_check_v1');

  /**
   * @param {string} value
   * @returns {number[]}
   */
  const parseVersion = value =>
    String(value)
      .split('.')
      .map(part => {
        const number = Number.parseInt(part, 10);
        return Number.isFinite(number) ? number : 0;
      });

  /**
   * @param {string} current
   * @param {string} seen
   * @returns {boolean}
   */
  const isNewerVersion = (current, seen) => {
    const left = parseVersion(current);
    const right = parseVersion(seen);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const a = left[i] || 0;
      const b = right[i] || 0;
      if (a !== b) return a > b;
    }
    return false;
  };

  /**
   * @param {string} version
   */
  const announce = version => {
    const openScriptPage = /** @type {(url: string) => unknown} */ (U.openSafe);
    U.NotificationManager.show(U.t('updatedToVersion', { version }), {
      duration: 10000,
      action: {
        text: U.t('openGreasyForkButton'),
        callback: () => openScriptPage(SCRIPT_URL),
      },
    });
  };

  /**
   * Accept a manager URL only when its host is the GreasyFork update host.
   * @param {string | undefined} raw
   * @param {string} fallback
   * @returns {string}
   */
  const updateUrl = (raw, fallback) => {
    if (!raw) return fallback;
    const host = ((/^[a-z]+:\/\/([^/?#]+)/i.exec(raw) || [])[1] || '').split(':')[0];
    return host.toLowerCase() === 'update.greasyfork.org' ? raw : fallback;
  };

  const scriptInfo = /** @type {{ updateURL?: string; downloadURL?: string } | undefined} */ (
    typeof GM_info !== 'undefined' && GM_info ? GM_info.script : undefined
  );
  const metaUrl = updateUrl(scriptInfo?.updateURL, DEFAULT_META_URL);
  const downloadUrl = updateUrl(scriptInfo?.downloadURL, DEFAULT_DOWNLOAD_URL);
  const openSafe = /** @type {(url: string) => unknown} */ (U.openSafe);
  const listenOnce =
    /** @type {(target: EventTarget, type: string, handler: EventListener) => void} */ (
      U.registerListenerSafe
    );

  let checking = false;

  const statusElement = () => document.querySelector('.yp-about-update-status');
  const buttonElement = () =>
    /** @type {HTMLButtonElement | null} */ (document.getElementById('ytp-check-update'));

  /**
   * @param {string} text
   * @param {'busy' | 'ok' | 'update' | 'error'} [state]
   */
  const setStatus = (text, state = 'busy') => {
    const element = statusElement();
    if (!element) return;
    element.textContent = text;
    element.setAttribute('data-state', state);
    window.YouTubePlusMotion?.enter(element, 'pop');
  };

  const lastCheckLabel = () => {
    const at = Number(store.readGmValue(LAST_CHECK_KEY));
    return at > 0 ? new Date(at).toLocaleString(document.documentElement.lang || undefined) : '';
  };

  const rememberCheck = () => {
    store.writeGmValue(LAST_CHECK_KEY, Date.now());
    const time = document.querySelector('.yp-about-update-time');
    if (time) time.textContent = lastCheckLabel();
  };

  /**
   * @param {string} version
   */
  const showUpdate = version => {
    const element = statusElement();
    if (!element) return;
    setStatus(U.t('updateAvailable', { version }), 'update');
    const install = document.createElement('button');
    install.type = 'button';
    install.className = 'glass-button';
    install.textContent = U.t('installUpdateButton');
    listenOnce(install, 'click', () => openSafe(downloadUrl));
    element.append(' ', install);
  };

  const check = () => {
    if (checking) return;
    const status = statusElement();
    if (!status) return;
    const button = buttonElement();
    checking = true;
    if (button) button.disabled = true;
    button?.classList.add('is-checking');
    setStatus(U.t('checkingUpdates'));

    const finish = () => {
      checking = false;
      if (button) button.disabled = false;
      button?.classList.remove('is-checking');
    };

    if (typeof GM_xmlhttpRequest !== 'function') {
      setStatus(U.t('updateCheckFailed'), 'error');
      finish();
      return;
    }

    let settled = false;
    const fail = () => {
      if (settled) return;
      settled = true;
      setStatus(U.t('updateCheckFailed'), 'error');
      finish();
    };

    GM_xmlhttpRequest({
      method: 'GET',
      url: metaUrl,
      timeout: CHECK_TIMEOUT_MS,
      headers: { Accept: 'text/plain' },
      onload: response => {
        if (settled) return;
        settled = true;
        const match = /^\s*\/\/\s*@version\s+(\S+)/m.exec(response.responseText || '');
        if (response.status < 200 || response.status >= 300 || !match) {
          setStatus(U.t('updateCheckFailed'), 'error');
        } else {
          rememberCheck();
          if (isNewerVersion(match[1], U.getScriptVersion())) showUpdate(match[1]);
          else setStatus(U.t('upToDate'), 'ok');
        }
        finish();
      },
      onerror: fail,
      ontimeout: fail,
    });
  };

  window.YouTubePlusUpdate = { check, lastCheckLabel };

  const current = U.getScriptVersion();
  const seen = store.readGmValue(LAST_SEEN_KEY);
  if (seen === null) {
    // First install: remember the version without greeting the user.
    store.writeGmValue(LAST_SEEN_KEY, current);
    return;
  }
  if (isNewerVersion(current, String(seen))) {
    announce(current);
    store.writeGmValue(LAST_SEEN_KEY, current);
  }
})();
