import { safeClientHeaders } from '../auth/client-headers';
import { FORMAT_LOCALE } from '../platform/format-locale';
import type { Http } from '../auth/http';
import type { TokenManager } from '../auth/tokens';

/**
 * The workbench's online API: booking, schedule, inspection detail and report
 * delivery against the same server routes the web app uses, with the same
 * operation logic (the same create fields, publish readiness, and recipient
 * rules). The editor's offline paths do not come through here.
 *
 * Answers are parsed defensively: a field of the wrong shape is dropped or
 * the whole answer is refused as invalid, and no text the server sent is ever
 * carried into an error the screen shows — failures are fixed kinds the UI
 * words itself.
 */

export type HubFailureKind = 'unreachable' | 'auth' | 'refused' | 'invalid' | 'server';

export class HubError extends Error {
  readonly kind: HubFailureKind;
  readonly status: number | null;
  /**
   * The server's machine-readable error code, when it sent one. A code is
   * not server text for the screen: it is how a refusal that needs a
   * question back (an unconfirmed overpayment) is told apart from a plain
   * failure without reading the English message.
   */
  readonly code: string | null;
  constructor(kind: HubFailureKind, status: number | null = null, code: string | null = null) {
    super(kind);
    this.name = 'HubError';
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

export interface TemplateOption {
  id: string;
  name: string;
  retired: boolean;
}

export interface ServiceOption {
  id: string;
  name: string;
  /** Catalog price in cents, or null when the caller's role does not see prices. */
  priceCents: number | null;
}

export interface ContactOption {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface ScheduleEntry {
  id: string;
  address: string;
  clientName: string | null;
  status: string;
  /** Civil day, YYYY-MM-DD. */
  date: string;
  publishedVersionNumber: number | null;
  /** Epoch-ms scheduled start when the server carries one; null for a day-only booking. */
  startMs: number | null;
  /** The full date value as sent, which may carry a time suffix. */
  rawDate: string;
  /** The lead inspector's user id, or null when unassigned (or the server did not say). */
  inspectorId: string | null;
  inspectorName: string | null;
}

export interface CreateInspectionInput {
  propertyAddress: string;
  templateId: string;
  clientName: string;
  clientEmail?: string;
  clientPhone?: string;
  /** ISO datetime the job is scheduled for. */
  date?: string;
  serviceIds?: string[];
}

export interface HubDetail {
  id: string;
  address: string;
  clientName: string | null;
  clientEmail: string | null;
  clientPhone: string | null;
  status: string;
  reportStatus: string;
  date: string | null;
  inspectorName: string | null;
  inspectorId: string | null;
  /**
   * The inspection's invoice as the hub aggregate carries it, or null when
   * there is none — or when the caller's role does not see company finance,
   * in which case the server withholds the block and its pay link alike.
   * `payUrl` is the tokenised link the client pays through; the server only
   * mints it for a sent or part-paid invoice.
   */
  invoice: HubInvoice | null;
  services: { id: string; name: string }[];
  paymentStatus: string;
  paymentRequired: boolean;
  agreementRequired: boolean;
  /** True when an agreement request has been signed; null when none was sent. */
  agreementSigned: boolean | null;
  publishReady: boolean;
  publishBlockingCount: number;
  reports: { id: string; title: string; status: string; publishedAt: string | null }[];
}

export type RecipientRole = 'client' | 'agent_buyer' | 'agent_listing';

export interface Recipient {
  contactId: string | null;
  name: string;
  role: RecipientRole;
  /** The role-profile key the send routes expect. */
  roleKey: string;
  email: string | null;
  phone: string | null;
}

export interface DeliveryRecord {
  id: string;
  channel: string;
  recipient: string;
  status: string;
  roleLabel: string | null;
  sendAt: number;
  deliveredAt: number | null;
}

export interface MessageThread {
  contactId: string;
  contactName: string | null;
  contactEmail: string | null;
  lastBody: string;
  /** Who wrote the newest message: 'inspector' for staff, anything else for the counterparty. */
  lastFromRole: string;
  lastAt: number;
  unread: number;
}

export interface ThreadMessage {
  id: string;
  inspectionId: string | null;
  propertyAddress: string | null;
  fromRole: string;
  fromName: string | null;
  body: string;
  /** Files carried by the message, as the thread lists them. */
  attachments: MessageAttachment[];
  createdAt: number;
  readAt: number | null;
}

/** One file on a message, as shown in the thread. The bytes come from `downloadMessageAttachment`. */
export interface MessageAttachment {
  id: string;
  name: string;
  size: number;
  type: string;
}

/**
 * The descriptor an upload answers with; posting it back with the message
 * attaches the file. Only the id and key are believed by the server.
 */
export interface MessageAttachmentDescriptor extends MessageAttachment {
  key: string;
  uploadedAt: number;
}

export interface MessageConversation {
  contactId: string;
  contactName: string | null;
  contactEmail: string | null;
  messages: ThreadMessage[];
}

export interface ContactSummary {
  id: string;
  type: string;
  name: string;
  email: string | null;
  phone: string | null;
  agency: string | null;
  inspectionCount: number | null;
}

export interface ContactDetail {
  contact: ContactSummary & {
    notes: string | null;
    /** The contact's stated language preference (BCP-47); null when they have not said. */
    locale: string | null;
  };
  inspections: { id: string; address: string; date: string; status: string }[];
  inspectionCount: number;
}

export type ContactType = 'client' | 'agent' | 'other';

/**
 * What the add/edit contact form collects — the same fields as the web
 * app's contact dialog. Empty optional fields travel as explicit nulls, so
 * clearing one in the form clears it on the server; `locale: null` is the
 * deliberate "not set", never English.
 */
export interface ContactInput {
  type: ContactType;
  name: string;
  email: string | null;
  phone: string | null;
  agency: string | null;
  locale: string | null;
}

export interface TrashedInspection {
  id: string;
  address: string;
  /** The appointment status it had when it was deleted; restoring returns it unchanged. */
  status: string;
  /** ISO instant it was deleted. */
  deletedAt: string;
  deletedByName: string | null;
  /** ISO instant it will be permanently purged if it is not restored first. */
  purgeAt: string;
}

export interface TrashList {
  inspections: TrashedInspection[];
  /** How long a deleted inspection stays restorable. */
  retentionDays: number;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface HubInvoice {
  id: string;
  status: string;
  amountCents: number;
  /** Cumulative amount received; null when no figure was recorded. */
  amountPaidCents: number | null;
  currency: string;
  payUrl: string | null;
  /** Why there is no pay link, when the viewer could act on the reason. */
  payUrlUnavailable: string | null;
}

export interface InvoiceSummary {
  id: string;
  inspectionId: string | null;
  /** The number the customer sees; null on rows that predate numbering. */
  invoiceNumber: number | null;
  clientName: string | null;
  clientEmail: string | null;
  amountCents: number;
  amountPaidCents: number | null;
  lineItems: { description: string; amountCents: number }[];
  dueDate: string | null;
  notes: string | null;
  sentAt: string | null;
  paidAt: string | null;
  createdAt: string | null;
  status: string;
  currency: string;
}

/** One row of an invoice's payment ledger, as the shared payments dialog reads it. */
export interface PaymentLedgerRow {
  id: string;
  kind: 'deposit' | 'balance' | 'adjustment' | 'refund';
  amountCents: number;
  method: string;
  provider: string | null;
  note: string | null;
  /** ISO instant the money moved, not when the row was written. */
  occurredAt: string;
  recordedBy: string | null;
  recordedByName: string | null;
  refundsId: string | null;
}

/** Money received outside the system, recorded by hand on site. Card is not recordable: those rows come from the provider. */
export interface RecordPaymentInput {
  amountCents: number;
  method: 'cash' | 'check' | 'offline' | 'other';
  /** ISO instant the money moved, built from the picked day in the company timezone. */
  occurredAt: string;
  note: string | null;
  allowOverpayment: boolean;
}

/**
 * What recording a payment needs from the session: the company's timezone
 * (the date on a payment is a financial record, so the day picked on site
 * is read in the company's zone, never the phone's) and whether this
 * person may manage company finance at all.
 */
export interface FinanceContext {
  companyTimeZone: string;
  canManageFinance: boolean;
}


/** One signer on the inspection's agreement envelope, as the on-site surface lists them. */
export interface AgreementSigner {
  id: string;
  name: string;
  email: string;
  role: string;
  /** pending / sent / viewed / signed / declined / expired (display status). */
  status: string;
}

/**
 * The on-site signing surface: the pinned agreement snapshot the signer
 * reads, the envelope's signers, and the platform language disclosure
 * that sits beside the agreement (served by the server so the app shows
 * the current copy, never its own). Null when no agreement template
 * exists yet.
 */
export interface OnSiteAgreement {
  name: string;
  content: string;
  signers: AgreementSigner[];
  disclosure: { label: string; html: string } | null;
}

export interface SignAgreementInput {
  signerId: string;
  /** PNG data-URL of the drawn signature. */
  signatureBase64: string;
  onBehalfOf?: string;
  onBehalfDisclaimer?: string;
}

export interface InspectorOption {
  id: string;
  email: string;
  role: string;
}

export interface UserProfile {
  name: string | null;
  email: string;
  phone: string | null;
  signatureEnabled: boolean;
  /** Per-user display timezone (IANA); null inherits the company's. */
  timezone: string | null;
  dateFormat: string | null;
  timeFormat: string | null;
}

export interface ProfilePatch {
  name?: string;
  phone?: string;
  signatureEnabled?: boolean;
  /** Empty string clears the override (inherit the company setting). */
  timezone?: string;
  dateFormat?: string;
  timeFormat?: string;
}

export type NotificationChannel = 'email' | 'sms' | 'in_app' | 'push';

export interface NotificationPreferences {
  /** Cannot be switched off; shown with the channels they use. */
  alwaysSent: { id: string; label: string; channels: string[] }[];
  /**
   * `push` is null when the server does not offer the channel yet (an older
   * server answers without it): the choice is not shown and never written,
   * rather than shown off and refused on save.
   */
  youChoose: {
    id: string;
    label: string;
    channels: Record<Exclude<NotificationChannel, 'push'>, boolean> & { push: boolean | null };
  }[];
}

export interface SendOutcome {
  sentTo: string[];
  /** Who the send did not reach, with the server's reason for each. */
  skipped: { recipient: string; reason: string; outcome: 'skipped' | 'failed' }[];
}

export interface HubApi {
  listTemplates(): Promise<TemplateOption[]>;
  listServices(): Promise<ServiceOption[]>;
  searchContacts(query: string): Promise<ContactOption[]>;
  listSchedule(dateFrom: string, dateTo: string): Promise<ScheduleEntry[]>;
  createInspection(input: CreateInspectionInput): Promise<{ id: string }>;
  getDetail(inspectionId: string): Promise<HubDetail>;
  listRecipients(inspectionId: string): Promise<Recipient[]>;
  listDeliveries(inspectionId: string): Promise<DeliveryRecord[]>;
  publish(inspectionId: string): Promise<void>;
  retract(inspectionId: string): Promise<void>;
  sendReport(inspectionId: string, recipients: Recipient[]): Promise<SendOutcome>;
  sendSms(inspectionId: string, recipients: Recipient[]): Promise<SendOutcome>;
  reschedule(inspectionId: string, startMs: number): Promise<void>;
  listThreads(): Promise<MessageThread[]>;
  getThread(contactId: string): Promise<MessageConversation>;
  sendMessage(contactId: string, body: string, attachments?: MessageAttachmentDescriptor[]): Promise<void>;
  /** Uploads one file into the contact thread; the descriptor attaches it to the next message sent there. */
  uploadMessageAttachment(contactId: string, file: File): Promise<MessageAttachmentDescriptor>;
  /** The attachment's bytes, for handing to the system viewer. */
  downloadMessageAttachment(contactId: string, attachmentId: string): Promise<Uint8Array>;
  /**
   * Registers this device for push with the signed-in workspace.
   * `pushConfigured` is false when the server has no push credentials for
   * this platform: the registration is stored, but nothing will arrive
   * until the server is configured.
   */
  registerPushDevice(platform: 'android' | 'ios', token: string): Promise<{ registered: boolean; pushConfigured: boolean }>;
  /** Drops this device's registration for the signed-in workspace (sign-out). */
  unregisterPushDevice(token: string): Promise<void>;
  unreadMessageCount(): Promise<number>;
  listContacts(query: string): Promise<ContactSummary[]>;
  getContact(contactId: string): Promise<ContactDetail>;
  /**
   * Creates a contact. Refused (409) when an active contact in the company
   * already holds that email; refused (403) without the manage-contacts
   * permission.
   */
  createContact(input: ContactInput): Promise<{ id: string }>;
  /**
   * Saves the contact form over an existing contact. An agent's email is
   * frozen server-side — a new value is ignored, because it identifies the
   * agent across companies.
   */
  updateContact(contactId: string, input: ContactInput): Promise<void>;
  /**
   * The recycle bin: inspections deleted within the retention window,
   * newest deletion first. Refused (403) for staff and for anyone without
   * the delete permission; an inspector sees only the inspections they lead.
   */
  listTrash(): Promise<TrashList>;
  /** Brings a binned inspection back exactly as it was when it was deleted. */
  restoreTrashed(inspectionId: string): Promise<void>;
  /** Erases a binned inspection and everything stored with it, now. Cannot be undone. */
  purgeTrashed(inspectionId: string): Promise<void>;
  listNotifications(): Promise<AppNotification[]>;
  unreadNotificationCount(): Promise<number>;
  markNotificationsRead(ids: string[]): Promise<void>;
  markAllNotificationsRead(): Promise<void>;
  listInvoices(): Promise<InvoiceSummary[]>;
  /**
   * Resolves or creates the inspection's invoice, marks it sent and emails
   * the client the payment link — the web hub's Request payment action.
   * Refuses (409) when already paid, (422) with no client email or amount.
   */
  requestPayment(inspectionId: string): Promise<{ status: string; amountCents: number | null }>;
  /** The company timezone and finance permission for the payments dialog; see FinanceContext. */
  getFinanceContext(): Promise<FinanceContext>;
  /** Every ledger row on one invoice, oldest movement first. Refused without company finance. */
  listInvoicePayments(invoiceId: string): Promise<PaymentLedgerRow[]>;
  /**
   * Appends one ledger row for money received outside the system. Refuses
   * (422, code `overpayment_unconfirmed`) an amount over the outstanding
   * balance until `allowOverpayment` confirms it, and (409) a void invoice.
   */
  recordInvoicePayment(invoiceId: string, input: RecordPaymentInput): Promise<PaymentLedgerRow>;
  /** Corrects a mistyped payment by appending a reversing row; the original stays. */
  correctInvoicePayment(
    invoiceId: string,
    paymentId: string,
    input: { correctedAmountCents: number; reason: string },
  ): Promise<PaymentLedgerRow>;
  /**
   * The on-site signing surface for one inspection. Fetching it
   * find-or-creates the signing envelope, so it is gated like sending:
   * refused (403) when the caller is not on the inspection and does not
   * hold scheduleOthers. Null when no agreement template exists yet.
   */
  getAgreement(inspectionId: string): Promise<OnSiteAgreement | null>;
  /**
   * Records a signature drawn on this device against the envelope's
   * signer — the same record the emailed link would have produced.
   * Signing again for an already-signed signer answers success without
   * recording anything new; a declined or expired signer refuses (409).
   */
  signAgreement(inspectionId: string, input: SignAgreementInput): Promise<{ alreadySigned: boolean }>;
  /** The assignee picker's list; refused without the schedule-others capability. */
  listInspectors(): Promise<InspectorOption[]>;
  /** Reassign the lead inspector (null unassigns), keeping the booked start. */
  reassign(inspectionId: string, startMs: number, leadInspectorId: string | null): Promise<void>;
  getProfile(): Promise<UserProfile>;
  updateProfile(patch: ProfilePatch): Promise<void>;
  getNotificationPreferences(): Promise<NotificationPreferences>;
  setNotificationPreference(classId: string, channel: NotificationChannel, enabled: boolean): Promise<void>;
}

export interface HubApiDeps {
  http: Http;
  tokens: Pick<TokenManager, 'getAccessToken'>;
  origin: string;
  clientHeaders?: Record<string, string>;
}

/** The recipients route names roles one way; the send routes key them another. */
const ROLE_KEYS: Record<RecipientRole, string> = {
  client: 'client',
  agent_buyer: 'buyer_agent',
  agent_listing: 'listing_agent',
};

const MAX_BYTES = 1_000_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function bool(value: unknown): boolean {
  return value === true;
}

function dataOf(json: unknown): unknown {
  if (!isRecord(json) || json.success !== true || !('data' in json)) throw new HubError('invalid');
  return json.data;
}

function arrayOf(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new HubError('invalid');
  return value.filter(isRecord);
}

export function createHubApi(deps: HubApiDeps): HubApi {
  const headers = safeClientHeaders(deps.clientHeaders ?? {});

  async function request(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<unknown> {
    const token = await deps.tokens.getAccessToken(deps.origin).catch(() => null);
    if (token === null) throw new HubError('auth');
    let res;
    try {
      res = await deps.http.request({
        url: `${deps.origin}${path}`,
        method,
        headers: {
          ...headers,
          Authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        maxBytes: MAX_BYTES,
      });
    } catch {
      throw new HubError('unreachable');
    }
    if (res.status === 401) throw new HubError('auth', res.status);
    if (res.status === 403 || res.status === 400 || res.status === 404 || res.status === 409 || res.status === 422 || res.status === 429) {
      throw new HubError('refused', res.status, errorCodeOf(res.json));
    }
    if (res.status < 200 || res.status >= 300) throw new HubError('server', res.status);
    return res.json;
  }

  /** The same answer rules as `request`, for an upload or a binary download. */
  async function rawRequest(
    method: 'GET' | 'POST',
    path: string,
    options: { form?: FormData; binary?: boolean; maxBytes: number },
  ): Promise<{ json: unknown; bytes: Uint8Array | null }> {
    const token = await deps.tokens.getAccessToken(deps.origin).catch(() => null);
    if (token === null) throw new HubError('auth');
    let res;
    try {
      res = await deps.http.request({
        url: `${deps.origin}${path}`,
        method,
        headers: { ...headers, Authorization: `Bearer ${token}` },
        ...(options.form === undefined ? {} : { form: options.form }),
        ...(options.binary === true ? { binary: true } : {}),
        maxBytes: options.maxBytes,
      });
    } catch {
      throw new HubError('unreachable');
    }
    if (res.status === 401) throw new HubError('auth', res.status);
    if (res.status === 403 || res.status === 400 || res.status === 404 || res.status === 409 || res.status === 413 || res.status === 422 || res.status === 429) {
      throw new HubError('refused', res.status, errorCodeOf(res.json));
    }
    if (res.status < 200 || res.status >= 300) throw new HubError('server', res.status);
    return { json: res.json, bytes: res.bytes ?? null };
  }

  return {
    async listTemplates() {
      const data = dataOf(await request('GET', '/api/inspections/templates?limit=100'));
      return arrayOf(data).flatMap((row) => {
        const id = str(row.id);
        const name = str(row.name);
        if (id === null || name === null) return [];
        return [{ id, name, retired: row.retiredAt !== null && row.retiredAt !== undefined }];
      });
    },

    async listServices() {
      const data = dataOf(await request('GET', '/api/services'));
      return arrayOf(data).flatMap((row) => {
        const id = str(row.id);
        const name = str(row.name);
        if (id === null || name === null) return [];
        return [{ id, name, priceCents: num(row.price) }];
      });
    },

    async searchContacts(query) {
      const params = new URLSearchParams({ type: 'client', limit: '20' });
      if (query.trim().length > 0) params.set('search', query.trim());
      const data = dataOf(await request('GET', `/api/contacts?${params.toString()}`));
      return arrayOf(data).flatMap((row) => {
        const id = str(row.id);
        const name = str(row.name);
        if (id === null || name === null) return [];
        return [{ id, name, email: strOrNull(row.email), phone: strOrNull(row.phone) }];
      });
    },

    async listSchedule(dateFrom, dateTo) {
      const params = new URLSearchParams({ dateFrom, dateTo, limit: '100' });
      const data = dataOf(await request('GET', `/api/inspections?${params.toString()}`));
      return arrayOf(data).flatMap((row) => {
        const id = str(row.id);
        const address = str(row.propertyAddress);
        const date = str(row.date);
        if (id === null || address === null || date === null) return [];
        return [
          {
            id,
            address,
            clientName: strOrNull(row.clientName),
            status: str(row.status) ?? '',
            date: date.slice(0, 10),
            publishedVersionNumber: num(row.publishedVersionNumber),
            startMs: num(row.scheduledStartMs),
            rawDate: date,
            inspectorId: strOrNull(row.inspectorId),
            inspectorName: strOrNull(row.inspectorName),
          },
        ];
      });
    },

    async createInspection(input) {
      const body: Record<string, unknown> = {
        propertyAddress: input.propertyAddress,
        templateId: input.templateId,
        clientName: input.clientName,
        client: {
          name: input.clientName,
          ...(input.clientEmail ? { email: input.clientEmail } : {}),
          ...(input.clientPhone ? { phone: input.clientPhone } : {}),
        },
      };
      if (input.clientEmail) body.clientEmail = input.clientEmail;
      if (input.clientPhone) body.clientPhone = input.clientPhone;
      if (input.date) body.date = input.date;
      if (input.serviceIds && input.serviceIds.length > 0) body.serviceIds = input.serviceIds;
      const data = dataOf(await request('POST', '/api/inspections', body));
      const inspection = isRecord(data) && isRecord(data.inspection) ? data.inspection : null;
      const id = inspection === null ? null : str(inspection.id);
      if (id === null) throw new HubError('invalid');
      return { id };
    },

    async getDetail(inspectionId) {
      const data = dataOf(await request('GET', `/api/inspections/${encodeURIComponent(inspectionId)}/hub`));
      if (!isRecord(data) || !isRecord(data.inspection)) throw new HubError('invalid');
      const row = data.inspection;
      const id = str(row.id);
      const address = str(row.propertyAddress);
      if (id === null || address === null) throw new HubError('invalid');
      const people = isRecord(data.people) ? data.people : {};
      const inspector = isRecord(people.inspector) ? people.inspector : null;
      const readiness = isRecord(data.publishReadiness) ? data.publishReadiness : {};
      const agreementRequests = Array.isArray(data.agreementRequests) ? data.agreementRequests.filter(isRecord) : [];
      const services = Array.isArray(data.services) ? data.services.filter(isRecord) : [];
      const reports = Array.isArray(data.reports) ? data.reports.filter(isRecord) : [];
      return {
        id,
        address,
        clientName: strOrNull(row.clientName),
        clientEmail: strOrNull(row.clientEmail),
        clientPhone: strOrNull(row.clientPhone),
        status: str(row.status) ?? '',
        reportStatus: str(row.reportStatus) ?? '',
        date: strOrNull(row.date),
        inspectorName: inspector === null ? null : strOrNull(inspector.name),
        inspectorId: (inspector === null ? null : strOrNull(inspector.id)) ?? strOrNull(row.inspectorId),
        invoice: hubInvoice(data.invoice),
        services: services.flatMap((service) => {
          const serviceId = str(service.id);
          const name = str(service.name);
          return serviceId === null || name === null ? [] : [{ id: serviceId, name }];
        }),
        paymentStatus: str(row.paymentStatus) ?? '',
        paymentRequired: bool(row.paymentRequired),
        agreementRequired: bool(row.agreementRequired),
        agreementSigned:
          agreementRequests.length === 0 ? null : agreementRequests.some((entry) => entry.status === 'signed' || entry.signedAt !== null),
        publishReady: bool(readiness.ready),
        publishBlockingCount: num(readiness.blockingCount) ?? 0,
        reports: reports.flatMap((report) => {
          const reportId = str(report.id);
          const title = str(report.title);
          if (reportId === null || title === null) return [];
          return [{ id: reportId, title, status: str(report.status) ?? '', publishedAt: strOrNull(report.publishedAt) }];
        }),
      };
    },

    async listRecipients(inspectionId) {
      const data = dataOf(await request('GET', `/api/inspections/${encodeURIComponent(inspectionId)}/recipients`));
      return arrayOf(data).flatMap((row) => {
        const name = str(row.name);
        const role = row.role;
        if (name === null || (role !== 'client' && role !== 'agent_buyer' && role !== 'agent_listing')) return [];
        return [
          {
            contactId: strOrNull(row.contactId),
            name,
            role,
            roleKey: ROLE_KEYS[role],
            email: strOrNull(row.email),
            phone: strOrNull(row.phone),
          },
        ];
      });
    },

    async listDeliveries(inspectionId) {
      const data = dataOf(await request('GET', `/api/inspections/${encodeURIComponent(inspectionId)}/communication`));
      if (!isRecord(data) || !Array.isArray(data.deliveries)) throw new HubError('invalid');
      return data.deliveries.filter(isRecord).flatMap((row) => {
        const id = str(row.id);
        const recipient = str(row.recipient);
        const sendAt = num(row.sendAt);
        if (id === null || recipient === null || sendAt === null) return [];
        return [
          {
            id,
            channel: str(row.channel) ?? '',
            recipient,
            status: str(row.status) ?? '',
            roleLabel: strOrNull(row.roleLabel),
            sendAt,
            deliveredAt: num(row.deliveredAt),
          },
        ];
      });
    },

    async publish(inspectionId) {
      await request('POST', `/api/inspections/${encodeURIComponent(inspectionId)}/publish`, {});
    },

    async retract(inspectionId) {
      await request('POST', `/api/inspections/${encodeURIComponent(inspectionId)}/unpublish`, {});
    },

    async sendReport(inspectionId, recipients) {
      const data = dataOf(
        await request('POST', `/api/inspections/${encodeURIComponent(inspectionId)}/send-report-pdf`, {
          recipients: recipients.map((recipient) => ({
            ...(recipient.contactId === null ? { email: recipient.email } : { contactId: recipient.contactId }),
            roleKey: recipient.roleKey,
          })),
          channels: ['email'],
        }),
      );
      return sendOutcome(data);
    },

    async sendSms(inspectionId, recipients) {
      const data = dataOf(
        await request('POST', `/api/inspections/${encodeURIComponent(inspectionId)}/send-sms`, {
          recipients: recipients.flatMap((recipient) =>
            recipient.contactId === null ? [] : [{ contactId: recipient.contactId, roleKey: recipient.roleKey }],
          ),
        }),
      );
      return sendOutcome(data);
    },
    async reschedule(inspectionId, startMs) {
      await request('PATCH', `/api/inspections/${encodeURIComponent(inspectionId)}/schedule`, { scheduledStartMs: startMs });
    },

    async listThreads() {
      const data = dataOf(await request('GET', '/api/messages/threads'));
      return arrayOf(data).flatMap((row) => {
        const contactId = str(row.contactId);
        const lastAt = num(row.lastAt);
        if (contactId === null || lastAt === null) return [];
        return [{
          contactId,
          contactName: strOrNull(row.contactName),
          contactEmail: strOrNull(row.contactEmail),
          lastBody: typeof row.lastBody === 'string' ? row.lastBody : '',
          lastFromRole: str(row.lastFromRole) ?? '',
          lastAt,
          unread: num(row.unread) ?? 0,
        }];
      });
    },

    async getThread(contactId) {
      const data = dataOf(await request('GET', `/api/messages/threads/${encodeURIComponent(contactId)}`));
      if (!isRecord(data) || !isRecord(data.contact) || !Array.isArray(data.messages)) throw new HubError('invalid');
      const contact = data.contact;
      return {
        contactId: str(contact.contactId) ?? contactId,
        contactName: strOrNull(contact.name),
        contactEmail: strOrNull(contact.email),
        messages: data.messages.filter(isRecord).flatMap((row) => {
          const id = str(row.id);
          const createdAt = epochMs(row.createdAt);
          if (id === null || createdAt === null || typeof row.body !== 'string') return [];
          return [{
            id,
            inspectionId: strOrNull(row.inspectionId),
            propertyAddress: strOrNull(row.propertyAddress),
            fromRole: str(row.fromRole) ?? '',
            fromName: strOrNull(row.fromName),
            body: row.body,
            attachments: messageAttachments(row.attachments),
            createdAt,
            readAt: epochMs(row.readAt),
          }];
        }),
      };
    },

    async sendMessage(contactId, body, attachments) {
      await request('POST', `/api/messages/threads/${encodeURIComponent(contactId)}`, {
        body,
        ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
      });
    },

    async uploadMessageAttachment(contactId, file) {
      const form = new FormData();
      form.append('file', file);
      const { json } = await rawRequest(
        'POST', `/api/messages/threads/${encodeURIComponent(contactId)}/upload`,
        { form, maxBytes: MAX_BYTES },
      );
      const data = dataOf(json);
      if (!isRecord(data)) throw new HubError('invalid');
      const id = str(data.id);
      const key = str(data.key);
      if (id === null || key === null) throw new HubError('invalid');
      return {
        id,
        key,
        name: str(data.name) ?? file.name,
        size: num(data.size) ?? file.size,
        type: str(data.type) ?? file.type,
        uploadedAt: num(data.uploadedAt) ?? Date.now(),
      };
    },

    async downloadMessageAttachment(contactId, attachmentId) {
      const { bytes } = await rawRequest(
        'GET',
        `/api/messages/threads/${encodeURIComponent(contactId)}/attachments/${encodeURIComponent(attachmentId)}`,
        // The server's attachment cap is 10 MB; a little headroom, no more.
        { binary: true, maxBytes: 11 * 1024 * 1024 },
      );
      if (bytes === null) throw new HubError('invalid');
      return bytes;
    },

    async registerPushDevice(platform, token) {
      const data = dataOf(await request('POST', '/api/notifications/devices', { platform, token }));
      if (!isRecord(data)) throw new HubError('invalid');
      return { registered: data.registered === true, pushConfigured: data.pushConfigured === true };
    },

    async unregisterPushDevice(token) {
      await request('POST', '/api/notifications/devices/unregister', { token });
    },

    async unreadMessageCount() {
      const data = dataOf(await request('GET', '/api/messages/unread-count'));
      return isRecord(data) ? (num(data.count) ?? 0) : 0;
    },

    async listContacts(query) {
      const params = new URLSearchParams({ limit: '50' });
      if (query.trim().length > 0) params.set('search', query.trim());
      const data = dataOf(await request('GET', `/api/contacts?${params.toString()}`));
      return arrayOf(data).flatMap((row) => {
        const summary = contactSummary(row);
        return summary === null ? [] : [summary];
      });
    },

    async getContact(contactId) {
      const data = dataOf(await request('GET', `/api/contacts/${encodeURIComponent(contactId)}`));
      if (!isRecord(data) || !isRecord(data.contact)) throw new HubError('invalid');
      const summary = contactSummary(data.contact);
      if (summary === null) throw new HubError('invalid');
      const stats = isRecord(data.stats) ? data.stats : {};
      const inspections = Array.isArray(data.inspections) ? data.inspections.filter(isRecord) : [];
      return {
        contact: { ...summary, notes: strOrNull(data.contact.notes), locale: strOrNull(data.contact.locale) },
        inspections: inspections.flatMap((row) => {
          const id = str(row.id);
          const address = str(row.propertyAddress);
          if (id === null || address === null) return [];
          return [{ id, address, date: str(row.date) ?? '', status: str(row.status) ?? '' }];
        }),
        inspectionCount: num(stats.inspectionCount) ?? inspections.length,
      };
    },

    async createContact(input) {
      const data = dataOf(await request('POST', '/api/contacts', input));
      const contact = isRecord(data) && isRecord(data.contact) ? data.contact : null;
      const id = contact === null ? null : str(contact.id);
      if (id === null) throw new HubError('invalid');
      return { id };
    },

    async updateContact(contactId, input) {
      await request('PUT', `/api/contacts/${encodeURIComponent(contactId)}`, input);
    },

    async listTrash() {
      const data = dataOf(await request('GET', '/api/inspections/trash'));
      if (!isRecord(data) || !Array.isArray(data.inspections)) throw new HubError('invalid');
      return {
        inspections: data.inspections.filter(isRecord).flatMap((row) => {
          const id = str(row.id);
          const address = str(row.propertyAddress);
          const deletedAt = str(row.deletedAt);
          const purgeAt = str(row.purgeAt);
          if (id === null || address === null || deletedAt === null || purgeAt === null) return [];
          return [{
            id,
            address,
            status: str(row.status) ?? '',
            deletedAt,
            deletedByName: strOrNull(row.deletedByName),
            purgeAt,
          }];
        }),
        retentionDays: num(data.retentionDays) ?? 30,
      };
    },

    async restoreTrashed(inspectionId) {
      await request('POST', `/api/inspections/trash/${encodeURIComponent(inspectionId)}/restore`, {});
    },

    async purgeTrashed(inspectionId) {
      await request('DELETE', `/api/inspections/trash/${encodeURIComponent(inspectionId)}`);
    },

    async listNotifications() {
      const data = dataOf(await request('GET', '/api/notifications?limit=50'));
      return arrayOf(data).flatMap((row) => {
        const id = str(row.id);
        const title = str(row.title);
        const createdAt = str(row.createdAt);
        if (id === null || title === null || createdAt === null) return [];
        return [{
          id,
          type: str(row.type) ?? '',
          title,
          body: strOrNull(row.body),
          entityType: strOrNull(row.entityType),
          entityId: strOrNull(row.entityId),
          readAt: strOrNull(row.readAt),
          createdAt,
        }];
      });
    },

    async unreadNotificationCount() {
      const data = dataOf(await request('GET', '/api/notifications/unread-count'));
      return isRecord(data) ? (num(data.count) ?? 0) : 0;
    },

    async markNotificationsRead(ids) {
      if (ids.length === 0) return;
      await request('POST', '/api/notifications/mark-read', { ids });
    },

    async markAllNotificationsRead() {
      await request('POST', '/api/notifications/mark-all-read', {});
    },

    async listInvoices() {
      const data = dataOf(await request('GET', '/api/invoices'));
      return arrayOf(data).flatMap((row) => {
        const id = str(row.id);
        const amountCents = num(row.amountCents);
        if (id === null || amountCents === null) return [];
        const lineItems = Array.isArray(row.lineItems) ? row.lineItems.filter(isRecord) : [];
        return [{
          id,
          inspectionId: strOrNull(row.inspectionId),
          invoiceNumber: num(row.invoiceNumber),
          clientName: strOrNull(row.clientName),
          clientEmail: strOrNull(row.clientEmail),
          amountCents,
          amountPaidCents: num(row.amountPaidCents),
          lineItems: lineItems.flatMap((item) => {
            const description = str(item.description);
            const itemAmount = num(item.amountCents);
            return description === null || itemAmount === null ? [] : [{ description, amountCents: itemAmount }];
          }),
          dueDate: strOrNull(row.dueDate),
          notes: strOrNull(row.notes),
          sentAt: strOrNull(row.sentAt),
          paidAt: strOrNull(row.paidAt),
          createdAt: strOrNull(row.createdAt),
          status: str(row.status) ?? '',
          currency: str(row.currency) ?? 'USD',
        }];
      });
    },

    async requestPayment(inspectionId) {
      const data = dataOf(await request('POST', '/api/invoices/request-payment', { inspectionId }));
      if (!isRecord(data)) throw new HubError('invalid');
      return { status: str(data.status) ?? 'sent', amountCents: num(data.amountCents) };
    },

    async getFinanceContext() {
      const data = dataOf(await request('GET', '/api/session/context'));
      if (!isRecord(data)) throw new HubError('invalid');
      const branding = isRecord(data.branding) ? data.branding : {};
      const user = isRecord(data.user) ? data.user : {};
      const capabilities = isRecord(user.capabilities) ? user.capabilities : {};
      const companyTimeZone = str(branding.defaultTimezone);
      // The zone dates a financial record; an answer without a usable one
      // is refused rather than guessed from the phone.
      if (companyTimeZone === null || !isTimeZone(companyTimeZone)) throw new HubError('invalid');
      return { companyTimeZone, canManageFinance: capabilities.companyFinance === true };
    },

    async listInvoicePayments(invoiceId) {
      const data = dataOf(await request('GET', `/api/invoices/${encodeURIComponent(invoiceId)}/payments`));
      return arrayOf(data).flatMap((row) => {
        const payment = paymentLedgerRow(row);
        return payment === null ? [] : [payment];
      });
    },

    async recordInvoicePayment(invoiceId, input) {
      const data = dataOf(
        await request('POST', `/api/invoices/${encodeURIComponent(invoiceId)}/payments`, input),
      );
      const payment = isRecord(data) ? paymentLedgerRow(data) : null;
      if (payment === null) throw new HubError('invalid');
      return payment;
    },

    async correctInvoicePayment(invoiceId, paymentId, input) {
      const data = dataOf(
        await request(
          'POST',
          `/api/invoices/${encodeURIComponent(invoiceId)}/payments/${encodeURIComponent(paymentId)}/corrections`,
          input,
        ),
      );
      const payment = isRecord(data) ? paymentLedgerRow(data) : null;
      if (payment === null) throw new HubError('invalid');
      return payment;
    },


    async getAgreement(inspectionId) {
      const data = dataOf(await request('GET', `/api/inspections/${encodeURIComponent(inspectionId)}/agreement`));
      if (!isRecord(data)) throw new HubError('invalid');
      if (data.agreement === null || data.agreement === undefined) return null;
      if (!isRecord(data.agreement)) throw new HubError('invalid');
      const name = str(data.agreement.name);
      const content = typeof data.agreement.content === 'string' ? data.agreement.content : null;
      if (name === null || content === null) throw new HubError('invalid');
      const signers = Array.isArray(data.signers) ? data.signers.filter(isRecord) : [];
      const disclosure = isRecord(data.disclosure) ? data.disclosure : null;
      return {
        name,
        content,
        signers: signers.flatMap((row) => {
          const id = str(row.id);
          const signerName = str(row.name);
          if (id === null || signerName === null) return [];
          return [{
            id,
            name: signerName,
            email: typeof row.email === 'string' ? row.email : '',
            role: str(row.role) ?? '',
            status: str(row.status) ?? '',
          }];
        }),
        disclosure:
          disclosure !== null && typeof disclosure.label === 'string' && typeof disclosure.html === 'string'
            ? { label: disclosure.label, html: disclosure.html }
            : null,
      };
    },

    async signAgreement(inspectionId, input) {
      const data = dataOf(
        await request('POST', `/api/inspections/${encodeURIComponent(inspectionId)}/sign`, input),
      );
      if (!isRecord(data) || data.signed !== true) throw new HubError('invalid');
      return { alreadySigned: data.alreadySigned === true };
    },

    async listInspectors() {
      const data = dataOf(await request('GET', '/api/inspections/inspectors'));
      return arrayOf(data).flatMap((row) => {
        const id = str(row.id);
        const email = str(row.email);
        if (id === null || email === null) return [];
        return [{ id, email, role: str(row.role) ?? '' }];
      });
    },

    async reassign(inspectionId, startMs, leadInspectorId) {
      await request('PATCH', `/api/inspections/${encodeURIComponent(inspectionId)}/schedule`, {
        scheduledStartMs: startMs,
        leadInspectorId,
      });
    },

    async getProfile() {
      const data = dataOf(await request('GET', '/api/profile'));
      if (!isRecord(data) || str(data.email) === null) throw new HubError('invalid');
      return {
        name: strOrNull(data.name),
        email: str(data.email) ?? '',
        phone: strOrNull(data.phone),
        signatureEnabled: bool(data.signatureEnabled),
        timezone: strOrNull(data.timezone),
        dateFormat: strOrNull(data.dateFormat),
        timeFormat: strOrNull(data.timeFormat),
      };
    },

    async updateProfile(patch) {
      await request('PATCH', '/api/profile', patch);
    },

    async getNotificationPreferences() {
      const data = dataOf(await request('GET', '/api/notification-preferences'));
      if (!isRecord(data)) throw new HubError('invalid');
      const alwaysSent = Array.isArray(data.alwaysSent) ? data.alwaysSent.filter(isRecord) : [];
      const youChoose = Array.isArray(data.youChoose) ? data.youChoose.filter(isRecord) : [];
      return {
        alwaysSent: alwaysSent.flatMap((row) => {
          const id = str(row.id);
          const label = str(row.label);
          if (id === null || label === null) return [];
          return [{ id, label, channels: Array.isArray(row.channels) ? row.channels.filter((c): c is string => typeof c === 'string') : [] }];
        }),
        youChoose: youChoose.flatMap((row) => {
          const id = str(row.id);
          const label = str(row.label);
          if (id === null || label === null || !isRecord(row.channels)) return [];
          const channels = row.channels;
          return [{
            id,
            label,
            channels: {
              email: channels.email === 'on',
              sms: channels.sms === 'on',
              in_app: channels.in_app === 'on',
              // Tolerant in both directions: 'on'/'off' as the other
              // channels answer, a boolean if the server sends one, and
              // absent (older server) as null — not offered.
              push:
                channels.push === 'on' || channels.push === true
                  ? true
                  : channels.push === 'off' || channels.push === false
                    ? false
                    : null,
            },
          }];
        }),
      };
    },

    async setNotificationPreference(classId, channel, enabled) {
      await request('PUT', '/api/notification-preferences', { classId, channel, enabled });
    },
  };
}

/** The machine-readable code off an error envelope; anything else the server sent stays unread. */
function errorCodeOf(json: unknown): string | null {
  if (!isRecord(json) || !isRecord(json.error)) return null;
  const code = json.error.code;
  return typeof code === 'string' && /^[a-z][a-z0-9_]*$/i.test(code) ? code : null;
}

function isTimeZone(value: string): boolean {
  try {
    Intl.DateTimeFormat(FORMAT_LOCALE, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function paymentLedgerRow(row: Record<string, unknown>): PaymentLedgerRow | null {
  const id = str(row.id);
  const amountCents = num(row.amountCents);
  const occurredAt = str(row.occurredAt);
  const kind = row.kind;
  if (id === null || amountCents === null || occurredAt === null) return null;
  if (kind !== 'deposit' && kind !== 'balance' && kind !== 'adjustment' && kind !== 'refund') return null;
  return {
    id,
    kind,
    amountCents,
    method: str(row.method) ?? 'other',
    provider: strOrNull(row.provider),
    note: strOrNull(row.note),
    occurredAt,
    recordedBy: strOrNull(row.recordedBy),
    recordedByName: strOrNull(row.recordedByName),
    refundsId: strOrNull(row.refundsId),
  };
}

function hubInvoice(value: unknown): HubInvoice | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const amountCents = num(value.amountCents);
  if (id === null || amountCents === null) return null;
  return {
    id,
    status: str(value.status) ?? '',
    amountCents,
    amountPaidCents: num(value.amountPaidCents),
    currency: str(value.currency) ?? 'USD',
    payUrl: strOrNull(value.payUrl),
    payUrlUnavailable: strOrNull(value.payUrlUnavailable),
  };
}

function sendOutcome(data: unknown): SendOutcome {
  if (!isRecord(data) || !Array.isArray(data.sentTo)) throw new HubError('invalid');
  return {
    sentTo: data.sentTo.filter((entry): entry is string => typeof entry === 'string'),
    skipped: Array.isArray(data.skipped)
      ? data.skipped.filter(isRecord).flatMap((row) => {
          const recipient = str(row.recipient);
          if (recipient === null) return [];
          return [
            {
              recipient,
              reason: typeof row.reason === 'string' ? row.reason : '',
              outcome: row.outcome === 'failed' ? ('failed' as const) : ('skipped' as const),
            },
          ];
        })
      : [],
  };
}

/** Attachments on a message row; a malformed entry is dropped, never guessed at. */
function messageAttachments(value: unknown): MessageAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).flatMap((row) => {
    const id = str(row.id);
    if (id === null) return [];
    return [{
      id,
      name: str(row.name) ?? 'Attachment',
      size: num(row.size) ?? 0,
      type: str(row.type) ?? 'application/octet-stream',
    }];
  });
}

/** Message timestamps arrive as epoch-ms numbers or ISO strings depending on the row's age; both read the same. */
function epochMs(value: unknown): number | null {
  const direct = num(value);
  if (direct !== null) return direct;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function contactSummary(row: Record<string, unknown>): ContactSummary | null {
  const id = str(row.id);
  const name = str(row.name);
  if (id === null || name === null) return null;
  return {
    id,
    type: str(row.type) ?? '',
    name,
    email: strOrNull(row.email),
    phone: strOrNull(row.phone),
    agency: strOrNull(row.agency),
    inspectionCount: num(row.inspectionCount),
  };
}
