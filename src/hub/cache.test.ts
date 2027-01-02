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
    await writeCache(cache, key, [ENTRY], 1000);
    await expect(readCache(cache, key, isScheduleEntries)).resolves.toEqual({ savedAt: 1000, value: [ENTRY] });
  });

  it('a second account on the same device cannot read the first account copy', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    const key = detailCacheKey(ORIGIN, 'insp-1');
    await writeCache(cache, key, DETAIL, 1000);
    await signInAs('bob');
    await expect(readCache(cache, key, isHubDetail)).resolves.toBeNull();
    await signInAs('alice', 'tenant-2');
    await expect(readCache(cache, key, isHubDetail)).resolves.toBeNull();
  });

  it('never stores the tokenised pay link', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    await writeCache(cache, detailCacheKey(ORIGIN, 'insp-1'), DETAIL, 1000);
    const rows = await db.query<{ key: string; value: string }>('SELECT key, value FROM device_state');
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain('tokenised-secret');
    const read = await readCache(cache, detailCacheKey(ORIGIN, 'insp-1'), isHubDetail);
    expect(read?.value.invoice?.payUrl).toBeNull();
    expect(read?.value.clientEmail).toBe('jane@example.test');
  });

  it('answers null when nobody is signed in, and keeps nothing', async () => {
    const cache = createHubReadCache(db);
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    await writeCache(cache, key, [ENTRY], 1000);
    await expect(readCache(cache, key, isScheduleEntries)).resolves.toBeNull();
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
      readCache(cache, scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26'), isScheduleEntries),
    ).resolves.toBeNull();
    await expect(readCache(cache, 'missing', isScheduleEntries)).resolves.toBeNull();
    // A value of the wrong shape is refused, never cast into the screen.
    await writeCache(cache, scheduleCacheKey(ORIGIN, '2026-12-27', '2027-01-02'), [{ id: 42 }], 1000);
    await expect(
      readCache(cache, scheduleCacheKey(ORIGIN, '2026-12-27', '2027-01-02'), isScheduleEntries),
    ).resolves.toBeNull();
  });

  it('clearForOrigin removes only that server answers (sign-out)', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    await writeCache(cache, scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26'), [ENTRY], 1000);
    await writeCache(cache, scheduleCacheKey('https://other.test', '2026-12-20', '2026-12-26'), [ENTRY], 1000);
    await cache.clearForOrigin(ORIGIN);
    await expect(
      readCache(cache, scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26'), isScheduleEntries),
    ).resolves.toBeNull();
    await expect(
      readCache(cache, scheduleCacheKey('https://other.test', '2026-12-20', '2026-12-26'), isScheduleEntries),
    ).resolves.not.toBeNull();
  });

  it('clearForOrigin does not delete a longer origin that shares a prefix', async () => {
    await signInAs('alice');
    const cache = createHubReadCache(db);
    await writeCache(cache, scheduleCacheKey('https://a.co', '2026-12-20', '2026-12-26'), [ENTRY], 1000);
    await writeCache(cache, scheduleCacheKey('https://a.co.uk', '2026-12-20', '2026-12-26'), [ENTRY], 1000);
    await writeCache(cache, detailCacheKey('https://a.co.uk', 'insp-1'), DETAIL, 1000);
    // A legacy raw-origin row for the longer origin must survive too.
    await db.run('INSERT INTO device_state (key, value) VALUES (?, ?)', [
      'hub_cache:tenant-1:alice:hub.schedule.https://a.co.uk.2026-12-20.2026-12-26',
      JSON.stringify({ savedAt: 1000, value: [ENTRY] }),
    ]);
    await cache.clearForOrigin('https://a.co');
    await expect(readCache(cache, scheduleCacheKey('https://a.co', '2026-12-20', '2026-12-26'), isScheduleEntries)).resolves.toBeNull();
    await expect(readCache(cache, scheduleCacheKey('https://a.co.uk', '2026-12-20', '2026-12-26'), isScheduleEntries)).resolves.not.toBeNull();
    await expect(readCache(cache, detailCacheKey('https://a.co.uk', 'insp-1'), isHubDetail)).resolves.not.toBeNull();
    const legacy = await db.query("SELECT key FROM device_state WHERE key LIKE '%hub.schedule.https://a.co.uk%'");
    expect(legacy).toHaveLength(1);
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
    await writeCache(cache, detailCacheKey(ORIGIN, 'insp-1'), DETAIL, 1000);
    expect(JSON.stringify(cache.entries())).not.toContain('tokenised-secret');
  });
});
