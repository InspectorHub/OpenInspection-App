import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import type { ResultsDocHandle } from '@inspectorhub/field-ui';
import { wrapCollab } from './collab-wrapper';
import { createEditorRegistry } from './editor-registry';

type DiscardedNotice = NonNullable<ReturnType<NonNullable<ResultsDocHandle['discarded']>>>;

interface InnerHandle extends ResultsDocHandle {
  swap(next: Y.Doc): void;
  destroyed(): number;
  setDiscarded(notice: DiscardedNotice | undefined): void;
}

const persisted = Promise.resolve();
let syncedNow = true;

function innerHandle(): InnerHandle {
  let doc = new Y.Doc();
  let destroyed = 0;
  let discarded: DiscardedNotice | undefined;
  return {
    get doc() {
      return doc;
    },
    persistenceSynced: persisted,
    synced: () => syncedNow,
    discarded: () => discarded,
    destroy: () => {
      destroyed += 1;
    },
    swap: (next) => {
      doc = next;
    },
    destroyed: () => destroyed,
    setDiscarded: (notice) => {
      discarded = notice;
    },
  };
}

function setup() {
  const registry = createEditorRegistry();
  const handles: InnerHandle[] = [];
  const purged: string[] = [];
  const cleared: string[] = [];
  let failNext = false;
  const inner = {
    connect: () => {
      if (failNext) {
        failNext = false;
        throw new Error('blocked');
      }
      const handle = innerHandle();
      handles.push(handle);
      return handle;
    },
    purge: (id: string) => {
      purged.push(id);
      return Promise.resolve();
    },
    readDiscardedBackup: (id: string) =>
      Promise.resolve(id === 'insp-1' ? { update: new Uint8Array([1, 2]), atMs: 1000 } : null),
    clearDiscardedBackup: (id: string) => {
      cleared.push(id);
      return Promise.resolve();
    },
  };
  return { registry, handles, purged, cleared, wrapped: wrapCollab(inner, registry), failNext: () => (failNext = true) };
}

describe('collab wrapper', () => {
  it('registers the handle the connector returns and exposes its live document', () => {
    const { registry, handles, wrapped } = setup();
    const handle = wrapped.connect('insp-1', {});
    expect(registry.liveDoc('insp-1')).toBe(handles[0]?.doc);
    handles[0]?.swap(new Y.Doc());
    expect(registry.liveDoc('insp-1')).toBe(handles[0]?.doc);
    expect(handle.doc).toBe(handles[0]?.doc);
  });

  it('control: before connect there is no document', () => {
    const { registry } = setup();
    expect(registry.liveDoc('insp-1')).toBeNull();
  });

  it('destroy clears the registration and reaches the real handle once', () => {
    const { registry, handles, wrapped } = setup();
    const handle = wrapped.connect('insp-1', {});
    handle.destroy();
    expect(registry.getHandle('insp-1')).toBeNull();
    expect(handles[0]?.destroyed()).toBe(1);
  });

  it('a late destroy of an old handle does not drop the newer registration', () => {
    const { registry, wrapped } = setup();
    const old = wrapped.connect('insp-1', {});
    const fresh = wrapped.connect('insp-1', {});
    old.destroy();
    expect(registry.getHandle('insp-1')).not.toBeNull();
    expect(registry.liveDoc('insp-1')).toBe(fresh.doc);
  });

  it('a refused connection registers nothing and the error reaches the caller', () => {
    const { registry, wrapped, failNext } = setup();
    failNext();
    expect(() => wrapped.connect('insp-1', {})).toThrow('blocked');
    expect(registry.getHandle('insp-1')).toBeNull();
  });

  it('purge passes straight through', async () => {
    const { purged, wrapped } = setup();
    await wrapped.purge('insp-1');
    expect(purged).toEqual(['insp-1']);
  });

  it('forwards the sync flags of the real handle, live', () => {
    const { wrapped } = setup();
    const handle = wrapped.connect('insp-1', {});
    expect(handle.persistenceSynced).toBe(persisted);
    syncedNow = false;
    expect(handle.synced()).toBe(false);
    syncedNow = true;
    expect(handle.synced()).toBe(true);
  });

  it('forwards the latest discard, live, including on the registry handle', () => {
    const { registry, handles, wrapped } = setup();
    const handle = wrapped.connect('insp-1', {});
    expect(handle.discarded?.()).toBeUndefined();
    const notice: DiscardedNotice = { kind: 'restore', atMs: 1000, itemCount: 2, backedUp: true };
    handles[0]?.setDiscarded(notice);
    expect(handle.discarded?.()).toEqual(notice);
    expect(registry.getHandle('insp-1')?.discarded?.()).toEqual(notice);
  });

  it('forwards the backup slot reader, and omits it when the inner connector has none', async () => {
    const { wrapped } = setup();
    expect(await wrapped.readDiscardedBackup?.('insp-1')).toEqual({ update: new Uint8Array([1, 2]), atMs: 1000 });
    expect(await wrapped.readDiscardedBackup?.('insp-2')).toBeNull();
    const bare = wrapCollab(
      { connect: () => innerHandle(), purge: () => Promise.resolve() },
      createEditorRegistry(),
    );
    expect(bare.readDiscardedBackup).toBeUndefined();
  });

  it('forwards the backup slot clearer, and omits it when the inner connector has none', async () => {
    const { cleared, wrapped } = setup();
    await wrapped.clearDiscardedBackup?.('insp-1');
    expect(cleared).toEqual(['insp-1']);
    const bare = wrapCollab(
      { connect: () => innerHandle(), purge: () => Promise.resolve() },
      createEditorRegistry(),
    );
    expect(bare.clearDiscardedBackup).toBeUndefined();
  });

  it('destroy is idempotent: the real handle is destroyed once', () => {
    const { handles, wrapped } = setup();
    const handle = wrapped.connect('insp-1', {});
    handle.destroy();
    handle.destroy();
    handle.destroy();
    expect(handles[0]?.destroyed()).toBe(1);
  });

  it('control: a second connection after destroy is a new real handle that is destroyed on its own', () => {
    const { handles, wrapped } = setup();
    wrapped.connect('insp-1', {}).destroy();
    wrapped.connect('insp-1', {}).destroy();
    expect(handles.map((h) => h.destroyed())).toEqual([1, 1]);
  });
});
