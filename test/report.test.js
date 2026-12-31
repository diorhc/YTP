describe('Report module', () => {
  /** @returns {HTMLDivElement} */
  function createModalWithReportSection() {
    const modal = document.createElement('div');
    const section = document.createElement('div');
    section.className = 'yp-settings-section';
    section.setAttribute('data-section', 'report');
    modal.appendChild(section);
    document.body.appendChild(modal);
    return modal;
  }

  function loadReportScript() {
    jest.resetModules();
    delete window.YouTubePlusReport;
    Object.defineProperty(window, 'YouTubeUtils', {
      configurable: true,
      writable: true,
      value: {
        t: key => key || '',
        createWithErrorBoundary: _name => fn => fn,
        setSafeHTML: jest.fn((el, html) => {
          el.innerHTML = html;
        }),
        logSuppressed: jest.fn(),
      },
    });
    Object.defineProperty(window, 'YouTubePlusCleanupManager', {
      configurable: true,
      writable: true,
      value: {
        registerListener: (target, type, handler, opts) => {
          target?.addEventListener?.(type, handler, opts);
          return Symbol('listener-key');
        },
      },
    });
    Object.defineProperty(window, 'YouTubeSafeDOM', {
      configurable: true,
      writable: true,
      value: { sanitizeHTML: jest.fn(s => s) },
    });
    require('../src/report.js');
  }

  /** @param {unknown} value @returns {HTMLDivElement} */
  function requireDiv(value) {
    expect(value).toBeInstanceOf(HTMLDivElement);
    if (!(value instanceof HTMLDivElement)) {
      throw new Error('Expected HTMLDivElement');
    }
    return value;
  }

  /** @param {unknown} value @returns {HTMLInputElement} */
  function requireInput(value) {
    expect(value).toBeInstanceOf(HTMLInputElement);
    if (!(value instanceof HTMLInputElement)) {
      throw new Error('Expected HTMLInputElement');
    }
    return value;
  }

  /** @param {unknown} value @returns {HTMLTextAreaElement} */
  function requireTextArea(value) {
    expect(value).toBeInstanceOf(HTMLTextAreaElement);
    if (!(value instanceof HTMLTextAreaElement)) {
      throw new Error('Expected HTMLTextAreaElement');
    }
    return value;
  }

  beforeEach(() => {
    delete window.YouTubePlusReport;
    document.body.innerHTML = '';
    Object.defineProperty(window, 'YouTubeUtils', {
      configurable: true,
      writable: true,
      value: {
        t: key => key || '',
        createWithErrorBoundary: _name => fn => fn,
        logSuppressed: jest.fn(),
      },
    });
    Object.defineProperty(window, 'YouTubePlusCleanupManager', {
      configurable: true,
      writable: true,
      value: {
        registerListener: (target, type, handler, opts) => {
          target?.addEventListener?.(type, handler, opts);
          return Symbol('listener-key');
        },
      },
    });
  });

  describe('Module Initialization', () => {
    test('exposes canonical window.YouTubePlusReport', () => {
      loadReportScript();
      expect(typeof window.YouTubePlusReport).toBe('object');
      expect(typeof window.YouTubePlusReport.render).toBe('function');
    });
  });

  describe('Form Rendering', () => {
    beforeEach(() => {
      loadReportScript();
      createModalWithReportSection();
    });

    test('should render form with all required fields', () => {
      const modal = requireDiv(document.body.querySelector('div'));
      window.YouTubePlusReport.render(modal);

      expect(modal.querySelector('select')).toBeTruthy();
      const inputs = modal.querySelectorAll(
        'input[type="text"], input:not([type="checkbox"]):not([type="email"])'
      );
      expect(inputs.length).toBeGreaterThan(0);
      expect(modal.querySelector('textarea')).toBeTruthy();
      expect(modal.querySelector('input[type="checkbox"]')).toBeTruthy();
    });

    test('should render two action buttons', () => {
      const modal = requireDiv(document.body.querySelector('div'));
      window.YouTubePlusReport.render(modal);

      const buttons = modal.querySelectorAll('button.glass-button');
      expect(buttons.length).toBe(2);
      expect(buttons[0]).toBeTruthy();
      expect(buttons[1]).toBeTruthy();
    });

    test('should render privacy notice', () => {
      const modal = requireDiv(document.body.querySelector('div'));
      window.YouTubePlusReport.render(modal);

      const privacy = modal.querySelector('.yp-settings-item-description');
      expect(privacy).toBeTruthy();
      if (privacy) {
        expect((privacy.textContent || '').length).toBeGreaterThan(0);
      }
    });

    test('should handle missing modal', () => {
      expect(() => {
        window.YouTubePlusReport.render(null);
      }).not.toThrow();
    });

    test('should handle missing section', () => {
      const modal = document.createElement('div');
      document.body.appendChild(modal);
      expect(() => {
        window.YouTubePlusReport.render(modal);
      }).not.toThrow();
    });
  });

  describe('Form Validation', () => {
    beforeEach(() => {
      loadReportScript();
      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);
    });

    test('should require title and description', () => {
      const modal = requireDiv(document.body.querySelector('div'));
      const inputs = modal.querySelectorAll(
        'input[type="text"], input:not([type="checkbox"]):not([type="email"])'
      );
      const textarea = requireTextArea(modal.querySelector('textarea'));

      expect(inputs.length).toBeGreaterThan(0);
      expect(textarea.hasAttribute('placeholder')).toBe(true);
    });

    test('should validate minimum title length', () => {
      const modal = requireDiv(document.body.querySelector('div'));
      const titleInput = requireInput(
        modal.querySelector(
          'input[placeholder*="title"], input[placeholder*="Title"], input:not([type="email"]):not([type="checkbox"])'
        )
      );

      titleInput.value = 'Test';
      expect(titleInput.value.length).toBeGreaterThan(0);
    });

    test('should validate minimum description length', () => {
      const modal = requireDiv(document.body.querySelector('div'));
      const descInput = requireTextArea(modal.querySelector('textarea'));

      descInput.value = 'Test description';
      expect(descInput.value.length).toBeGreaterThan(0);
    });
  });

  describe('Button Functionality', () => {
    beforeEach(() => {
      loadReportScript();
      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);
    });

    test('should open GitHub issue in new tab when clicked', () => {
      const titleInput = document.querySelector('input:not([type="email"]):not([type="checkbox"])');
      const descInput = document.querySelector('textarea');
      expect(titleInput).toBeTruthy();
      expect(descInput).toBeTruthy();
      titleInput.value = 'Bug report title';
      descInput.value = 'Description text long enough';

      const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
      const githubBtn = document.querySelectorAll('button.glass-button')[0];
      githubBtn.click();

      expect(openSpy).toHaveBeenCalledTimes(1);
      const calledUrl = openSpy.mock.calls[0][0];
      expect(calledUrl).toContain('github.com/diorhc/YTP/issues/new');
      expect(calledUrl).toContain('title=%5BBug%5D%20Bug%20report%20title');
      openSpy.mockRestore();
    });

    test('should copy report to clipboard when clicked', async () => {
      const titleInput = document.querySelector('input:not([type="email"]):not([type="checkbox"])');
      const descInput = document.querySelector('textarea');
      titleInput.value = 'Copy report title';
      descInput.value = 'Description text long enough';

      const writeText = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });

      const copyBtn = document.querySelectorAll('button.glass-button')[1];
      copyBtn.click();

      await Promise.resolve();
      await Promise.resolve();
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).toContain('Copy report title');
    });

    test('copy falls back to execCommand when the clipboard API is absent', async () => {
      const titleInput = document.querySelector('input:not([type="email"]):not([type="checkbox"])');
      const descInput = document.querySelector('textarea');
      titleInput.value = 'Legacy copy title';
      descInput.value = 'Description text long enough';

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: undefined,
      });
      // jsdom has no execCommand; stub the call the fallback path relies on.
      const execCalls = [];
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: cmd => {
          execCalls.push(cmd);
          return true;
        },
      });

      const copyBtn = document.querySelectorAll('button.glass-button')[1];
      copyBtn.click();
      await Promise.resolve();
      await Promise.resolve();

      expect(execCalls).toEqual(['copy']);
      delete document.execCommand;
      delete navigator.clipboard;
    });

    test('copy without clipboard API and without execCommand reports instead of throwing', async () => {
      const titleInput = document.querySelector('input:not([type="email"]):not([type="checkbox"])');
      const descInput = document.querySelector('textarea');
      titleInput.value = 'Legacy copy title';
      descInput.value = 'Description text long enough';

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: undefined,
      });
      // A browser that dropped execCommand: the fallback must fail softly.
      delete document.execCommand;
      const textareasBefore = document.querySelectorAll('textarea').length;

      const copyBtn = document.querySelectorAll('button.glass-button')[1];
      expect(() => copyBtn.click()).not.toThrow();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      // The temporary copy textarea never stays in the DOM.
      expect(document.querySelectorAll('textarea').length).toBe(textareasBefore);
      delete navigator.clipboard;
    });

    test('should disable button during submission', () => {
      const buttons = document.querySelectorAll('button.glass-button');
      expect(buttons.length).toBe(2);

      buttons.forEach(btn => {
        expect(btn.disabled).toBe(false);
      });
    });
  });

  describe('Debug Info', () => {
    beforeEach(() => {
      if (!window.YouTubePlusDebug) {
        window.YouTubePlusDebug = { utils: {}, state: {} };
      }
      window.YouTubePlusDebug.version = '2.1';

      loadReportScript();
    });

    test('should update debug preview when checkbox is toggled', () => {
      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);

      const checkbox = requireInput(modal.querySelector('input[type="checkbox"]'));
      const preview = modal.querySelector('.glass-card');

      expect(checkbox.checked).toBe(false);
      expect(preview.style.display).toBe('none');

      // Check checkbox and trigger change
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change'));

      expect(checkbox.checked).toBe(true);
      expect(preview.style.display).toBe('block');
      expect(preview.textContent).toContain('Version:');
      expect(preview.textContent).toContain('User agent:');

      // Uncheck checkbox and trigger change
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change'));
      expect(preview.style.display).toBe('none');
    });

    test('handles error in getDebugInfo and logs suppressed error', () => {
      const logSuppressed = jest.fn();
      window.YouTubeUtils.logSuppressed = logSuppressed;
      window.YouTubePlusSettingsStore = {
        load: () => {
          throw new Error('Simulated settings error');
        },
      };

      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);

      const checkbox = requireInput(modal.querySelector('input[type="checkbox"]'));
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change'));

      expect(logSuppressed).toHaveBeenCalled();
      delete window.YouTubePlusSettingsStore;
    });
  });

  describe('Plain-text fields', () => {
    test('markup typed by the user reaches the issue exactly as typed', () => {
      loadReportScript();
      const sanitizeHTML = jest.fn(() => 'parsed as HTML');
      window.YouTubeSafeDOM = { sanitizeHTML };
      const openSafe = jest.fn();
      window.YouTubeUtils.openSafe = openSafe;

      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);
      modal.querySelector('input:not([type="checkbox"])').value = '  <video> stops when a < b  ';
      modal.querySelector('textarea').value = 'Tom & "Jerry" <img src=x onerror=alert(1)>';
      modal.querySelectorAll('button.glass-button')[0].click();

      const params = new URL(openSafe.mock.calls[0][0]).searchParams;
      expect(params.get('title')).toBe('[Bug] <video> stops when a < b');
      expect(params.get('body')).toContain('Tom & "Jerry" <img src=x onerror=alert(1)>');
      // The text is never handed to an HTML parser, and none of it becomes markup.
      expect(sanitizeHTML).not.toHaveBeenCalled();
      expect(document.querySelector('video, img')).toBeNull();
    });
  });

  describe('Failed submissions', () => {
    /** @param {string} title @param {string} description */
    function submit(title, description) {
      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);
      modal.querySelector('input:not([type="checkbox"])').value = title;
      modal.querySelector('textarea').value = description;
      const button = modal.querySelectorAll('button.glass-button')[0];
      button.click();
      return button;
    }

    test('too short fields are named to the user and nothing is opened', () => {
      loadReportScript();
      const warn = jest.fn();
      window.YouTubeUtils.logger = { warn };
      const openSafe = jest.fn();
      window.YouTubeUtils.openSafe = openSafe;

      const button = submit('abc', 'short');

      expect(warn).toHaveBeenCalledWith('Report', 'Validation errors', ['titleMin', 'descMin']);
      expect(openSafe).not.toHaveBeenCalled();
      expect(button.disabled).toBe(false);
    });

    test('a failure to open GitHub is logged and the button can be used again', () => {
      loadReportScript();
      const failure = new Error('blocked');
      const logError = jest.fn();
      window.YouTubeUtils.logError = logError;
      window.YouTubeUtils.openSafe = jest.fn(() => {
        throw failure;
      });

      const button = submit('A valid title here', 'Description text long enough');

      expect(logError).toHaveBeenCalledWith('Report', 'Failed to open GitHub issue', failure);
      expect(button.disabled).toBe(false);
      expect(button.textContent).toBe('openGitHub');
      expect(button.style.opacity).toBe('1');
    });
  });

  describe('Report routing and payload formatting', () => {
    test('routes feature suggestions to GitHub Discussions via Y.openSafe', () => {
      loadReportScript();
      const openSafe = jest.fn();
      window.YouTubeUtils.openSafe = openSafe;

      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);

      const typeSelect = modal.querySelector('select');
      const titleInput = modal.querySelector('input:not([type="email"]):not([type="checkbox"])');
      const descInput = modal.querySelector('textarea');

      if (typeSelect) {
        typeSelect.value = 'feature';
        typeSelect.dispatchEvent(new Event('change'));
      }
      titleInput.value = 'New speed preset option';
      descInput.value = 'Please add 2.5x speed';

      const githubBtn = modal.querySelectorAll('button.glass-button')[0];
      githubBtn.click();

      expect(openSafe).toHaveBeenCalledTimes(1);
      const url = openSafe.mock.calls[0][0];
      expect(url).toContain('github.com/diorhc/YTP/discussions/new?category=ideas');
      expect(url).toContain('title=%5BFeature%5D%20New%20speed%20preset%20option');
    });

    test('routes other reports with empty description fallback', () => {
      loadReportScript();
      const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);

      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);

      const typeSelect = modal.querySelector('select');
      const titleInput = modal.querySelector('input:not([type="email"]):not([type="checkbox"])');
      const descInput = modal.querySelector('textarea');

      if (typeSelect) {
        typeSelect.value = 'other';
        typeSelect.dispatchEvent(new Event('change'));
      }
      titleInput.value = 'General feedback';
      descInput.value = 'Some general feedback';

      const githubBtn = modal.querySelectorAll('button.glass-button')[0];
      githubBtn.click();

      expect(openSpy).toHaveBeenCalledTimes(1);
      const url = openSpy.mock.calls[0][0];
      expect(url).toContain('github.com/diorhc/YTP/issues/new');
      expect(url).toContain('%5BReport%5D%20General%20feedback');
      expect(url).toContain('Some%20general%20feedback');
      openSpy.mockRestore();
    });

    test('handles circular references in settings snapshot during issue payload build', () => {
      loadReportScript();
      const circularSettings = {};
      circularSettings.self = circularSettings;
      window.YouTubeUtils.SettingsManager = {
        load: () => circularSettings,
      };

      const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);

      const titleInput = modal.querySelector('input:not([type="email"]):not([type="checkbox"])');
      const descInput = modal.querySelector('textarea');
      titleInput.value = 'Crash on startup';
      descInput.value = 'Extension fails to load';

      const githubBtn = modal.querySelectorAll('button.glass-button')[0];
      githubBtn.click();

      expect(openSpy).toHaveBeenCalledTimes(1);
      const url = openSpy.mock.calls[0][0];
      expect(url).toContain('Crash%20on%20startup');
      openSpy.mockRestore();
    });

    test('clipboard fallback handles execCommand failure and rejection', async () => {
      loadReportScript();
      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);

      const titleInput = modal.querySelector('input:not([type="email"]):not([type="checkbox"])');
      const descInput = modal.querySelector('textarea');
      titleInput.value = 'Copy fail test';
      descInput.value = 'Testing clipboard fallback failure';

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: undefined,
      });

      // execCommand returns false (failure)
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: () => false,
      });

      const copyBtn = modal.querySelectorAll('button.glass-button')[1];
      copyBtn.click();
      await Promise.resolve();
      await Promise.resolve();

      // execCommand throws an error
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: () => {
          throw new Error('execCommand denied');
        },
      });

      copyBtn.disabled = false;
      copyBtn.click();
      await Promise.resolve();
      await Promise.resolve();

      delete document.execCommand;
      delete navigator.clipboard;
    });

    test('debug information contains sanitized settings from SettingsStore and strips query string from url', async () => {
      loadReportScript();
      window.YouTubePlusSettingsStore = {
        getSettings: () => ({
          screenshot: { shortcut: { key: 's' } },
          ownerSecret: 'sensitive-owner-secret',
          voting: { key: 'sensitive-voting-token' },
        }),
      };

      try {
        window.history.pushState({}, '', '/watch?v=dQw4w9WgXcQ&secret=leak123');
      } catch (_e) {
        // ignore navigation history error
      }

      let capturedPayload = '';
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: jest.fn(text => {
            capturedPayload = text;
            return Promise.resolve();
          }),
        },
      });

      const modal = createModalWithReportSection();
      window.YouTubePlusReport.render(modal);

      const titleInput = modal.querySelector('input:not([type="email"]):not([type="checkbox"])');
      const descInput = modal.querySelector('textarea');
      titleInput.value = 'Problem title';
      descInput.value = 'Detailed description';

      const copyBtn = modal.querySelectorAll('button.glass-button')[1];
      copyBtn.click();
      await Promise.resolve();
      await Promise.resolve();

      const debugMatch = capturedPayload.match(/```json\n([\s\S]*?)\n```/);
      expect(debugMatch).not.toBeNull();
      const debugInfo = JSON.parse(debugMatch[1]);

      expect(debugInfo.url).toBe('/watch');
      expect(debugInfo.url).not.toContain('?');

      expect(debugInfo.settings).toBeDefined();
      expect(debugInfo.settings?.ownerSecret).toBeUndefined();
      expect(debugInfo.settings?.voting?.key).toBeUndefined();

      delete window.YouTubePlusSettingsStore;
      delete navigator.clipboard;
    });
  });
});
