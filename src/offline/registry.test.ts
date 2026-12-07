import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_GLOBAL_OPS,
  DEFAULT_REGISTRY,
  INSPECTION_COMPLETE,
  INSPECTION_COVER,
  INSPECTION_CREATE,
  INSPECTION_PCA_NARRATIVE,
  INSPECTION_PROPERTY_FACTS,
  INSPECTION_SIGNATURE,
  INSPECTION_STATUTORY_DETAILS,
  INSPECTION_UPDATE,
  MAX_PAYLOAD_BYTES,
  UPDATE_FIELD_NAMES,
  RESERVED_INSPECTION_IDS,
  RegistryError,
  findCommand,
  isLocalId,
  pathFor,
  payloadBytes,
  validateCommand,
  type CommandDef,
  type CommandRegistry,
} from './registry';
import { check, type Document } from './test-support/schema-check';

interface Snapshot extends Document {
  paths: Record<string, Record<string, { requestBody?: { content: { 'application/json': { schema: Record<string, unknown> } } } }>>;
}

const snapshot = JSON.parse(readFileSync(new URL('./test-support/native-contract.snapshot.json', import.meta.url), 'utf8')) as Snapshot;
const counter = () => {
  let n = 0;
  return () => `generated-${String((n += 1))}`;
};

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof RegistryError) return error.code;
    throw error;
  }
  return 'no error';
}

describe('the registry lists exactly the first-version commands', () => {
  it('has the eight inspection commands, each at registry version 1, each safe to repeat', () => {
    expect(DEFAULT_REGISTRY.map((d) => `${d.method} ${d.pathTemplate} ${d.op}`)).toEqual([
      'POST /api/inspections inspection.create',
      'PATCH /api/inspections/{id} inspection.update',
      'POST /api/inspections/{id}/complete inspection.complete',
      'PATCH /api/inspections/{id}/pca-narrative inspection.pca-narrative',
      'PATCH /api/inspections/{id}/property-facts inspection.property-facts',
      'POST /api/inspections/{id}/inspector-signature inspection.inspector-signature',
      'PATCH /api/inspections/{id}/statutory-details inspection.statutory-details',
      'PATCH /api/inspections/{id} inspection.cover',
    ]);
    for (const def of DEFAULT_REGISTRY) {
      expect(def.registryVersion).toBe(1);
      expect(def.idempotency).toBe('safe_to_repeat');
    }
    // Only the three first-version writes and the cover, which shares the update route, are exempt from the server's version guard: the
    // other four routes answer 426 to a build below the minimum, and the queue halts on that instead of retrying.
    expect(DEFAULT_REGISTRY.filter((d) => d.neverBlock).map((d) => d.op)).toEqual(['inspection.create', 'inspection.update', 'inspection.complete', 'inspection.cover']);
    expect(new Set(DEFAULT_REGISTRY.map((d) => d.op)).size).toBe(DEFAULT_REGISTRY.length);
  });

  it('only one command creates the inspection', () => {
    expect(DEFAULT_REGISTRY.filter((d) => d.createsInspection === true).map((d) => d.op)).toEqual(['inspection.create']);
  });
});

describe('P0-2: every command maps to an inspection id or is an explicitly global one', () => {
  it('enumerates the registry: an inspection-bound op yields the id of its sample, any other op must be on the allow list', () => {
    expect(ALLOWED_GLOBAL_OPS).toEqual([]);
    for (const def of DEFAULT_REGISTRY) {
      const sample = def.parse(def.sample);
      if (def.scope === 'inspection') {
        expect(def.inspectionIdOf(sample), def.op).toBe('local-1');
        expect(isLocalId(def.inspectionIdOf(sample)), def.op).toBe(true);
      } else {
        expect(ALLOWED_GLOBAL_OPS, def.op).toContain(def.op);
      }
    }
  });

  it('a command without a mapping is caught by the same enumeration (positive control)', () => {
    const unmapped: CommandDef = { ...INSPECTION_COMPLETE, op: 'inspection.archive', inspectionIdOf: () => null };
    const registry: CommandRegistry = [...DEFAULT_REGISTRY, unmapped];
    const failures = registry.filter((def) => def.scope === 'inspection' && def.inspectionIdOf(def.parse(def.sample)) === null).map((d) => d.op);
    expect(failures).toEqual(['inspection.archive']);
    expect(codeOf(() => validateCommand(registry, 'inspection.archive', { inspectionId: 'local-1' }, counter()))).toBe('invalid_inspection_id');
  });

  it.each([
    ['inspection.complete', {}],
    ['inspection.complete', { inspectionId: '' }],
    ['inspection.complete', { inspectionId: '../x' }],
    ['inspection.complete', { inspectionId: 'a'.repeat(65) }],
    ['inspection.complete', { inspectionId: 12 }],
    ['inspection.update', { changes: { propertyAddress: '14 Test Street' } }],
    ['inspection.update', { inspectionId: 'a/b', changes: { propertyAddress: '14 Test Street' } }],
  ])('enqueue fails closed for %s with %j', (op, payload) => {
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, op, payload, counter()))).toBe('invalid_payload');
  });

  it('accepts a charset-valid id (positive control for the rows above)', () => {
    const ok = validateCommand(DEFAULT_REGISTRY, 'inspection.complete', { inspectionId: 'Abc_-123' }, counter());
    expect(ok.inspectionId).toBe('Abc_-123');
  });
});

describe('drift against the committed snapshot of the server contract', () => {
  it('every command method and route exists in the snapshot', () => {
    for (const def of DEFAULT_REGISTRY) {
      const operation = snapshot.paths[def.pathTemplate]?.[def.method.toLowerCase()];
      expect(operation, `${def.method} ${def.pathTemplate} is missing from the snapshot; add it to scripts/sync-contract-fixture.mjs`).toBeDefined();
    }
  });

  it('the snapshot carries no route the registry does not use', () => {
    const used = new Set(DEFAULT_REGISTRY.map((d) => `${d.method.toLowerCase()} ${d.pathTemplate}`));
    const inSnapshot = Object.entries(snapshot.paths).flatMap(([route, methods]) => Object.keys(methods).map((m) => `${m} ${route}`));
    expect(new Set(inSnapshot)).toEqual(used);
  });

  it('the request body of every command, built from its minimal valid payload, satisfies the server request schema', () => {
    for (const def of DEFAULT_REGISTRY) {
      const operation = snapshot.paths[def.pathTemplate]?.[def.method.toLowerCase()];
      const body = def.body(def.parse(def.sample));
      const schema = operation?.requestBody?.content['application/json'].schema;
      if (body === undefined) {
        expect(operation?.requestBody, def.op).toBeUndefined();
      } else {
        expect(schema, def.op).toBeDefined();
        expect(check(snapshot, schema ?? {}, body), def.op).toEqual([]);
      }
    }
  });

  it('a payload the server would refuse fails the same checker (positive control)', () => {
    const schema = snapshot.paths['/api/inspections']?.post?.requestBody?.content['application/json'].schema ?? {};
    expect(check(snapshot, schema, { id: 'local-1', propertyAddress: 'abc', templateId: 't' })).not.toEqual([]);
    expect(check(snapshot, schema, { id: 'bad id', propertyAddress: '12 Test Street', templateId: 't' })).not.toEqual([]);
    expect(check(snapshot, schema, { id: 'local-1', propertyAddress: '12 Test Street' })).not.toEqual([]);
  });

  it('every field a payload parser lets through exists in the server schema, and the server required fields are required here', () => {
    const create = snapshot.components.schemas.CreateInspection as { properties: Record<string, unknown>; required: string[] };
    const update = snapshot.components.schemas.UpdateInspection as { properties: Record<string, unknown> };
    const full = INSPECTION_CREATE.parse({
      id: 'x1',
      propertyAddress: '12 Test Street',
      clientName: 'A',
      clientEmail: 'a@b.co',
      clientPhone: '1',
      templateId: 't',
      templateSnapshot: { schemaVersion: 2, sections: [] },
      templateSnapshotVersion: 3,
      inspectorId: 'i',
      date: '2026-10-25T10:00:00Z',
      propertyType: 'commercial',
      addressPlaceId: 'p',
      addressStreet: 's',
      addressCity: 'c',
      addressState: 'st',
      addressZip: 'z',
      addressCounty: 'co',
      addressLat: 1,
      addressLng: 2,
      serviceIds: ['a'],
    });
    for (const key of Object.keys(full)) expect(Object.keys(create.properties), key).toContain(key);
    for (const key of create.required) expect(codeOf(() => INSPECTION_CREATE.parse({ ...full, [key]: undefined })), key).toBe('invalid_payload');
    const changes = INSPECTION_UPDATE.parse({
      inspectionId: 'x1',
      changes: {
        propertyAddress: '12 Test Street',
        date: '2026-10-25',
        inspectorId: null,
        propertyType: null,
        yearBuilt: 1990,
        sqft: 1,
        foundationType: 'slab',
        bedrooms: 1,
        bathrooms: 1.5,
        lotSize: 'x',
        unit: 'x',
        county: 'x',
        closingDate: '2026-10-25',
        referenceNumber: 'x',
      },
    }).changes as Record<string, unknown>;
    for (const key of Object.keys(changes)) expect(Object.keys(update.properties), key).toContain(key);
    expect(Object.keys(changes)).toHaveLength(14);
  });
});

describe('inspection.create payload', () => {
  const valid = { id: 'local-1', propertyAddress: '12 Test Street', templateId: 'template-1' };

  it('carries a cached template snapshot and its version verbatim, and still strips unknown keys', () => {
    const snapshot = { schemaVersion: 2, sections: [{ id: 's1', title: 'General', items: [{ id: 'roof', label: 'Roof' }] }] };
    const out = INSPECTION_CREATE.parse({ ...valid, templateSnapshot: snapshot, templateSnapshotVersion: 3, tenantId: 'other' });
    expect(out).toEqual({ ...valid, templateSnapshot: snapshot, templateSnapshotVersion: 3 });
    expect(out.templateSnapshot).toBe(snapshot);
  });

  it('refuses a snapshot that is not a version-2 template schema', () => {
    for (const snapshot of [null, 'text', [], { sections: [] }, { schemaVersion: 1, sections: [] }, { schemaVersion: '2', sections: [] }]) {
      expect(codeOf(() => INSPECTION_CREATE.parse({ ...valid, templateSnapshot: snapshot })), JSON.stringify(snapshot)).toBe('invalid_payload');
    }
  });

  it('refuses a snapshot version below 1 or not an integer', () => {
    for (const version of [0, -1, 1.5, '3', null]) {
      expect(codeOf(() => INSPECTION_CREATE.parse({ ...valid, templateSnapshotVersion: version })), JSON.stringify(version)).toBe('invalid_payload');
    }
    expect(INSPECTION_CREATE.parse({ ...valid, templateSnapshotVersion: 1 }).templateSnapshotVersion).toBe(1);
  });

  it('a realistic-size snapshot passes the create cap the 16KB form-field cap would refuse; a snapshot past the create cap is refused', () => {
    // A shipped template snapshot is 11–88KB; the create cap is 256KB.
    const snapshot = { schemaVersion: 2, sections: [{ id: 's1', title: 'General', items: [{ id: 'roof', label: 'x'.repeat(40_000) }] }] };
    const made = validateCommand(DEFAULT_REGISTRY, 'inspection.create', { ...valid, templateSnapshot: snapshot, templateSnapshotVersion: 3 }, counter());
    expect(payloadBytes(made.payload)).toBeGreaterThan(MAX_PAYLOAD_BYTES);
    expect(made.payload.templateSnapshot).toBe(snapshot);
    const oversize = { schemaVersion: 2, sections: [{ id: 's1', title: 'General', items: [{ id: 'roof', label: 'x'.repeat(300_000) }] }] };
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, 'inspection.create', { ...valid, templateSnapshot: oversize }, counter()))).toBe('payload_too_large');
  });

  it('the other commands keep the 16KB cap (positive control for the create cap above)', () => {
    const wide: CommandDef = { ...INSPECTION_UPDATE, parse: (input) => input as Record<string, unknown> };
    const registry: CommandRegistry = [wide];
    expect(codeOf(() => validateCommand(registry, 'inspection.update', { inspectionId: 'a', blob: 'x'.repeat(MAX_PAYLOAD_BYTES) }, counter()))).toBe('payload_too_large');
  });

  it('strips unknown keys, including tenant, money and policy overrides', () => {
    const out = INSPECTION_CREATE.parse({ ...valid, tenantId: 'other', price: 1, discountAmount: 5, paymentRequired: true, client: { name: 'x' }, extra: 1 });
    expect(out).toEqual(valid);
  });

  it('generates a local id with the injected source when none is given, and keeps a given one', () => {
    const made = validateCommand(DEFAULT_REGISTRY, 'inspection.create', { propertyAddress: '12 Test Street', templateId: 't' }, counter());
    expect(made.payload.id).toBe('generated-1');
    expect(made.inspectionId).toBe('generated-1');
    expect(validateCommand(DEFAULT_REGISTRY, 'inspection.create', valid, counter()).payload.id).toBe('local-1');
  });

  it('a real crypto.randomUUID id satisfies the charset', () => {
    expect(isLocalId(crypto.randomUUID())).toBe(true);
  });

  it.each([
    ['short address', { propertyAddress: 'abc' }],
    ['long address', { propertyAddress: 'a'.repeat(301) }],
    ['empty template', { templateId: '' }],
    ['bad id', { id: 'a b' }],
    ['long phone', { clientPhone: '1'.repeat(31) }],
    ['bad email', { clientEmail: 'not-an-email' }],
    ['offset date', { date: '2026-10-25T10:00:00+02:00' }],
    ['date only', { date: '2026-10-25' }],
    ['date without seconds (the engine datetime requires them)', { date: '2026-10-25T10:00Z' }],
    ['date without seconds, with minutes only and a fraction', { date: '2026-10-25T10:00.5Z' }],
    ['bad property type', { propertyType: 'castle' }],
    ['latitude out of range', { addressLat: 91 }],
    ['too many services', { serviceIds: Array.from({ length: 51 }, (_, i) => `s${String(i)}`) }],
    ['non-string service', { serviceIds: [1] }],
    ['long state', { addressState: 'x'.repeat(11) }],
  ])('refuses %s', (_name, patch) => {
    expect(codeOf(() => INSPECTION_CREATE.parse({ ...valid, ...patch }))).toBe('invalid_payload');
  });

  it('accepts the boundaries (positive control for the refusals)', () => {
    const edge = INSPECTION_CREATE.parse({
      ...valid,
      id: 'a'.repeat(64),
      propertyAddress: 'a'.repeat(5),
      clientPhone: '1'.repeat(30),
      clientEmail: '',
      date: '2026-10-25T10:00:00.123Z',
      addressLat: -90,
      serviceIds: Array.from({ length: 50 }, (_, i) => `s${String(i)}`),
    });
    expect(edge.id).toBe('a'.repeat(64));
  });

  it('refuses a non-object with a fixed code and accepts a large but bounded one', () => {
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, 'inspection.create', 'text', counter()))).toBe('invalid_payload');
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, 'inspection.create', [], counter()))).toBe('invalid_payload');
    const big = { ...valid, serviceIds: Array.from({ length: 50 }, () => 'x'.repeat(128)), addressStreet: 'y'.repeat(200), addressPlaceId: 'z'.repeat(200) };
    expect(validateCommand(DEFAULT_REGISTRY, 'inspection.create', big, counter()).payload.serviceIds).toHaveLength(50);
  });

  it('refuses a payload over the byte cap', () => {
    // No per-command cap here, so the default 16KB cap applies: inspection.create's own 256KB cap would swallow this payload.
    const wide: CommandDef = { ...INSPECTION_CREATE, maxPayloadBytes: undefined, parse: (input) => input as Record<string, unknown> };
    const registry: CommandRegistry = [wide];
    const oversize = { id: 'local-1', blob: String.fromCharCode(233).repeat(MAX_PAYLOAD_BYTES) };
    expect(codeOf(() => validateCommand(registry, 'inspection.create', oversize, counter()))).toBe('payload_too_large');
    expect(validateCommand(registry, 'inspection.create', { id: 'local-1', blob: String.fromCharCode(233) }, counter()).inspectionId).toBe('local-1');
  });

  it('the payload cap is exact: the cap itself is accepted, one byte more is refused', () => {
    // No per-command cap here, so the default 16KB cap applies: inspection.create's own 256KB cap would swallow this payload.
    const wide: CommandDef = { ...INSPECTION_CREATE, maxPayloadBytes: undefined, parse: (input) => input as Record<string, unknown> };
    const registry: CommandRegistry = [wide];
    const base = payloadBytes({ id: 'local-1', blob: '' });
    const atCap = { id: 'local-1', blob: 'x'.repeat(MAX_PAYLOAD_BYTES - base) };
    expect(payloadBytes(atCap)).toBe(MAX_PAYLOAD_BYTES);
    expect(validateCommand(registry, 'inspection.create', atCap, counter()).inspectionId).toBe('local-1');
    expect(codeOf(() => validateCommand(registry, 'inspection.create', { id: 'local-1', blob: 'x'.repeat(MAX_PAYLOAD_BYTES - base + 1) }, counter()))).toBe('payload_too_large');
  });

  it('an unknown op is refused', () => {
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, 'inspection.delete', { inspectionId: 'a' }, counter()))).toBe('unknown_op');
    expect(findCommand(DEFAULT_REGISTRY, 'inspection.complete')).toBe(INSPECTION_COMPLETE);
  });
});

describe('M-1: ids the engine reserves as route segments are refused, fail closed', () => {
  const valid = { id: 'local-1', propertyAddress: '12 Test Street', templateId: 'template-1' };
  const RESERVED = ['bulk', 'counts', 'dashboard', 'inspectors', 'schedule-conflicts', 'templates', 'wizard'];

  it('the list is the engine list (RESERVED_INSPECTION_SEGMENTS in the engine, server/lib/inspection/reserved-segments.ts)', () => {
    expect([...RESERVED_INSPECTION_IDS].sort()).toEqual([...RESERVED].sort());
  });

  it.each(RESERVED)('%s is not a local id, so it cannot be supplied, generated or patched', (id) => {
    expect(isLocalId(id)).toBe(false);
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, 'inspection.create', { ...valid, id }, counter()))).toBe('invalid_payload');
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, 'inspection.create', { propertyAddress: valid.propertyAddress, templateId: valid.templateId }, () => id))).toBe('invalid_payload');
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, 'inspection.update', { inspectionId: id, changes: { sqft: 1 } }, counter()))).toBe('invalid_payload');
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, 'inspection.complete', { inspectionId: id }, counter()))).toBe('invalid_payload');
    expect(INSPECTION_UPDATE.inspectionIdOf({ inspectionId: id })).toBeNull();
    expect(INSPECTION_COMPLETE.inspectionIdOf({ inspectionId: id })).toBeNull();
    expect(INSPECTION_CREATE.inspectionIdOf({ id })).toBeNull();
    expect(codeOf(() => pathFor(INSPECTION_COMPLETE, id))).toBe('invalid_inspection_id');
  });

  it('positive controls: near misses and ordinary ids are still ids', () => {
    for (const id of ['Bulk', 'bulk-1', 'my-bulk', 'counts2', 'template', 'schedule_conflicts', 'wizards', 'a', crypto.randomUUID()]) {
      expect(isLocalId(id)).toBe(true);
      expect(validateCommand(DEFAULT_REGISTRY, 'inspection.complete', { inspectionId: id }, counter()).inspectionId).toBe(id);
    }
    expect(validateCommand(DEFAULT_REGISTRY, 'inspection.create', { ...valid, id: 'templates-1' }, counter()).inspectionId).toBe('templates-1');
  });
});

describe('inspection.update and inspection.complete payloads', () => {
  it('update needs at least one known change and drops the rest', () => {
    expect(codeOf(() => INSPECTION_UPDATE.parse({ inspectionId: 'a', changes: {} }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_UPDATE.parse({ inspectionId: 'a', changes: { status: 'cancelled', price: 1 } }))).toBe('invalid_payload');
    expect(INSPECTION_UPDATE.parse({ inspectionId: 'a', changes: { sqft: 10, status: 'cancelled', price: 1 }, extra: true })).toEqual({ inspectionId: 'a', changes: { sqft: 10 } });
  });

  it('reads only own keys: a value inherited through __proto__ is never a change', () => {
    const hostile = JSON.parse('{"__proto__":{"yearBuilt":1999},"sqft":10}') as Record<string, unknown>;
    expect(INSPECTION_UPDATE.parse({ inspectionId: 'a', changes: hostile })).toEqual({ inspectionId: 'a', changes: { sqft: 10 } });
    const inherited = Object.create({ yearBuilt: 1999 }) as Record<string, unknown>;
    inherited.sqft = 10;
    expect(INSPECTION_UPDATE.parse({ inspectionId: 'a', changes: inherited })).toEqual({ inspectionId: 'a', changes: { sqft: 10 } });
    expect(UPDATE_FIELD_NAMES).toContain('sqft');
    expect(UPDATE_FIELD_NAMES).not.toContain('templateId');
  });

  it('the update body is the changes only and complete has no body', () => {
    expect(INSPECTION_UPDATE.body({ inspectionId: 'a', changes: { sqft: 10 } })).toEqual({ sqft: 10 });
    expect(INSPECTION_COMPLETE.body({ inspectionId: 'a' })).toBeUndefined();
  });

  it.each([
    ['yearBuilt', 1799],
    ['yearBuilt', 2101],
    ['sqft', -1],
    ['bathrooms', 21],
    ['closingDate', '10/25/2026'],
    ['date', '2026-13-45'],
    ['foundationType', 'raft'],
  ])('refuses %s = %j', (key, value) => {
    expect(codeOf(() => INSPECTION_UPDATE.parse({ inspectionId: 'a', changes: { [key]: value } }))).toBe('invalid_payload');
  });
});

describe('the replay url is built from the template and the validated id only', () => {
  it('substitutes the id into the template', () => {
    expect(pathFor(INSPECTION_UPDATE, 'abc_-9')).toBe('/api/inspections/abc_-9');
    expect(pathFor(INSPECTION_COMPLETE, 'abc_-9')).toBe('/api/inspections/abc_-9/complete');
    expect(pathFor(INSPECTION_CREATE, 'abc_-9')).toBe('/api/inspections');
    expect(pathFor(INSPECTION_PCA_NARRATIVE, 'abc_-9')).toBe('/api/inspections/abc_-9/pca-narrative');
    expect(pathFor(INSPECTION_COVER, 'abc_-9')).toBe('/api/inspections/abc_-9');
  });

  it.each(['../admin', 'a/b', 'a?x=1', 'a#b', '%2e%2e', 'a b', '', 'a\n'])('refuses to build a path for the id %j', (id) => {
    expect(codeOf(() => pathFor(INSPECTION_COMPLETE, id))).toBe('invalid_inspection_id');
  });

  it('refuses a null id for a route that needs one', () => {
    expect(codeOf(() => pathFor(INSPECTION_COMPLETE, null))).toBe('invalid_inspection_id');
  });
});

describe('the five queued editor writes', () => {
  it('pca-narrative carries one named block, and the body is that block alone', () => {
    const parsed = INSPECTION_PCA_NARRATIVE.parse({ inspectionId: 'a', key: 'purpose', value: 'New purpose.' });
    expect(parsed).toEqual({ inspectionId: 'a', key: 'purpose', value: 'New purpose.' });
    expect(INSPECTION_PCA_NARRATIVE.body(parsed)).toEqual({ purpose: 'New purpose.' });
    expect(codeOf(() => INSPECTION_PCA_NARRATIVE.parse({ inspectionId: 'a', key: '', value: 'x' }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_PCA_NARRATIVE.parse({ inspectionId: 'a', key: 'nope', value: 'x' }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_PCA_NARRATIVE.parse({ inspectionId: 'a', value: 'x' }))).toBe('invalid_payload');
  });

  it('property-facts keeps the server bounds, which differ from the settings list, and drops unknown keys', () => {
    const parsed = INSPECTION_PROPERTY_FACTS.parse({
      inspectionId: 'a',
      facts: { yearBuilt: 1990, sqft: 1800, foundationType: 'slab', lotSize: '0.25 acres', bedrooms: 3, bathrooms: 2.5, unit: 'Suite 200', county: 'Travis County', reportTier: 'full_pca', commercialSubtype: 'office', metadata: { preset: 'x' } },
    });
    expect(INSPECTION_PROPERTY_FACTS.body(parsed)).toEqual({
      yearBuilt: 1990,
      sqft: 1800,
      foundationType: 'slab',
      lotSize: '0.25 acres',
      bedrooms: 3,
      bathrooms: 2.5,
      unit: 'Suite 200',
      county: 'Travis County',
      reportTier: 'full_pca',
      commercialSubtype: 'office',
      metadata: { preset: 'x' },
    });
    expect(codeOf(() => INSPECTION_PROPERTY_FACTS.parse({ inspectionId: 'a', facts: {} }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_PROPERTY_FACTS.parse({ inspectionId: 'a', facts: { nope: 1 } }))).toBe('invalid_payload');
  });

  it.each([
    ['yearBuilt', 1799],
    ['yearBuilt', 2101],
    ['sqft', -1],
    ['sqft', 1000001],
    ['bedrooms', 51],
    ['bathrooms', 51],
    ['foundationType', 'raft'],
    ['reportTier', 'full'],
    ['lotSize', 'x'.repeat(51)],
    ['commercialSubtype', 'x'.repeat(65)],
    ['metadata', { preset: { nested: true } }],
    ['metadata', 'preset'],
  ])('property-facts refuses %s = %j', (key, value) => {
    expect(codeOf(() => INSPECTION_PROPERTY_FACTS.parse({ inspectionId: 'a', facts: { [key]: value } }))).toBe('invalid_payload');
  });

  it('the signature carries its base64 and the time it was signed, and the body is those two alone', () => {
    const parsed = INSPECTION_SIGNATURE.parse({ inspectionId: 'a', signatureBase64: 'x'.repeat(200), signedAt: 1780000000000 });
    expect(parsed).toEqual({ inspectionId: 'a', signatureBase64: 'x'.repeat(200), signedAt: 1780000000000 });
    expect(INSPECTION_SIGNATURE.body(parsed)).toEqual({ signatureBase64: 'x'.repeat(200), signedAt: 1780000000000 });
    expect(codeOf(() => INSPECTION_SIGNATURE.parse({ inspectionId: 'a', signatureBase64: 'x'.repeat(99), signedAt: 1 }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_SIGNATURE.parse({ inspectionId: 'a', signatureBase64: 'x'.repeat(100), signedAt: 0 }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_SIGNATURE.parse({ inspectionId: 'a', signatureBase64: 'x'.repeat(100) }))).toBe('invalid_payload');
  });

  it('a realistic signature passes the signature cap the 16KB form-field cap would refuse', () => {
    const big = { inspectionId: 'a', signatureBase64: 'x'.repeat(100000), signedAt: 1780000000000 };
    expect(validateCommand(DEFAULT_REGISTRY, 'inspection.inspector-signature', big, counter()).payload).toEqual(big);
    expect(codeOf(() => validateCommand(DEFAULT_REGISTRY, 'inspection.inspector-signature', { ...big, signatureBase64: 'x'.repeat(500001) }, counter()))).toBe('invalid_payload');
  });

  it('statutory-details keeps its lengths and the signature day as a civil date or empty, and drops unknown keys', () => {
    const parsed = INSPECTION_STATUTORY_DETAILS.parse({
      inspectionId: 'a',
      details: { inspectorSignatureDate: '2026-10-25', employeePrintedName: 'Sam', ownerName: 'Pat Example', ownerEmail: 'pat@example.com', ownerMailingAddress: '12 Test Street', ownerHomePhone: '555-1', ownerWorkPhone: '555-2', ownerCellPhone: '555-3' },
    });
    expect(INSPECTION_STATUTORY_DETAILS.body(parsed)).toEqual({
      inspectorSignatureDate: '2026-10-25',
      employeePrintedName: 'Sam',
      ownerName: 'Pat Example',
      ownerEmail: 'pat@example.com',
      ownerMailingAddress: '12 Test Street',
      ownerHomePhone: '555-1',
      ownerWorkPhone: '555-2',
      ownerCellPhone: '555-3',
    });
    expect(INSPECTION_STATUTORY_DETAILS.parse({ inspectionId: 'a', details: { inspectorSignatureDate: '' } })).toEqual({ inspectionId: 'a', details: { inspectorSignatureDate: '' } });
    expect(codeOf(() => INSPECTION_STATUTORY_DETAILS.parse({ inspectionId: 'a', details: {} }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_STATUTORY_DETAILS.parse({ inspectionId: 'a', details: { inspectorSignatureDate: '10/25/2026' } }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_STATUTORY_DETAILS.parse({ inspectionId: 'a', details: { ownerName: 'x'.repeat(121) } }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_STATUTORY_DETAILS.parse({ inspectionId: 'a', details: { nope: 'x' } }))).toBe('invalid_payload');
  });

  it('the cover carries the photo key, null clears it, and an empty key is refused', () => {
    expect(INSPECTION_COVER.parse({ inspectionId: 'a', coverPhotoId: 'tenant/i1/item_uuid.jpg' })).toEqual({ inspectionId: 'a', coverPhotoId: 'tenant/i1/item_uuid.jpg' });
    expect(INSPECTION_COVER.body(INSPECTION_COVER.parse({ inspectionId: 'a', coverPhotoId: null }))).toEqual({ coverPhotoId: null });
    expect(codeOf(() => INSPECTION_COVER.parse({ inspectionId: 'a', coverPhotoId: '' }))).toBe('invalid_payload');
    expect(codeOf(() => INSPECTION_COVER.parse({ inspectionId: 'a' }))).toBe('invalid_payload');
  });

  it('the schema checker understands the exclusive bound the signature schema uses', () => {
    const operation = snapshot.paths['/api/inspections/{id}/inspector-signature']?.post;
    const schema = operation?.requestBody?.content['application/json'].schema ?? {};
    expect(check(snapshot, schema, { signatureBase64: 'x'.repeat(100), signedAt: 1780000000000 })).toEqual([]);
    expect(check(snapshot, schema, { signatureBase64: 'x'.repeat(100), signedAt: 0 })).not.toEqual([]);
  });

  it('every field the five parsers let through exists in the server schema for the route', () => {
    const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
    const propertiesOf = (schema: Record<string, unknown>): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      if (typeof schema.$ref === 'string') {
        const name = schema.$ref.replace('#/components/schemas/', '');
        Object.assign(out, propertiesOf(snapshot.components.schemas[name] as Record<string, unknown>));
      }
      if (Array.isArray(schema.allOf)) for (const part of schema.allOf) Object.assign(out, propertiesOf(part as Record<string, unknown>));
      if (isRecord(schema.properties)) Object.assign(out, schema.properties);
      return out;
    };
    const full: Record<string, Record<string, unknown>> = {
      'inspection.property-facts': { yearBuilt: 1990, sqft: 1, foundationType: 'slab', lotSize: 'x', bedrooms: 1, bathrooms: 1, unit: 'x', county: 'x', reportTier: 'full_pca', commercialSubtype: 'x', metadata: { preset: 'x' } },
      'inspection.inspector-signature': { signatureBase64: 'x'.repeat(100), signedAt: 1780000000000 },
      'inspection.statutory-details': { inspectorSignatureDate: '2026-10-25', employeePrintedName: 'x', ownerName: 'x', ownerEmail: 'x', ownerMailingAddress: 'x', ownerHomePhone: 'x', ownerWorkPhone: 'x', ownerCellPhone: 'x' },
      'inspection.cover': { coverPhotoId: 'tenant/i1/item_uuid.jpg' },
    };
    const inputs: Record<string, Record<string, unknown>> = {
      'inspection.property-facts': { inspectionId: 'local-1', facts: full['inspection.property-facts'] },
      'inspection.inspector-signature': { inspectionId: 'local-1', ...full['inspection.inspector-signature'] },
      'inspection.statutory-details': { inspectionId: 'local-1', details: full['inspection.statutory-details'] },
      'inspection.cover': { inspectionId: 'local-1', ...full['inspection.cover'] },
    };
    // A narrative row carries one block, so each of the twelve keys is checked on its own row.
    const pca = INSPECTION_PCA_NARRATIVE;
    const pcaOperation = snapshot.paths[pca.pathTemplate]?.[pca.method.toLowerCase()];
    const pcaSchema = pcaOperation?.requestBody?.content['application/json'].schema ?? {};
    const pcaProperties = propertiesOf(pcaSchema);
    for (const key of ['transmittalLetter', 'summaryGeneralDescription', 'summaryPhysicalCondition', 'summaryRecommendations', 'purpose', 'scopeOfWork', 'limitationsExceptions', 'reconnaissance', 'additionalConsiderations', 'userReliance', 'pointInTime', 'siteSpecific']) {
      const body = pca.body(pca.parse({ inspectionId: 'local-1', key, value: 'a' })) as Record<string, unknown>;
      expect(Object.keys(pcaProperties), `inspection.pca-narrative ${key}`).toContain(key);
      expect(check(snapshot, pcaSchema, body), `inspection.pca-narrative ${key}`).toEqual([]);
    }
    for (const def of [INSPECTION_PROPERTY_FACTS, INSPECTION_SIGNATURE, INSPECTION_STATUTORY_DETAILS, INSPECTION_COVER]) {
      const body = def.body(def.parse(inputs[def.op] ?? {})) as Record<string, unknown>;
      const operation = snapshot.paths[def.pathTemplate]?.[def.method.toLowerCase()];
      const schema = operation?.requestBody?.content['application/json'].schema ?? {};
      const properties = propertiesOf(schema);
      for (const key of Object.keys(body)) expect(Object.keys(properties), `${def.op} ${key}`).toContain(key);
      // The sample body satisfies the server schema too (the drift loop checks the minimal sample; this checks the full one).
      expect(check(snapshot, schema, body), def.op).toEqual([]);
    }
  });
});
