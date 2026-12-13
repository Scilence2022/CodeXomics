/**
 * Wall-clock budget for a single provider request. Generous enough for a slow
 * reasoning model on a long prompt, short enough that a dead connection cannot
 * pin the round loop open indefinitely. Override with `llm.requestTimeoutMs`.
 */
const DEFAULT_LLM_REQUEST_TIMEOUT_MS = 180000;

class ProviderRequestGuards {
  /**
   * Check if an HTTP status code indicates a retryable error
   */
  /**
   * Per-request wall-clock budget. A provider that accepts the connection and
   * then never answers used to block the round loop forever: there was no
   * timeout anywhere in the non-streaming paths.
   * @returns {number} milliseconds, or 0 to disable
   */
  static getRequestTimeoutMs(manager) {
    const configured = manager.configManager?.get('llm.requestTimeoutMs', DEFAULT_LLM_REQUEST_TIMEOUT_MS);
    const parsed = Number(configured);
    if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_LLM_REQUEST_TIMEOUT_MS;
    return parsed;
  }

  /**
   * Build the signal a single provider request runs under: the caller's abort
   * signal (the stop button) combined with the request timeout.
   *
   * AbortSignal.any() would cover the first half, but the result has to report
   * *why* it aborted so a timeout is not misreported as a user cancellation.
   * @param {{signal?: AbortSignal}} options
   */
  static createRequestGuard(manager, options = {}) {
    const controller = new AbortController();
    const cleanups = [];
    let timedOut = false;

    const external = options?.signal;
    if (external) {
      if (external.aborted) {
        controller.abort(external.reason);
      } else {
        const onAbort = () => controller.abort(external.reason);
        external.addEventListener('abort', onAbort, { once: true });
        cleanups.push(() => external.removeEventListener('abort', onAbort));
      }
    }

    const timeoutMs = manager.getRequestTimeoutMs();
    if (timeoutMs > 0 && !controller.signal.aborted) {
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error(`LLM request timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      cleanups.push(() => clearTimeout(timer));
    }

    return {
      signal: controller.signal,
      get timedOut() {
        return timedOut;
      },
      timeoutMs,
      dispose() {
        for (const cleanup of cleanups) cleanup();
      },
    };
  }

  /**
   * Keep the guard alive through response consumption, including SSE and error bodies.
   * @param {string} url
   * @param {RequestInit} init
   * @param {{signal?: AbortSignal}} options request options from the caller
   */
  static async fetchWithGuards(manager, url, init = {}, options = {}, consumeResponse = response => response) {
    const guard = manager.createRequestGuard(options);
    try {
      const response = await fetch(url, { ...init, signal: guard.signal });
      const result = await consumeResponse(response, guard.signal);
      guard.signal.throwIfAborted();
      return result;
    } catch (error) {
      // A timeout aborts the same way a user cancellation does. Re-label it so
      // the caller does not report "aborted by user" for a dead connection.
      if (guard.timedOut) {
        const timeoutError = new Error(`LLM request timed out after ${guard.timeoutMs}ms`);
        timeoutError.name = 'TimeoutError';
        timeoutError.isTimeout = true;
        throw timeoutError;
      }
      throw error;
    } finally {
      guard.dispose();
    }
  }
  static isProviderTransportError(error) {
    if (error?.name === 'NetworkError') return true;
    if (error?.name !== 'TypeError') return false;
    return /^(?:failed to fetch|fetch failed|load failed|networkerror when attempting to fetch resource|network request failed|terminated)\.?$/i.test(
      error.message
    );
  }
  static isRetryableError(status) {
    const retryableStatuses = [
      429, // Too Many Requests
      500, // Internal Server Error
      502, // Bad Gateway
      503, // Service Unavailable
      504, // Gateway Timeout
      520, // Unknown Error (Cloudflare)
      521, // Web Server Is Down (Cloudflare)
      522, // Connection Timed Out (Cloudflare)
      523, // Origin Is Unreachable (Cloudflare)
      524, // A Timeout Occurred (Cloudflare)
    ];
    return retryableStatuses.includes(status);
  }

  /**
   * Calculate exponential backoff delay with jitter
   */
  static calculateRetryDelay(attempt, baseDelay = 1000, maxDelay = 30000) {
    const exponentialDelay = Math.min(baseDelay * Math.pow(2, attempt - 1), maxDelay);
    // Add jitter to prevent thundering herd
    const jitter = Math.random() * 0.3 * exponentialDelay;
    return Math.floor(exponentialDelay + jitter);
  }

  /**
   * Show user notification for retry status
   */
  static showRetryNotification(manager, providerName, attempt, maxAttempts, delay) {
    if (manager.app && manager.app.showNotification) {
      const message = `${providerName} service temporarily unavailable. Retrying in ${Math.ceil(delay / 1000)}s (attempt ${attempt}/${maxAttempts})...`;
      manager.app.showNotification(message, 'warning', 3000);
    } else {
      console.warn(`🔄 [${providerName}] Retrying in ${delay}ms (attempt ${attempt}/${maxAttempts})`);
    }
  }
  static waitForProviderRetry(delay, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const cancel = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      }, delay);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  /**
   * Retry transient HTTP failures and allow one retry for a dropped connection.
   */
  static async makeRequestWithRetry(
    manager,
    requestFunction,
    providerName,
    responseProcessor,
    maxAttempts = 3,
    options = {}
  ) {
    let lastError;
    let transportRetried = false;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await requestFunction();
        return await responseProcessor(response);
      } catch (error) {
        lastError = error;

        // A cancelled or timed-out request is never retried: the user already
        // asked for it to stop, or the provider exceeded its request deadline.
        if (
          error?.name === 'AbortError' ||
          error?.isTimeout ||
          options?.signal?.aborted ||
          options.retryTransient === false
        ) {
          throw error;
        }

        const isTransportFailure = manager.isProviderTransportError(error);
        if ((error.isRetryable || (isTransportFailure && !transportRetried)) && attempt < maxAttempts) {
          if (isTransportFailure) transportRetried = true;
          const delay = manager.calculateRetryDelay(attempt);

          console.warn(
            `🔄 [${providerName}] ${isTransportFailure ? 'Network error' : `HTTP ${error.status} error`} on attempt ${attempt}. Retrying in ${delay}ms...`
          );
          manager.showRetryNotification(providerName, attempt + 1, maxAttempts, delay);

          await manager.waitForProviderRetry(delay, options.signal);
        } else {
          // No more retries or non-retryable error
          if (error.isRetryable) {
            console.error(
              `❌ [${providerName}] All ${maxAttempts} attempts failed. Service may be experiencing issues.`
            );
            if (manager.app && manager.app.showNotification) {
              manager.app.showNotification(
                `${providerName} service is currently unavailable. Please try again later or switch to a different LLM provider.`,
                'error',
                5000
              );
            }
          }
          break;
        }
      }
    }

    throw lastError;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProviderRequestGuards;
} else {
  window.ProviderRequestGuards = ProviderRequestGuards;
}
