import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readCachedAddresses } from '../offline/cached-address';
import { loadLockState, touchMaxSeen } from '../offline/lock-state';
import { listOutbox, markOrphaned, outboxCounts, outboxCountsByInspection, unorphan } from '../offline/outbox';
import { HEADS_SQL, WAITING_SQL } from '../offline/replay-queries';
import { addTag, pendingTags, readTags } from '../field/item-tags-store';
import { createDb, type Db, type TransactionalConnection } from './db';
import { createSqlJsDb } from './db-sqljs';
import { isKnownSql } from './sql-catalog';
import { migrate } from './schema';

let db: Db;

beforeEach(async () => {
  db = await createSqlJsDb();
  await db.execute('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, data BLOB)');
});

describe('Db (sql.js test double)', () => {
  it('creates tables and inserts with bound parameters', async () => {
    const res = await db.run('INSERT INTO items (name) VALUES (?)', ['first']);
    expect(res.changes).toBe(1);
    expect(res.lastId).toBe(1);
    const rows = await db.query<{ id: number; name: string }>('SELECT id, name FROM items WHERE name = ?', ['first']);
    expect(rows).toEqual([{ id: 1, name: 'first' }]);
  });

  it('treats parameters as data, not SQL', async () => {
    await db.run('INSERT INTO items (name) VALUES (?)', ["x'); DROP TABLE items; --"]);
    const rows = await db.query<{ name: string }>('SELECT name FROM items');
    expect(rows).toEqual([{ name: "x'); DROP TABLE items; --" }]);
  });

  it('returns an empty array when nothing matches', async () => {
    expect(await db.query('SELECT * FROM items')).toEqual([]);
  });

  it('commits a transaction that resolves', async () => {
    const out = await db.transaction(async (tx) => {
      await tx.run('INSERT INTO items (name) VALUES (?)', ['a']);
      await tx.run('INSERT INTO items (name) VALUES (?)', ['b']);
      return 'done';
    });
    expect(out).toBe('done');
    expect(await db.query('SELECT name FROM items ORDER BY id')).toEqual([{ name: 'a' }, { name: 'b' }]);
  });

  it('leaves no residue after a throw inside a transaction', async () => {
    await db.run('INSERT INTO items (name) VALUES (?)', ['kept']);
    await expect(
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['lost']);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await db.query('SELECT name FROM items')).toEqual([{ name: 'kept' }]);
  });

  it('rolls back when a statement inside the transaction fails', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['lost']);
        await tx.run('INSERT INTO items (name) VALUES (?)', [null]);
      }),
    ).rejects.toThrow();
    expect(await db.query('SELECT name FROM items')).toEqual([]);
  });

  it('stays usable after a rolled-back transaction', async () => {
    await expect(db.transaction(async () => { throw new Error('x'); })).rejects.toThrow('x');
    await db.run('INSERT INTO items (name) VALUES (?)', ['after']);
    expect(await db.query('SELECT name FROM items')).toEqual([{ name: 'after' }]);
  });

  it('round-trips a BLOB byte for byte', async () => {
    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) bytes[i] = i;
    await db.run('INSERT INTO items (name, data) VALUES (?, ?)', ['blob', bytes]);
    const rows = await db.query<{ data: Uint8Array }>('SELECT data FROM items WHERE name = ?', ['blob']);
    const got = rows[0]?.data;
    expect(got).toBeInstanceOf(Uint8Array);
    expect(Array.from(got ?? [])).toEqual(Array.from(bytes));
  });

  it('allows helpers to share the transaction handle', async () => {
    const insert = (d: Db, name: string) => d.run('INSERT INTO items (name) VALUES (?)', [name]);
    await expect(
      db.transaction(async (tx) => {
        await insert(tx, 'one');
        await tx.transaction(async (inner) => {
          await insert(inner, 'two');
        });
        throw new Error('outer fails');
      }),
    ).rejects.toThrow('outer fails');
    expect(await db.query('SELECT * FROM items')).toEqual([]);

    await db.transaction(async (tx) => {
      await insert(tx, 'one');
      await tx.transaction(async (inner) => {
        await insert(inner, 'two');
      });
    });
    expect(await db.query('SELECT name FROM items ORDER BY id')).toEqual([{ name: 'one' }, { name: 'two' }]);
  });

  it('serialises concurrent top-level transactions', async () => {
    await Promise.all([
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['t1']);
        await Promise.resolve();
        await tx.run('INSERT INTO items (name) VALUES (?)', ['t1b']);
      }),
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['t2']);
      }),
    ]);
    expect(await db.query('SELECT name FROM items ORDER BY id')).toEqual([
      { name: 't1' },
      { name: 't1b' },
      { name: 't2' },
    ]);
  });

  describe('outer-db calls during an open transaction', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const names = async () =>
      (await db.query<{ name: string }>('SELECT name FROM items ORDER BY id')).map((r) => r.name);

    it('queues an unrelated caller and runs it after the commit', async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const txn = db.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['in-tx']);
        await gate;
      });
      await Promise.resolve();
      const other = db.run('INSERT INTO items (name) VALUES (?)', ['unrelated']);
      const seen = db.query<{ name: string }>('SELECT name FROM items ORDER BY id');
      release();
      await txn;
      await other;
      expect((await seen).map((r) => r.name)).toEqual(['in-tx', 'unrelated']);
      expect(await names()).toEqual(['in-tx', 'unrelated']);
    });

    it('still runs a queued caller after the transaction rolls back', async () => {
      let fail: () => void = () => undefined;
      const gate = new Promise<void>((_, reject) => {
        fail = () => reject(new Error('boom'));
      });
      const txn = db.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['lost']);
        await gate;
      });
      const caught = expect(txn).rejects.toThrow('boom');
      await Promise.resolve();
      const other = db.run('INSERT INTO items (name) VALUES (?)', ['unrelated']);
      fail();
      await caught;
      await other;
      expect(await names()).toEqual(['unrelated']);
    });

    it('rejects a re-entrant call after the deadlock timeout, and the transaction still commits', async () => {
      vi.useFakeTimers();
      const timed = await createSqlJsDb({ deadlockTimeoutMs: 1000 });
      await timed.execute('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');
      let reentrantError: unknown;
      const txn = timed.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['a']);
        await timed.run('INSERT INTO items (name) VALUES (?)', ['ghost']).catch((e: unknown) => {
          reentrantError = e;
        });
        await tx.run('INSERT INTO items (name) VALUES (?)', ['b']);
        return 'ok';
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await txn).toBe('ok');
      expect(String((reentrantError as Error).message)).toMatch(
        /waited more than 1000 ms behind an open transaction.*use the tx handle/i,
      );
      await vi.advanceTimersByTimeAsync(5000);
      const rows = await timed.query<{ name: string }>('SELECT name FROM items ORDER BY id');
      expect(rows.map((r) => r.name)).toEqual(['a', 'b']);
    });

    it('lets the transaction roll back normally after a re-entrant call timed out', async () => {
      vi.useFakeTimers();
      const timed = await createSqlJsDb({ deadlockTimeoutMs: 1000 });
      await timed.execute('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');
      const txn = timed.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['lost']);
        await timed.run('INSERT INTO items (name) VALUES (?)', ['ghost']);
      });
      const caught = expect(txn).rejects.toThrow(/waited more than 1000 ms/);
      await vi.advanceTimersByTimeAsync(1000);
      await caught;
      await timed.run('INSERT INTO items (name) VALUES (?)', ['after']);
      const rows = await timed.query<{ name: string }>('SELECT name FROM items ORDER BY id');
      expect(rows.map((r) => r.name)).toEqual(['after']);
    });

    it('does not time out queued callers behind a long but legitimate transaction', async () => {
      vi.useFakeTimers();
      const timed = await createSqlJsDb({ deadlockTimeoutMs: 1000 });
      await timed.execute('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');
      const txn = timed.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['slow']);
        await new Promise((resolve) => setTimeout(resolve, 600));
      });
      await Promise.resolve();
      const other = timed.run('INSERT INTO items (name) VALUES (?)', ['waiter']);
      await vi.advanceTimersByTimeAsync(600);
      await txn;
      await other;
      await vi.advanceTimersByTimeAsync(5000);
      const rows = await timed.query<{ name: string }>('SELECT name FROM items ORDER BY id');
      expect(rows.map((r) => r.name)).toEqual(['slow', 'waiter']);
    });

    it('does not time out a caller that waits behind several short transactions in a row', async () => {
      vi.useFakeTimers();
      const timed = await createSqlJsDb({ deadlockTimeoutMs: 500 });
      await timed.execute('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');
      const slow = (name: string) =>
        timed.transaction(async (tx) => {
          await tx.run('INSERT INTO items (name) VALUES (?)', [name]);
          await new Promise((resolve) => setTimeout(resolve, 400));
        });
      const a = slow('a');
      await Promise.resolve();
      const b = slow('b');
      const c = timed.run('INSERT INTO items (name) VALUES (?)', ['c']);
      const settled = Promise.all([a, b, c]);
      await vi.advanceTimersByTimeAsync(2000);
      await settled;
      const rows = await timed.query<{ name: string }>('SELECT name FROM items ORDER BY id');
      expect(rows.map((r) => r.name)).toEqual(['a', 'b', 'c']);
    });

    it('positive control: a queued call behind one over-long transaction rejects and never runs', async () => {
      vi.useFakeTimers();
      const timed = await createSqlJsDb({ deadlockTimeoutMs: 500 });
      await timed.execute('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');
      const txn = timed.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['slow']);
        await new Promise((resolve) => setTimeout(resolve, 900));
      });
      await Promise.resolve();
      const waiter = timed.run('INSERT INTO items (name) VALUES (?)', ['never']);
      const caught = expect(waiter).rejects.toThrow(/waited more than 500 ms behind an open transaction/);
      await vi.advanceTimersByTimeAsync(2000);
      await caught;
      await txn;
      const rows = await timed.query<{ name: string }>('SELECT name FROM items ORDER BY id');
      expect(rows.map((r) => r.name)).toEqual(['slow']);
    });

    describe('leaves no timers behind', () => {
      const setup = async () => {
        vi.useFakeTimers();
        const timed = await createSqlJsDb({ deadlockTimeoutMs: 1000 });
        await timed.execute('CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');
        return timed;
      };

      it('positive control: a waiter queued behind a running transaction arms a timer', async () => {
        const timed = await setup();
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const txn = timed.transaction(() => gate);
        await Promise.resolve();
        const waiter = timed.run('INSERT INTO items (name) VALUES (?)', ['w']);
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(1);
        release();
        await txn;
        await waiter;
      });

      it('after a committed transaction with a queued waiter', async () => {
        const timed = await setup();
        const txn = timed.transaction(async (tx) => {
          await tx.run('INSERT INTO items (name) VALUES (?)', ['a']);
        });
        await Promise.resolve();
        const waiter = timed.run('INSERT INTO items (name) VALUES (?)', ['w']);
        await txn;
        await waiter;
        expect(vi.getTimerCount()).toBe(0);
      });

      it('after a rolled-back transaction with a queued waiter', async () => {
        const timed = await setup();
        const txn = timed.transaction(async (tx) => {
          await tx.run('INSERT INTO items (name) VALUES (?)', ['a']);
          throw new Error('boom');
        });
        const caught = expect(txn).rejects.toThrow('boom');
        await Promise.resolve();
        const waiter = timed.run('INSERT INTO items (name) VALUES (?)', ['w']);
        await caught;
        await waiter;
        expect(vi.getTimerCount()).toBe(0);
      });

      it('after a waiter expired', async () => {
        const timed = await setup();
        const txn = timed.transaction(async () => {
          await new Promise((resolve) => setTimeout(resolve, 3000));
        });
        await Promise.resolve();
        const waiter = timed.run('INSERT INTO items (name) VALUES (?)', ['never']);
        const caught = expect(waiter).rejects.toThrow(/waited more than 1000 ms/);
        await vi.advanceTimersByTimeAsync(5000);
        await caught;
        await txn;
        expect(vi.getTimerCount()).toBe(0);
      });
    });

    it('keeps calls through the tx handle working', async () => {
      const out = await db.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['x']);
        return tx.query<{ name: string }>('SELECT name FROM items');
      });
      expect(out).toEqual([{ name: 'x' }]);
    });
  });

  it('positive control: the tx handle reads inside its own transaction', async () => {
    const out = await db.transaction(async (tx) => {
      await tx.run('INSERT INTO items (name) VALUES (?)', ['in']);
      return tx.query('SELECT name FROM items');
    });
    expect(out).toEqual([{ name: 'in' }]);
  });

  it('refuses SQL outside the named catalog by default, including inside a transaction', async () => {
    const executed: string[] = [];
    const statements = {
      execute: async (sql: string) => { executed.push(sql); },
      query: async <T>(sql: string) => { executed.push(sql); return [] as T[]; },
      run: async (sql: string) => { executed.push(sql); return { changes: 0 }; },
    };
    const connection: TransactionalConnection = {
      statements: () => statements,
      begin: async () => undefined,
      commit: async () => undefined,
      rollback: async () => undefined,
    };
    const guarded = createDb(connection);
    const unregistered = 'SELECT * FROM items WHERE name = \' Injection\'';
    await expect(guarded.query(unregistered)).rejects.toThrow(/Unregistered SQL/i);
    await expect(guarded.run(unregistered)).rejects.toThrow(/Unregistered SQL/i);
    await expect(guarded.execute(unregistered)).rejects.toThrow(/Unregistered SQL/i);
    await expect(guarded.transaction(async (tx) => tx.query(unregistered))).rejects.toThrow(/Unregistered SQL/i);
    expect(executed).toEqual([]);
    // A registered statement passes the same guard.
    await guarded.query('SELECT last_insert_rowid() AS id');
    expect(executed).toEqual(['SELECT last_insert_rowid() AS id']);
  });

  it('accepts registered production statements and reviewed bound-placeholder shapes under the named policy', async () => {
    const inner = await createSqlJsDb();
    const named: Db = createDb({
      statements: () => ({ execute: inner.execute, query: inner.query, run: inner.run }),
      begin: () => inner.execute('BEGIN'),
      commit: () => inner.execute('COMMIT'),
      rollback: () => inner.execute('ROLLBACK'),
    });
    const account = { tenantId: 't', userId: 'u' };
    await migrate(named, 0);
    await addTag(named, 't:u', 'i1', 'item1', { id: 'tag1', name: 'Tag' }, 1);
    expect(Object.keys(await readTags(named, 't:u', 'i1'))).toEqual(['item1']);
    expect((await pendingTags(named, 't:u', 'i1')).length).toBe(1);
    expect((await pendingTags(named, 't:u')).length).toBe(1);
    expect(await listOutbox(named, { account, states: ['pending', 'failed'] })).toEqual([]);
    expect(await outboxCounts(named, { account, inspectionId: 'i1' })).toEqual({ pending: 0, failed: 0, orphaned: 0, needsCheck: 0 });
    expect(await outboxCountsByInspection(named, { account })).toEqual({});
    await markOrphaned(named, 'i1', account);
    await unorphan(named, 'i1');
    expect(await readCachedAddresses(named, 't:u', ['i1', 'i2'])).toEqual(new Map());
    await touchMaxSeen(named, 1234);
    expect((await loadLockState(named)).maxSeenTime).toBe(1234);
    expect(await named.query(WAITING_SQL, ['t', 'u', 0, 9999])).toEqual([{ at: null }]);
    expect(await named.query(HEADS_SQL, ['t', 'u', 0, 9999, 10])).toEqual([]);
    await named.execute('PRAGMA secure_delete = ON');
    await named.execute('VACUUM');
    // The reviewed dynamic patterns accept only bound ? placeholders, never extra predicates.
    expect(isKnownSql("SELECT pending_id, inspection_id, kind, path, content_type, meta, state, attempts, uploaded_key, created_at FROM media WHERE inspection_id = ? AND state IN (?, ?) ORDER BY created_at, pending_id LIMIT ?")).toBe(true);
    expect(isKnownSql("SELECT COUNT(*) AS n FROM outbox WHERE inspection_id = ? AND op IN (?, ?)")).toBe(true);
    expect(isKnownSql("SELECT pending_id, inspection_id, kind, path, content_type, meta, state, attempts, uploaded_key, created_at FROM media WHERE inspection_id = ? OR 1 = 1 ORDER BY created_at, pending_id LIMIT ?")).toBe(false);
  });

  it('commits nothing when a nested transaction failed and the outer swallowed it', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO items (name) VALUES (?)', ['outer']);
        await tx
          .transaction(async (inner) => {
            await inner.run('INSERT INTO items (name) VALUES (?)', ['inner']);
            throw new Error('inner failed');
          })
          .catch(() => undefined);
      }),
    ).rejects.toThrow(/nested transaction failed/i);
    expect(await db.query('SELECT * FROM items')).toEqual([]);
  });
});
