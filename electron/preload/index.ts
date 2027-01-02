import { contextBridge, ipcRenderer } from 'electron';
import { MAX_DECODE_INPUT_BYTES } from '../../src/media/media-types.ts';
import { DB_PARAM_STRING_MAX, DB_PARAMS_MAX, IPC_BYTES_MAX } from '../shared/ipc-byte-limits.ts';
import {
  CHANNELS,
  EVENT_CHANNELS,
  AUTH_CALLBACK_READY_CHANNEL,
  IpcError,
  isDecodeHeicReply,
  isIpcErrorCode,
  type DesktopBridge,
} from '../shared/ipc-contract.ts';

const tag = (value: unknown): string => Object.prototype.toString.call(value);

function invalid(): never {
  throw new IpcError('invalid-argument');
}

/** The backing can be large here: only the checked visible bytes will be copied into IPC storage. */
function visibleBytes(value: unknown): Uint8Array {
  if (!ArrayBuffer.isView(value) || tag(value) !== '[object Uint8Array]' || value.byteLength > IPC_BYTES_MAX) return invalid();
  return value as Uint8Array;
}

function compactDbParams(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > DB_PARAMS_MAX) return invalid();
  let payloadBytes = 0;
  // Validate the entire budget first, so an invalid request allocates no binary copies.
  for (const item of value) {
    if (item === null || (typeof item === 'number' && Number.isFinite(item))) continue;
    if (typeof item === 'string' && item.length <= DB_PARAM_STRING_MAX) payloadBytes += item.length * 2;
    else payloadBytes += visibleBytes(item).byteLength;
    if (payloadBytes > IPC_BYTES_MAX) return invalid();
  }
  return value.map((item: unknown) => (ArrayBuffer.isView(item) ? new Uint8Array(visibleBytes(item)) : item));
}

/** contextBridge may already have copied inputs; this bounds the subsequent invoke transfer. */
function prepareBytes(channel: string, args: unknown[]): unknown[] {
  if (channel === CHANNELS.files.write || channel === CHANNELS.files.streamAppend) {
    return [args[0], new Uint8Array(visibleBytes(args[1]))];
  }
  if ((channel === CHANNELS.db.query || channel === CHANNELS.db.run) && args.length > 1) {
    return [args[0], compactDbParams(args[1])];
  }
  if (channel === CHANNELS.media.decodeHeic) {
    const request = args[0];
    if (typeof request !== 'object' || request === null) return invalid();
    const bytes = (request as { bytes?: unknown }).bytes;
    if (tag(bytes) !== '[object ArrayBuffer]') return invalid();
    const length = (bytes as ArrayBuffer).byteLength;
    if (!(length > 0 && length <= MAX_DECODE_INPUT_BYTES)) return invalid();
  }
  return args;
}

/**
 * SQLite IPC bridge occasionally returns 'internal' on the first call while the
 * main-process handler is still initialising (handlers are registered inside
 * app.whenReady(), which may not have completed when the renderer's first IPC
 * call arrives). One retry after 300 ms is enough to outlast the race.
 */
async function callOnce<T>(channel: string, retried: boolean, args: unknown[]): Promise<T> {
  const prepared = prepareBytes(channel, args);
  let reply: unknown;
  try {
    reply = await ipcRenderer.invoke(channel, ...prepared);
  } catch (e) {
    // Electron words an unregistered-handler rejection as "Error invoking remote method '...': No handler registered for '...'".
    // This specific error means the main-process handler was not yet registered when the renderer called (the app.whenReady()
    // race). One retry after 300 ms is enough to outlast it. Any other error (I/O failure, corrupt DB, etc.) is re-thrown
    // immediately so it surfaces as the real failure rather than being silently delayed.
    const isHandlerNotReady =
      !retried &&
      e instanceof Error &&
      e.message.includes('No handler registered');
    if (isHandlerNotReady) {
      await new Promise<void>((resolve) => setTimeout(resolve, 300));
      return callOnce<T>(channel, true, args);
    }
    throw new IpcError('internal');
  }
  if (typeof reply === 'object' && reply !== null) {
    const envelope = reply as { ok?: unknown; value?: unknown; code?: unknown };
    if (envelope.ok === true) return envelope.value as T;
    if (envelope.ok === false) throw new IpcError(isIpcErrorCode(envelope.code) ? envelope.code : 'internal');
  }
  throw new IpcError('internal');
}

/** Sends one request and unwraps the reply. A failure surfaces as an `IpcError` whose message is a closed code. */
async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  return callOnce<T>(channel, false, args);
}

/** Subscribes to an event channel; the listener receives the payload only, never the event object. */
function listen<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: unknown, payload: T): void => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

/** An omitted optional argument is left out, not sent as `undefined`. */
const optional = (value: unknown): unknown[] => (value === undefined ? [] : [value]);

const noHeicDecoder = process.argv.includes('--oi-no-heic-decoder');

const bridge: DesktopBridge = {
  apiVersion: 1,
  db: {
    open: () => call(CHANNELS.db.open),
    execute: (sql) => call(CHANNELS.db.execute, sql),
    query: (sql, params) => call(CHANNELS.db.query, sql, ...optional(params)),
    run: (sql, params) => call(CHANNELS.db.run, sql, ...optional(params)),
    begin: () => call(CHANNELS.db.begin),
    commit: () => call(CHANNELS.db.commit),
    rollback: () => call(CHANNELS.db.rollback),
    inTransaction: () => call(CHANNELS.db.inTransaction),
    close: () => call(CHANNELS.db.close),
    setAsideUnreadable: () => call(CHANNELS.db.setAsideUnreadable),
    deleteBackups: () => call(CHANNELS.db.deleteBackups),
  },
  secrets: {
    get: (key) => call(CHANNELS.secrets.get, key),
    set: (key, value) => call(CHANNELS.secrets.set, key, value),
    remove: (key) => call(CHANNELS.secrets.remove, key),
  },
  kv: {
    get: (key) => call(CHANNELS.kv.get, key),
    set: (key, value) => call(CHANNELS.kv.set, key, value),
    remove: (key) => call(CHANNELS.kv.remove, key),
    keys: () => call(CHANNELS.kv.keys),
  },
  files: {
    write: (path, data) => call(CHANNELS.files.write, path, data),
    size: (path) => call(CHANNELS.files.size, path),
    read: (path) => call(CHANNELS.files.read, path),
    remove: (path) => call(CHANNELS.files.remove, path),
    displayUrl: (path) => call(CHANNELS.files.displayUrl, path),
    fileUri: (path) => call(CHANNELS.files.fileUri, path),
    exists: (path) => call(CHANNELS.files.exists, path),
    list: (directoryPath) => call(CHANNELS.files.list, directoryPath),
    removeCache: (path) => call(CHANNELS.files.removeCache, path),
    listCache: () => call(CHANNELS.files.listCache),
    stream: {
      open: (area, path) => call(CHANNELS.files.streamOpen, area, path),
      append: (handle, chunk) => call(CHANNELS.files.streamAppend, handle, chunk),
      finish: (handle, outcome) => call(CHANNELS.files.streamFinish, handle, outcome),
    },
  },
  uploader: {
    start: (options) => call(CHANNELS.uploader.start, options),
    remove: (id) => call(CHANNELS.uploader.remove, id),
    onEvent: (listener) => listen(EVENT_CHANNELS.uploaderEvent, listener),
  },
  shell: {
    openExternal: (url) => call(CHANNELS.shell.openExternal, url),
    openLogs: () => call(CHANNELS.shell.openLogs),
    openDataFolder: () => call(CHANNELS.shell.openDataFolder),
  },
  auth: { onCallback: (listener) => {
    const remove = listen(EVENT_CHANNELS.authCallback, listener);
    ipcRenderer.send(AUTH_CALLBACK_READY_CHANNEL);
    return remove;
  } },
  app: { onActiveChange: (listener) => listen(EVENT_CHANNELS.activeChange, listener) },
  dialogs: {
    saveExport: (fileUri, suggestedName) => call(CHANNELS.dialogs.saveExport, fileUri, suggestedName),
    pickPackage: () => call(CHANNELS.dialogs.pickPackage),
  },
  gallery: { save: (name, data) => call(CHANNELS.gallery.save, name, data) },
  updater: {
    state: () => call(CHANNELS.updater.state),
    onState: (listener) => listen(EVENT_CHANNELS.updaterState, listener),
    check: () => call(CHANNELS.updater.check),
    download: () => call(CHANNELS.updater.download),
    installAndRestart: () => call(CHANNELS.updater.installAndRestart),
  },
  media: noHeicDecoder ? {} : {
    decodeHeic: async (request) => {
      const reply = await call<unknown>(CHANNELS.media.decodeHeic, request);
      if (!isDecodeHeicReply(reply)) throw new IpcError('internal');
      return reply;
    },
  },
  dataPackage: {
    resumeState: () => call(CHANNELS.dataPackage.resumeState),
    clearState: () => call(CHANNELS.dataPackage.clearState),
    clearStaging: () => call(CHANNELS.dataPackage.clearStaging),
    diskSpace: () => call(CHANNELS.dataPackage.diskSpace),
    setPowerSave: (active) => call(CHANNELS.dataPackage.setPowerSave, active),
    startExport: (request) => call(CHANNELS.dataPackage.startExport, request),
    cancelExport: () => call(CHANNELS.dataPackage.cancelExport),
    pauseExport: () => call(CHANNELS.dataPackage.pauseExport),
    resumeExport: () => call(CHANNELS.dataPackage.resumeExport),
    startImport: (request) => call(CHANNELS.dataPackage.startImport, request),
    revertImport: (request) => call(CHANNELS.dataPackage.revertImport, request),
    onEvent: (listener) => listen(EVENT_CHANNELS.dataPackageEvent, listener),
    onImportEvent: (listener) => listen(EVENT_CHANNELS.dataPackageImportEvent, listener),
  },
};

contextBridge.exposeInMainWorld('oiDesktop', bridge);

// Measure C (db.ready heartbeat) was removed: contextBridge deep-copies the bridge object
// at expose time, so a getter returning a module-level boolean never updates on the renderer
// side. The expect.poll in crash-recovery.spec.ts (Measure A) handles the race instead.
