/**
 * Error severity, rate limiting and user-visible alerts for errors reported
 * through `withErrorBoundary` / `withAsyncErrorBoundary`.
 *
 * No global `error` / `unhandledrejection` listeners: they would capture
 * YouTube's own errors and show them to the user.
 */
(function () {
  const setTimeout_ = setTimeout;

  const ErrorSeverity = {
    LOW: 'low',
    MEDIUM: 'medium',
    HIGH: 'high',
    CRITICAL: 'critical',
  };

  const errorBoundaryConfig = {
    maxErrors: 10,
    errorWindow: 60000,
    enableLogging: true,
    enableRecovery: true,
    storageKey: 'youtube_plus_errors',
    /** Max age (ms) for persisted errors in localStorage. 24 hours. */
    maxPersistAge: 86400000,
    /** Max stack trace lines stored to limit PII exposure. */
    maxStackLines: 3,
  };

  /**
   * @typedef {{ timestamp: string; message: string; stack: string | undefined; severity: string; context: Record<string, unknown> }} BoundaryErrorInfo
   */

  /** @type {{ errors: BoundaryErrorInfo[]; errorCount: number; lastErrorTime: number; isRecovering: boolean }} */
  const errorState = {
    errors: [],
    errorCount: 0,
    lastErrorTime: 0,
    isRecovering: false,
  };

  /** Dedup state for the logging path (message + timestamp of last logged error). */
  let lastLoggedMessage = '';
  let lastLoggedTime = 0;

  /** Suppress identical repeats logged within 500ms (browser re-dispatches the same event to multiple capture/bubble listeners). @param {string} displayMessage @returns {boolean} true when this exact message was just logged. */
  const isDuplicateLog = displayMessage => {
    const now = Date.now();
    if (displayMessage === lastLoggedMessage && now - lastLoggedTime < 500) return true;
    lastLoggedMessage = displayMessage;
    lastLoggedTime = now;
    return false;
  };

  /** @param {Error} error */
  const categorizeSeverity = error => {
    const message = error.message?.toLowerCase() || '';
    if (
      message.includes('cannot read') ||
      message.includes('undefined') ||
      message.includes('null')
    ) {
      return ErrorSeverity.MEDIUM;
    }
    if (message.includes('network') || message.includes('fetch') || message.includes('timeout')) {
      return ErrorSeverity.LOW;
    }
    if (message.includes('syntax') || message.includes('reference') || message.includes('type')) {
      return ErrorSeverity.HIGH;
    }
    if (message.includes('security') || message.includes('csp')) {
      return ErrorSeverity.CRITICAL;
    }
    return ErrorSeverity.MEDIUM;
  };

  const getErrorRate = () => {
    const now = Date.now();
    const oneMinuteAgo = now - 60000;
    return errorState.errors.filter(e => new Date(e.timestamp).getTime() > oneMinuteAgo).length;
  };

  /** @param {Error} error */
  const showErrorNotification = error => {
    try {
      const Y = window.YouTubeUtils;
      if (!Y?.NotificationManager || typeof Y.NotificationManager.show !== 'function') {
        return;
      }

      const severity = categorizeSeverity(error);
      let message = 'An error occurred';
      let duration = 3000;

      if (severity === ErrorSeverity.LOW) {
        message = 'A minor issue occurred. Functionality should continue normally.';
        duration = 2000;
      } else if (severity === ErrorSeverity.MEDIUM) {
        message = 'An error occurred. Some features may not work correctly.';
        duration = 3000;
      } else if (severity === ErrorSeverity.HIGH) {
        message = 'A serious error occurred. Please refresh the page if issues persist.';
        duration = 5000;
      } else if (severity === ErrorSeverity.CRITICAL) {
        message =
          'A critical error occurred. YouTube+ may not function properly. Please report this issue.';
        duration = 7000;
      }

      Y.NotificationManager.show(message, { duration, type: 'error' });
    } catch (_notificationError) {
      /* Notification failure is non-critical; suppress to avoid recursive errors. */
    }
  };

  /** @param {Error} error @param {Record<string, unknown>} _context - reserved for a future recovery-hook bridge */
  const attemptRecovery = (error, _context) => {
    if (!errorBoundaryConfig.enableRecovery || errorState.isRecovering) return;

    const severity = categorizeSeverity(error);
    if (severity === ErrorSeverity.CRITICAL) {
      showErrorNotification(error);
      return;
    }

    errorState.isRecovering = true;
    if (severity !== ErrorSeverity.LOW && getErrorRate() <= 5) {
      showErrorNotification(error);
    }

    setTimeout_(() => {
      errorState.isRecovering = false;
    }, 5000);
  };

  /** @param {Error} error @param {{ filename?: string; lineno?: number; [key: string]: unknown }} [context] */
  const logBoundaryError = (error, context = {}) => {
    if (!errorBoundaryConfig.enableLogging) return;

    const normalizedError = error instanceof Error ? error : new Error(String(error));
    const fallbackMessage = normalizedError.message?.trim() || '';

    if (!(fallbackMessage || normalizedError.stack || context.filename)) {
      return;
    }

    const displayMessage =
      fallbackMessage ||
      (context.filename ? `Error in ${context.filename}:${context.lineno}` : 'Unknown error');
    if (isDuplicateLog(displayMessage)) return;

    /** Truncate stack trace to limit PII exposure in localStorage. */
    const scrubbedStack =
      normalizedError.stack?.split('\n').slice(0, errorBoundaryConfig.maxStackLines).join('\n') ||
      '';

    const errorInfo = {
      timestamp: new Date().toISOString(),
      message: displayMessage,
      stack: scrubbedStack,
      severity: categorizeSeverity(normalizedError),
      context: {
        url: window.location.pathname,
        ...context,
      },
    };

    // Suppressed/expected errors log at debug level; real failures at error.
    const sink = window.YouTubePlusLogger;
    const level = context.level === 'debug' ? 'debug' : 'error';
    if (sink && typeof sink[level] === 'function') {
      sink[level]('ErrorBoundary', displayMessage, errorInfo);
    }

    errorState.errors.push(errorInfo);
    if (errorState.errors.length > 50) {
      errorState.errors.shift();
    }

    schedulePersist(errorInfo);
  };

  /** Persist an error into localStorage with TTL-based pruning (best effort).
   *  Writes are rate-limited to at most one per {@link PERSIST_MIN_INTERVAL}
   *  milliseconds; extra errors are batched and flushed at the window's end. */
  const PERSIST_MIN_INTERVAL = 5000;
  let lastPersistAt = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let persistTimer = null;
  /** @type {BoundaryErrorInfo[]} */
  let pendingPersist = [];

  const flushPersisted = () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (pendingPersist.length === 0) return;
    const batch = pendingPersist;
    pendingPersist = [];
    lastPersistAt = Date.now();
    try {
      const now = Date.now();
      const stored = JSON.parse(localStorage.getItem(errorBoundaryConfig.storageKey) || '[]');
      // Filter out expired entries (TTL-based expiry) before appending
      const fresh = Array.isArray(stored)
        ? stored.filter(e => {
            const ts = typeof e?.timestamp === 'string' ? new Date(e.timestamp).getTime() : 0;
            return now - ts < errorBoundaryConfig.maxPersistAge;
          })
        : [];
      for (const entry of batch) fresh.push(entry);
      while (fresh.length > 20) fresh.shift();
      localStorage.setItem(errorBoundaryConfig.storageKey, JSON.stringify(fresh));
    } catch (e) {
      const log = window.YouTubePlusLogger;
      if (log?.warn) {
        log.warn('ErrorBoundary', 'localStorage write failed:', e);
      } else if (typeof console !== 'undefined' && console.warn) {
        console.warn('[YouTube+ ErrorBoundary] localStorage write failed:', e);
      }
    }
  };

  /** @param {BoundaryErrorInfo} errorInfo */
  const schedulePersist = errorInfo => {
    pendingPersist.push(errorInfo);
    const elapsed = Date.now() - lastPersistAt;
    if (elapsed >= PERSIST_MIN_INTERVAL) {
      flushPersisted();
      return;
    }
    if (!persistTimer) {
      persistTimer = setTimeout_(flushPersisted, PERSIST_MIN_INTERVAL - elapsed);
    }
  };

  /** Report a boundary failure: log, recover, and never rethrow. */
  const handleBoundaryFailure = (/** @type {unknown} */ error, /** @type {string} */ context) => {
    const normalizedError = error instanceof Error ? error : new Error(String(error));
    logBoundaryError(normalizedError, { module: context });
    attemptRecovery(normalizedError, { module: context });
    return null;
  };

  /**
   * @template {(...args: never[]) => unknown} F
   * @param {F} fn
   * @param {string} [context]
   * @returns {F}
   */
  const withErrorBoundary = (fn, context = 'unknown') => {
    const callable = /** @type {(...args: unknown[]) => unknown} */ (/** @type {unknown} */ (fn));
    return /** @type {F} */ (
      /** @type {unknown} */ (
        /** @this {unknown} */
        function (/** @type {unknown[]} */ ...args) {
          try {
            return callable.call(this, ...args);
          } catch (error) {
            return handleBoundaryFailure(error, context);
          }
        }
      )
    );
  };

  /**
   * @template {(...args: never[]) => Promise<unknown>} F
   * @param {F} fn
   * @param {string} [context]
   * @returns {F}
   */
  const withAsyncErrorBoundary = (fn, context = 'unknown') => {
    const callable = /** @type {(...args: unknown[]) => Promise<unknown>} */ (
      /** @type {unknown} */ (fn)
    );
    return /** @type {F} */ (
      /** @type {unknown} */ (
        /** @this {unknown} */
        async function (/** @type {unknown[]} */ ...args) {
          try {
            return await callable.call(this, ...args);
          } catch (error) {
            return handleBoundaryFailure(error, context);
          }
        }
      )
    );
  };

  const getErrorStats = () => ({
    totalErrors: errorState.errorCount,
    recentErrors: errorState.errors.length,
    lastErrorTime: errorState.lastErrorTime,
    isRecovering: errorState.isRecovering,
    errorsByType: errorState.errors.reduce(
      (/** @type {Record<string, number>} */ acc, e) => {
        acc[e.severity] = (acc[e.severity] || 0) + 1;
        return acc;
      },
      /** @type {Record<string, number>} */ ({})
    ),
  });

  const clearErrors = () => {
    errorState.errors = [];
    errorState.errorCount = 0;
    errorState.lastErrorTime = 0;
    pendingPersist = [];
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    try {
      localStorage.removeItem(errorBoundaryConfig.storageKey);
    } catch (e) {
      const log = window.YouTubePlusLogger;
      if (log?.warn) {
        log.warn('ErrorBoundary', 'localStorage remove failed:', e);
      } else if (typeof console !== 'undefined' && console.warn) {
        console.warn('[YouTube+ ErrorBoundary] localStorage remove failed:', e);
      }
    }
  };

  const errorBoundary = {
    withErrorBoundary,
    withAsyncErrorBoundary,
    getErrorStats,
    clearErrors,
    logError: logBoundaryError,
    getErrorRate,
    config: errorBoundaryConfig,
  };

  if (typeof window !== 'undefined') {
    window.YouTubePlusErrorBoundary = /** @type {YouTubeErrorBoundary} */ (errorBoundary);
  }
})();
