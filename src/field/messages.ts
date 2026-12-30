import type { CommandResult } from '@inspectorhub/field-ui';

/**
 * The sentences the editor shows. `CommandResult.error` is displayed verbatim to the inspector, so it is always one
 * of these readable sentences and never an internal code. Code that has to recognise a result uses the predicates
 * below, not the text of the sentence at a call site.
 */
export const MESSAGES = {
  needsConnection: 'This needs an internet connection. Connect and try again.',
  blocked: 'This inspection is being removed from this device and cannot be used right now.',
  unavailable: 'This inspection is not available on this device.',
  notDownloaded: 'This inspection has not finished downloading to this device. Connect to the internet and open it again.',
  notSaved: 'The change could not be stored on this device. Try again.',
  invalidValue: 'One of the values is not valid. Check it and try again.',
  upgradeRequired: 'This version of the app is too old to do that. Update the app and try again.',
  editingOff: 'Editing is turned off until you update the app.',
  serverTooOld: 'This server is too old for this app. Ask your administrator to update it.',
  sessionExpired: 'Your session has expired. Sign in again to continue.',
  forbidden: 'Your account is not allowed to do that.',
  requestFailed: 'The server could not complete that. Try again.',
  tagsNotSynced:
    'Some tag changes you made earlier could not be saved to the server, so they were undone. The tag may have been deleted, or your account may not be allowed to change that inspection. Open the inspection, check its tags, and choose them again if you still need them. If this keeps happening, ask your administrator.',
  outcomeUnknown: 'The app lost contact with the server before it confirmed this change. The change may or may not have been saved, so check before trying again.',
  publishOutcomeUnknown: 'The app lost contact with the server before it confirmed the publish. The report may already be published, and publishing again can create a second revision, so check the report before trying again.',
  deviceLocked: 'This device needs to be verified online before it can send changes.',
  pendingChanges: 'Earlier changes on this inspection are still being sent. Try again in a moment.',
  cacheUnreadable: 'The copy of this inspection on this device could not be read. Connect to the internet and download it again.',
  stillSaving: 'The server is still saving your earlier attempt. Check the inspection before trying again; the change may already be there.',
  publishFailed: 'Could not publish the report. Try again.',
  reopenFailed: 'Could not open the report for editing. Try again.',
  reopenNotCurrent: 'The report was opened for editing, but this device has not received the update yet. Stay connected for a moment, then check again.',
  openRefreshUpdated: 'This inspection changed since it was opened. Reload to see the latest.',
  reportPublished: 'This report is published, so the change was refused. Open it with Edit and republish, then send the change again.',
  publishStuckPhotos: 'Some photos on this inspection could not be uploaded and will not upload by themselves, and a report published now would leave them out. Open Needs attention on the work list to retry or discard them, then publish.',
  publishUnsentPhotos: 'Some photos on this inspection have not finished uploading, and a report published now would leave them out. Wait for them to upload, then publish.',
  structureNotSaved: 'The structure change was not saved. Try again.',
  syncNotConverged: 'Structure saved, but live sync did not converge. Reload to continue editing.',
  noSourceTemplate: 'There is no source template to update.',
  sourceTemplateUnreadable: 'Could not load the source template to update it.',
  sourceTemplateUnnamed: 'The source template has no name.',
  missingItem: 'Missing item.',
  followupNeedsLiveEditing: 'Live editing is not enabled on this deployment, so the follow-up verdict cannot be saved.',
  followupAmbiguous: 'This item appears in more than one unit of this round; the verdict was not recorded.',
  followupNotSaved: 'The follow-up verdict was not saved.',
  instanceNotRecorded: 'Could not record that instance.',
  unreadableAnswer: 'The server sent an answer the app could not read.',
  photoTooLarge: 'This photo is larger than 10 MB and cannot be uploaded.',
  photoTypeUnsupported: 'Only JPEG, PNG and HEIC photos can be uploaded.',
  photoNotPrepared: 'The photo could not be prepared for upload. Try again.',
  photoUnreadable: 'That photo could not be read. Pick it again.',
  photoUploadFailed: 'The photo could not be uploaded. Try again.',
  photoKeptNotAdded: 'The photo is saved on this device, but it has not been added to the inspection.',
  photoGone: 'The photo this change belongs to is no longer in the inspection.',
  photoKept: 'The photo is saved on this device but has not been uploaded yet.',
  photoKeptDefect: 'The photo is saved on this device but has not been uploaded or added to the defect yet.',
  cropKept: 'The crop is saved on this device but has not been uploaded yet.',
  annotationKept: 'The annotation is saved on this device but has not been uploaded yet.',
  unreachable: 'The app could not reach the server. Try again.',
  videoRemovalUnavailable: 'Removing a video is not available in the app yet.',
  videoTooLarge: 'This video is larger than 200 MB and cannot be uploaded.',
  videoTypeUnsupported: 'Only MP4 and QuickTime videos can be uploaded.',
  videoDiskFull: 'There is not enough free space on this device to keep the video.',
  posterNotSaved: 'The poster frame was not saved.',
  videoNotPrepared:'The video could not be prepared for upload. Try again.',
  prefsNotSaved: 'The preferences were not saved.',
  commentNotSaved: 'The comment was not saved.',
  aiUnavailable: 'AI writing assistance is unavailable right now.',
  recallUnavailable: 'The recall check is unavailable right now.',
  waitForSync: 'Wait for your changes to finish syncing, then try again.',
  linkNotOpened: 'The link could not be opened.',
  linkBlocked:'Only secure links can be opened from the app.',
} as const;

export function needsConnectionResult<D = undefined>(data?: D): CommandResult<D> {
  return data === undefined ? { ok: false, error: MESSAGES.needsConnection } : { ok: false, error: MESSAGES.needsConnection, data };
}

export function blockedResult(): CommandResult {
  return { ok: false, error: MESSAGES.blocked };
}

/** Like `failure`, typed for any command's data: a refusal never carries any. */
export function failureOf<D>(error: string): CommandResult<D> {
  return { ok: false, error };
}

export function blockedOf<D>(): CommandResult<D> {
  return { ok: false, error: MESSAGES.blocked };
}

export function failure(error: string): CommandResult {
  return { ok: false, error };
}

/** True for a result that asks the person to connect. The one place that knows how such a result looks. */
export function isNeedsConnection(result: CommandResult<unknown>): boolean {
  return !result.ok && result.error === MESSAGES.needsConnection;
}

/** The notice for photos kept on the device after an upload failed; the count is shown only when more than one was kept. */
export function photosKeptMessage(kind: 'item' | 'defect' | 'crop' | 'annotate', count: number): string {
  if (count <= 1) return kind === 'defect' ? MESSAGES.photoKeptDefect : kind === 'crop' ? MESSAGES.cropKept : kind === 'annotate' ? MESSAGES.annotationKept : MESSAGES.photoKept;
  if (kind === 'defect') return `${count} photos are saved on this device but have not been uploaded or added to their defects yet.`;
  if (kind === 'crop') return `${count} crops are saved on this device but have not been uploaded yet.`;
  if (kind === 'annotate') return `${count} annotations are saved on this device but have not been uploaded yet.`;
  return `${count} photos are saved on this device but have not been uploaded yet.`;
}
