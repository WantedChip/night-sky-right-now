export const NETWORK_TIMEOUT_MS = 8000;
export const NETWORK_RETRY_MAX_ATTEMPTS = 3;
export const NETWORK_RETRY_BASE_DELAY_MS = 1000;
export const NETWORK_RETRY_MAX_DELAY_MS = 8000;

const RETRYABLE_HTTP_STATUSES = new Set([408, 429]);

function defaultSleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function abortReasonOf(signal) {
  return signal && signal.reason instanceof Error
    ? signal.reason
    : new Error("Request aborted");
}

export function exponentialBackoffDelayMs(retryIndex, baseMs, maxMs) {
  if (!Number.isInteger(retryIndex) || retryIndex < 0 ||
      !Number.isFinite(baseMs) || baseMs < 0 ||
      !Number.isFinite(maxMs) || maxMs < 0) {
    throw new TypeError("Backoff inputs must be a non-negative integer index and finite delays.");
  }
  return Math.min(maxMs, baseMs * 2 ** Math.min(retryIndex, 30));
}

export function isRetryableStatus(status) {
  if (!Number.isInteger(status)) return false;
  return status >= 500 || RETRYABLE_HTTP_STATUSES.has(status);
}

export function composeRetryCountdownBadge(subjectLabel, retryMs) {
  if (typeof subjectLabel !== "string" || !subjectLabel.trim()) {
    throw new TypeError("Retry badge subject label must be a non-empty string.");
  }
  if (!Number.isFinite(retryMs) || retryMs <= 0) {
    throw new TypeError("Retry badge countdown needs a positive finite delay.");
  }
  const seconds = Math.max(1, Math.round(retryMs / 1000));
  return `[ ${subjectLabel.trim()} OFFLINE \u2014 RETRYING IN ${seconds}S ]`;
}

export function fetchWithRetry(fetchImpl, url, options = {}) {
  if (typeof fetchImpl !== "function") {
    return Promise.reject(new TypeError("fetchWithRetry requires a fetch implementation."));
  }
  const {
    timeoutMs = NETWORK_TIMEOUT_MS,
    maxAttempts = NETWORK_RETRY_MAX_ATTEMPTS,
    baseDelayMs = NETWORK_RETRY_BASE_DELAY_MS,
    maxDelayMs = NETWORK_RETRY_MAX_DELAY_MS,
    signal = null,
    label = "Network",
    sleep = defaultSleep
  } = options;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(new TypeError("fetchWithRetry requires a positive timeout."));
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    return Promise.reject(new TypeError("fetchWithRetry requires at least one attempt."));
  }
  if (typeof sleep !== "function") {
    return Promise.reject(new TypeError("fetchWithRetry requires a sleep function."));
  }

  async function run() {
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (signal && signal.aborted) throw abortReasonOf(signal);
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new Error(`${label} request timed out`)),
        timeoutMs
      );
      const forwardAbort = () => controller.abort(abortReasonOf(signal));
      if (signal && signal.aborted) controller.abort(abortReasonOf(signal));
      else if (signal) signal.addEventListener("abort", forwardAbort, { once: true });
      try {
        const response = await fetchImpl(url, { signal: controller.signal });
        if (response.ok) return response;
        lastError = new Error(`${label} request failed with status ${response.status}`);
        lastError.status = response.status;
        lastError.retryable = isRetryableStatus(response.status);
      } catch (error) {
        if (signal && signal.aborted) throw abortReasonOf(signal);
        lastError = error instanceof Error ? error : new Error(String(error));
        lastError.retryable = true;
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", forwardAbort);
      }
      if (!lastError.retryable) break;
      if (attempt < maxAttempts - 1) {
        await sleep(exponentialBackoffDelayMs(attempt, baseDelayMs, maxDelayMs));
      }
    }
    throw lastError ?? new Error(`${label} request failed`);
  }

  return run();
}
