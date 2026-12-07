/**
 * The commands the outbox may queue while offline, and nothing else: a write that is not listed here is
 * answered `needs_connection` by the data source instead of being queued.
 *
 * Every entry names the one server route it replays to, the shape of its payload (validated and stripped of
 * unknown keys at enqueue and again at replay), how to find the inspection it belongs to, whether repeating
 * it is harmless, and whether the server's client-version guard may refuse it. The drift test checks each
 * entry against the committed snapshot of the server's native contract.
 */

export const LOCAL_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** A queued payload is a handful of form fields; this bounds what a bug or a hostile caller can park on the device. */
export const MAX_PAYLOAD_BYTES = 16_384;

/**
 * The static first segments under `/api/inspections`: routes, never inspection ids. A copy of the engine's
 * `RESERVED_INSPECTION_SEGMENTS` (server/lib/inspection/reserved-segments.ts), which refuses a client-generated id
 * equal to one of them. Refusing it here too means such a write is never queued, rather than queued and failed
 * for good at replay. Keep the two lists equal.
 */
export const RESERVED_INSPECTION_IDS: ReadonlySet<string> = new Set(['bulk', 'counts', 'dashboard', 'inspectors', 'schedule-conflicts', 'templates', 'wizard']);

/** A well-formed id that is not a reserved route segment. Every id the registry accepts, finds or puts in a url passes through here. */
export function isLocalId(value: unknown): value is string {
  return typeof value === 'string' && LOCAL_ID_PATTERN.test(value) && !RESERVED_INSPECTION_IDS.has(value);
}

export type RegistryErrorCode = 'unknown_op' | 'invalid_payload' | 'invalid_inspection_id' | 'payload_too_large';

/** Carries a fixed code only; the offending value is never part of the message. */
export class RegistryError extends Error {
  constructor(readonly code: RegistryErrorCode) {
    super(`Registry refused the command: ${code}`);
    this.name = 'RegistryError';
  }
}

export type IdempotencyClass =
  /** Sending it again after it was applied changes nothing (the id, the status or last-writer-wins sees to that). */
  | 'safe_to_repeat'
  /** A repeat would apply it twice; only the Idempotency-Key protects it. */
  | 'once_only';

export type Payload = Readonly<Record<string, unknown>>;

export interface CommandDef {
  op: string;
  method: 'POST' | 'PATCH';
  /** The route, with `{id}` standing for the inspection id when the route has one. */
  pathTemplate: string;
  scope: 'inspection' | 'global';
  idempotency: IdempotencyClass;
  /** True when the server's version guard never answers 426 for this route; a 426 for it is not a reason to halt the queue. */
  neverBlock: boolean;
  /** The payload layout this entry understands. A queued row written under another version is not replayed. */
  registryVersion: number;
  /**
   * Maximum queued payload size in bytes for this command; defaults to MAX_PAYLOAD_BYTES. Only a command whose
   * payload legitimately carries a large document sets one: a create carries a cached template snapshot.
   */
  maxPayloadBytes?: number;
  /** True for the command that brings the inspection into existence on the server. */
  createsInspection?: boolean;
  /** Fills in what the device generates (a local id) before validation. */
  prepare?(input: Payload, newId: () => string): Payload;
  /** Validates and returns a copy that holds only known keys. Throws `RegistryError('invalid_payload')`. */
  parse(input: unknown): Payload;
  /** The inspection the payload belongs to, or null when it holds none that is well formed. */
  inspectionIdOf(payload: Payload): string | null;
  /** The JSON request body, or undefined for a route without one. */
  body(payload: Payload): unknown;
  /** A minimal valid payload; the drift test sends it through the snapshot's request schema. */
  sample: Payload;
}

export type CommandRegistry = readonly CommandDef[];

/** Ops that deliberately belong to no inspection. The registry test fails for an unlisted op without an inspection id. */
export const ALLOWED_GLOBAL_OPS: readonly string[] = [];

type Field = (value: unknown) => unknown;

function invalid(): never {
  throw new RegistryError('invalid_payload');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const str =
  (min: number, max: number): Field =>
  (value) =>
    typeof value === 'string' && value.length >= min && value.length <= max ? value : invalid();

const oneOf =
  (allowed: readonly string[]): Field =>
  (value) =>
    typeof value === 'string' && allowed.includes(value) ? value : invalid();

const int =
  (min: number, max: number): Field =>
  (value) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : invalid();

const num =
  (min: number, max: number): Field =>
  (value) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : invalid();

const nullable =
  (inner: Field): Field =>
  (value) =>
    value === null ? null : inner(value);

const localId: Field = (value) => (isLocalId(value) ? value : invalid());

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const email: Field = (value) => (typeof value === 'string' && value.length <= 254 && (value === '' || EMAIL.test(value)) ? value : invalid());

// Seconds are required, as the engine's datetime check requires them: '10:00Z' would be accepted here and refused there.
const UTC_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** UTC only: an offset form is not promised by the contract, and a refusal here would strand a person's write. */
const dateTime: Field = (value) => (typeof value === 'string' && UTC_DATE_TIME.test(value) && !Number.isNaN(Date.parse(value)) ? value : invalid());
const civilDate: Field = (value) => (typeof value === 'string' && CIVIL_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? value : invalid());
const dateOrDateTime: Field = (value) => (typeof value === 'string' && CIVIL_DATE.test(value) ? civilDate(value) : dateTime(value));

const stringList =
  (maxItems: number, item: Field): Field =>
  (value) =>
    Array.isArray(value) && value.length <= maxItems ? value.map((entry: unknown) => item(entry)) : invalid();

/** A metadata value: a string, a finite number, a boolean, or null to clear the key. */
const metadataValue: Field = (value) =>
  typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean' || value === null ? value : invalid();

/** A metadata envelope: a record of metadata values. Anything else is not a metadata envelope. */
const metadataRecord: Field = (value) => {
  if (!isRecord(value)) invalid();
  for (const entry of Object.values(value)) metadataValue(entry);
  return value;
};

/** Keeps only the listed keys; a listed key present with `undefined` counts as absent. */
function shape(fields: Readonly<Record<string, Field>>, required: readonly string[]): (input: unknown) => Record<string, unknown> {
  return (input) => {
    if (!isRecord(input)) return invalid();
    const out: Record<string, unknown> = {};
    for (const [key, check] of Object.entries(fields)) {
      // Own keys only: a value inherited through the prototype chain was never part of what the person sent.
      const value = Object.hasOwn(input, key) ? input[key] : undefined;
      if (value === undefined) continue;
      out[key] = check(value);
    }
    for (const key of required) if (!(key in out)) invalid();
    return out;
  };
}

const PROPERTY_TYPES = ['single_family', 'multi_unit', 'commercial'];
const FOUNDATIONS = ['basement', 'slab', 'crawlspace', 'other'];

const snapshotRecord: Field = (value) => (isRecord(value) && value.schemaVersion === 2 ? value : invalid());

/**
 * Only the fields a person fills in on site. Money, discounts, payment and agreement switches, inline
 * contacts and anything the server decides are not in this list and are therefore dropped, so a queued
 * create can never carry a tenant, a price or a policy override.
 *
 * `templateSnapshot` / `templateSnapshotVersion` carry the cached template the offline create was made from
 * (rating-model scheme v11.6): the server stores the carried snapshot and resolves the rating standard from it,
 * and a snapshot the server would refuse is refused here at enqueue instead of failing at replay. The snapshot
 * is carried verbatim; the server validates it against TemplateSchemaV2.
 */
const createFields: Readonly<Record<string, Field>> = {
  id: localId,
  propertyAddress: str(5, 300),
  clientName: str(1, 200),
  clientEmail: nullable(email),
  clientPhone: nullable(str(0, 30)),
  templateId: str(1, 128),
  templateSnapshot: snapshotRecord,
  templateSnapshotVersion: int(1, Number.MAX_SAFE_INTEGER),
  inspectorId: str(1, 128),
  date: dateTime,
  propertyType: nullable(oneOf(PROPERTY_TYPES)),
  addressPlaceId: nullable(str(1, 200)),
  addressStreet: nullable(str(0, 200)),
  addressCity: nullable(str(0, 100)),
  addressState: nullable(str(0, 10)),
  addressZip: nullable(str(0, 20)),
  addressCounty: nullable(str(0, 100)),
  addressLat: nullable(num(-90, 90)),
  addressLng: nullable(num(-180, 180)),
  serviceIds: stringList(50, str(1, 128)),
};

const updateFields: Readonly<Record<string, Field>> = {
  propertyAddress: str(5, 300),
  date: dateOrDateTime,
  inspectorId: nullable(str(1, 128)),
  propertyType: nullable(oneOf(PROPERTY_TYPES)),
  yearBuilt: nullable(int(1800, 2100)),
  sqft: nullable(int(0, 10_000_000)),
  foundationType: nullable(oneOf(FOUNDATIONS)),
  bedrooms: nullable(int(0, 1000)),
  bathrooms: nullable(num(0, 20)),
  lotSize: nullable(str(0, 50)),
  unit: nullable(str(0, 50)),
  county: nullable(str(0, 100)),
  closingDate: nullable(civilDate),
  referenceNumber: nullable(str(0, 64)),
};

/**
 * The keys `inspection.update` keeps. `parse` drops every other key without a word, so a caller that wants to queue a
 * change must check its keys against this list first: a superset would be stored as a smaller change than the person made.
 */
export const UPDATE_FIELD_NAMES: readonly string[] = Object.keys(updateFields);

const parseCreate = shape(createFields, ['id', 'propertyAddress', 'templateId']);
const parseChanges = shape(updateFields, []);
const parseInspectionRef = shape({ inspectionId: localId }, ['inspectionId']);

function idFrom(payload: Payload, key: string): string | null {
  const value = payload[key];
  return isLocalId(value) ? value : null;
}

export const INSPECTION_CREATE: CommandDef = {
  op: 'inspection.create',
  method: 'POST',
  pathTemplate: '/api/inspections',
  scope: 'inspection',
  idempotency: 'safe_to_repeat',
  neverBlock: true,
  registryVersion: 1,
  /**
   * A cached template snapshot is 11–88KB in the shipped seed templates, so the 16KB form-field cap would refuse
   * nearly every real snapshot. 256KB bounds what a bug or a hostile caller can park while fitting real templates
   * with headroom; the other commands keep the 16KB cap.
   */
  maxPayloadBytes: 262_144,
  createsInspection: true,
  prepare: (input, newId) => (input.id === undefined ? { ...input, id: newId() } : input),
  parse: parseCreate,
  inspectionIdOf: (payload) => idFrom(payload, 'id'),
  body: (payload) => payload,
  sample: { id: 'local-1', propertyAddress: '12 Test Street', templateId: 'template-1' },
};

export const INSPECTION_UPDATE: CommandDef = {
  op: 'inspection.update',
  method: 'PATCH',
  pathTemplate: '/api/inspections/{id}',
  scope: 'inspection',
  idempotency: 'safe_to_repeat',
  neverBlock: true,
  registryVersion: 1,
  parse: (input) => {
    if (!isRecord(input)) return invalid();
    const ref = parseInspectionRef(input);
    const changes = parseChanges(input.changes);
    if (Object.keys(changes).length === 0) return invalid();
    return { inspectionId: ref.inspectionId, changes };
  },
  inspectionIdOf: (payload) => idFrom(payload, 'inspectionId'),
  body: (payload) => payload.changes,
  sample: { inspectionId: 'local-1', changes: { propertyAddress: '14 Test Street' } },
};

export const INSPECTION_COMPLETE: CommandDef = {
  op: 'inspection.complete',
  method: 'POST',
  pathTemplate: '/api/inspections/{id}/complete',
  scope: 'inspection',
  idempotency: 'safe_to_repeat',
  neverBlock: true,
  registryVersion: 1,
  parse: parseInspectionRef,
  inspectionIdOf: (payload) => idFrom(payload, 'inspectionId'),
  body: () => undefined,
  sample: { inspectionId: 'local-1' },
};

/**
 * The narrative blocks the PCA report prints (`PATCH /api/inspections/{id}/pca-narrative`). One block per queued row: the editor
 * command carries a single key and value, and the server replaces that block (last-writer-wins), so repeating the row is harmless.
 * The per-key bound is the payload cap in another form: a block past it would fail the cap anyway.
 */
export const PCA_NARRATIVE_KEYS: readonly string[] = [
  'transmittalLetter',
  'summaryGeneralDescription',
  'summaryPhysicalCondition',
  'summaryRecommendations',
  'purpose',
  'scopeOfWork',
  'limitationsExceptions',
  'reconnaissance',
  'additionalConsiderations',
  'userReliance',
  'pointInTime',
  'siteSpecific',
];

const parsePcaNarrative = (input: unknown): Record<string, unknown> => {
  if (!isRecord(input)) return invalid();
  const ref = parseInspectionRef(input);
  const key = oneOf(PCA_NARRATIVE_KEYS)(input.key);
  const value = str(0, 16384)(input.value);
  return { inspectionId: ref.inspectionId, key, value };
};

export const INSPECTION_PCA_NARRATIVE: CommandDef = {
  op: 'inspection.pca-narrative',
  method: 'PATCH',
  pathTemplate: '/api/inspections/{id}/pca-narrative',
  scope: 'inspection',
  idempotency: 'safe_to_repeat',
  // The server's version guard exempts only the three first-version writes (create, update, complete): a build below the minimum gets
  // 426 here, and the queue halts until the app is updated rather than retrying a call the server will keep refusing.
  neverBlock: false,
  registryVersion: 1,
  parse: parsePcaNarrative,
  inspectionIdOf: (payload) => idFrom(payload, 'inspectionId'),
  body: (payload) => ({ [String(payload.key)]: payload.value }),
  sample: { inspectionId: 'local-1', key: 'purpose', value: 'A walk-through survey.' },
};

/**
 * The Property Facts strip (`PATCH /api/inspections/{id}/property-facts`). The bounds are the server's `PropertyFacts` schema, not the
 * settings list: the two routes validate the same fields differently (the facts strip allows 50 bedrooms where the settings sheet
 * allows 1000, and 1,000,000 sqft where the sheet allows 10,000,000). `metadata` carries the non-dedicated commercial subtype-preset
 * fields the strip merges into the property_facts envelope.
 */
const propertyFactsFields: Readonly<Record<string, Field>> = {
  yearBuilt: nullable(int(1800, 2100)),
  sqft: nullable(int(0, 1000000)),
  foundationType: nullable(oneOf(['basement', 'slab', 'crawlspace', 'other'])),
  lotSize: nullable(str(0, 50)),
  bedrooms: nullable(int(0, 50)),
  bathrooms: nullable(num(0, 50)),
  unit: nullable(str(0, 120)),
  county: nullable(str(0, 120)),
  reportTier: nullable(oneOf(['light_commercial', 'full_pca'])),
  commercialSubtype: nullable(str(0, 64)),
  metadata: metadataRecord,
};

/** The keys `inspection.property-facts` keeps. A caller checks its keys against this list first: a change with a key outside it must never reach the registry, which would drop the key without a word. */
export const PROPERTY_FACTS_FIELD_NAMES: readonly string[] = Object.keys(propertyFactsFields);

const parsePropertyFacts = (input: unknown): Record<string, unknown> => {
  if (!isRecord(input)) return invalid();
  const ref = parseInspectionRef(input);
  const facts = shape(propertyFactsFields, [])(input.facts);
  if (Object.keys(facts).length === 0) return invalid();
  return { inspectionId: ref.inspectionId, facts };
};

export const INSPECTION_PROPERTY_FACTS: CommandDef = {
  op: 'inspection.property-facts',
  method: 'PATCH',
  pathTemplate: '/api/inspections/{id}/property-facts',
  scope: 'inspection',
  idempotency: 'safe_to_repeat',
  // See the pca-narrative note: this route is not one the server's version guard exempts.
  neverBlock: false,
  registryVersion: 1,
  parse: parsePropertyFacts,
  inspectionIdOf: (payload) => idFrom(payload, 'inspectionId'),
  body: (payload) => payload.facts,
  sample: { inspectionId: 'local-1', facts: { yearBuilt: 1990 } },
};

/**
 * The inspector's signature (`POST /api/inspections/{id}/inspector-signature`). The signature is stamped at enqueue, not at replay:
 * `signedAt` is when the inspector signed, and a replay a day later must not move it. The base64 image runs to 500,000 characters on
 * the server's schema, so this command carries its own cap, like the create's snapshot cap.
 */
const parseInspectorSignature = (input: unknown): Record<string, unknown> => {
  if (!isRecord(input)) return invalid();
  const ref = parseInspectionRef(input);
  const signatureBase64 = str(100, 500000)(input.signatureBase64);
  const signedAt = int(1, Number.MAX_SAFE_INTEGER)(input.signedAt);
  return { inspectionId: ref.inspectionId, signatureBase64, signedAt };
};

export const INSPECTION_SIGNATURE: CommandDef = {
  op: 'inspection.inspector-signature',
  method: 'POST',
  pathTemplate: '/api/inspections/{id}/inspector-signature',
  scope: 'inspection',
  idempotency: 'safe_to_repeat',
  // See the pca-narrative note: this route is not one the server's version guard exempts.
  neverBlock: false,
  registryVersion: 1,
  maxPayloadBytes: 524288,
  parse: parseInspectorSignature,
  inspectionIdOf: (payload) => idFrom(payload, 'inspectionId'),
  body: (payload) => ({ signatureBase64: payload.signatureBase64, signedAt: payload.signedAt }),
  sample: { inspectionId: 'local-1', signatureBase64: 'x'.repeat(100), signedAt: 1780000000000 },
};

/**
 * The statutory form's details (`PATCH /api/inspections/{id}/statutory-details`). The bounds are the server's schema: names and
 * addresses to their lengths, the signature day as a civil date or empty to clear it.
 */
const statutoryDetailsFields: Readonly<Record<string, Field>> = {
  inspectorSignatureDate: nullable((value) => (value === '' ? '' : civilDate(value))),
  employeePrintedName: nullable(str(0, 120)),
  ownerName: nullable(str(0, 120)),
  ownerEmail: nullable(str(0, 200)),
  ownerMailingAddress: nullable(str(0, 300)),
  ownerHomePhone: nullable(str(0, 40)),
  ownerWorkPhone: nullable(str(0, 40)),
  ownerCellPhone: nullable(str(0, 40)),
};

/** The keys `inspection.statutory-details` keeps; see the property-facts note above. */
export const STATUTORY_DETAILS_FIELD_NAMES: readonly string[] = Object.keys(statutoryDetailsFields);

const parseStatutoryDetails = (input: unknown): Record<string, unknown> => {
  if (!isRecord(input)) return invalid();
  const ref = parseInspectionRef(input);
  const details = shape(statutoryDetailsFields, [])(input.details);
  if (Object.keys(details).length === 0) return invalid();
  return { inspectionId: ref.inspectionId, details };
};

export const INSPECTION_STATUTORY_DETAILS: CommandDef = {
  op: 'inspection.statutory-details',
  method: 'PATCH',
  pathTemplate: '/api/inspections/{id}/statutory-details',
  scope: 'inspection',
  idempotency: 'safe_to_repeat',
  // See the pca-narrative note: this route is not one the server's version guard exempts.
  neverBlock: false,
  registryVersion: 1,
  parse: parseStatutoryDetails,
  inspectionIdOf: (payload) => idFrom(payload, 'inspectionId'),
  body: (payload) => payload.details,
  sample: { inspectionId: 'local-1', details: { ownerName: 'Pat Example' } },
};

/**
 * The report cover (`PATCH /api/inspections/{id}`, the same route as `inspection.update` with a different body). The cover is the R2 key
 * of a photo belonging to this inspection; null clears it. The route is one the server's version guard exempts, so this never blocks.
 */
const parseCover = (input: unknown): Record<string, unknown> => {
  if (!isRecord(input)) return invalid();
  const ref = parseInspectionRef(input);
  const coverPhotoId = nullable(str(1, 512))(input.coverPhotoId);
  return { inspectionId: ref.inspectionId, coverPhotoId };
};

export const INSPECTION_COVER: CommandDef = {
  op: 'inspection.cover',
  method: 'PATCH',
  pathTemplate: '/api/inspections/{id}',
  scope: 'inspection',
  idempotency: 'safe_to_repeat',
  neverBlock: true,
  registryVersion: 1,
  parse: parseCover,
  inspectionIdOf: (payload) => idFrom(payload, 'inspectionId'),
  body: (payload) => ({ coverPhotoId: payload.coverPhotoId }),
  sample: { inspectionId: 'local-1', coverPhotoId: 'tenant/i1/item_uuid.jpg' },
};

export const DEFAULT_REGISTRY: CommandRegistry = [
  INSPECTION_CREATE,
  INSPECTION_UPDATE,
  INSPECTION_COMPLETE,
  INSPECTION_PCA_NARRATIVE,
  INSPECTION_PROPERTY_FACTS,
  INSPECTION_SIGNATURE,
  INSPECTION_STATUTORY_DETAILS,
  INSPECTION_COVER,
];

export function findCommand(registry: CommandRegistry, op: string): CommandDef | null {
  return registry.find((def) => def.op === op) ?? null;
}

/**
 * The inspection id of a validated payload. Fails closed: an inspection-bound op whose payload holds no
 * well-formed id is refused, so no queued row can ever escape the per-inspection checks with a NULL id.
 */
export function requireInspectionId(def: CommandDef, payload: Payload): string | null {
  const id = def.inspectionIdOf(payload);
  if (def.scope === 'inspection') {
    if (id === null) throw new RegistryError('invalid_inspection_id');
    return id;
  }
  return null;
}

export function payloadBytes(payload: Payload): number {
  return new TextEncoder().encode(JSON.stringify(payload)).byteLength;
}

/**
 * Validates `input` for `op` and returns the cleaned payload together with its inspection id.
 * `newId` supplies device-generated ids (`crypto.randomUUID`). Throws `RegistryError`.
 */
export function validateCommand(registry: CommandRegistry, op: string, input: unknown, newId: () => string): { def: CommandDef; payload: Payload; inspectionId: string | null } {
  const def = findCommand(registry, op);
  if (def === null) throw new RegistryError('unknown_op');
  if (!isRecord(input)) throw new RegistryError('invalid_payload');
  const prepared = def.prepare ? def.prepare(input, newId) : input;
  const payload = def.parse(prepared);
  const inspectionId = requireInspectionId(def, payload);
  const cap = def.maxPayloadBytes ?? MAX_PAYLOAD_BYTES;
  if (payloadBytes(payload) > cap) throw new RegistryError('payload_too_large');
  return { def, payload, inspectionId };
}

/**
 * The route a queued command is replayed to. The inspection id is the validated one substituted into the
 * template; payload text never becomes part of a url.
 */
export function pathFor(def: CommandDef, inspectionId: string | null): string {
  if (!def.pathTemplate.includes('{id}')) return def.pathTemplate;
  if (inspectionId === null || !isLocalId(inspectionId)) throw new RegistryError('invalid_inspection_id');
  return def.pathTemplate.replace('{id}', encodeURIComponent(inspectionId));
}
