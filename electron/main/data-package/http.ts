/**
 * The main process's restricted HTTP client for the engine's data-package
 * API. Unlike the renderer's `createHttp`, this one retries, understands the
 * `X-Dp-Budget` measurement header and never follows a redirect. Secrets
 * (bearer, X-Data-Job, X-Step-Up-Token) are supplied by the caller as headers;
 * they are only ever passed to a redactor before a log line is emitted, never
 * stored and never built into a URL.
 *
 * The transport is injected so the retry/origin/size logic is testable without
 * a network. `createNodeDataPackageTransport` is the real https/http adapter.
 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { BudgetHeader } from './config';
import { parseBudgetHeader } from './config';

export const MAX_ATTEMPTS = 4;
const BASE_BACKOFF_MS = 200;
const MAX_BACKOFF_MS = 30_000;
const MAX_RETRY_AFTER_MS = 3_600_000;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;

export type DataPackageHttpCode = 'invalid_url' | 'network' | 'timeout' | 'redirect' | 'origin' | 'too_large' | 'auth' | 'server' | 'cancelled';

export class DataPackageHttpError extends Error {
  readonly code: DataPackageHttpCode;
  /** HTTP status when the engine answered; absent for transport failures. */
  readonly status?: number;
  /** The engine's machine-readable error code (`error.code`), when it sent one. */
  readonly serverCode?: string;
  constructor(code: DataPackageHttpCode, detail: { status?: number; serverCode?: string } = {}) {
    super(code);
    this.name = 'DataPackageHttpError';
    this.code = code;
    if (detail.status !== undefined) this.status = detail.status;
    if (detail.serverCode !== undefined) this.serverCode = detail.serverCode;
  }
}

/**
 * Whether a resume refusal is definitive — the saved job can never be
 * resumed, so keeping its checkpoint only blocks every retry. The engine
 * answers a tenant-scoped 404 for a job that is gone (or not this tenant's)
 * and 409 JOB_LEASE_EXPIRED for a terminal or too-old job. Everything else
 * is transient or recoverable and must preserve the checkpoint: 409
 * JOB_LEASE_HELD (another device holds the lease until its TTL), auth
 * failures (re-login may fix them), throttling, 5xx and transport errors.
 */
export function isDefinitiveJobRefusal(error: unknown): boolean {
  return error instanceof DataPackageHttpError
    && (error.status === 404 || (error.status === 409 && error.serverCode === 'JOB_LEASE_EXPIRED'));
}

/**
 * Builds the cleanup HTTP client for one best-effort abort, bound to the
 * signal `abortJobBestEffort` supplies — never to the job's own signal.
 * The job client cannot be reused for cleanup: a cancelled job's client
 * refuses the request outright, and a throttled one would keep retrying
 * (in a Retry-After sleep of up to an hour) after the helper returned.
 */
export type CleanupHttpFactory = (signal: AbortSignal) => DataPackageHttp;

/**
 * Best-effort abort of a just-created job whose checkpoint could not be
 * persisted: without the checkpoint nothing can ever resume or release it,
 * so release the lease now instead of stranding it until TTL. The cleanup
 * client gets its own abort signal, aborted at the 15s bound: that cuts
 * an in-flight request and interrupts a Retry-After sleep, so no retry
 * fires after this helper returns. The race additionally guarantees the
 * return even if a transport ignores its abort signal. Never throws.
 */
export async function abortJobBestEffort(
  makeHttp: CleanupHttpFactory, url: string, headers: Record<string, string>,
): Promise<void> {
  const bound = new AbortController();
  const attempt = (async () => {
    await makeHttp(bound.signal).request({ url, method: 'POST', headers, timeoutMs: 10_000 });
  })().catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(() => { bound.abort(); resolve(); }, 15_000);
  });
  try { await Promise.race([attempt, limit]); } finally { clearTimeout(timer); }
}

export interface RawResponse {
  status: number;
  /** The final URL, checked against the requested origin to catch a silent redirect. */
  url: string;
  headers: { get(name: string): string | null };
  body: ArrayBuffer;
}

/** A request body is either UTF-8 text (JSON) or raw bytes (media upload). */
export type OutgoingBody = string | Uint8Array;

export interface DataPackageRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: OutgoingBody;
  timeoutMs: number;
  /** Streaming cap: the transport stops reading and rejects `too_large` past this many bytes. */
  maxBytes: number;
  signal: AbortSignal;
}

export type RequestLike = (req: DataPackageRequest) => Promise<RawResponse>;

export interface RetryOpts {
  attempt: number;
  maxAttempts: number;
  random: () => number;
}

export type RetryDecision =
  | { kind: 'retry'; delayMs: number }
  | { kind: 'stop'; reason: 'ok' | 'relogin' | 'fatal' };

function backoffMs(attempt: number, random: () => number): number {
  const exponential = Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempt - 1), MAX_BACKOFF_MS);
  return Math.round(exponential * (0.5 + 0.5 * random()));
}

/** Retry only transport-throttling and 5xx answers; 2xx succeeds, auth failures end the session, everything else is fatal. */
export function classifyRetry(status: number, retryAfterMs: number | null, opts: RetryOpts): RetryDecision {
  if (status >= 200 && status < 300) return { kind: 'stop', reason: 'ok' };
  if (status === 401 || status === 403) return { kind: 'stop', reason: 'relogin' };
  const retryable = status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
  if (!retryable || opts.attempt >= opts.maxAttempts) return { kind: 'stop', reason: 'fatal' };
  const delayMs = retryAfterMs !== null && retryAfterMs > 0
    ? Math.min(retryAfterMs, MAX_RETRY_AFTER_MS)
    : backoffMs(opts.attempt, opts.random);
  return { kind: 'retry', delayMs };
}

function parseRetryAfter(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null;
  return Math.min(Number(value.trim()) * 1000, MAX_RETRY_AFTER_MS);
}

function decode(body: ArrayBuffer): { text: string; json: unknown } {
  const text = new TextDecoder().decode(body);
  let json: unknown;
  try { json = text === '' ? undefined : JSON.parse(text) as unknown; } catch { json = undefined; }
  return { text, json };
}

export interface HttpTimers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface DataPackageHttpDeps {
  request: RequestLike;
  log?: (line: string) => void;
  redact?: (text: string) => string;
  /** Injectable so tests can disable the abort timer; production uses real timers. */
  timers?: HttpTimers;
  random?: () => number;
  /** Retry sleep; receives the job signal so it can clear its timer on abort. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /**
   * The job's abort signal. Aborting it cancels the in-flight request and
   * interrupts a retry sleep (Retry-After may ask for up to an hour), so a
   * cancelled job settles at once instead of after the sleep.
   */
  signal?: AbortSignal;
}

export interface OutgoingRequest {
  url: string;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: OutgoingBody;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface DataPackageResponse {
  status: number;
  text: string;
  json: unknown;
  budget: BudgetHeader | null;
  retryAfterMs: number | null;
}

/** The restricted client surface consumed by the export runner. */
export type DataPackageHttp = { request(req: OutgoingRequest): Promise<DataPackageResponse> };

const realTimers: HttpTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * The production retry sleep. Aborting clears the timer instead of leaving
 * it live for the rest of a (possibly hour-long) Retry-After: a pending
 * timer would otherwise hold the process open and delay shutdown long
 * after the cancelled job itself settled.
 */
function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(new DataPackageHttpError('cancelled')); return; }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DataPackageHttpError('cancelled'));
    };
    // Real timers, not the injected HttpTimers: those exist so tests can
    // disable the per-request abort timer, and a stubbed timer must not
    // also freeze the retry sleep.
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * A single request with bounded retries. Each attempt re-checks origin and
 * size, and every emitted log line goes through the injected redactor.
 */
export function createDataPackageHttp(deps: DataPackageHttpDeps): { request(req: OutgoingRequest): Promise<DataPackageResponse> } {
  const redact = deps.redact ?? ((s: string) => s);
  const random = deps.random ?? Math.random;
  const timers = deps.timers ?? realTimers;
  const sleep = deps.sleep ?? abortableSleep;
  const jobSignal = deps.signal;

  const throwIfCancelled = (): void => {
    if (jobSignal?.aborted) throw new DataPackageHttpError('cancelled');
  };

  /** The retry sleep, cut short the moment the job is cancelled. */
  async function sleepUnlessCancelled(ms: number): Promise<void> {
    throwIfCancelled();
    if (!jobSignal) {
      await sleep(ms);
      return;
    }
    let onAbort!: () => void;
    const cancelled = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new DataPackageHttpError('cancelled'));
      jobSignal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      // The signal also reaches the sleep itself, so the production sleep
      // clears its timer on abort rather than merely losing the race and
      // leaving a live timer behind.
      await Promise.race([sleep(ms, jobSignal), cancelled]);
    } finally {
      jobSignal.removeEventListener('abort', onAbort);
    }
    throwIfCancelled();
  }

  return {
    async request(req) {
      let expectedOrigin: string;
      try {
        const url = new URL(req.url);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('scheme');
        expectedOrigin = url.origin;
      } catch {
        throw new DataPackageHttpError('invalid_url');
      }
      const maxBytes = req.maxBytes ?? DEFAULT_MAX_BYTES;
      const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;

      for (let attempt = 1; ; attempt++) {
        throwIfCancelled();
        const controller = new AbortController();
        const timer = timers.setTimeout(() => controller.abort(), timeoutMs);
        // The job's cancellation aborts the in-flight request too, not only
        // the boundaries between attempts.
        const onJobAbort = (): void => controller.abort();
        if (jobSignal?.aborted) controller.abort();
        else jobSignal?.addEventListener('abort', onJobAbort, { once: true });
        let raw: RawResponse;
        try {
          raw = await deps.request({
            url: req.url, method: req.method, headers: { ...req.headers },
            ...(req.body === undefined ? {} : { body: req.body }),
            timeoutMs, maxBytes, signal: controller.signal,
          });
        } catch (error) {
          // A cancelled job reports cancelled whatever the transport said;
          // otherwise preserve an explicit transport verdict (e.g. too_large),
          // a timed-out request maps to timeout, the rest to network.
          throwIfCancelled();
          if (error instanceof DataPackageHttpError) throw error;
          throw new DataPackageHttpError(controller.signal.aborted ? 'timeout' : 'network');
        } finally {
          timers.clearTimeout(timer);
          jobSignal?.removeEventListener('abort', onJobAbort);
        }
        // A transport that ignored the abort and answered anyway does not
        // revive a cancelled job.
        throwIfCancelled();

        if (raw.status >= 300 && raw.status < 400) throw new DataPackageHttpError('redirect');
        let actualOrigin: string;
        try { actualOrigin = new URL(raw.url).origin; } catch { throw new DataPackageHttpError('origin'); }
        if (actualOrigin !== expectedOrigin) throw new DataPackageHttpError('origin');
        if (raw.body.byteLength > maxBytes) throw new DataPackageHttpError('too_large');

        deps.log?.(redact(`${req.method} ${req.url} ${raw.status}`));
        const retryAfterMs = parseRetryAfter(raw.headers.get('retry-after'));
        const decision = classifyRetry(raw.status, retryAfterMs, { attempt, maxAttempts: MAX_ATTEMPTS, random });
        if (decision.kind === 'retry') {
          await sleepUnlessCancelled(decision.delayMs);
          continue;
        }
        const decoded = decode(raw.body);
        if (decision.reason !== 'ok') {
          // Carry the status and the engine's own error code so callers can
          // tell a definitive job refusal (404, JOB_LEASE_EXPIRED) from a
          // transient one (JOB_LEASE_HELD, throttling) without reading prose.
          const carried = (decoded.json as { error?: { code?: unknown } } | undefined)?.error?.code;
          const serverCode = typeof carried === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(carried) ? carried : undefined;
          throw new DataPackageHttpError(decision.reason === 'relogin' ? 'auth' : 'server',
            { status: raw.status, ...(serverCode ? { serverCode } : {}) });
        }
        return {
          status: raw.status,
          ...decoded,
          budget: parseBudgetHeader(raw.headers.get('x-dp-budget')),
          retryAfterMs,
        };
      }
    },
  };
}

/** The real node http/https transport. Callers own credential headers and the abort signal. */
export function createNodeDataPackageTransport(): RequestLike {
  return (input) => new Promise<RawResponse>((resolve, reject) => {
    let url: URL;
    try { url = new URL(input.url); } catch { reject(new DataPackageHttpError('invalid_url')); return; }
    const send = url.protocol === 'https:' ? httpsRequest : url.protocol === 'http:' ? httpRequest : null;
    if (send === null) { reject(new DataPackageHttpError('invalid_url')); return; }
    let req: ReturnType<typeof httpRequest> | undefined;
    const abort = (): void => { req?.destroy(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' })); };
    req = send(url, { method: input.method, headers: input.headers }, (res) => {
      const chunks: Buffer[] = [];
      let total = 0;
      let overCap = false;
      res.on('data', (chunk: Buffer) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += bytes.byteLength;
        if (total > input.maxBytes) {
          overCap = true;
          input.signal.removeEventListener('abort', abort);
          res.destroy();
          req?.destroy();
          reject(new DataPackageHttpError('too_large'));
          return;
        }
        chunks.push(bytes);
      });
      res.on('end', () => {
        if (overCap) return;
        input.signal.removeEventListener('abort', abort);
        const body = Buffer.concat(chunks);
        resolve({
          status: res.statusCode ?? 0,
          url: `${url.origin}${url.pathname}`,
          headers: { get: (name) => {
            const value = res.headers[name.toLowerCase()];
            return Array.isArray(value) ? value[0] ?? null : value ?? null;
          } },
          body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
        });
      });
      res.on('error', () => { if (!overCap) reject(new DataPackageHttpError('network')); });
    });
    req.once('error', reject);
    if (input.signal.aborted) abort();
    else input.signal.addEventListener('abort', abort, { once: true });
    if (input.body !== undefined) req.write(input.body);
    req.end();
  });
}
