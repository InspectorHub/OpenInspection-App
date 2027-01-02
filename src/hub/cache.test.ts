import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../platform/db';
import { createSqlJsDb } from '../platform/db-sqljs';
import { createMemoryKeyValue } from '../platform/kv';
import { migrate } from '../platform/schema';
import type { HubDetail, ScheduleEntry } from './api';
import {
  createHubReadCache,
  createMemoryHubReadCache,
  detailCacheKey,
  isHubDetail,
  isScheduleEntries,
  purgeLegacyHubCache,
  readCache,
  scheduleCacheKey,
  writeCache,
} from './cache';

const ORIGIN = 'https://example.test';
const ENTRY: ScheduleEntry = {
  id: 'a',
  address: '1 Main St',
  clientName: 'Jane Doe',
  status: 'scheduled',
  date: '2026-12-17',
  publishedVersionNumber: null,
  startMs: null,
  rawDate: '2026-12-17',
  inspectorId: null,
  inspectorName: null,
};
const DETAIL: HubDetail = {
  id: 'insp-1',
  address: '1 Main St',
  clientName: 'Jane Doe',
  clientEmail: 'jane@example.test',
  clientPhone: '555-0100',
  status: 'scheduled',
  reportStatus: 'draft',
  date: null,
  inspectorName: null,
  inspectorId: null,
  invoice: {
    id: 'inv-1',
    status: 'sent',
    amountCents: 1000,
    amountPaidCents: null,
    currency: 'USD',
    payUrl: 'https://pay.example.test/tokenised-secret',
    payUrlUnavailable: null,
  },
  services: [],
  paymentStatus: 'unpaid',
  paymentRequired: true,
  agreementRequired: false,
  agreementSigned: null,
  publishReady: false,
  publishBlockingCount: 0,
  reports: [],
};

/** Scope resolved at call time, as a load that starts and finishes under one account sees it. */
const writeNow = async (
  cache: ReturnType<typeof createHubReadCache>,
  key: string,
  value: unknown,
  now: number,
  origin: string = ORIGIN,
): Promise<void> => writeCache(cache, key, value, now, await cache.scope(origin));
const readNow = async <T>(
  cache: ReturnType<typeof createHubReadCache>,
  key: string,
  validate: (value: unknown) => value is T,
  origin: string = ORIGIN,
) => readCache(cache, key, validate, await cache.scope(origin));

let db: Db;

async function signInAs(userId: string, tenantId = 'tenant-1'): Promise<void> {
  await db.run("INSERT OR REPLACE INTO device_state (key, value) VALUES ('user_id', ?)", [userId]);
  await db.run("INSERT OR REPLACE INTO device_state (key, value) VALUES ('tenant_id', ?)", [tenantId]);
  await db.run("INSERT OR REPLACE INTO device_state (key, value) VALUES ('role', 'owner')");
}

beforeEach(async () => {
  db = await createSqlJsDb();
  await migrate(db, 0);
});

describe('hub read cache (encrypted database, account-keyed)', () => {
  it('round-trips a saved answer with its save time for the signed-in account', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    await writeNow(cache, key, [ENTRY], 1000);
    await expect(readNow(cache, key, isScheduleEntries)).resolves.toEqual({ savedAt: 1000, value: [ENTRY] });
  });

  it('a second account on the same device cannot read the first account copy', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    const key = detailCacheKey(ORIGIN, 'insp-1');
    await writeNow(cache, key, DETAIL, 1000);
    await signInAs('bob');
    await expect(readNow(cache, key, isHubDetail)).resolves.toBeNull();
    await signInAs('alice', 'tenant-2');
    await expect(readNow(cache, key, isHubDetail)).resolves.toBeNull();
  });

  it('a write finishing after an account switch files under the scope captured at load start', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    const aliceScope = await cache.scope(ORIGIN);
    // The account switches while alice's load is still in flight; her
    // answer then lands and is cached.
    await signInAs('bob');
    await writeCache(cache, key, [ENTRY], 1000, aliceScope);
    // Bob cannot read it (control: alice still can, under her own scope).
    await expect(readNow(cache, key, isScheduleEntries)).resolves.toBeNull();
    await expect(readCache(cache, key, isScheduleEntries, aliceScope)).resolves.toEqual({ savedAt: 1000, value: [ENTRY] });
  });

  it('a write whose load was superseded while it waited is dropped, not landed', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    const scope = await cache.scope(ORIGIN);
    let current = true;
    const write = writeCache(cache, key, [ENTRY], 1000, scope, () => current);
    // A newer load (or unmount) supersedes this one before the queued
    // write runs; the guard is asked again at run time.
    current = false;
    await write;
    await expect(readCache(cache, key, isScheduleEntries, scope)).resolves.toBeNull();
    // Control: the same write with the load still current lands.
    await writeCache(cache, key, [ENTRY], 1000, scope, () => true);
    await expect(readCache(cache, key, isScheduleEntries, scope)).resolves.not.toBeNull();
  });

  it('writes land in call order, so a slow older write cannot overwrite a newer copy', async () => {
    await signInAs('alice');
    // Hold the first cache insert open; without the write queue the newer
    // write would finish first and the older one would land over it.
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let held = false;
    const slowDb: Db = {
      ...db,
      run: async (sql, params) => {
        if (!held && typeof params?.[0] === 'string' && params[0].startsWith('hub_cache:')) {
          held = true;
          await gate;
        }
        return db.run(sql, params);
      },
    };
    const cache = createHubReadCache(slowDb);
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    const scope = await cache.scope(ORIGIN);
    const older = writeCache(cache, key, [{ ...ENTRY, address: '1 Main St' }], 1000, scope);
    const newer = writeCache(cache, key, [{ ...ENTRY, address: '2 Oak Ave' }], 2000, scope);
    releaseFirst();
    await Promise.all([older, newer]);
    const read = await readCache(cache, key, isScheduleEntries, scope);
    expect(read?.savedAt).toBe(2000);
    expect(read?.value[0]?.address).toBe('2 Oak Ave');
  });

  it('never stores the tokenised pay link', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    await writeNow(cache, detailCacheKey(ORIGIN, 'insp-1'), DETAIL, 1000);
    const rows = await db.query<{ key: string; value: string }>('SELECT key, value FROM device_state');
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain('tokenised-secret');
    const read = await readNow(cache, detailCacheKey(ORIGIN, 'insp-1'), isHubDetail);
    expect(read?.value.invoice?.payUrl).toBeNull();
    expect(read?.value.clientEmail).toBe('jane@example.test');
  });

  it('answers null when nobody is signed in, and keeps nothing', async () => {
    const cache = createHubReadCache(db);
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    await writeNow(cache, key, [ENTRY], 1000);
    await expect(readNow(cache, key, isScheduleEntries)).resolves.toBeNull();
    expect(await db.query("SELECT key FROM device_state WHERE substr(key, 1, 10) = 'hub_cache:'")).toEqual([]);
  });

  it('answers null for a missing or damaged entry', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    await db.run('INSERT INTO device_state (key, value) VALUES (?, ?)', [
      `hub_cache:tenant-1:alice:${scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26')}`,
      'not json',
    ]);
    await expect(
      readNow(cache, scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26'), isScheduleEntries),
    ).resolves.toBeNull();
    await expect(readNow(cache, 'missing', isScheduleEntries)).resolves.toBeNull();
    // A value of the wrong shape is refused, never cast into the screen.
    await writeNow(cache, scheduleCacheKey(ORIGIN, '2026-12-27', '2027-01-02'), [{ id: 42 }], 1000);
    await expect(
      readNow(cache, scheduleCacheKey(ORIGIN, '2026-12-27', '2027-01-02'), isScheduleEntries),
    ).resolves.toBeNull();
  });

  it('clearForOrigin removes only that server answers (sign-out)', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    await writeNow(cache, scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26'), [ENTRY], 1000);
    await writeNow(cache, scheduleCacheKey('https://other.test', '2026-12-20', '2026-12-26'), [ENTRY], 1000, 'https://other.test');
    await cache.clearForOrigin(ORIGIN);
    await expect(
      readNow(cache, scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26'), isScheduleEntries),
    ).resolves.toBeNull();
    await expect(
      readNow(cache, scheduleCacheKey('https://other.test', '2026-12-20', '2026-12-26'), isScheduleEntries, 'https://other.test'),
    ).resolves.not.toBeNull();
  });

  it('clearForOrigin removes only the signed-in account rows; another account on the same server keeps its copy', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    await writeNow(cache, key, [ENTRY], 1000);
    await signInAs('bob');
    await writeNow(cache, key, [ENTRY], 2000);
    // A row whose account name itself contains this origin's key segment:
    // a substring match would delete it, the account-prefix filter must not.
    const encoded = encodeURIComponent(ORIGIN).replaceAll('.', '%2E');
    const spoofKey = `hub_cache:hub.schedule.${encoded}.tenant:bob:${scheduleCacheKey('https://other.test', '2026-12-20', '2026-12-26')}`;
    await db.run('INSERT INTO device_state (key, value) VALUES (?, ?)', [
      spoofKey,
      JSON.stringify({ savedAt: 3000, value: [ENTRY] }),
    ]);
    await signInAs('alice');
    await cache.clearForOrigin(ORIGIN);
    await expect(readNow(cache, key, isScheduleEntries)).resolves.toBeNull();
    await signInAs('bob');
    await expect(readNow(cache, key, isScheduleEntries)).resolves.toEqual({ savedAt: 2000, value: [ENTRY] });
    const spoof = await db.query<{ key: string }>('SELECT key FROM device_state WHERE key = ?', [spoofKey]);
    expect(spoof).toHaveLength(1);
  });

  it('a failed identity read rejects the clear instead of widening it to every account', async () => {
    await signInAs('alice');
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    const seed = createHubReadCache(db);
    await writeNow(seed, key, [ENTRY], 1000);
    await signInAs('bob');
    await writeNow(seed, key, [ENTRY], 2000);
    const failingDb: Db = {
      ...db,
      query: async <T,>(sql: string, params?: unknown[]): Promise<T[]> => {
        if (sql.includes("'user_id'")) throw new Error('identity unreadable');
        return db.query<T>(sql, params);
      },
    };
    await expect(createHubReadCache(failingDb).clearForOrigin(ORIGIN)).rejects.toThrow('identity unreadable');
    // Neither account's row was deleted by the failed clear.
    await expect(readNow(seed, key, isScheduleEntries)).resolves.toEqual({ savedAt: 2000, value: [ENTRY] });
    await signInAs('alice');
    await expect(readNow(seed, key, isScheduleEntries)).resolves.toEqual({ savedAt: 1000, value: [ENTRY] });
  });

  it('a load captured before sign-out cannot recreate the cleared row when it lands', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    const otherKey = scheduleCacheKey('https://other.test', '2026-12-20', '2026-12-26');
    // Both loads capture their scope, then sign-out clears this origin
    // while they are still in flight.
    const scope = await cache.scope(ORIGIN);
    const otherScope = await cache.scope('https://other.test');
    await writeCache(cache, key, [ENTRY], 1000, scope);
    await cache.clearForOrigin(ORIGIN);
    // The in-flight answer lands after the clear: it must not write the
    // signed-out account's copy back.
    await writeCache(cache, key, [ENTRY], 2000, scope);
    expect(await db.query("SELECT key FROM device_state WHERE substr(key, 1, 10) = 'hub_cache:'")).toEqual([]);
    // Control: the other server's captured scope is untouched by the clear.
    await writeCache(cache, otherKey, [ENTRY], 2000, otherScope);
    await expect(readCache(cache, otherKey, isScheduleEntries, otherScope)).resolves.toEqual({ savedAt: 2000, value: [ENTRY] });
    // And a load started after the clear (the next sign-in) writes normally.
    const freshScope = await cache.scope(ORIGIN);
    await writeCache(cache, key, [ENTRY], 3000, freshScope);
    await expect(readCache(cache, key, isScheduleEntries, freshScope)).resolves.toEqual({ savedAt: 3000, value: [ENTRY] });
  });

  it('clearForOrigin does not delete a longer origin that shares a prefix', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    await writeNow(cache, scheduleCacheKey('https://a.co', '2026-12-20', '2026-12-26'), [ENTRY], 1000, 'https://a.co');
    await writeNow(cache, scheduleCacheKey('https://a.co.uk', '2026-12-20', '2026-12-26'), [ENTRY], 1000, 'https://a.co.uk');
    await writeNow(cache, detailCacheKey('https://a.co.uk', 'insp-1'), DETAIL, 1000, 'https://a.co.uk');
    // A legacy raw-origin row for the longer origin must survive too.
    await db.run('INSERT INTO device_state (key, value) VALUES (?, ?)', [
      'hub_cache:tenant-1:alice:hub.schedule.https://a.co.uk.2026-12-20.2026-12-26',
      JSON.stringify({ savedAt: 1000, value: [ENTRY] }),
    ]);
    await cache.clearForOrigin('https://a.co');
    await expect(readNow(cache, scheduleCacheKey('https://a.co', '2026-12-20', '2026-12-26'), isScheduleEntries, 'https://a.co')).resolves.toBeNull();
    await expect(readNow(cache, scheduleCacheKey('https://a.co.uk', '2026-12-20', '2026-12-26'), isScheduleEntries, 'https://a.co.uk')).resolves.not.toBeNull();
    await expect(readNow(cache, detailCacheKey('https://a.co.uk', 'insp-1'), isHubDetail, 'https://a.co.uk')).resolves.not.toBeNull();
    const legacy = await db.query("SELECT key FROM device_state WHERE key LIKE '%hub.schedule.https://a.co.uk%'");
    expect(legacy).toHaveLength(1);
  });

  it('clearForOrigins scans the saved answers once for the whole set', async () => {
    await signInAs('alice');
    let scans = 0;
    const countingDb: Db = {
      ...db,
      query: <T,>(sql: string, params?: unknown[]) => {
        if (sql.startsWith('SELECT key FROM device_state')) scans += 1;
        return db.query<T>(sql, params);
      },
    };
    const cache = createHubReadCache(countingDb);
    const origins = ['https://a.test', 'https://b.test', 'https://c.test'];
    const scopes = [];
    for (const origin of origins) {
      scopes.push(await cache.scope(origin));
      await writeNow(cache, scheduleCacheKey(origin, '2026-12-20', '2026-12-26'), [ENTRY], 1000, origin);
    }
    await writeNow(cache, scheduleCacheKey('https://keep.test', '2026-12-20', '2026-12-26'), [ENTRY], 1000, 'https://keep.test');
    scans = 0;
    await cache.clearForOrigins(origins);
    // One listing for all three origins, not one per remembered server.
    expect(scans).toBe(1);
    for (const [index, origin] of origins.entries()) {
      await expect(
        readNow(cache, scheduleCacheKey(origin, '2026-12-20', '2026-12-26'), isScheduleEntries, origin),
      ).resolves.toBeNull();
      // Each captured scope is retired, so a late write cannot recreate its row.
      await writeCache(cache, scheduleCacheKey(origin, '2026-12-20', '2026-12-26'), [ENTRY], 2000, scopes[index] ?? null);
    }
    expect(await db.query("SELECT key FROM device_state WHERE substr(key, 1, 10) = 'hub_cache:'")).toHaveLength(1);
    await expect(
      readNow(cache, scheduleCacheKey('https://keep.test', '2026-12-20', '2026-12-26'), isScheduleEntries, 'https://keep.test'),
    ).resolves.not.toBeNull();
  });

  it('a failed deletion does not stop the clear attempting the later rows, and the failure surfaces', async () => {
    await signInAs('alice');
    const stuckKey = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    const failingDb: Db = {
      ...db,
      run: async (sql, params) => {
        if (sql.startsWith('DELETE FROM device_state') && typeof params?.[0] === 'string' && params[0].endsWith(stuckKey)) {
          throw new Error('row locked');
        }
        return db.run(sql, params);
      },
    };
    const cache = createHubReadCache(failingDb);
    await writeNow(cache, stuckKey, [ENTRY], 1000);
    await writeNow(cache, scheduleCacheKey(ORIGIN, '2026-12-27', '2027-01-02'), [ENTRY], 1000);
    await writeNow(cache, detailCacheKey(ORIGIN, 'insp-1'), DETAIL, 1000);
    await writeNow(cache, scheduleCacheKey('https://keep.test', '2026-12-20', '2026-12-26'), [ENTRY], 1000, 'https://keep.test');
    // The clear rejects with the deletion failure — after attempting
    // every matching row, not at the first failure.
    await expect(cache.clearForOrigins([ORIGIN])).rejects.toThrow('row locked');
    const remaining = await db.query<{ key: string }>(
      "SELECT key FROM device_state WHERE substr(key, 1, 10) = 'hub_cache:'",
    );
    // Only the row whose deletion failed and the other server's row stay.
    expect(remaining).toHaveLength(2);
    expect(remaining.some(({ key }) => key.endsWith(stuckKey))).toBe(true);
    expect(remaining.some(({ key }) => key.includes(encodeURIComponent('https://keep.test').replaceAll('.', '%2E')))).toBe(true);
  });

  it('a read started before sign-out does not return the cleared answer', async () => {
    await signInAs('alice');
    // Hold the fetched row back: the clear lands after the row was read
    // from the database but before the read answers.
    let releaseRead!: () => void;
    const gate = new Promise<void>((resolve) => { releaseRead = resolve; });
    let held = false;
    const slowDb: Db = {
      ...db,
      query: async <T,>(sql: string, params?: unknown[]): Promise<T[]> => {
        const rows = await db.query<T>(sql, params);
        if (!held && sql.startsWith('SELECT value FROM device_state')) {
          held = true;
          await gate;
        }
        return rows;
      },
    };
    const cache = createHubReadCache(slowDb);
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    const scope = await cache.scope(ORIGIN);
    await writeCache(cache, key, [ENTRY], 1000, scope);
    const reading = readCache(cache, key, isScheduleEntries, scope);
    await cache.clearForOrigin(ORIGIN);
    releaseRead();
    await expect(reading).resolves.toBeNull();
    // A read under the retired scope started after the clear is null too,
    // even once the next sign-in has saved a fresh copy.
    const freshScope = await cache.scope(ORIGIN);
    await writeCache(cache, key, [ENTRY], 2000, freshScope);
    await expect(readCache(cache, key, isScheduleEntries, scope)).resolves.toBeNull();
    await expect(readCache(cache, key, isScheduleEntries, freshScope)).resolves.toEqual({ savedAt: 2000, value: [ENTRY] });
  });

  it('validators refuse entries and details missing any rendered field', () => {
    expect(isScheduleEntries([ENTRY])).toBe(true);
    for (const field of ['publishedVersionNumber', 'startMs', 'rawDate', 'inspectorId', 'inspectorName'] as const) {
      const damaged: Record<string, unknown> = { ...ENTRY };
      delete damaged[field];
      expect(isScheduleEntries([damaged]), field).toBe(false);
    }
    expect(isScheduleEntries([{ ...ENTRY, rawDate: null }])).toBe(false);
    expect(isHubDetail(DETAIL)).toBe(true);
    for (const field of ['reportStatus', 'date', 'inspectorName', 'paymentStatus', 'paymentRequired', 'agreementSigned', 'publishBlockingCount'] as const) {
      const damaged: Record<string, unknown> = { ...DETAIL };
      delete damaged[field];
      expect(isHubDetail(damaged), field).toBe(false);
    }
    expect(isHubDetail({ ...DETAIL, services: [{ id: 's1' }] })).toBe(false);
    expect(isHubDetail({ ...DETAIL, reports: [{ id: 'r1', title: 'T', status: 'published' }] })).toBe(false);
    expect(isHubDetail({ ...DETAIL, invoice: { id: 'inv-1' } })).toBe(false);
    expect(isHubDetail({ ...DETAIL, invoice: { ...DETAIL.invoice, amountCents: '1000' } })).toBe(false);
  });

  it('purgeLegacyHubCache removes older-build entries from the non-secret store only', async () => {
    const kv = createMemoryKeyValue({
      [scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26')]: '{}',
      [detailCacheKey(ORIGIN, 'insp-1')]: '{}',
      'oi.theme': 'dark',
    });
    await purgeLegacyHubCache(kv);
    expect(kv.entries()).toEqual({ 'oi.theme': 'dark' });
  });

  it('the memory cache strips the pay link too', async () => {
    const cache = createMemoryHubReadCache();
    await writeNow(cache, detailCacheKey(ORIGIN, 'insp-1'), DETAIL, 1000);
    expect(JSON.stringify(cache.entries())).not.toContain('tokenised-secret');
  });

  it('the memory cache retires captured scopes on clear too', async () => {
    const cache = createMemoryHubReadCache();
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    const scope = await cache.scope(ORIGIN);
    await cache.clearForOrigin(ORIGIN);
    await writeCache(cache, key, [ENTRY], 1000, scope);
    expect(cache.entries()).toEqual({});
  });

  it('the memory cache does not answer a read retired by a clear, and clears in bulk', async () => {
    const cache = createMemoryHubReadCache();
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    const otherKey = scheduleCacheKey('https://other.test', '2026-12-20', '2026-12-26');
    const scope = await cache.scope(ORIGIN);
    const otherScope = await cache.scope('https://other.test');
    await writeCache(cache, key, [ENTRY], 1000, scope);
    await writeCache(cache, otherKey, [ENTRY], 1000, otherScope);
    const reading = readCache(cache, key, isScheduleEntries, scope);
    await cache.clearForOrigins([ORIGIN, 'https://other.test']);
    await expect(reading).resolves.toBeNull();
    expect(cache.entries()).toEqual({});
  });
});
