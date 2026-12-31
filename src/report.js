// Report section of the settings: collects debug info (version, user agent, page
// URL, settings) and opens a prefilled GitHub issue or copies the text.
(function () {
  const logS = window.YouTubePlusMakeLogS('Report');
  const setTimeout_ = setTimeout;

  // Minimal guards for shared utils
  const Y = window.YouTubeUtils || {};

  /** Show a notification when the shared notification manager is available; returns true when shown. */
  const showNotification_ = (
    /** @type {string} */ message,
    /** @type {{ duration?: number, type?: string } | undefined} */ opts
  ) => {
    const manager = Y?.NotificationManager;
    if (manager && typeof manager.show === 'function') {
      manager.show(message, opts);
      return true;
    }
    return false;
  };

  /** Issue-kind for the payload URL routing. */
  const issueKindFor = (/** @type {string} */ type) =>
    type === 'feature' ? 'feature' : type === 'other' ? 'other' : 'bug';

  // Translation helper from centralized i18n
  const t = Y.t || (key => key || '');

  /**
   * @typedef {{ version: string; userAgent: string; url: string; language: string; settings: Record<string, unknown> | null; error?: string }} DebugInfo
   */

  /**
   * Create DOM element with properties and children
   * @param {string} tag - HTML tag name
   * @param {Record<string, unknown>} props - Element properties
   * @param {Array<Node | string>} children - Child elements or text
   * @returns {HTMLElement} Created element
   */
  function mk(tag, props = {}, children = []) {
    const el = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k === 'class') {
        el.className = /** @type {string} */ (v);
      } else if (k === 'html') {
        window.YouTubeUtils?.setSafeHTML?.(el, /** @type {string} */ (v), true);
      } else if (k.startsWith('on') && typeof v === 'function') {
        window.YouTubePlusCleanupManager?.registerListener?.(
          el,
          k.substring(2).toLowerCase(),
          /** @type {EventListener} */ (v),
          undefined,
          false
        );
      } else {
        el.setAttribute(k, String(v));
      }
    });
    children.forEach(c =>
      typeof c === 'string' ? el.appendChild(document.createTextNode(c)) : el.appendChild(c)
    );
    return el;
  }

  /**
   * Key-name/value markers that make a settings entry sensitive. A report must
   * never leak a credential, so anything matching is dropped before the debug
   * snapshot is serialized into an issue body.
   */
  const SENSITIVE_SETTINGS_KEY = /secret|token|owner/i;

  /**
   * Recursively drop sensitive entries from a settings snapshot. An entry is
   * dropped when its key name looks sensitive (secret/token/owner) or when a
   * string value does, which also covers a credential stored under a generic
   * key such as `voting.key`.
   * @param {unknown} value
   * @returns {unknown}
   */
  function sanitizeSettingsSnapshot(value) {
    if (Array.isArray(value)) return value.map(sanitizeSettingsSnapshot);
    if (!value || typeof value !== 'object') return value;
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_SETTINGS_KEY.test(key)) continue;
      if (typeof entry === 'string' && SENSITIVE_SETTINGS_KEY.test(entry)) continue;
      out[key] = sanitizeSettingsSnapshot(entry);
    }
    return out;
  }

  /**
   * Read the current settings snapshot from the store facade.
   * @returns {Record<string, unknown> | null}
   */
  function readSettingsSnapshot() {
    const store = window.YouTubePlusSettingsStore;
    if (!store || typeof store.load !== 'function') return null;
    const snapshot = store.load();
    return snapshot && typeof snapshot === 'object'
      ? /** @type {Record<string, unknown>} */ (snapshot)
      : null;
  }

  /**
   * Trim and cap the title. It is plain text that only ever reaches a URL
   * parameter or the clipboard, so it is never parsed as HTML: `<video>` or
   * `a < b` must arrive in the issue exactly as typed.
   * @param {string} title - Title to validate
   * @returns {string} Plain-text title
   */
  function validateTitle(title) {
    if (!title || typeof title !== 'string') return '';
    return title.trim().substring(0, 200);
  }

  /**
   * Trim and cap the description; plain text, like the title.
   * @param {string} description - Description to validate
   * @returns {string} Plain-text description
   */
  function validateDescription(description) {
    if (!description || typeof description !== 'string') return '';
    return description.trim().substring(0, 5000);
  }

  /**
   * Collect debug information for reports
   * @returns {Object} Debug information object
   */
  /**
   * @returns {DebugInfo}
   */
  function getDebugInfo() {
    try {
      const debug = /** @type {DebugInfo} */ ({
        version: window.YouTubePlusDebug?.version || 'unknown',
        userAgent: navigator?.userAgent || 'unknown',
        // The pathname only: a full href would carry the watch query string
        // and any hash into the published issue.
        url: location?.pathname || 'unknown',
        language: document.documentElement?.lang || navigator?.language || 'unknown',
        settings: sanitizeSettingsSnapshot(readSettingsSnapshot()),
      });
      return debug;
    } catch (err) {
      logS(err);
      if (Y && typeof Y.logError === 'function') {
        Y.logError('Report', 'Failed to collect debug info', err);
      }
      return {
        version: 'unknown',
        userAgent: 'unknown',
        url: 'unknown',
        language: 'unknown',
        settings: null,
        error: 'Failed to collect debug info',
      };
    }
  }

  /**
   * Build GitHub issue payload from report data
   * @param {Object} params - Report parameters
   * @param {string} params.type - Report type (bug/feature/other)
   * @param {string} params.title - Report title
   * @param {string} params.description - Report description
   * @param {boolean} params.includeDebug - Include debug info
   * @returns {{title: string, body: string}} Issue payload
   */
  function buildIssuePayload({ type, title, description, includeDebug }) {
    const debug = includeDebug ? getDebugInfo() : null;

    const lines = [];
    const typeLabel =
      type === 'bug' ? t('typeBug') : type === 'feature' ? t('typeFeature') : t('typeOther');
    lines.push(`**Type:** ${typeLabel}`);
    lines.push('\n**Description:**\n');
    lines.push(description || '(no description)');
    if (debug) {
      lines.push('\n---\n**Debug info**\n');
      lines.push('```json');
      try {
        lines.push(JSON.stringify(debug, null, 2));
      } catch (err) {
        logS(err);
        // Ship the scalar fields when the settings snapshot is unserializable.
        lines.push(
          JSON.stringify(
            {
              version: debug.version || 'unknown',
              userAgent: debug.userAgent || 'unknown',
              url: debug.url || 'unknown',
            },
            null,
            2
          )
        );
      }
      lines.push('```');
      lines.push('\n_Please do not include sensitive personal data._');
    }

    const body = lines.join('\n');
    const issueTitle =
      `${type === 'bug' ? '[Bug]' : type === 'feature' ? '[Feature]' : '[Report]'} ${title || ''}`.trim();
    return { title: issueTitle, body };
  }

  /**
   * Open GitHub issue/discussion in a new tab
   * @param {{title: string, body: string}} payload - Issue payload
   * @param {'bug'|'feature'|'other'} type - Report type
   */
  function openGitHubIssue(payload, type) {
    const repoOwner = 'diorhc';
    const repo = 'YTP';

    // Route feature suggestions to GitHub Discussions, others to Issues.
    const url =
      type === 'feature'
        ? `https://github.com/${repoOwner}/${repo}/discussions/new?category=ideas&title=${encodeURIComponent(
            payload.title
          )}&body=${encodeURIComponent(payload.body)}`
        : `https://github.com/${repoOwner}/${repo}/issues/new?title=${encodeURIComponent(
            payload.title
          )}&body=${encodeURIComponent(payload.body)}`;
    if (Y?.openSafe) {
      Y.openSafe(url, '_blank');
    } else {
      window.open(url, '_blank');
    }
  }

  /**
   * Copy text to clipboard with fallback
   * @param {string} text - Text to copy
   * @returns {Promise<void>} Promise that resolves when copied
   */
  function copyToClipboard(text) {
    // Modern clipboard API
    if (navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text);
    }
    // Fallback for older browsers
    return new Promise((resolve, reject) => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      try {
        ta.select();
        ta.setSelectionRange(0, text.length);
        const success = document.execCommand('copy');
        document.body.removeChild(ta);
        if (success) {
          resolve();
        } else {
          reject(new Error('execCommand failed'));
        }
      } catch (err) {
        logS(err);
        document.body.removeChild(ta);
        reject(err);
      }
    });
  }

  /**
   * Render report section in settings modal with glassmorphism styling
   * @param {HTMLElement} modal - Settings modal element
   */
  function renderReportSection(modal) {
    if (!modal?.querySelector) return;

    const section = modal.querySelector('.yp-settings-section[data-section="report"]');
    if (!section) return;

    // Clear existing content and build a small form
    section.replaceChildren();

    const form = mk('div', {
      style: 'display:flex;flex-direction:column;gap:var(--yp-s-2);',
    });

    // Hidden native select (kept for form value access); visible UI will be a custom glass-dropdown
    const typeSelect = mk('select', { style: 'display:none;' }, []);
    const typeOptions = [
      { v: 'bug', l: t('typeBug') },
      { v: 'feature', l: t('typeFeature') },
      { v: 'other', l: t('typeOther') },
    ];
    typeOptions.forEach(opt => {
      const o = mk('option', { value: opt.v }, [opt.l]);
      typeSelect.appendChild(o);
    });

    // Build visible glass-dropdown using shared styles
    const typeDropdown = mk('div', {
      class: 'glass-dropdown',
      id: 'report-type-dropdown',
    });

    const defaultLabel = typeOptions[0].l;
    const toggleBtn = mk(
      'button',
      {
        class: 'glass-dropdown__toggle',
        id: 'report-type-toggle',
        type: 'button',
        'aria-haspopup': 'listbox',
        'aria-expanded': 'false',
      },
      [mk('span', { class: 'glass-dropdown__label' }, [defaultLabel])]
    );

    // add chevron svg to toggle
    toggleBtn.appendChild(
      mk(
        'svg',
        {
          class: 'glass-dropdown__chev',
          width: '12',
          height: '12',
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2',
        },
        [mk('polyline', { points: '6 9 12 15 18 9' }, [])]
      )
    );

    const listEl = mk(
      'ul',
      {
        class: 'glass-dropdown__list yp-mat-thick',
        role: 'listbox',
        'aria-labelledby': 'report-type-toggle',
      },
      []
    );
    typeOptions.forEach((opt, i) => {
      const li = mk('li', { class: 'glass-dropdown__item', 'data-value': opt.v, role: 'option' }, [
        opt.l,
      ]);
      if (i === 0) li.setAttribute('aria-selected', 'true');
      listEl.appendChild(li);
    });

    typeDropdown.appendChild(toggleBtn);
    typeDropdown.appendChild(listEl);

    const titleInput = mk('input', {
      placeholder: t('shortTitle'),
      class: 'yp-report-field',
    });
    const descInput = mk('textarea', {
      placeholder: t('descriptionPlaceholder'),
      class: 'yp-report-field',
      rows: 6,
    });

    // checkbox input is created separately so we can listen to changes and show a preview
    const debugCheckboxInput = mk('input', {
      type: 'checkbox',
      class: 'yp-settings-checkbox',
    });
    const includeDebug = mk(
      'label',
      {
        class: 'yp-report-include',
        style:
          'font-size:13px;display:flex;gap:var(--yp-s-2);align-items:center;color:var(--yp-text-1);cursor:pointer;',
      },
      [debugCheckboxInput, ` ${t('includeDebug')}`]
    );

    const actions = mk('div', {
      class: 'yp-report-actions',
      style: 'display:flex;gap:var(--yp-s-2);margin-top:var(--yp-s-2);flex-wrap:wrap;',
    });
    const submitBtn = /** @type {HTMLButtonElement} */ (
      mk('button', { class: 'glass-button' }, [t('openGitHub')])
    );
    const copyBtn = /** @type {HTMLButtonElement} */ (
      mk('button', { class: 'glass-button' }, [t('copyReport')])
    );

    actions.appendChild(submitBtn);
    actions.appendChild(copyBtn);

    // append hidden select and visible dropdown
    form.appendChild(typeSelect);
    form.appendChild(typeDropdown);
    form.appendChild(titleInput);
    form.appendChild(descInput);
    form.appendChild(includeDebug);
    // Debug preview area: hidden by default, placed directly under the includeDebug checkbox
    // Use a container `div` so we can build structured, safe DOM (header + collapsible JSON)
    const debugPreview = mk(
      'div',
      {
        class: 'glass-card',
        style:
          'overflow:auto;max-height:240px;font-size:11px;display:none;margin-top:var(--yp-s-2);padding:8px;box-sizing:border-box;',
      },
      []
    );
    form.appendChild(debugPreview);

    form.appendChild(actions);

    const privacy = mk(
      'div',
      {
        class: 'yp-settings-item-description',
        style: 'margin-top:var(--yp-s-2);font-size:12px;color:var(--yp-text-2);',
      },
      [t('privacy')]
    );

    section.appendChild(form);
    section.appendChild(privacy);

    window.YouTubePlusDesignSystem?.initGlassDropdown?.({
      dropdown: typeDropdown,
      hiddenSelect: typeSelect,
    });

    // (debugPreview is appended inside the form, directly under the checkbox)

    /**
     * Fill the debug preview card: header fields, settings detail and full JSON.
     * @param {HTMLElement} previewEl
     * @param {DebugInfo} d
     */
    function buildDebugPreviewContent_(previewEl, d) {
      previewEl.replaceChildren();

      // Header with important fields
      const header = mk(
        'div',
        {
          style: 'display:flex;flex-direction:column;gap:6px;margin-bottom:6px;',
        },
        []
      );
      header.appendChild(
        mk('div', {}, ['Version: ', mk('strong', {}, [String(d.version || 'unknown')])])
      );
      header.appendChild(
        mk('div', {}, [
          'User agent: ',
          mk('code', { style: 'font-size:11px;color:var(--yp-text-2);' }, [
            String(d.userAgent || ''),
          ]),
        ])
      );

      const urlStr = String(d.url || 'unknown');
      let urlEl = mk('span', {}, [urlStr]);
      if (/^https?:\/\//i.test(urlStr)) {
        urlEl = mk(
          'a',
          {
            href: urlStr,
            target: '_blank',
            rel: 'noopener noreferrer',
            style: 'color:var(--yp-accent);word-break:break-all;',
          },
          [urlStr]
        );
      }
      header.appendChild(mk('div', {}, ['URL: ', urlEl]));
      header.appendChild(mk('div', {}, ['Language: ', mk('code', {}, [String(d.language || '')])]));

      previewEl.appendChild(header);

      // Settings (if available) – collapsible
      if (d.settings) {
        const settingsDetails = mk('details', {}, [mk('summary', {}, ['Settings'])]);
        settingsDetails.appendChild(
          mk(
            'pre',
            {
              style: 'white-space:pre-wrap;margin:6px 0 0 0;font-size:11px;',
            },
            [JSON.stringify(d.settings, null, 2)]
          )
        );
        previewEl.appendChild(settingsDetails);
      }

      // Full debug JSON (collapsible)
      const fullDetails = mk('details', {}, [mk('summary', {}, ['Full debug JSON'])]);
      fullDetails.appendChild(
        mk(
          'pre',
          {
            style: 'white-space:pre-wrap;margin:6px 0 0 0;font-size:11px;',
          },
          [JSON.stringify(d, null, 2)]
        )
      );
      previewEl.appendChild(fullDetails);

      previewEl.style.display = 'block';
    }

    /**
     * Update debug preview based on checkbox state
     */
    function updateDebugPreview() {
      if (/** @type {HTMLInputElement} */ (debugCheckboxInput).checked) {
        buildDebugPreviewContent_(debugPreview, getDebugInfo());
      } else {
        debugPreview.replaceChildren();
        debugPreview.style.display = 'none';
      }
    }

    // wire up checkbox to preview
    window.YouTubePlusCleanupManager?.registerListener?.(
      debugCheckboxInput,
      'change',
      updateDebugPreview,
      undefined,
      false
    );

    /**
     * Gather and validate form data
     * @returns {{type: string, title: string, description: string, includeDebug: boolean, errors: string[]}}
     */
    function gather() {
      const type = /** @type {HTMLSelectElement} */ (typeSelect).value;
      const rawTitle = /** @type {HTMLInputElement} */ (titleInput).value.trim();
      const rawDescription = /** @type {HTMLTextAreaElement} */ (descInput).value.trim();
      const includeDebugValue = /** @type {HTMLInputElement} */ (
        includeDebug.querySelector('input')
      ).checked;

      const errors = [];

      // Validate title
      if (!rawTitle) {
        errors.push(t('titleRequired'));
      } else if (rawTitle.length < 5) {
        errors.push(t('titleMin'));
      }

      // Validate description
      if (!rawDescription) {
        errors.push(t('descRequired'));
      } else if (rawDescription.length < 10) {
        errors.push(t('descMin'));
      }

      return {
        type,
        title: validateTitle(rawTitle),
        description: validateDescription(rawDescription),
        includeDebug: includeDebugValue,
        errors,
      };
    }

    /**
     * Handle validation errors uniformly across all buttons
     * @param {{ errors?: string[] }} data - gather() result containing errors array
     * @returns {boolean} true if errors exist (and were shown), false otherwise
     */
    function handleValidationErrors(data) {
      if (data.errors && data.errors.length > 0) {
        const errorMsg = t('fixErrorsPrefix') + data.errors.join('\n• ');
        if (
          !showNotification_(errorMsg, {
            duration: 4000,
            type: 'error',
          })
        ) {
          window.YouTubeUtils?.logger?.warn?.('Report', 'Validation errors', data.errors);
        }
        return true;
      }
      return false;
    }

    /**
     * Set button to loading state (disabled, dimmed, with loading text)
     * @param {HTMLButtonElement} btn
     * @param {string} loadingLabel - Loading text to display (e.g., t('opening'))
     * @returns {string} Original text content
     */
    function setButtonLoading(btn, loadingLabel) {
      const originalText = btn.textContent;
      btn.disabled = true;
      btn.textContent = loadingLabel;
      btn.style.opacity = '0.6';
      return originalText;
    }

    /**
     * Reset button after action (restore text, re-enable, fade back in after 2 seconds)
     * @param {HTMLButtonElement} btn
     * @param {string} originalText - Original text to restore
     */
    function resetButton(btn, originalText) {
      setTimeout_(() => {
        btn.disabled = false;
        btn.textContent = originalText;
        btn.style.opacity = '1';
      }, 2000);
    }

    window.YouTubePlusCleanupManager?.registerListener?.(
      submitBtn,
      'click',
      e => {
        e.preventDefault();
        if (submitBtn.disabled) return; // Prevent double-click

        try {
          const data = gather();
          if (handleValidationErrors(data)) return;

          const originalText = setButtonLoading(submitBtn, t('opening'));

          const payload = buildIssuePayload(data);
          openGitHubIssue(payload, issueKindFor(data.type));

          showNotification_(t('openingGithubNotification'), {
            duration: 2500,
          });

          resetButton(submitBtn, originalText);
        } catch (err) {
          logS(err);
          if (Y.logError) Y.logError('Report', 'Failed to open GitHub issue', err);
          showNotification_(t('failedOpenGithub'), {
            duration: 3000,
            type: 'error',
          });
          submitBtn.disabled = false;
          submitBtn.textContent = t('openGitHub');
          submitBtn.style.opacity = '1';
        }
      },
      undefined,
      false
    );

    window.YouTubePlusCleanupManager?.registerListener?.(
      copyBtn,
      'click',
      e => {
        e.preventDefault();
        if (copyBtn.disabled) return; // Prevent double-click

        try {
          const data = gather();
          if (handleValidationErrors(data)) return;

          const originalText = setButtonLoading(copyBtn, t('copying'));

          // A copied report is pasted by hand into an issue, so it always
          // carries the debug block; the GitHub button keeps the opt-in checkbox.
          const payload = buildIssuePayload({ ...data, includeDebug: true });
          const full = `Title: ${payload.title}\n\n${payload.body}`;

          copyToClipboard(full)
            .then(() => {
              showNotification_(t('reportCopied'), {
                duration: 2000,
              });
              copyBtn.textContent = t('copied');
              copyBtn.style.opacity = '1';
              resetButton(copyBtn, originalText);
            })
            .catch(err => {
              if (Y && typeof Y.logError === 'function') Y.logError('Report', 'copy failed', err);
              if (
                !showNotification_(t('copyFailed'), {
                  duration: 3000,
                  type: 'error',
                })
              ) {
                window.YouTubeUtils?.logger?.warn?.(
                  'Report',
                  'Copy failed; please copy manually',
                  err
                );
              }
              copyBtn.disabled = false;
              copyBtn.textContent = originalText;
              copyBtn.style.opacity = '1';
            });
        } catch (err) {
          logS(err);
          if (Y.logError) Y.logError('Report', 'Failed to copy report', err);
          copyBtn.disabled = false;
          copyBtn.textContent = t('copyReport');
          copyBtn.style.opacity = '1';
        }
      },
      undefined,
      false
    );
  }

  // Public facade export.
  window.YouTubePlusReport = window.YouTubePlusReport || {
    render: renderReportSection,
  };
})();
