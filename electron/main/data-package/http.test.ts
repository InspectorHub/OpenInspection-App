import { describe, expect, it, vi } from 'vitest';
import {
  abortJobBestEffort,
  classifyRetry,
  createDataPackageHttp,
  DataPackageHttpError,
  isDefinitiveJobRefusal,
  MAX_ATTEMPTS,
  type RawResponse,
  type RequestLike,
} from './http';
import { parseBudgetHeader } from './config';

const ORIGIN = 'https://app.example.test';
const URL_OK = `${ORIGIN}/api/admin/data-package/jobs`;
const BUDGET = 'reads=0/0;writes=0/0;profile=worker-free;pageRows=48;pageBytes=98304';

function response(overrides: Partial<RawResponse> = {}): RawResponse {
  const body = new TextEncoder().encode(JSON.stringify({ success: true, data: { ok: 1 } })).buffer;
  return {
    status: 200,
    url: URL_OK,
    headers: { get: (name: string) => (name.toLowerCase() === 'x-dp-budget' ? BUDGET : null) },
    body,
    ...overrides,
  };
}

function request(impl: (call: number) => RawResponse | Promise<RawResponse>): { fn: RequestLike; calls: number } {
  let calls = 0;
  return { fn: () => Promise.resolve(impl(++calls)), get calls() { return calls; } };
}

const noTimers = { setTimeout: () => ({ unref() {} }) as unknown as ReturnType<typeof setTimeout>, clearTimeout: () => {} };

describe('data-package http: retry classification (pure)', () => {
  it('stops on success and on auth failures, retries throttling/5xx only', () => {
    const base = { attempt: 1, maxAttempts: MAX_ATTEMPTS, random: () => 0.5 };
    expect(classifyRetry(200, null, base).kind).toBe('stop');
    expect(classifyRetry(401, null, base)).toMatchObject({ kind: 'stop', reason: 'relogin' });
    expect(classifyRetry(403, null, base)).toMatchObject({ kind: 'stop', reason: 'relogin' });
    expect(classifyRetry(400, null, base)).toMatchObject({ kind: 'stop', reason: 'fatal' });
    expect(classifyRetry(404, null, base)).toMatchObject({ kind: 'stop', reason: 'fatal' });
    expect(classifyRetry(500, null, base).kind).toBe('retry');
    expect(classifyRetry(429, 2000, base)).toMatchObject({ kind: 'retry', delayMs: 2000 });
    expect(classifyRetry(503, null, base).kind).toBe('retry');
  });

  it('honours Retry-After over backoff and stops when attempts are exhausted', () => {
    expect(classifyRetry(429, 3000, { attempt: 1, maxAttempts: 5, random: () => 0.5 })).toMatchObject({ delayMs: 3000 });
    expect(classifyRetry(500, null, { attempt: 5, maxAttempts: 5, random: () => 0.5 })).toMatchObject({ kind: 'stop', reason: 'fatal' });
  });
});

describe('data-package http: request wrapper', () => {
  it('returns parsed JSON plus the budget header, and logs only method/path/status', async () => {
    const lines: string[] = [];
    const http = createDataPackageHttp({
      request: request(() => response()).fn,
      log: (line) => lines.push(line),
      redact: (s) => s,
      timers: noTimers,
      random: () => 0.5,
    });
    const res = await http.request({
      url: URL_OK, method: 'POST',
      headers: { Authorization: 'Bearer SECRET', 'X-Data-Job': 'JOBSECRET' },
      body: '{"kind":"export"}',
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, data: { ok: 1 } });
    expect(res.budget).toEqual(parseBudgetHeader(BUDGET));
    expect(lines.join('\n')).toContain('/api/admin/data-package/jobs');
    expect(lines.join('\n')).not.toContain('SECRET');
  });

  it('rejects a redirect and a cross-origin answer', async () => {
    const redirect = createDataPackageHttp({ request: request(() => response({ status: 302 })).fn, timers: noTimers, redact: (s) => s });
    await expect(redirect.request({ url: URL_OK, method: 'GET' })).rejects.toMatchObject({ code: 'redirect' });
    const cross = createDataPackageHttp({ request: request(() => response({ url: 'https://evil.test/x' })).fn, timers: noTimers, redact: (s) => s });
    await expect(cross.request({ url: URL_OK, method: 'GET' })).rejects.toMatchObject({ code: 'origin' });
  });

  it('retries a 500 then succeeds, bounded by MAX_ATTEMPTS', async () => {
    const r = request((call) => (call < 3 ? response({ status: 503 }) : response()));
    const http = createDataPackageHttp({ request: r.fn, timers: noTimers, redact: (s) => s, random: () => 0.5 });
    const res = await http.request({ url: URL_OK, method: 'GET' });
    expect(res.status).toBe(200);
    expect(r.calls).toBe(3);

    const always = request(() => response({ status: 500 }));
    const http2 = createDataPackageHttp({ request: always.fn, timers: noTimers, redact: (s) => s, random: () => 0.5 });
    await expect(http2.request({ url: URL_OK, method: 'GET' })).rejects.toBeInstanceOf(DataPackageHttpError);
    expect(always.calls).toBe(MAX_ATTEMPTS);
  });

  it('carries the status and engine error code, and classifies definitive job refusals', async () => {
    const refusal = (status: number, code: string) => createDataPackageHttp({
      request: request(() => response({
        status,
        body: new TextEncoder().encode(JSON.stringify({ success: false, error: { code, message: 'x' } })).buffer,
      })).fn,
      timers: noTimers, redact: (s) => s,
    }).request({ url: URL_OK, method: 'POST' });
    // Gone / terminal / too old: resuming can never succeed.
    await expect(refusal(404, 'NOT_FOUND')).rejects.toMatchObject({ status: 404, serverCode: 'NOT_FOUND' });
    const terminal = await refusal(409, 'JOB_LEASE_EXPIRED').catch((e: unknown) => e);
    expect(isDefinitiveJobRefusal(terminal)).toBe(true);
    expect(isDefinitiveJobRefusal(new DataPackageHttpError('server', { status: 404 }))).toBe(true);
    // Lease held by another device, auth and transport failures are
    // transient: the checkpoint must survive them.
    const held = await refusal(409, 'JOB_LEASE_HELD').catch((e: unknown) => e);
    expect(held).toMatchObject({ status: 409, serverCode: 'JOB_LEASE_HELD' });
    expect(isDefinitiveJobRefusal(held)).toBe(false);
    expect(isDefinitiveJobRefusal(new DataPackageHttpError('auth', { status: 401 }))).toBe(false);
    expect(isDefinitiveJobRefusal(new DataPackageHttpError('network'))).toBe(false);
    expect(isDefinitiveJobRefusal(new Error('resume-failed'))).toBe(false);
  });

  it('rejects a non-http url and an oversized body', async () => {
    const http = createDataPackageHttp({ request: request(() => response()).fn, timers: noTimers, redact: (s) => s });
    await expect(http.request({ url: 'file:///etc/passwd', method: 'GET' })).rejects.toMatchObject({ code: 'invalid_url' });
    const big = new TextEncoder().encode('x'.repeat(200)).buffer;
    const http2 = createDataPackageHttp({ request: request(() => response({ body: big })).fn, timers: noTimers, redact: (s) => s });
    await expect(http2.request({ url: URL_OK, method: 'GET', maxBytes: 10 })).rejects.toMatchObject({ code: 'too_large' });
  });

  it('maps a transport rejection to network, and an aborted request to timeout', async () => {
    const failing: RequestLike = () => Promise.reject(new Error('socket hang up'));
    const http = createDataPackageHttp({ request: failing, timers: noTimers, redact: (s) => s });
    await expect(http.request({ url: URL_OK, method: 'GET' })).rejects.toMatchObject({ code: 'network' });

    // Real timers + a request that settles only when the wrapper aborts it: exercises the timeout branch.
    const aborts: RequestLike = ({ signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    const http2 = createDataPackageHttp({ request: aborts, redact: (s) => s });
    await expect(http2.request({ url: URL_OK, method: 'GET', timeoutMs: 10 })).rejects.toMatchObject({ code: 'timeout' });
  });

  it('cancelling interrupts a long Retry-After sleep instead of waiting it out', async () => {
    const controller = new AbortController();
    const r = request(() => response({
      status: 429,
      headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? '3600' : null) },
    }));
    const sleeps: number[] = [];
    const http = createDataPackageHttp({
      request: r.fn, timers: noTimers, redact: (s) => s, signal: controller.signal,
      // A sleep that never ends on its own: only cancellation can settle it.
      sleep: (ms) => { sleeps.push(ms); return new Promise<void>(() => {}); },
    });
    const pending = http.request({ url: URL_OK, method: 'GET' });
    await vi.waitFor(() => expect(sleeps).toEqual([3_600_000]));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    expect(r.calls).toBe(1);
  });

  it('cancelling a Retry-After sleep clears its timer instead of leaving it live', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const r = request(() => response({
        status: 429,
        headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? '3600' : null) },
      }));
      // No injected sleep: the production abortable sleep runs on real
      // (here faked) timers; noTimers keeps the request timer out of the count.
      const http = createDataPackageHttp({
        request: r.fn, timers: noTimers, redact: (s) => s, signal: controller.signal,
      });
      const pending = http.request({ url: URL_OK, method: 'GET' });
      for (let i = 0; i < 50 && vi.getTimerCount() === 0; i++) await Promise.resolve();
      expect(vi.getTimerCount()).toBe(1); // the hour-long retry sleep
      controller.abort();
      await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
      expect(vi.getTimerCount()).toBe(0); // cleared, not left to delay shutdown
      expect(r.calls).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancelling aborts the in-flight request and reports cancelled, not network', async () => {
    const controller = new AbortController();
    const hanging: RequestLike = ({ signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    const http = createDataPackageHttp({ request: hanging, timers: noTimers, redact: (s) => s, signal: controller.signal });
    const pending = http.request({ url: URL_OK, method: 'GET' });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('an already-cancelled job makes no request at all', async () => {
    const controller = new AbortController();
    controller.abort();
    const r = request(() => response());
    const http = createDataPackageHttp({ request: r.fn, timers: noTimers, redact: (s) => s, signal: controller.signal });
    await expect(http.request({ url: URL_OK, method: 'GET' })).rejects.toMatchObject({ code: 'cancelled' });
    expect(r.calls).toBe(0);
  });

  it('cleanup abort runs on its own signal and a throttled answer does not retry after the bound', async () => {
    vi.useFakeTimers();
    try {
      const r = request(() => response({
        status: 429,
        headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? '3600' : null) },
      }));
      let cleanupSignal: AbortSignal | undefined;
      const pending = abortJobBestEffort(
        (signal) => {
          cleanupSignal = signal;
          return createDataPackageHttp({ request: r.fn, timers: noTimers, redact: (s) => s, signal });
        },
        `${URL_OK}/job-1/abort`,
        { Authorization: 'Bearer SECRET', 'X-Data-Job': 'JOBSECRET' },
      );
      for (let i = 0; i < 20 && r.calls === 0; i++) await Promise.resolve();
      expect(r.calls).toBe(1); // the abort went out; the client is parked in the Retry-After sleep
      expect(cleanupSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(15_000);
      await pending; // resolves at the bound instead of waiting out the hour
      expect(cleanupSignal?.aborted).toBe(true);
      // No retry fires after the helper returned, however long we wait.
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(r.calls).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cleanup abort succeeds without aborting its signal and never throws on failure', async () => {
    const r = request(() => response());
    let cleanupSignal: AbortSignal | undefined;
    await abortJobBestEffort(
      (signal) => {
        cleanupSignal = signal;
        return createDataPackageHttp({ request: r.fn, timers: noTimers, redact: (s) => s, signal });
      },
      `${URL_OK}/job-1/abort`,
      {},
    );
    expect(r.calls).toBe(1);
    expect(cleanupSignal?.aborted).toBe(false);
    // A failing cleanup request is swallowed, not propagated.
    await expect(abortJobBestEffort(
      () => ({ request: () => Promise.reject(new Error('socket hang up')) }),
      `${URL_OK}/job-1/abort`,
      {},
    )).resolves.toBeUndefined();
  });

  it('re-logs through the injected redactor so header secrets never reach the log', async () => {
    const lines: string[] = [];
    const http = createDataPackageHttp({
      request: () => Promise.resolve(response({ url: `${URL_OK}?code=CALLSECRET` })),
      log: (line) => lines.push(line),
      redact: (s) => s.replace(/CALLSECRET/g, '[redacted]'),
      timers: noTimers,
    });
    await http.request({ url: URL_OK, method: 'GET' });
    expect(lines.join('\n')).not.toContain('CALLSECRET');
  });
});
