/**
 * Main-process export host (A-3 glue): builds the restricted http client,
 * obtains a step-up token for `data-export-start`, runs the export and pushes
 * progress events to the renderer. Secrets are passed in from the renderer
 * over IPC for this one action and held only in memory for the run.
 */
import { join } from 'node:path';
import { createDataPackageHttp, createNodeDataPackageTransport, isDefinitiveJobRefusal, type DataPackageHttp, type RawResponse, type OutgoingBody } from './http';
import { dataPackageEndpoints, type DataPackageEndpoints } from './config';
import { runExport, type ExportRunnerDeps, type ExportResult, type StartExportOptions } from './exporter';
import type { DataPackageStateHost } from './state';
import type { ExportFs, ProgressFn } from './types';

export interface ExportHostDeps {
  readonly state: DataPackageStateHost;
  readonly files: ExportFs;
  readonly baseDir: string;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly log: (line: string) => void;
  readonly onProgress: ProgressFn;
  readonly redact: (text: string) => string;
  /** The job's abort signal from the job gate. */
  readonly signal?: AbortSignal;
  /** Injected for tests; production uses createNodeDataPackageTransport. */
  readonly transport?: (req: {
    url: string; method: string; headers: Record<string, string>;
    timeoutMs: number; maxBytes: number; signal: AbortSignal; body?: OutgoingBody;
  }) => Promise<RawResponse>;
}

export interface StartExportRequest {
  readonly serverUrl: string;
  readonly bearer: string;
  readonly stepUpPassword: string;
  readonly stepUpCode?: string;
  readonly deviceLabel: string;
  readonly clientKind: string;
}

function originOf(serverUrl: string): string {
  const url = new URL(serverUrl);
  if (url.origin !== serverUrl.replace(/\/$/, '') || (url.protocol !== 'https:' && url.protocol !== 'http:')) throw new Error('invalid-server-url');
  return url.origin;
}

/** Exchange a re-entered password for a one-time step-up token on the native path. */
async function obtainStepUpToken(http: DataPackageHttp, origin: string, bearer: string, password: string, code?: string): Promise<string> {
  const res = await http.request({
    url: `${origin}/api/auth/step-up`, method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'data-export-start', password,
      ...(code ? { code } : {}),
      nativeClient: true,
    }),
  });
  if (res.status !== 200 || typeof res.json !== 'object' || res.json === null) throw new Error('step-up-failed');
  const data = (res.json as { data?: { token?: unknown } }).data;
  const token = data?.token;
  if (typeof token !== 'string' || token.length === 0) throw new Error('step-up-token');
  return token;
}

/** Run one export from a renderer request. Returns the attested result. */
export async function startExportFromRenderer(deps: ExportHostDeps, req: StartExportRequest): Promise<ExportResult> {
  const origin = originOf(req.serverUrl);
  const transport = deps.transport ?? createNodeDataPackageTransport();
  const http = createDataPackageHttp({
    request: (r) => transport(r),
    log: deps.log, redact: deps.redact, signal: deps.signal,
  });
  const endpoints: DataPackageEndpoints = dataPackageEndpoints(origin);
  const credentials = { bearer: req.bearer, jobToken: '' };
  const stepUpToken = await obtainStepUpToken(http, origin, req.bearer, req.stepUpPassword, req.stepUpCode);

  const runner: ExportRunnerDeps = {
    http,
    // Cleanup (releasing a just-created job) runs on its own abort signal,
    // not the job's: a cancelled job's client would refuse the request.
    cleanupHttp: (signal) => createDataPackageHttp({
      request: (r) => transport(r), log: deps.log, redact: deps.redact, signal,
    }),
    endpoints, credentials, state: deps.state, files: deps.files,
    baseDir: deps.baseDir, now: deps.now, sleep: deps.sleep, log: deps.log, signal: deps.signal,
    binaryGet: async (r) => {
      if (deps.signal?.aborted) throw new Error('cancelled');
      const raw = await transport({
        url: r.url, method: 'GET', headers: r.headers,
        timeoutMs: 60_000, maxBytes: r.maxBytes, signal: deps.signal ?? new AbortController().signal,
      });
      if (raw.body.byteLength > r.maxBytes) throw new Error('object-too-large');
      return { status: raw.status, bytes: new Uint8Array(raw.body) };
    },
  };

  const opts: StartExportOptions = {
    deviceLabel: req.deviceLabel, clientKind: req.clientKind, stepUpToken,
    originHost: new URL(origin).hostname, onProgress: deps.onProgress,
  };
  try {
    return await runExport(runner, opts);
  } catch (error) {
    // A failed/cancelled export must not strand the server-side lease. The
    // job id lives in the checkpoint (which runExport clears only on success).
    try {
      const checkpoint = await deps.state.load();
      const jobId = checkpoint?.kind === 'export' ? checkpoint.jobId : undefined;
      // A definitive resume refusal (job gone, terminal or too old) is the
      // one no-token failure that must NOT preserve the checkpoint: the
      // saved job can never be resumed, so keeping it (and its staging)
      // would block every retry with the same refusal. Clearing it is the
      // way out — the next start creates a fresh job.
      const definitiveRefusal = isDefinitiveJobRefusal(error) && checkpoint?.serverOrigin === origin;
      if ((checkpoint && checkpoint.kind !== 'export')
          || (jobId && !credentials.jobToken && !definitiveRefusal)) {
        // Either the checkpoint still names another kind of job (this
        // export never got far enough to replace it, so it is not ours to
        // clear), or cancellation landed while the resume/create request
        // was still in flight, so no job token was ever received and the
        // lease cannot be released from here. Preserve the checkpoint
        // (and the staging shards a resume needs) instead of deleting the
        // only record of a job that may still hold its lease: the next
        // start resumes it, minting a token, and can then finish or abort
        // it properly.
      } else {
        let leaseReleased = !jobId || !credentials.jobToken;
        if (jobId && credentials.jobToken) {
          // Not the job's http client: its signal may already be aborted, and
          // this lease release is exactly what a cancellation still needs.
          // Bounded instead, so a throttled answer cannot park the job (and a
          // clear waiting on it) in a long Retry-After sleep.
          const bound = new AbortController();
          const timer = setTimeout(() => bound.abort(), 15_000);
          try {
            await createDataPackageHttp({
              request: (r) => transport(r), log: deps.log, redact: deps.redact, signal: bound.signal,
            }).request({
              url: endpoints.abort(jobId), method: 'POST',
              headers: { Authorization: `Bearer ${req.bearer}`, 'X-Data-Job': credentials.jobToken },
              timeoutMs: 10_000,
            });
            leaseReleased = true;
          } catch { leaseReleased = false; }
          finally {
            clearTimeout(timer);
          }
        }
        const cancelled = deps.signal?.aborted === true
          || (error instanceof Error && error.message === 'cancelled');
        if (!leaseReleased && !cancelled) {
          // A non-cancellation failure whose lease release also failed:
          // the job may still be live and resumable, so preserve the
          // checkpoint and staging instead of deleting the only record
          // of recoverable progress. The next start resumes the job and
          // can then finish or abort it properly. (On cancellation the
          // user's intent stands: staging is removed and the checkpoint
          // cleared below, and the lease expires on TTL.)
        } else {
          // The job is aborted (or never started, or definitively gone),
          // so its staging directory can never be resumed: remove the
          // plaintext shards/package files now, before this job settles,
          // instead of leaving them for a later clear-local-data. A locked
          // entry must not keep the checkpoint pointing at an aborted job,
          // so removal failure is swallowed and the checkpoint is still
          // cleared below.
          if (jobId) {
            try {
              await deps.files.rm(join(deps.baseDir, jobId), { recursive: true, force: true });
            } catch { /* clear-local-data wipes whatever remains */ }
          }
          // The aborted/failed job must not be resumed on the next start:
          // the server has freed its lease and may refuse a resume. Clear
          // the local checkpoint so the next run creates a fresh job.
          await deps.state.clear();
        }
      }
    } catch { /* best effort: the engine also expires leases on TTL */ }
    throw error;
  }
}
