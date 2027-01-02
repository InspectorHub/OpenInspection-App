import { app, BrowserWindow, Menu, net, protocol, safeStorage, session, shell, ipcMain, powerMonitor, powerSaveBlocker, dialog, Notification } from 'electron';
import { autoUpdater } from 'electron-updater';
import { existsSync, mkdirSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppOriginHandler, createHttpsPassthrough, isAppOrigin } from './app-origin.ts';
import { createKvHost } from './data/kv.ts';
import { createFilesHost } from './data/files-host.ts';
import { createDialogsHost } from './dialogs.ts';
import { createGalleryHost } from './gallery.ts';
import { createMediaFileResolver, createUploaderHost } from './net/uploader-host.ts';
import { createUploadTransport } from './net/upload-transport.ts';
import { createHeicHelperRunner } from './media/heic-helper.ts';
import { createExecFileHelperSpawner } from './media/heic-helper-process.ts';
import { createHeicHelperPathResolver } from './media/heic-helper-path.ts';
import { createMediaFileResponse, createMediaProtocolHandler } from './data/media-protocol.ts';
import { createSecretsHost, ensureSecretsDirectory, SecretsUnavailableError } from './data/secrets.ts';
import { deleteMigrationBackups, openDesktopDb, openNativeSqlite, setAsideUnreadableDatabase } from './data/db-open.ts';
import { watchRendererDbLifecycle, type DbHost } from './data/db-host.ts';
import { createSystemCommandRunner } from './data/system-tools.ts';
import { createSddlReader, secureSecretsAcl, type SecurityCommand } from './data/windows-security.ts';
import { AUTH_CALLBACK_READY_CHANNEL, EVENT_CHANNELS, IpcError } from '../shared/ipc-contract.ts';
import { registerHandler } from './ipc/register.ts';
import { createValidators } from './ipc/validate.ts';
import { createLogger } from './logger.ts';
import { resolveStartupPaths } from './paths.ts';
import { applyNavigationRequestPolicy, applyPermissionPolicy } from './security.ts';
import { createSingleInstance } from './single-instance.ts';
import { createWindowController } from './window.ts';
import { createDeepLinkHub, extractCallbackUrl } from './auth/deep-link.ts';
import { isAllowedExternalUrl } from './auth/open-external.ts';
import { registerProtocolClient } from './auth/protocol-client.ts';
import { createPowerBridge, createPowerSaveGuard } from './lifecycle/power.ts';
import { createQuitGuard, developmentQuitAnswer } from './lifecycle/quit-guard.ts';
import { createUploadNotifier } from './lifecycle/notify.ts';
import { createUploadBatch } from './lifecycle/batch.ts';
import { createTaskbarProgress } from './lifecycle/taskbar.ts';
import { shutdownDesktop } from './lifecycle/shutdown.ts';
import { createUpdaterHost, readBuildMeta, type AutoUpdaterLike } from './updater.ts';
import { createDataPackageStateHost } from './data-package/state.ts';
import { clearDataPackageStaging, dataPackageDir, freeSpaceBytes, type StatFsLike } from './data-package/disk.ts';
import { createDataPackageJobGate } from './data-package/job-gate.ts';
import { dataPackageErrorCode } from './data-package/error-code.ts';
import { createDataPackagePowerGuard } from './data-package/power.ts';
import { startExportFromRenderer } from './data-package/host.ts';
import { startImportFromRenderer, revertImportFromRenderer } from './data-package/importer-host.ts';

app.setAppUserModelId('io.inspectorhub.app');

const paths = resolveStartupPaths({ packaged: app.isPackaged, appData: app.getPath('appData'), appPath: app.getAppPath(),
  requestedUserData: app.commandLine.hasSwitch('user-data-dir') ? app.getPath('userData') : undefined, env: process.env });
const log = createLogger(paths.userData);
const systemCommand = createSystemCommandRunner({ execFile, env: process.env, exists: existsSync, log });
const runSecurityCommand: SecurityCommand = async (command, args) => {
  if (!app.isPackaged && command === 'powershell.exe' && args[3]?.includes("$mode = 'final'") && process.env.OI_TEST_FAIL_ACL_STEP === 'final-acl') {
    return { status: 5, stdout: '', stderr: 'injected ACL failure' };
  }
  return systemCommand(command, args);
};
mkdirSync(paths.userData, { recursive: true });
app.setPath('userData', paths.userData);
let focus = (): void => {};
let onSecond = (_argv: readonly string[]): void => {};
let dbHost: DbHost | null = null;
let filesHost: ReturnType<typeof createFilesHost> | null = null;
let uploaderHost: ReturnType<typeof createUploaderHost> | null = null;
let uploaderContents: { send(channel: string, payload: unknown): void } | null = null;
let dpPower: ReturnType<typeof createDataPackagePowerGuard> | null = null;
let dpPowerActive = false;
let dbOpening: Promise<{ outcome: Awaited<ReturnType<typeof openDesktopDb>>['outcome']; host: DbHost | null }> | null = null;
const deepLinks = createDeepLinkHub();
const coldCallback = extractCallbackUrl(process.argv);
if (coldCallback) deepLinks.push(coldCallback);

app.on('open-url', (event, url) => {
  event.preventDefault();
  deepLinks.push(url);
});

if (createSingleInstance({ app, onSecond: (argv) => onSecond(argv), focus: () => focus() })) {
  const callbackSubscriptions = new WeakMap<object, () => void>();
  ipcMain.on(AUTH_CALLBACK_READY_CHANNEL, (event) => {
    if (event.senderFrame === null || event.senderFrame.parent !== null || !isAppOrigin(event.senderFrame.url)) return;
    const sender = event.sender;
    callbackSubscriptions.get(sender)?.();
    const unsubscribe = deepLinks.subscribe((url) => {
      if (!sender.isDestroyed()) sender.send(EVENT_CHANNELS.authCallback, url);
    });
    callbackSubscriptions.set(sender, unsubscribe);
    sender.once('destroyed', () => {
      unsubscribe();
      callbackSubscriptions.delete(sender);
    });
  });
  onSecond = (argv) => {
    const callback = extractCallbackUrl(argv);
    if (callback) deepLinks.push(callback);
    log('second-instance');
  };
  const windows = createWindowController({ packaged: app.isPackaged, noHeicDecoder: paths.noHeicDecoder, preload: join(__dirname, '../preload/index.cjs'),
    icon: app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(app.getAppPath(), 'electron', 'builder', 'icon.png'),
    create: (options) => new BrowserWindow(options), setApplicationMenu: (menu) => Menu.setApplicationMenu(menu),
    openExternal: (url) => isAllowedExternalUrl(url, { packaged: app.isPackaged }) ? shell.openExternal(url) : Promise.resolve(), log,
    onActiveChange: (active) => { try { uploaderContents?.send(EVENT_CHANNELS.activeChange, active); } catch { /* renderer lifecycle can race a transition */ } },
    onCreated: (win) => {
      const currentContents = win.webContents as unknown as { send(channel: string, payload: unknown): void };
      uploaderContents = currentContents;
      const contents = win.webContents as unknown as { on(event: string, listener: () => void): unknown };
      watchRendererDbLifecycle(contents, () => dbHost);
      const releaseDpPower = (): void => { if (dpPowerActive) { dpPower?.release(); dpPowerActive = false; } };
      contents.on('destroyed', () => { void filesHost?.abortAll(); uploaderHost?.abortAll('quit'); releaseDpPower(); if (uploaderContents === currentContents) uploaderContents = null; });
      contents.on('render-process-gone', () => { void filesHost?.abortAll(); uploaderHost?.abortAll('quit'); releaseDpPower(); });
      const quitGuard = createQuitGuard({
        uploads: () => uploaderHost?.activeCount() ?? 0,
        confirm: async () => {
          const e2eAnswer = developmentQuitAnswer(app.isPackaged, process.env.OI_E2E_QUIT_ANSWER);
          if (e2eAnswer !== null) return e2eAnswer;
          const answer = await dialog.showMessageBox({ type: 'warning', title: 'Uploads are still running',
            message: 'Uploads are still running. Quit InspectorHub?', buttons: ['Quit', 'Stay'], defaultId: 1, cancelId: 1, noLink: true });
          return answer.response === 0 ? 'quit' : 'stay';
        },
        quit: () => app.quit(),
        shutdown: () => shutdownDesktop({
          abortUploads: () => uploaderHost?.abortAll('quit'),
          state: {
            get opening() { return dbOpening; },
            set opening(value) { dbOpening = value; },
            get host() { return dbHost; },
            set host(value) { dbHost = value; },
          },
        }),
      });
      win.on('close', (event) => { void quitGuard.onClose(event).catch(() => log('quit-shutdown-failed')); });
      const batch = uploaderHost ? createUploadBatch({ uploader: uploaderHost }) : null;
      const removeTaskbar = batch ? createTaskbarProgress({ win, batch }) : () => {};
      const notifier = createUploadNotifier({ Notification, isFocused: () => win.isFocused(), now: Date.now });
      // The batch reports idle only after the active count stayed at 0 past the grace window, so the gaps between the
      // renderer's upload waves do not count as the end.
      const removeBatchIdle = batch?.onIdle((report) => notifier.onDrained(report)) ?? (() => {});
      return () => {
        removeTaskbar();
        removeBatchIdle();
        batch?.dispose();
        if (uploaderContents === currentContents) uploaderContents = null;
      };
    } });
  focus = windows.focus;
  protocol.registerSchemesAsPrivileged([{ scheme: 'oi-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
  void app.whenReady().then(async () => {
    if (app.isPackaged || process.env.OI_E2E_DISABLE_PROTOCOL_REGISTRATION !== '1') {
      const removeProtocolRegistration = registerProtocolClient({ app, packaged: app.isPackaged, execPath: process.execPath, argv: process.argv });
      app.on('will-quit', removeProtocolRegistration);
    }
    const forcedUnavailable = !app.isPackaged && process.env.OI_TEST_SAFE_STORAGE_UNAVAILABLE === '1';
    if (forcedUnavailable || !safeStorage.isEncryptionAvailable()) throw new SecretsUnavailableError();
    const secretsDir = join(paths.userData, 'secrets');
    const isWindows = process.platform === 'win32';
    await ensureSecretsDirectory(fs, secretsDir, { windows: isWindows, run: runSecurityCommand });
    if (isWindows) await secureSecretsAcl({
      dir: secretsDir,
      run: runSecurityCommand,
      readDacl: createSddlReader({ run: runSecurityCommand, tempDir: tmpdir(), newName: randomUUID, readFile, remove: (path) => fs.rm(path, { force: true }) }),
      barrierRunner: !app.isPackaged && process.env.OI_TEST_FAIL_ACL_STEP === 'barrier-partial'
        ? async (files, applyBarrier) => {
          for (const file of files.slice(0, 1)) await applyBarrier(file);
          return { status: 5, stdout: '', stderr: 'injected partial barrier runner failure' };
        }
        : undefined,
      listPaths: async () => {
        const paths: Array<{ path: string; directory: boolean }> = [];
        const visit = async (directory: string): Promise<void> => {
          for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
            const path = join(directory, entry.name);
            if (entry.isSymbolicLink()) throw new Error('secrets-reparse-point');
            paths.push({ path, directory: entry.isDirectory() });
            if (entry.isDirectory()) await visit(path);
          }
        };
        await visit(secretsDir);
        return paths;
      },
    });
    const registerDeps = { ipcMain, log };
    // The renderer allows plain http to a LAN/emulator server only in dev
    // builds; mirror that here from the trusted packaged flag, so a dev
    // upload is not refused while a packaged build stays https/loopback.
    const validators = createValidators({ allowInsecureHttp: !app.isPackaged });
    const heicRunner = createHeicHelperRunner({
      exePath: createHeicHelperPathResolver({
        packaged: app.isPackaged,
        appPath: app.getAppPath(),
        resourcesPath: process.resourcesPath,
        developmentPath: paths.heicHelper ?? join(app.getAppPath(), 'dist-electron', 'native', 'win-heic-helper.exe'),
        envOverride: paths.heicHelper,
        readFile: async (filePath) => fs.readFile(filePath),
        log,
      }),
      spawner: createExecFileHelperSpawner(),
      timers: { setTimeout, clearTimeout },
      log,
    });
    registerHandler(registerDeps, 'media:decode-heic', validators.media.decodeHeic, async (request) => {
      const result = await heicRunner.run({
        bytes: new Uint8Array(request.bytes),
        maxLongEdge: request.maxLongEdge,
        keepOriginal: request.keepOriginal,
      });
      if (!result.ok) return { ok: false, code: result.code };
      return { ok: true, jpeg: result.jpeg };
    });
    applyNavigationRequestPolicy(session.defaultSession);
    applyPermissionPolicy(session.defaultSession);
    protocol.handle('https', createAppOriginHandler({ rendererRoot: paths.rendererRoot, readFile, passthrough: createHttpsPassthrough(net), packaged: app.isPackaged }));
    filesHost = createFilesHost({ fs, mediaRoot: join(paths.userData, 'media'), cacheRoot: join(paths.userData, 'cache'), clock: { now: Date.now, setTimeout, clearTimeout } });
    const dialogsHost = createDialogsHost({
      dialog: {
        showSaveDialog: (options) => dialog.showSaveDialog(options as Parameters<typeof dialog.showSaveDialog>[0]),
        showOpenDialog: (options) => dialog.showOpenDialog(options as Parameters<typeof dialog.showOpenDialog>[0]) as Promise<{ canceled: boolean; filePaths?: string[] }>,
      },
      fs,
      cacheRoot: join(paths.userData, 'cache'),
      downloadsDir: app.getPath('downloads'),
      showItemInFolder: (path) => shell.showItemInFolder(path),
      isPackaged: app.isPackaged,
    });
    const galleryHost = createGalleryHost({
      // unlink, not rm: it removes one file and refuses a folder.
      fs: { mkdir: (path, options) => fs.mkdir(path, options), writeNew: (path, data) => fs.writeFile(path, data, { flag: 'wx' }), size: async (path) => (await fs.stat(path)).size, remove: (path) => fs.unlink(path) },
      picturesDir: app.getPath('pictures'),
    });
    uploaderHost = createUploaderHost({ transport: createUploadTransport(), resolveMediaFile: createMediaFileResolver({ fs, mediaRoot: join(paths.userData, 'media'), cacheRoot: join(paths.userData, 'cache') }),
      timers: { setTimeout, clearTimeout }, random: Math.random, packaged: app.isPackaged });
    const buildMeta = readBuildMeta(app.getAppPath());
    const update = createUpdaterHost({
      autoUpdater: autoUpdater as unknown as AutoUpdaterLike,
      enabled: buildMeta.oiSigned,
      packaged: app.isPackaged,
      uploads: () => uploaderHost?.activeCount() ?? 0,
      databaseTransactionActive: () => dbHost?.inTransaction() ?? false,
      shutdown: () => shutdownDesktop({
        abortUploads: () => uploaderHost?.abortAll('quit'),
        state: {
          get opening() { return dbOpening; },
          set opening(value) { dbOpening = value; },
          get host() { return dbHost; },
          set host(value) { dbHost = value; },
        },
      }),
      timers: {
        setTimeout: (callback, delayMs) => {
          const timer = setTimeout(callback, delayMs);
          timer.unref();
          return timer;
        },
        clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      },
      random: Math.random,
      log,
    });
    update.onState((state) => {
      try { uploaderContents?.send(EVENT_CHANNELS.updaterState, state); } catch { /* renderer lifecycle can race an update */ }
    });
    uploaderHost.onEvent((event) => { try { uploaderContents?.send(EVENT_CHANNELS.uploaderEvent, event); } catch { /* renderer lifecycle can race a completion */ } });
    const disposePowerBridge = createPowerBridge({ powerMonitor, uploader: uploaderHost, emitActive: (active) => {
      try { uploaderContents?.send(EVENT_CHANNELS.activeChange, active); } catch { /* renderer lifecycle can race a power transition */ }
    } });
    const disposePowerSaveGuard = createPowerSaveGuard({ blocker: powerSaveBlocker, uploader: uploaderHost });
    dpPower = createDataPackagePowerGuard({
      blocker: powerSaveBlocker,
      powerMonitor,
      onSuspend: () => log('data-package-suspend'),
      onResume: () => log('data-package-resume'),
    });
    app.once('will-quit', () => { disposePowerBridge(); disposePowerSaveGuard(); dpPower?.dispose(); dpPower = null; });
    protocol.handle('oi-media', createMediaProtocolHandler({
      mediaRoot: join(paths.userData, 'media'),
      fetchFile: createMediaFileResponse,
    }));
    const files = filesHost;
    registerHandler(registerDeps, 'updater:state', validators.updater.state, async () => update.state());
    registerHandler(registerDeps, 'updater:check', validators.updater.check, async () => update.check());
    registerHandler(registerDeps, 'updater:download', validators.updater.download, async () => update.download());
    registerHandler(registerDeps, 'updater:install-and-restart', validators.updater.installAndRestart, async () => update.installAndRestart());
    registerHandler(registerDeps, 'dialogs:save-export', validators.dialogs.saveExport, async (fileUri, suggestedName) => dialogsHost.saveExport(fileUri, suggestedName));
    registerHandler(registerDeps, 'dialogs:pick-package', validators.dialogs.pickPackage, async () => dialogsHost.pickPackage());
    registerHandler(registerDeps, 'gallery:save', validators.gallery.save, async (name, data) => galleryHost.save(name, data));
    registerHandler(registerDeps, 'files:write', validators.files.write, async (path, bytes) => files.write(path, bytes));
    registerHandler(registerDeps, 'files:size', validators.files.size, async (path) => files.size(path));
    registerHandler(registerDeps, 'files:read', validators.files.read, async (path) => files.read(path));
    registerHandler(registerDeps, 'files:remove', validators.files.remove, async (path) => files.remove(path));
    registerHandler(registerDeps, 'files:display-url', validators.files.displayUrl, async (path) => files.displayUrl(path));
    registerHandler(registerDeps, 'files:file-uri', validators.files.fileUri, async (path) => files.fileUri(path));
    registerHandler(registerDeps, 'files:exists', validators.files.exists, async (path) => files.exists(path));
    registerHandler(registerDeps, 'files:list', validators.files.list, async (path) => files.list(path));
    registerHandler(registerDeps, 'files:remove-cache', validators.files.removeCache, async (path) => files.removeCache(path));
    registerHandler(registerDeps, 'files:list-cache', validators.files.listCache, async () => files.listCache());
    registerHandler(registerDeps, 'files:stream-open', validators.files.streamOpen, async (area, path) => files.stream.open(area, path));
    registerHandler(registerDeps, 'files:stream-append', validators.files.streamAppend, async (handle, chunk) => files.stream.append(handle, chunk));
    registerHandler(registerDeps, 'files:stream-finish', validators.files.streamFinish, async (handle, outcome) => files.stream.finish(handle, outcome));
    registerHandler(registerDeps, 'shell:open-external', validators.shell.openExternal, async (url) => {
      if (!isAllowedExternalUrl(url, { packaged: app.isPackaged })) throw new IpcError('invalid-argument');
      await shell.openExternal(url);
    });
    registerHandler(registerDeps, 'shell:open-logs', validators.shell.openLogs, async () => {
      const result = await shell.openPath(join(paths.userData, 'logs'));
      if (result !== '') throw new Error('open-logs-failed');
    });
    const uploader = uploaderHost;
    registerHandler(registerDeps, 'uploader:start', validators.uploader.start, async (options) => uploader.start(options));
    registerHandler(registerDeps, 'uploader:remove', validators.uploader.remove, async (id) => uploader.remove(id));
    const secrets = createSecretsHost({ safeStorage, fs, dir: secretsDir });
    if (!secrets.available) throw new SecretsUnavailableError();
    const kv = createKvHost({ fs, file: join(paths.userData, 'kv.json') });
    registerHandler(registerDeps, 'secrets:get', validators.secrets.get, async (key) => secrets.get(key));
    registerHandler(registerDeps, 'secrets:set', validators.secrets.set, async (key, value) => {
      try { await secrets.set(key, value); }
      catch (error) { if (error instanceof SecretsUnavailableError) throw new IpcError('unavailable'); throw error; }
    });
    registerHandler(registerDeps, 'secrets:remove', validators.secrets.remove, async (key) => secrets.remove(key));
    registerHandler(registerDeps, 'kv:get', validators.kv.get, async (key) => kv.get(key));
    registerHandler(registerDeps, 'kv:set', validators.kv.set, async (key, value) => kv.set(key, value));
    registerHandler(registerDeps, 'kv:remove', validators.kv.remove, async (key) => kv.remove(key));
    registerHandler(registerDeps, 'kv:keys', validators.kv.keys, async () => kv.keys());
    const dpDir = dataPackageDir(paths.userData);
    const dpState = createDataPackageStateHost({ fs, file: join(dpDir, 'resume-state.json'), now: Date.now });
    const dpStatFs: StatFsLike = { statfs: (path) => fs.statfs(path) };
    registerHandler(registerDeps, 'data-package:resume-state', validators.dataPackage.resumeState, async () => dpState.load());
    registerHandler(registerDeps, 'data-package:clear-state', validators.dataPackage.clearState, async () => dpState.clear());
    let dpCancelRequested = false;
    let dpPaused = false;
    const dpGate = createDataPackageJobGate();
    // Clearing staging cancels and awaits any active job first, and holds
    // new jobs out, so a job cannot recreate plaintext package files after
    // clear-local-data has returned.
    registerHandler(registerDeps, 'data-package:clear-staging', validators.dataPackage.clearStaging, async () =>
      dpGate.clear(
        () => { dpCancelRequested = true; dpPaused = false; },
        () => clearDataPackageStaging(fs, dpDir),
      ));
    registerHandler(registerDeps, 'data-package:disk-space', validators.dataPackage.diskSpace, async () => freeSpaceBytes(dpStatFs, dpDir));
    registerHandler(registerDeps, 'data-package:set-power-save', validators.dataPackage.setPowerSave, async (active) => {
      // Idempotent set: renderer re-mounts/reconnects may call true repeatedly;
      // only a real transition touches the blocker so it cannot leak.
      if (active === dpPowerActive) return;
      dpPowerActive = active;
      if (active) dpPower?.acquire(); else dpPower?.release();
    });
    registerHandler(registerDeps, 'data-package:cancel-export', validators.dataPackage.cancelExport, async () => {
      dpCancelRequested = true;
      dpPaused = false;
      // Abort the job itself, not only its next progress boundary: a job
      // parked in a retry sleep or a media/revert loop settles at once.
      dpGate.cancelActive();
    });
    registerHandler(registerDeps, 'data-package:pause-export', validators.dataPackage.pauseExport, async () => { dpPaused = true; });
    registerHandler(registerDeps, 'data-package:resume-export', validators.dataPackage.resumeExport, async () => { dpPaused = false; });
    registerHandler(registerDeps, 'data-package:start-export', validators.dataPackage.startExport, async (request) => dpGate.run(async (signal) => {
      dpCancelRequested = false;
      dpPaused = false;
      const emit = (event: unknown): void => {
        try { uploaderContents?.send(EVENT_CHANNELS.dataPackageEvent, event); } catch { /* renderer lifecycle can race */ }
      };
      const redact = (line: string): string => line
        .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
        .replace(/(x-data-job|x-step-up-token)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
        .replace(/(["]?password[" ]*[:=]\s*)[^&,"\s]+/gi, '$1[redacted]');
      try {
        const result = await startExportFromRenderer({
          state: dpState, files: fs, baseDir: dpDir, now: Date.now,
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          // The app logger accepts only closed LogEvents, not free-form HTTP
          // lines; the runner's log hook is intentionally a no-op here.
          log: () => {}, redact, signal,
          onProgress: async (progress) => {
            // A pause parks the runner at the next stage boundary without
            // dropping the lease or losing the checkpoint.
            while (dpPaused && !dpCancelRequested) {
              emit({ kind: 'progress', progress: { ...progress, paused: true } });
              await new Promise((resolve) => setTimeout(resolve, 250));
            }
            if (dpCancelRequested) throw new Error('cancelled');
            emit({ kind: 'progress', progress: { ...progress, paused: false } });
          },
        }, request);
        emit({ kind: 'done', result });
      } catch (error) {
        emit({ kind: 'error', code: dataPackageErrorCode(error, dpCancelRequested, 'export-failed') });
        throw error;
      }
    }));
    const dpRedact = (line: string): string => line
      .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
      .replace(/(x-data-job|x-step-up-token)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
      .replace(/(["]?password[" ]*[:=]\s*)[^&,"\s]+/gi, '$1[redacted]');
    const emitImport = (event: unknown): void => {
      try { uploaderContents?.send(EVENT_CHANNELS.dataPackageImportEvent, event); } catch { /* renderer lifecycle can race */ }
    };
    const importProgress: import('./data-package/types.ts').ProgressFn = async (progress) => {
      while (dpPaused && !dpCancelRequested) {
        emitImport({ kind: 'progress', progress: { ...progress, paused: true } });
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (dpCancelRequested) throw new Error('cancelled');
      emitImport({ kind: 'progress', progress: { ...progress, paused: false } });
    };
    const importHostBase = (signal: AbortSignal) => ({
      state: dpState, onProgress: importProgress, now: Date.now, signal,
      sleep: (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); }),
      log: () => {}, redact: dpRedact,
      power: dpPower ? { acquire: () => ({ release: () => dpPower!.release() }) } : undefined,
    });
    registerHandler(registerDeps, 'data-package:start-import', validators.dataPackage.startImport, async (request) => dpGate.run(async (signal) => {
      dpCancelRequested = false; dpPaused = false;
      try {
        const result = await startImportFromRenderer(importHostBase(signal), request);
        // jobToken and package bytes never cross IPC; strip to the safe view.
        emitImport({ kind: 'done', result: {
          jobId: result.jobId, packageId: result.packageId, applied: result.applied,
          skipped: result.skipped, rejected: result.rejected, mediaUploaded: result.mediaUploaded,
          archiveOk: result.archiveOk, counts: result.preview.counts, excluded: result.preview.excluded,
        } });
      } catch (error) {
        emitImport({ kind: 'error', code: dataPackageErrorCode(error, dpCancelRequested, 'import-failed') });
        throw error;
      }
    }));
    registerHandler(registerDeps, 'data-package:revert-import', validators.dataPackage.revertImport, async (request) => dpGate.run(async (signal) => {
      dpCancelRequested = false; dpPaused = false;
      try {
        await revertImportFromRenderer(importHostBase(signal), request);
        emitImport({ kind: 'reverted', done: true, processed: 0 });
      } catch (error) {
        emitImport({ kind: 'error', code: dataPackageErrorCode(error, dpCancelRequested, 'revert-failed') });
        throw error;
      }
    }));
    const openDb = async () => {
      dbOpening ??= openDesktopDb({ dbDir: join(paths.userData, 'db'), secrets, fs, open: openNativeSqlite, now: Date.now, log });
      const result = await dbOpening;
      dbHost = result.host;
      return result.outcome;
    };
    const requireDb = (): DbHost => {
      if (dbHost === null) throw new IpcError('unavailable');
      return dbHost;
    };
    registerHandler(registerDeps, 'db:open', validators.db.open, async () => openDb());
    registerHandler(registerDeps, 'db:execute', validators.db.execute, async (sql) => { requireDb().execute(sql); });
    registerHandler(registerDeps, 'db:query', validators.db.query, async (sql, params) => requireDb().query(sql, params ?? []));
    registerHandler(registerDeps, 'db:run', validators.db.run, async (sql, params) => requireDb().run(sql, params ?? []));
    registerHandler(registerDeps, 'db:begin', validators.db.begin, async () => { requireDb().begin(); });
    registerHandler(registerDeps, 'db:commit', validators.db.commit, async () => { requireDb().commit(); });
    registerHandler(registerDeps, 'db:rollback', validators.db.rollback, async () => { requireDb().rollback(); });
    registerHandler(registerDeps, 'db:in-transaction', validators.db.inTransaction, async () => requireDb().inTransaction());
    registerHandler(registerDeps, 'db:close', validators.db.close, async () => { dbHost?.close(); dbHost = null; dbOpening = null; });
    registerHandler(registerDeps, 'db:set-aside-unreadable', validators.db.setAsideUnreadable, async () => {
      const result = await openDb();
      if (result.ok || result.reason !== 'key-unreadable') throw new IpcError('unavailable');
      try {
        await setAsideUnreadableDatabase({ dbDir: join(paths.userData, 'db'), secrets, fs, now: Date.now });
      } catch {
        throw new IpcError('unavailable');
      }
      dbOpening = null; dbHost = null;
    });
    registerHandler(registerDeps, 'db:delete-backups', validators.db.deleteBackups, async () => deleteMigrationBackups(fs, join(paths.userData, 'db')));
    registerHandler(registerDeps, 'shell:open-data-folder', validators.shell.openDataFolder, async () => {
      const result = await shell.openPath(join(paths.userData, 'db'));
      if (result !== '') throw new Error('open-data-folder-failed');
    });
    log('startup');
    windows.ensure();
    app.on('activate', windows.ensure);
  }).catch(() => { log('startup-failed'); app.exit(1); });
  app.on('window-all-closed', () => app.quit());
}
