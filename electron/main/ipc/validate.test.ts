import { describe, expect, it } from 'vitest';
import { CHANNELS } from '../../shared/ipc-contract.ts';
import { createValidators, InvalidArgumentError, validators } from './validate.ts';

type Validator = (raw: unknown[]) => unknown[];

const bytes = (length: number): Uint8Array => new Uint8Array(length);
const uploadOptions = {
  filePath: 'file:///C:/media/a.jpg',
  serverUrl: 'https://engine.example/upload',
  method: 'POST',
  uploadType: 'multipart',
  fileField: 'file',
  mimeType: 'image/jpeg',
  maxRetries: 3,
  headers: { 'x-client-platform': 'windows', 'x-client-version': '1.0.0' },
  notificationTitle: 'Uploading',
};

/** The validator for each channel, the arguments it must accept, and arguments it must refuse. */
const TABLE: [channel: string, validate: Validator, valid: unknown[][], invalid: unknown[][]][] = [
  ['db:open', validators.db.open, [[]], [['x']]],
  ['db:execute', validators.db.execute, [['PRAGMA foreign_keys = ON']], [[], [1], ['a', 'b'], ['x'.repeat(200_000)]]],
  ['db:query', validators.db.query, [['SELECT 1'], ['SELECT ?', [1, 'a', null, bytes(2)]]], [[], ['SELECT ?', 'text'], ['SELECT ?', [{}]], ['SELECT ?', [true]], ['SELECT ?', [Number.NaN]], ['SELECT ?', ['a'], 'extra']]],
  ['db:run', validators.db.run, [['DELETE FROM t'], ['INSERT INTO t VALUES (?)', [bytes(4)]]], [[], ['SELECT ?', ['a'], 1], [['SELECT 1']]]],
  ['db:begin', validators.db.begin, [[]], [[1]]],
  ['db:commit', validators.db.commit, [[]], [[1]]],
  ['db:rollback', validators.db.rollback, [[]], [[1]]],
  ['db:in-transaction', validators.db.inTransaction, [[]], [[1]]],
  ['db:close', validators.db.close, [[]], [[1]]],
  ['db:set-aside-unreadable', validators.db.setAsideUnreadable, [[]], [[1]]],
  ['db:delete-backups', validators.db.deleteBackups, [[]], [[1]]],
  ['secrets:get', validators.secrets.get, [['oi.auth.refresh-token:https://engine.test']], [[], [1], ['a', 'b'], ['k'.repeat(257)], ['has space'], ['refresh'], ['oi.device-id']]],
  ['secrets:set', validators.secrets.set, [['oi.push-token', 'token']], [['oi.push-token'], ['oi.push-token', 1], ['oi.push-token', 'v'.repeat(70_000)], ['oi.push-token', 'é'.repeat(32_769)]]],
  ['secrets:remove', validators.secrets.remove, [['oi.push-token']], [[], [null], ['refresh']]],
  ['kv:get', validators.kv.get, [['theme']], [[], [bytes(1)], ['has space']]],
  ['kv:set', validators.kv.set, [['theme', 'dark']], [['theme'], [1, 'dark'], ['theme', 'v'.repeat(70_000)]]],
  ['kv:remove', validators.kv.remove, [['theme']], [[], ['has space']]],
  ['kv:keys', validators.kv.keys, [[]], [[1]]],
  ['files:write', validators.files.write, [['a/b.jpg', bytes(3)]], [['a/b.jpg'], ['a/b.jpg', 'text'], ['a/b.jpg', [1, 2]], [1, bytes(1)], ['a'.repeat(2000), bytes(1)]]],
  ['files:size', validators.files.size, [['a']], [[], [1]]],
  ['files:read', validators.files.read, [['a']], [[], [1]]],
  ['files:remove', validators.files.remove, [['a']], [[], [1]]],
  ['files:display-url', validators.files.displayUrl, [['a']], [[], [1]]],
  ['files:file-uri', validators.files.fileUri, [['a']], [[], [1]]],
  ['files:exists', validators.files.exists, [['a']], [[], [1]]],
  ['files:list', validators.files.list, [['a']], [[], [1]]],
  ['files:remove-cache', validators.files.removeCache, [['a']], [[], [1]]],
  ['files:list-cache', validators.files.listCache, [[]], [['a']]],
  ['files:stream-open', validators.files.streamOpen, [['media', 'a.jpg'], ['cache', 'b.zip']], [['media'], ['elsewhere', 'a.jpg'], [1, 'a.jpg']]],
  ['files:stream-append', validators.files.streamAppend, [['h1', bytes(3)]], [['h1'], ['h1', 'text'], [1, bytes(1)]]],
  ['files:stream-finish', validators.files.streamFinish, [['h1', 'commit'], ['h1', 'abort']], [['h1'], ['h1', 'keep'], [1, 'commit']]],
  ['uploader:start', validators.uploader.start, [[uploadOptions]], [[], ['text'], [{ ...uploadOptions, method: 'PUT' }], [{ ...uploadOptions, maxRetries: -1 }], [{ ...uploadOptions, maxRetries: 6 }], [{ ...uploadOptions, headers: { authorization: 'secret' } }], [{ ...uploadOptions, headers: { ...uploadOptions.headers, 'X-Client-Platform': 'windows' } }], [{ ...uploadOptions, extra: true }], [{ ...uploadOptions, fileField: undefined }], [{ ...uploadOptions, mimeType: 'application/octet-stream' }], [{ ...uploadOptions, notificationTitle: 'x'.repeat(81) }]]],
  ['uploader:remove', validators.uploader.remove, [['id-1']], [[], [1]]],
  ['shell:open-external', validators.shell.openExternal, [['https://example.com/a']], [[], [1], ['u'.repeat(3000)]]],
  ['shell:open-logs', validators.shell.openLogs, [[]], [[1]]],
  ['shell:open-data-folder', validators.shell.openDataFolder, [[]], [[1]]],
  ['dialogs:save-export', validators.dialogs.saveExport, [['file:///C:/c/x.zip', 'export.zip']], [['file:///C:/c/x.zip'], [1, 'x'], ['file:///a', 'n'.repeat(400)]]],
  ['dialogs:pick-package', validators.dialogs.pickPackage, [[]], [[1]]],
  ['gallery:save', validators.gallery.save, [['InspectorHub-20261102-101500-ab12cd34.jpg', new Uint8Array([1, 2, 3])]], [[], ['InspectorHub-20261102-101500-ab12cd34.jpg'], ['../evil.jpg', new Uint8Array([1])], ['InspectorHub-20261102-101500-ab12cd34.jpg', 'text'], ['InspectorHub-20261102-101500-ab12cd34.jpg', new Uint8Array([1]), 'extra'], ['InspectorHub-20261102-101500-ab12cd34.exe', new Uint8Array([1])], [1, new Uint8Array([1])]]],
  ['updater:state', validators.updater.state, [[]], [[1]]],
  ['updater:check', validators.updater.check, [[]], [[1]]],
  ['updater:download', validators.updater.download, [[]], [[1]]],
  ['updater:install-and-restart', validators.updater.installAndRestart, [[]], [[1]]],
  ['media:decode-heic', validators.media.decodeHeic, [[{ bytes: new ArrayBuffer(8), maxLongEdge: 2560 }]], [[], [{ bytes: new ArrayBuffer(8), maxLongEdge: 2560 }, 1]]],
  ['data-package:resume-state', validators.dataPackage.resumeState, [[]], [[1]]],
  ['data-package:clear-state', validators.dataPackage.clearState, [[]], [[1]]],
  ['data-package:clear-staging', validators.dataPackage.clearStaging, [[]], [[1]]],
  ['data-package:disk-space', validators.dataPackage.diskSpace, [[]], [[1]]],
  ['data-package:set-power-save', validators.dataPackage.setPowerSave, [[true], [false]], [[], ['true'], [1], [true, false]]],
  ['data-package:start-export', validators.dataPackage.startExport, [[{
    serverUrl: 'https://engine.test', bearer: 'b', stepUpPassword: 'pw', deviceLabel: 'D', clientKind: 'desktop-windows',
  }]], [[], [{ serverUrl: 'https://engine.test/evil' }]]],
  ['data-package:cancel-export', validators.dataPackage.cancelExport, [[]], [[1]]],
  ['data-package:pause-export', validators.dataPackage.pauseExport, [[]], [[1]]],
  ['data-package:resume-export', validators.dataPackage.resumeExport, [[]], [[1]]],
  ['data-package:start-import', validators.dataPackage.startImport, [[{
    serverUrl: 'https://engine.test', bearer: 'b', stepUpPassword: 'pw', deviceLabel: 'D', clientKind: 'desktop-windows', packagePath: 'C:\\pkg.zip',
  }]], [[], [{ serverUrl: 'https://engine.test/evil' }], [{}]]],
  ['data-package:revert-import', validators.dataPackage.revertImport, [[{
    serverUrl: 'https://engine.test', bearer: 'b', stepUpPassword: 'pw', deviceLabel: 'D', clientKind: 'desktop-windows', packagePath: 'C:\\pkg.zip',
  }]], [[], [{ serverUrl: 'https://engine.test/evil' }]]],
];

const flatten = (tree: object): string[] => Object.values(tree).flatMap((value) => (typeof value === 'string' ? [value] : flatten(value as object)));

describe('channel validators', () => {
  it('has exactly one validator per request channel', () => {
    expect(TABLE.map(([channel]) => channel).sort()).toEqual(flatten(CHANNELS).sort());
  });

  it.each(TABLE)('%s accepts its arguments', (_channel, validate, valid) => {
    for (const raw of valid) expect(() => validate(raw)).not.toThrow();
  });

  it.each(TABLE)('%s refuses missing, extra and mistyped arguments', (_channel, validate, _valid, invalid) => {
    for (const raw of invalid) expect(() => validate(raw)).toThrow(InvalidArgumentError);
  });

  it('returns the arguments it accepted, with an omitted optional left out', () => {
    expect(validators.db.query(['SELECT 1'])).toEqual(['SELECT 1']);
    expect(validators.db.query(['SELECT ?', [1]])).toEqual(['SELECT ?', [1]]);
  });

  describe('uploader destinations and client headers', () => {
    const stream = { ...uploadOptions, serverUrl: 'https://upload.videodelivery.net/abcdefgh12345678', mimeType: 'video/mp4', headers: {} };

    it('accepts a Stream destination with no headers and an engine destination with the Windows header', () => {
      expect(() => validators.uploader.start([stream])).not.toThrow();
      expect(() => validators.uploader.start([uploadOptions])).not.toThrow();
    });

    it('refuses an engine-shaped destination without the Windows header', () => {
      expect(() => validators.uploader.start([{ ...uploadOptions, headers: {} }])).toThrow(InvalidArgumentError);
    });

    it('refuses any client header on a Stream destination, and empty headers on a lookalike host', () => {
      expect(() => validators.uploader.start([{ ...stream, headers: { 'x-client-platform': 'windows' } }])).toThrow(InvalidArgumentError);
      expect(() => validators.uploader.start([{ ...stream, serverUrl: 'https://upload.videodelivery.net.evil.example/abcdefgh12345678' }])).toThrow(InvalidArgumentError);
      expect(() => validators.uploader.start([{ ...stream, serverUrl: 'http://upload.videodelivery.net/abcdefgh12345678' }])).toThrow(InvalidArgumentError);
    });
  });

  describe('secrets reserved for the main process', () => {
    it('refuses renderer access to the database key on every secrets channel', () => {
      expect(() => validators.secrets.get(['db-key'])).toThrow(InvalidArgumentError);
      expect(() => validators.secrets.set(['db-key', 'a'.repeat(64)])).toThrow(InvalidArgumentError);
      expect(() => validators.secrets.remove(['db-key'])).toThrow(InvalidArgumentError);
    });

    it('refuses any secret key outside the renderer allowlist', () => {
      for (const key of ['refresh', 'oi.device-id', 'db-key-2', 'oi.auth.refresh-token:', 'oi.auth.refresh-token:ftp://x.test', 'oi.push-token-2']) {
        expect(() => validators.secrets.get([key])).toThrow(InvalidArgumentError);
        expect(() => validators.secrets.set([key, 'abc'])).toThrow(InvalidArgumentError);
        expect(() => validators.secrets.remove([key])).toThrow(InvalidArgumentError);
      }
    });

    it('still serves an ordinary renderer key on every secrets channel', () => {
      expect(validators.secrets.get(['oi.auth.refresh-token:https://engine.example'])).toEqual(['oi.auth.refresh-token:https://engine.example']);
      expect(validators.secrets.set(['oi.push-token', 'abc'])).toEqual(['oi.push-token', 'abc']);
      expect(validators.secrets.remove(['oi.auth.refresh-token:http://127.0.0.1:8787'])).toEqual(['oi.auth.refresh-token:http://127.0.0.1:8787']);
    });

    it('refuses a plain-http remote refresh-token key, but still lets it be removed', () => {
      const legacy = 'oi.auth.refresh-token:http://engine.example';
      expect(() => validators.secrets.get([legacy])).toThrow(InvalidArgumentError);
      expect(() => validators.secrets.set([legacy, 'abc'])).toThrow(InvalidArgumentError);
      // Stored by an older build: deletable, so it is never orphaned.
      expect(validators.secrets.remove([legacy])).toEqual([legacy]);
      // Loopback http stays readable; a key naming more than an origin does not.
      expect(validators.secrets.get(['oi.auth.refresh-token:http://localhost:8787'])).toEqual([
        'oi.auth.refresh-token:http://localhost:8787',
      ]);
      expect(() => validators.secrets.get(['oi.auth.refresh-token:https://engine.example/path'])).toThrow(InvalidArgumentError);
    });

    it('development mode may still name a LAN plain-http server key', () => {
      const dev = createValidators({ allowInsecureHttp: true });
      const lan = 'oi.auth.refresh-token:http://192.168.1.20:8787';
      expect(dev.secrets.get([lan])).toEqual([lan]);
      expect(dev.secrets.set([lan, 'abc'])).toEqual([lan, 'abc']);
    });
  });

  describe('byte transfer bounds', () => {
    const MIB = 1024 * 1024;

    it.each([
      ['files:write', (view: Uint8Array) => validators.files.write(['a', view])],
      ['files:stream-append', (view: Uint8Array) => validators.files.streamAppend(['h', view])],
      ['db:query', (view: Uint8Array) => validators.db.query(['SELECT ?', [view]])],
      ['db:run', (view: Uint8Array) => validators.db.run(['INSERT', [view]])],
    ] as const)('%s rejects oversized backing independently of visible length', (_channel, validate) => {
      expect(() => validate(new Uint8Array(new ArrayBuffer(64 * MIB), 103, 3))).toThrow(InvalidArgumentError);
      expect(() => validate(new Uint8Array(16 * MIB + 1))).toThrow(InvalidArgumentError);
      expect(() => validate(new Uint8Array(new ArrayBuffer(16 * MIB), 103, 3))).not.toThrow();
      expect(() => validate(new Uint8Array(16 * MIB))).not.toThrow();
    });

    it.each(['query', 'run'] as const)('db.%s enforces the aggregate 16 MiB params budget', (method) => {
      const strings = new Array<string>(7).fill('x'.repeat(MIB));
      expect(() => validators.db[method](['SELECT ?', [...strings, bytes(2 * MIB)]])).not.toThrow();
      expect(() => validators.db[method](['SELECT ?', [...strings, bytes(2 * MIB + 1)]])).toThrow(InvalidArgumentError);
      expect(() => validators.db[method](['SELECT ?', new Array<string>(8).fill('x'.repeat(MIB))])).not.toThrow();
      expect(() => validators.db[method](['SELECT ?', [...new Array<string>(8).fill('x'.repeat(MIB)), 'x']])).toThrow(InvalidArgumentError);
      expect(() => validators.db[method](['SELECT ?', [bytes(8 * MIB), bytes(8 * MIB + 1)]])).toThrow(InvalidArgumentError);
    });

    it('media.decodeHeic independently enforces its ArrayBuffer boundary', () => {
      for (const value of [new ArrayBuffer(0), new ArrayBuffer(50 * MIB + 1), new Uint8Array(8), null]) {
        expect(() => validators.media.decodeHeic([{ bytes: value, maxLongEdge: 2560 }])).toThrow(InvalidArgumentError);
      }
      expect(() => validators.media.decodeHeic([{ bytes: new ArrayBuffer(50 * MIB), maxLongEdge: 2560 }])).not.toThrow();
    });
  });
});

describe('credential-bearing destinations are https or loopback only', () => {
  const exportRequest = { bearer: 'b', stepUpPassword: 'pw', deviceLabel: 'D', clientKind: 'desktop-windows' };
  it('refuses plain http to a remote host for data-package export and import', () => {
    expect(() => validators.dataPackage.startExport([{ ...exportRequest, serverUrl: 'http://engine.test' }])).toThrow(InvalidArgumentError);
    expect(() => validators.dataPackage.startImport([{ ...exportRequest, serverUrl: 'http://engine.test', packagePath: 'C:\\pkg.zip' }])).toThrow(InvalidArgumentError);
  });
  it('accepts https and loopback http (the dev server)', () => {
    expect(() => validators.dataPackage.startExport([{ ...exportRequest, serverUrl: 'https://engine.test' }])).not.toThrow();
    expect(() => validators.dataPackage.startExport([{ ...exportRequest, serverUrl: 'http://127.0.0.1:8787' }])).not.toThrow();
    expect(() => validators.dataPackage.startExport([{ ...exportRequest, serverUrl: 'http://localhost:8787' }])).not.toThrow();
  });
  it('development mode (allowInsecureHttp) accepts a LAN http server, packaged validators do not', () => {
    const dev = createValidators({ allowInsecureHttp: true });
    expect(() => dev.uploader.start([{ ...uploadOptions, serverUrl: 'http://192.168.1.10:8787/upload' }])).not.toThrow();
    expect(() => dev.dataPackage.startExport([{ ...exportRequest, serverUrl: 'http://192.168.1.10:8787' }])).not.toThrow();
    expect(() => validators.uploader.start([{ ...uploadOptions, serverUrl: 'http://192.168.1.10:8787/upload' }])).toThrow(InvalidArgumentError);
    // Dev mode never widens beyond http: other schemes stay refused.
    expect(() => dev.uploader.start([{ ...uploadOptions, serverUrl: 'ftp://192.168.1.10/upload' }])).toThrow(InvalidArgumentError);
  });
  it('refuses a plain-http uploader destination on a remote host', () => {
    expect(() => validators.uploader.start([{ ...uploadOptions, serverUrl: 'http://engine.example/upload' }])).toThrow(InvalidArgumentError);
    expect(() => validators.uploader.start([{ ...uploadOptions, serverUrl: 'http://127.0.0.1:8787/upload' }])).not.toThrow();
  });
});
