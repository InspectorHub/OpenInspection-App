import type { CommandData, CommandResult, ExecuteOptions, FieldCommand, ResultMap } from '@inspectorhub/field-ui';
import type { IsBlocked } from '../offline/blocked';
import { OutboxError } from '../offline/outbox';
import { PCA_NARRATIVE_KEYS, PROPERTY_FACTS_FIELD_NAMES, RegistryError, STATUTORY_DETAILS_FIELD_NAMES, UPDATE_FIELD_NAMES, isLocalId } from '../offline/registry';
import type { Api } from './api-client';
import { executeOnline, saveSettingsOnline } from './commands-online';
import { EditorLoadError } from './editor-data';
import { MESSAGES, blockedResult, failure, needsConnectionResult } from './messages';
import type { UnsentPhotos } from './queued-writes';
import { sanitizeSettingsPatch } from './settings-patch';

/**
 * `FieldDataSource.execute`, routed. Where each command goes:
 *
 *  - `complete` is queued as `inspection.complete`, online or not: the replayer sends it when it can, and the editor
 *    data shows it as done meanwhile.
 *  - `load-scope` is answered from the downloaded results; it is a read of the device, not a request.
 *  - `save-settings` is queued as `inspection.update` when every key of the change is one the registry keeps. The
 *    registry drops every other key without a word, so a change with a key outside its list (a template, for one) must
 *    never reach it. Offline that change needs a connection. Online it is sent whole, unless an earlier write of the
 *    same inspection is still queued: sending past it would apply the writes out of order, so an eligible change is
 *    queued behind it and any other asks the person to try again.
 *  - Five more writes are queued the same way (`save-pca-narrative`, `save-property-facts`, `sign-inspector`,
 *    `save-statutory-details`, `set-cover`): offline, and online behind a write that is still queued, because a create
 *    must land before a patch for the inspection. Each has its own registry entry, and a key outside its list still
 *    needs a connection. The signature is stamped when the inspector signs, not when the row replays.
 *  - Everything else needs a connection offline, and online goes straight to the `/api/*` route. A lookup, a media
 *    upload, a template save and a structural change have no registry entry: a lookup answers nothing to queue, a Blob
 *    is not a form field, a template belongs to no inspection, and a restructure asks the live document to converge.
 *  - `publish` is refused, with no request, while the inspection has photos that are not on the server yet: the report
 *    would leave them out without a word.
 *  - After an online write that succeeded, the cached copy the editor reloads from is refreshed (`afterWrite`), bounded
 *    in time. A refresh that cannot be done does not fail the write; it is reported through `onCacheStale`, because
 *    `CommandResult` is the package's fixed contract and has no place for it.
 *
 * A blocked inspection answers the blocked sentence and no request is made for it.
 */
export interface CommandDeps {
  /**
   * #52 — whether this sign-in may change an existing company template, read at COMMAND TIME. The
   * server already gates the PUT with `templateEdit`; the device must refuse `save-structure-template`
   * back mode with the same answer. A snapshot taken when the editor mounted would keep using a stale
   * answer for a whole session (globals refresh on a 5-minute cadence), wrongly refusing a person who
   * was just granted the capability. Read the cached session context on every command instead; never
   * infer from role alone (per-user overrides exist) and fail closed when unreadable.
   */
  templateEdit(): Promise<boolean>;
  isBlocked: IsBlocked;
  /** Link state, synchronously (`NetworkFlag.isOnline`). */
  isOnline(): boolean;
  /** Queues one write for the signed-in account (`OfflineStack.enqueue`). */
  enqueue(op: string, input: unknown): Promise<unknown>;
  api: Api;
  /** The time stamped on an inspector signature. The assembler must pass a clock anchored to the server's. */
  signedAtMs(): number;
  /** True while this inspection has a write queued or stopped for a person (`hasQueuedWrites`). */
  hasQueuedWrites(inspectionId: string): Promise<boolean>;
  /** Whether this inspection has photos a report would leave out: none, still on their way, or stopped for good (`unsentPhotos`). */
  unsentPhotos(inspectionId: string): Promise<UnsentPhotos>;
  /** Refreshes the cached copy of this inspection (`createAfterWrite`). True when the cache now holds the server's state. */
  afterWrite(inspectionId: string): Promise<boolean>;
  /** The write succeeded but the cache could not be brought up to date: a reload will show the old state. */
  onCacheStale?(inspectionId: string): void;
  /** The downloaded results of one scope (`load(id, scope)` of the editor data). */
  loadScope(inspectionId: string, scope: string): Promise<ResultMap>;
}

/** The commands that, when they cannot be sent, still answer with data the panel reads. */
function offlineAnswer(cmd: FieldCommand): CommandResult<unknown> {
  return cmd.type === 'autofill-property-facts' ? needsConnectionResult({ facts: null, reason: 'REQUEST_FAILED' }) : needsConnectionResult();
}

async function queued(deps: CommandDeps, op: string, input: unknown): Promise<CommandResult<unknown>> {
  try {
    await deps.enqueue(op, input);
    return { ok: true };
  } catch (error) {
    if (error instanceof RegistryError) return failure(MESSAGES.invalidValue);
    if (error instanceof OutboxError && error.code === 'blocked') return blockedResult();
    return failure(MESSAGES.notSaved);
  }
}

async function saveSettings(deps: CommandDeps, inspectionId: string, payload: Record<string, unknown>): Promise<CommandResult<unknown>> {
  const patch = sanitizeSettingsPatch(payload);
  const keys = Object.keys(patch);
  if (keys.length === 0) return { ok: true };
  const eligible = keys.every((key) => UPDATE_FIELD_NAMES.includes(key));
  if (deps.isOnline()) {
    if (!(await deps.hasQueuedWrites(inspectionId))) return refreshed(deps, inspectionId, await saveSettingsOnline(deps.api, inspectionId, patch));
    return eligible ? queued(deps, 'inspection.update', { inspectionId, changes: patch }) : failure(MESSAGES.pendingChanges);
  }
  if (!eligible) return needsConnectionResult();
  return queued(deps, 'inspection.update', { inspectionId, changes: patch });
}

/** After a write that succeeded: bring the cache up to date, bounded, and never let that fail the write. */
async function refreshed(deps: CommandDeps, inspectionId: string, result: CommandResult<unknown>): Promise<CommandResult<unknown>> {
  if (!result.ok) return result;
  let fresh = false;
  try {
    fresh = await deps.afterWrite(inspectionId);
  } catch {
    fresh = false;
  }
  if (!fresh) {
    try {
      deps.onCacheStale?.(inspectionId);
    } catch {
      // A failing listener changes nothing about the write.
    }
  }
  return result;
}

async function loadScope(deps: CommandDeps, inspectionId: string, scope: string): Promise<CommandResult<unknown>> {
  if (scope === '') return { ok: false };
  try {
    return { ok: true, data: { scope, results: await deps.loadScope(inspectionId, scope) } };
  } catch (error) {
    // The loader's own failures carry the actionable sentence (not downloaded yet, cache unreadable, blocked):
    // keep it, chosen by its code so no error text of any kind reaches the screen. Anything unexpected is the
    // generic unavailable sentence.
    if (error instanceof EditorLoadError) {
      switch (error.code) {
        case 'not_downloaded':
          return failure(MESSAGES.notDownloaded);
        case 'unreadable':
          return failure(MESSAGES.cacheUnreadable);
        case 'blocked':
          return failure(MESSAGES.blocked);
        default:
          return failure(MESSAGES.unavailable);
      }
    }
    return failure(MESSAGES.unavailable);
  }
}

/**
 * The five writes the outbox can carry. Queued while offline, and online queued behind a write that is still waiting (a create must
 * land before a patch for the inspection, and a write must not jump one). Returns null when the write should go straight to the
 * server. A change with a key outside the registry's list for it is not queued: the registry would drop the key without a word, so
 * that change needs a connection, like a settings change with a template key. An empty change is a no-op, and an empty signature is
 * the no-op the online path answers too.
 */
async function queueOfflineOrBehind(deps: CommandDeps, inspectionId: string, cmd: FieldCommand): Promise<CommandResult<unknown> | null> {
  let op: string;
  let input: unknown;
  switch (cmd.type) {
    case 'save-pca-narrative': {
      if (cmd.key === '') return { ok: false };
      if (!PCA_NARRATIVE_KEYS.includes(cmd.key)) return needsConnectionResult();
      op = 'inspection.pca-narrative';
      input = { inspectionId, key: cmd.key, value: cmd.value };
      break;
    }
    case 'save-property-facts': {
      const keys = Object.keys(cmd.payload);
      if (keys.length === 0) return { ok: true };
      if (!keys.every((key) => PROPERTY_FACTS_FIELD_NAMES.includes(key))) return needsConnectionResult();
      op = 'inspection.property-facts';
      input = { inspectionId, facts: cmd.payload };
      break;
    }
    case 'sign-inspector': {
      if (cmd.signatureBase64 === '') return { ok: true };
      op = 'inspection.inspector-signature';
      // Stamped when the inspector signs, not when the row replays: a replay a day later must not move the signing time.
      input = { inspectionId, signatureBase64: cmd.signatureBase64, signedAt: deps.signedAtMs() };
      break;
    }
    case 'save-statutory-details': {
      const keys = Object.keys(cmd.payload);
      if (keys.length === 0) return { ok: true };
      if (!keys.every((key) => STATUTORY_DETAILS_FIELD_NAMES.includes(key))) return needsConnectionResult();
      op = 'inspection.statutory-details';
      input = { inspectionId, details: cmd.payload };
      break;
    }
    case 'set-cover': {
      op = 'inspection.cover';
      input = { inspectionId, coverPhotoId: cmd.coverPhotoId === '' ? null : cmd.coverPhotoId };
      break;
    }
    default:
      return null;
  }
  if (!deps.isOnline()) return queued(deps, op, input);
  if (await deps.hasQueuedWrites(inspectionId)) return queued(deps, op, input);
  return null;
}

async function route(deps: CommandDeps, inspectionId: string, cmd: FieldCommand, opts: ExecuteOptions | undefined): Promise<CommandResult<unknown>> {
  switch (cmd.type) {
    case 'complete':
      return queued(deps, 'inspection.complete', { inspectionId });
    case 'load-scope':
      return loadScope(deps, inspectionId, cmd.scope);
    case 'save-settings':
      return saveSettings(deps, inspectionId, cmd.payload);
    case 'save-pca-narrative':
    case 'save-property-facts':
    case 'sign-inspector':
    case 'save-statutory-details':
    case 'set-cover': {
      const first = await queueOfflineOrBehind(deps, inspectionId, cmd);
      if (first !== null) return first;
      break;
    }
    default:
      break;
  }
  if (!deps.isOnline()) return offlineAnswer(cmd);
  // The command layer has no way to ask "publish anyway?", so a report that would silently lack photos is refused.
  if (cmd.type === 'publish') {
    const unsent = await deps.unsentPhotos(inspectionId);
    if (unsent !== 'none') return failure(unsent === 'stuck' ? MESSAGES.publishStuckPhotos : MESSAGES.publishUnsentPhotos);
  }
  const sent = await executeOnline({ api: deps.api, signedAtMs: () => deps.signedAtMs() }, inspectionId, cmd, opts?.idempotencyKey);
  // A lookup writes nothing, so there is nothing for the cache to catch up with.
  return cmd.type === 'autofill-property-facts' ? sent : refreshed(deps, inspectionId, sent);
}

export function createExecutor(deps: CommandDeps): <C extends FieldCommand>(inspectionId: string, cmd: C, opts?: ExecuteOptions) => Promise<CommandResult<CommandData<C>>> {
  // The result's `data` is typed per command by the package; every branch above builds exactly that shape.
  return async <C extends FieldCommand>(inspectionId: string, cmd: C, opts?: ExecuteOptions): Promise<CommandResult<CommandData<C>>> => {
    const result = await decide(deps, inspectionId, cmd, opts);
    return result as CommandResult<CommandData<C>>;
  };
}

async function decide(deps: CommandDeps, inspectionId: string, cmd: FieldCommand, opts: ExecuteOptions | undefined): Promise<CommandResult<unknown>> {
  // #52 — "save back to source" overwrites the shared company template. The server refuses the PUT
  // without templateEdit; refuse here with the same sentence instead of letting the device report a
  // confusing network failure after the modal already promised the change.
  if (cmd.type === 'save-structure-template' && cmd.mode === 'back' && !(await deps.templateEdit())) return failure(MESSAGES.forbidden);
  if (!isLocalId(inspectionId)) return failure(MESSAGES.unavailable);
  if (await deps.isBlocked(inspectionId)) return blockedResult();
  try {
    return await route(deps, inspectionId, cmd, opts);
  } catch (error) {
    if (error instanceof RangeError) return failure(MESSAGES.unavailable);
    return failure(MESSAGES.requestFailed);
  }
}
