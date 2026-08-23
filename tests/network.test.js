import test from "node:test";
import assert from "node:assert/strict";

import {
  NETWORK_TIMEOUT_MS,
  NETWORK_RETRY_MAX_ATTEMPTS,
  NETWORK_RETRY_BASE_DELAY_MS,
  NETWORK_RETRY_MAX_DELAY_MS,
  exponentialBackoffDelayMs,
  isRetryableStatus,
  composeRetryCountdownBadge,
  fetchWithRetry
} from "../public/lib/network.js";

function instantSleepRecorder() {
  const delays = [];
  const sleep = async (ms) => {
    delays.push(ms);
  };
  return { sleep, delays };
}

function hangingFetchUntilAbort() {
  const calls = [];
  const impl = (url, init) => {
    calls.push({ url, init });
    return new Promise((resolve, reject) => {
      if (init.signal.aborted) {
        reject(init.signal.reason);
        return;
      }
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    });
  };
  impl.__calls = calls;
  return impl;
}

test("network module pins the phase-mandated timeout and backoff constants", () => {
  assert.equal(NETWORK_TIMEOUT_MS, 8000, "every API attempt must time out at exactly 8 seconds");
  assert.equal(NETWORK_RETRY_MAX_ATTEMPTS, 3, "one initial try plus two backoff retries");
  assert.equal(NETWORK_RETRY_BASE_DELAY_MS, 1000);
  assert.ok(NETWORK_RETRY_MAX_DELAY_MS >= NETWORK_RETRY_BASE_DELAY_MS);
});

test("exponentialBackoffDelayMs doubles from the base and clamps at the ceiling", () => {
  assert.equal(exponentialBackoffDelayMs(0, 1000, 8000), 1000);
  assert.equal(exponentialBackoffDelayMs(1, 1000, 8000), 2000);
  assert.equal(exponentialBackoffDelayMs(2, 1000, 8000), 4000);
  assert.equal(exponentialBackoffDelayMs(3, 1000, 8000), 8000, "delays cap at the maximum");
  assert.equal(exponentialBackoffDelayMs(10, 1000, 8000), 8000, "far overshoots still clamp");
  assert.equal(exponentialBackoffDelayMs(0, 500, 8000), 500);
  assert.equal(exponentialBackoffDelayMs(2, 250, 300), 300);
  assert.throws(() => exponentialBackoffDelayMs(-1, 1000, 8000), TypeError);
  assert.throws(() => exponentialBackoffDelayMs(1.5, 1000, 8000), TypeError);
  assert.throws(() => exponentialBackoffDelayMs(0, Number.NaN, 8000), TypeError);
  assert.throws(() => exponentialBackoffDelayMs(0, 1000), TypeError);
});

test("isRetryableStatus classifies transient server conditions honestly", () => {
  for (const status of [408, 429, 500, 502, 503, 504]) {
    assert.equal(isRetryableStatus(status), true, `${status} must be retryable`);
  }
  for (const status of [400, 401, 403, 404, 410, 451]) {
    assert.equal(isRetryableStatus(status), false, `${status} must fail fast`);
  }
  assert.equal(isRetryableStatus(undefined), false);
  assert.equal(isRetryableStatus(Number.NaN), false);
  assert.equal(isRetryableStatus(200.5), false);
});

test("composeRetryCountdownBadge renders the degraded recovery copy with rounded seconds", () => {
  assert.equal(composeRetryCountdownBadge("CLOUD FORECAST", 30000), "[ CLOUD FORECAST OFFLINE \u2014 RETRYING IN 30S ]");
  assert.equal(composeRetryCountdownBadge("SPACE WEATHER", 30500), "[ SPACE WEATHER OFFLINE \u2014 RETRYING IN 31S ]");
  assert.equal(composeRetryCountdownBadge("FEED", 200), "[ FEED OFFLINE \u2014 RETRYING IN 1S ]", "sub-second delays still advertise one second");
  assert.throws(() => composeRetryCountdownBadge("", 30000), TypeError);
  assert.throws(() => composeRetryCountdownBadge(null, 30000), TypeError);
  assert.throws(() => composeRetryCountdownBadge("FEED", 0), TypeError);
  assert.throws(() => composeRetryCountdownBadge("FEED", Number.NaN), TypeError);
});

test("fetchWithRetry returns the successful response on the first attempt with zero retries", async () => {
  const marker = { ok: true, status: 200, json: async () => ({ value: 42 }) };
  let calls = 0;
  const { sleep, delays } = instantSleepRecorder();
  const impl = async (url, init) => {
    calls++;
    assert.equal(typeof url, "string");
    assert.ok(init && typeof init.signal.aborted === "boolean", "attempts must receive an abort signal bag");
    return marker;
  };

  const response = await fetchWithRetry(impl, "https://api.example/feed", { sleep });

  assert.equal(response, marker, "the raw response object must pass through untouched");
  assert.equal(calls, 1);
  assert.deepEqual(delays, [], "successful first attempts never sleep");
});

test("fetchWithRetry retries transient network failures with exponentially growing delays", async () => {
  const { sleep, delays } = instantSleepRecorder();
  let calls = 0;
  const impl = async () => {
    calls++;
    throw new TypeError("fetch failed");
  };

  await assert.rejects(
    fetchWithRetry(impl, "https://api.example/feed", { sleep }),
    /fetch failed/
  );

  assert.equal(calls, NETWORK_RETRY_MAX_ATTEMPTS, "all configured attempts must run before giving up");
  assert.deepEqual(delays, [1000, 2000], "backoff must grow exponentially from the pinned base");
});

test("fetchWithRetry recovers when a transient outage clears mid-cycle", async () => {
  const { sleep } = instantSleepRecorder();
  const fresh = { ok: true, status: 200 };
  let calls = 0;
  const impl = async () => {
    calls++;
    if (calls < 3) return { ok: false, status: 503 };
    return fresh;
  };

  const response = await fetchWithRetry(impl, "https://api.example/flaky", { sleep });

  assert.equal(response, fresh);
  assert.equal(calls, 3, "two retryable 503s then success consumes exactly three attempts");
});

test("fetchWithRetry fails fast on permanent client errors without burning retries", async () => {
  const { sleep, delays } = instantSleepRecorder();
  let calls = 0;
  const impl = async () => {
    calls++;
    return { ok: false, status: 404 };
  };

  await assert.rejects(
    fetchWithRetry(impl, "https://api.example/missing", { sleep }),
    (error) => {
      assert.match(error.message, /status 404/);
      assert.equal(error.status, 404);
      return true;
    }
  );

  assert.equal(calls, 1, "a permanent HTTP status must never be retried");
  assert.deepEqual(delays, []);
});

test("fetchWithRetry treats every retryable status class as transient", async () => {
  for (const status of [408, 429, 500, 502, 503, 504]) {
    const { sleep } = instantSleepRecorder();
    let calls = 0;
    const impl = async () => {
      calls++;
      return { ok: false, status };
    };
    await assert.rejects(fetchWithRetry(impl, "https://api.example/x", { sleep }), /status/);
    assert.equal(calls, NETWORK_RETRY_MAX_ATTEMPTS, `status ${status} must be retried`);
  }
});

test("fetchWithRetry aborts hung attempts at the configured timeout and retries", async () => {
  const impl = hangingFetchUntilAbort();
  const { sleep } = instantSleepRecorder();
  const recovered = { ok: true, status: 200 };
  let attempt = 0;
  const mixed = async (url, init) => {
    attempt++;
    if (attempt === 1) return impl(url, init);
    return recovered;
  };

  const response = await fetchWithRetry(mixed, "https://api.example/hang", {
    timeoutMs: 25,
    sleep
  });

  assert.equal(response, recovered);
  assert.equal(impl.__calls.length, 1, "the hung attempt must have started exactly once");
});

test("fetchWithRetry surfaces the labeled timeout message after exhausting attempts", async () => {
  const impl = hangingFetchUntilAbort();
  const { sleep } = instantSleepRecorder();

  await assert.rejects(
    fetchWithRetry(impl, "https://services.example/feed", {
      timeoutMs: 15,
      label: "NOAA SWPC",
      sleep
    }),
    (error) => {
      assert.match(error.message, /^NOAA SWPC request timed out$/);
      return true;
    }
  );
  assert.equal(impl.__calls.length, NETWORK_RETRY_MAX_ATTEMPTS);
});

test("fetchWithRetry honors an already-aborted external signal before touching the network", async () => {
  let calls = 0;
  const impl = async () => {
    calls++;
    return { ok: true, status: 200 };
  };
  const controller = new AbortController();
  const cancelReason = new Error("observer closed the page");
  controller.abort(cancelReason);

  await assert.rejects(
    fetchWithRetry(impl, "https://api.example/feed", { signal: controller.signal, sleep: async () => {} }),
    (error) => error.message === "observer closed the page"
  );
  assert.equal(calls, 0, "pre-cancelled requests must never reach the network");
});

test("fetchWithRetry stops retrying the moment the external signal cancels mid-flight", async () => {
  const controller = new AbortController();
  const impl = hangingFetchUntilAbort();
  const { sleep } = instantSleepRecorder();

  const pending = fetchWithRetry(impl, "https://api.example/feed", {
    timeoutMs: 5000,
    signal: controller.signal,
    sleep
  });

  await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort(new Error("cancelled"));
  await assert.rejects(pending, /cancelled/);
  assert.equal(impl.__calls.length, 1, "an external cancel must suppress every remaining retry");
});

test("fetchWithRetry validates its contract up front", async () => {
  await assert.rejects(fetchWithRetry(null, "https://x"), TypeError);
  await assert.rejects(fetchWithRetry("not-a-function", "https://x"), TypeError);
  await assert.rejects(
    fetchWithRetry(async () => ({ ok: true }), "https://x", { maxAttempts: 0 }),
    TypeError
  );
  await assert.rejects(
    fetchWithRetry(async () => ({ ok: true }), "https://x", { timeoutMs: -1 }),
    TypeError
  );
  await assert.rejects(
    fetchWithRetry(async () => ({ ok: true }), "https://x", { sleep: "nope" }),
    TypeError
  );
});
