import { describe, expect, it, vi } from 'vitest';
import type { Http, HttpRequest, HttpResponse } from '../auth/http';
import { createMemoryKeyValue } from '../platform/kv';
import { HubError, createHubApi } from './api';
import { readCache, scheduleCacheKey, writeCache } from './cache';

const ORIGIN = 'https://example.test';

function response(status: number, json: unknown): HttpResponse {
  return { status, headers: new Headers(), text: JSON.stringify(json), json, retryAfterMs: null, upgrade: null, serverDateMs: null };
}

function rig(handler: (req: HttpRequest) => HttpResponse) {
  const requests: HttpRequest[] = [];
  const http: Http = {
    request: (req) => {
      requests.push(req);
      return Promise.resolve(handler(req));
    },
  };
  const api = createHubApi({ http, tokens: { getAccessToken: () => Promise.resolve('token-1') }, origin: ORIGIN });
  return { api, requests };
}

describe('hub api', () => {
  it('lists templates and marks retired ones', async () => {
    const { api, requests } = rig(() =>
      response(200, {
        success: true,
        data: [
          { id: 't1', name: 'Standard', retiredAt: null },
          { id: 't2', name: 'Old', retiredAt: 123 },
          { id: '', name: 'Broken' },
        ],
      }),
    );
    await expect(api.listTemplates()).resolves.toEqual([
      { id: 't1', name: 'Standard', retired: false },
      { id: 't2', name: 'Old', retired: true },
    ]);
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/inspections/templates?limit=100`);
    expect(requests[0]?.headers?.Authorization).toBe('Bearer token-1');
  });

  it('creates an inspection with the customer, services and time the web booking sends', async () => {
    const { api, requests } = rig(() => response(201, { success: true, data: { inspection: { id: 'insp-1' } } }));
    await expect(
      api.createInspection({
        propertyAddress: '123 Main St',
        templateId: 't1',
        clientName: 'Jane Doe',
        clientEmail: 'jane@example.test',
        date: '2026-12-20T15:00:00.000Z',
        serviceIds: ['s1'],
      }),
    ).resolves.toEqual({ id: 'insp-1' });
    expect(JSON.parse(requests[0]?.body ?? '{}')).toEqual({
      propertyAddress: '123 Main St',
      templateId: 't1',
      clientName: 'Jane Doe',
      client: { name: 'Jane Doe', email: 'jane@example.test' },
      clientEmail: 'jane@example.test',
      date: '2026-12-20T15:00:00.000Z',
      serviceIds: ['s1'],
    });
  });

  it('reads the detail aggregate: gates, readiness and reports', async () => {
    const { api } = rig(() =>
      response(200, {
        success: true,
        data: {
          inspection: {
            id: 'insp-1',
            propertyAddress: '123 Main St',
            clientName: 'Jane Doe',
            clientEmail: null,
            clientPhone: null,
            status: 'scheduled',
            reportStatus: 'in_progress',
            date: '2026-12-20',
            paymentStatus: 'unpaid',
            paymentRequired: true,
            agreementRequired: true,
          },
          people: { inspector: { id: 'u1', name: 'Ivy Inspector', email: 'ivy@example.test', phone: null }, client: null, buyerAgents: [], listingAgents: [] },
          services: [{ id: 'line-1', serviceId: 's1', name: 'Home inspection' }],
          agreementRequests: [{ id: 'a1', status: 'signed', signedAt: '2026-12-18T00:00:00Z' }],
          publishReadiness: { ready: false, blockingCount: 2 },
          reports: [{ id: 'r1', kind: 'primary', title: 'Home inspection', status: 'in_progress', publishedAt: null }],
        },
      }),
    );
    const detail = await api.getDetail('insp-1');
    expect(detail).toMatchObject({
      address: '123 Main St',
      inspectorName: 'Ivy Inspector',
      paymentRequired: true,
      agreementSigned: true,
      publishReady: false,
      publishBlockingCount: 2,
    });
    expect(detail.services).toEqual([{ id: 'line-1', name: 'Home inspection' }]);
  });

  it('maps recipient roles to the role keys the send routes expect', async () => {
    const { api, requests } = rig((req) =>
      req.url.endsWith('/recipients')
        ? response(200, {
            success: true,
            data: [
              { contactId: 'c1', name: 'Jane', role: 'client', email: 'jane@example.test', phone: '+15551234567' },
              { contactId: 'c2', name: 'Andy Agent', role: 'agent_buyer', email: 'andy@example.test', phone: null },
            ],
          })
        : response(200, {
            success: true,
            data: {
              sentTo: ['jane@example.test'],
              skipped: [{ recipient: 'c2', reason: 'no email on file', outcome: 'skipped' }],
            },
          }),
    );
    const recipients = await api.listRecipients('insp-1');
    expect(recipients.map((r) => r.roleKey)).toEqual(['client', 'buyer_agent']);
    const outcome = await api.sendReport('insp-1', recipients);
    expect(outcome.skipped).toEqual([{ recipient: 'c2', reason: 'no email on file', outcome: 'skipped' }]);
    expect(JSON.parse(requests[1]?.body ?? '{}')).toEqual({
      recipients: [
        { contactId: 'c1', roleKey: 'client' },
        { contactId: 'c2', roleKey: 'buyer_agent' },
      ],
      channels: ['email'],
    });
  });

  it('turns failures into fixed kinds and never carries server text', async () => {
    const refused = rig(() => response(403, { success: false, error: { message: 'secret server words' } }));
    await expect(refused.api.publish('insp-1')).rejects.toMatchObject({ kind: 'refused', status: 403 });
    const broken = rig(() => response(200, { nope: true }));
    await expect(broken.api.listServices()).rejects.toBeInstanceOf(HubError);
    const down: Http = { request: () => Promise.reject(new Error('socket words')) };
    const api = createHubApi({ http: down, tokens: { getAccessToken: () => Promise.resolve('t') }, origin: ORIGIN });
    await expect(api.listSchedule('2026-12-20', '2026-12-20')).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('refuses before any request when there is no token', async () => {
    const request = vi.fn();
    const api = createHubApi({ http: { request }, tokens: { getAccessToken: () => Promise.resolve(null) }, origin: ORIGIN });
    await expect(api.listTemplates()).rejects.toMatchObject({ kind: 'auth' });
    expect(request).not.toHaveBeenCalled();
  });
});

describe('hub api: messages, contacts, notifications, reschedule', () => {
  it('lists threads, reads a conversation and replies into it', async () => {
    const { api, requests } = rig((req) => {
      if (req.url.endsWith('/api/messages/threads')) {
        return response(200, { success: true, data: [{ contactId: 'c1', contactName: 'Jane', contactEmail: null, lastBody: 'Hi', lastFromRole: 'client', lastAt: 1000, unread: 1 }] });
      }
      if (req.method === 'POST') return response(201, { success: true, data: { id: 'm2' } });
      return response(200, {
        success: true,
        data: {
          contact: { contactId: 'c1', name: 'Jane', email: 'jane@example.test' },
          messages: [
            { id: 'm1', inspectionId: 'i1', propertyAddress: '1 Main St', fromRole: 'client', fromName: 'Jane', body: 'Hi', createdAt: '2026-12-17T15:00:00.000Z', readAt: null },
            { id: 'bad', body: 42, createdAt: 1000 },
          ],
        },
      });
    });
    await expect(api.listThreads()).resolves.toEqual([
      { contactId: 'c1', contactName: 'Jane', contactEmail: null, lastBody: 'Hi', lastFromRole: 'client', lastAt: 1000, unread: 1 },
    ]);
    const conversation = await api.getThread('c1');
    expect(conversation.messages).toHaveLength(1);
    expect(conversation.messages[0]?.createdAt).toBe(Date.parse('2026-12-17T15:00:00.000Z'));
    await api.sendMessage('c1', 'Friday works.');
    expect(requests.at(-1)?.url).toBe(`${ORIGIN}/api/messages/threads/c1`);
    expect(JSON.parse(requests.at(-1)?.body ?? '{}')).toEqual({ body: 'Friday works.' });
  });

  it('lists and reads contacts, and lists and marks notifications', async () => {
    const { api, requests } = rig((req) => {
      if (req.url.includes('/api/contacts?')) {
        return response(200, { success: true, data: [{ id: 'c1', type: 'agent', name: 'Sam', email: null, phone: null, agency: 'Sunrise', inspectionCount: 5 }], meta: { total: 1 } });
      }
      if (req.url.endsWith('/api/contacts/c1')) {
        return response(200, {
          success: true,
          data: {
            contact: { id: 'c1', type: 'agent', name: 'Sam', email: null, phone: null, agency: 'Sunrise', notes: null, locale: 'es-419' },
            inspections: [{ id: 'i1', propertyAddress: '1 Main St', date: '2026-12-17', status: 'scheduled', price: 100, paymentStatus: 'unpaid' }],
            stats: { inspectionCount: 5, totalRevenueCents: 0, billedToOthersCents: 0 },
          },
        });
      }
      if (req.url.includes('/api/notifications?')) {
        return response(200, { success: true, data: [{ id: 'n1', type: 'message', title: 'New message', body: null, entityType: 'inspection', entityId: 'i1', readAt: null, createdAt: '2026-12-17T15:00:00.000Z' }], meta: { nextCursor: null } });
      }
      return response(200, { success: true, data: { ok: true } });
    });
    await expect(api.listContacts('sam')).resolves.toEqual([
      { id: 'c1', type: 'agent', name: 'Sam', email: null, phone: null, agency: 'Sunrise', inspectionCount: 5 },
    ]);
    expect(requests[0]?.url).toContain('search=sam');
    const detail = await api.getContact('c1');
    expect(detail.contact.locale).toBe('es-419');
    expect(detail.inspectionCount).toBe(5);
    expect(detail.inspections[0]?.address).toBe('1 Main St');
    await expect(api.listNotifications()).resolves.toHaveLength(1);
    await api.markNotificationsRead(['n1']);
    expect(JSON.parse(requests.at(-1)?.body ?? '{}')).toEqual({ ids: ['n1'] });
    await api.markAllNotificationsRead();
    expect(requests.at(-1)?.url).toBe(`${ORIGIN}/api/notifications/mark-all-read`);
  });

  it('reschedules with the epoch start and surfaces a blocked overlap as refused 409', async () => {
    const ok = rig(() => response(200, { success: true, data: {} }));
    await ok.api.reschedule('i1', 1766000000000);
    expect(ok.requests[0]?.method).toBe('PATCH');
    expect(ok.requests[0]?.url).toBe(`${ORIGIN}/api/inspections/i1/schedule`);
    expect(JSON.parse(ok.requests[0]?.body ?? '{}')).toEqual({ scheduledStartMs: 1766000000000 });
    const blocked = rig(() => response(409, { success: false, error: { message: 'overlap' } }));
    await expect(blocked.api.reschedule('i1', 1766000000000)).rejects.toMatchObject({ kind: 'refused', status: 409 });
  });

  it('creates and updates a contact with the form fields, explicit nulls included', async () => {
    const { api, requests } = rig((req) =>
      req.method === 'POST'
        ? response(201, { success: true, data: { contact: { id: 'c9', type: 'agent', name: 'Sam', email: null, phone: null, agency: null, notes: null, locale: null } } })
        : response(200, { success: true, data: { contact: { id: 'c9' } } }),
    );
    const input = { type: 'agent' as const, name: 'Sam', email: null, phone: null, agency: null, locale: null };
    await expect(api.createContact(input)).resolves.toEqual({ id: 'c9' });
    expect(requests[0]?.method).toBe('POST');
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/contacts`);
    expect(JSON.parse(requests[0]?.body ?? '{}')).toEqual(input);
    await api.updateContact('c9', { ...input, phone: '555-0100', locale: 'es-419' });
    expect(requests[1]?.method).toBe('PUT');
    expect(requests[1]?.url).toBe(`${ORIGIN}/api/contacts/c9`);
    expect(JSON.parse(requests[1]?.body ?? '{}')).toEqual({ ...input, phone: '555-0100', locale: 'es-419' });
    const taken = rig(() => response(409, { success: false, error: { message: 'email taken' } }));
    await expect(taken.api.createContact(input)).rejects.toMatchObject({ kind: 'refused', status: 409 });
  });

  it('lists the recycle bin and restores or permanently deletes from it', async () => {
    const { api, requests } = rig((req) => {
      if (req.method === 'GET') {
        return response(200, {
          success: true,
          data: {
            inspections: [
              {
                id: 'i9', propertyAddress: '9 Gone St', date: '2026-12-01', status: 'scheduled',
                deletedAt: '2026-12-10T15:00:00.000Z', deletedByName: 'Ivy', purgeAt: '2027-01-09T15:00:00.000Z',
              },
              { id: '', propertyAddress: 'Broken' },
            ],
            retentionDays: 30,
          },
        });
      }
      return response(200, { success: true });
    });
    await expect(api.listTrash()).resolves.toEqual({
      inspections: [
        {
          id: 'i9', address: '9 Gone St', status: 'scheduled',
          deletedAt: '2026-12-10T15:00:00.000Z', deletedByName: 'Ivy', purgeAt: '2027-01-09T15:00:00.000Z',
        },
      ],
      retentionDays: 30,
    });
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/inspections/trash`);
    await api.restoreTrashed('i9');
    expect(requests[1]?.method).toBe('POST');
    expect(requests[1]?.url).toBe(`${ORIGIN}/api/inspections/trash/i9/restore`);
    await api.purgeTrashed('i9');
    expect(requests[2]?.method).toBe('DELETE');
    expect(requests[2]?.url).toBe(`${ORIGIN}/api/inspections/trash/i9`);
    const refused = rig(() => response(403, { success: false, error: { message: 'no' } }));
    await expect(refused.api.listTrash()).rejects.toMatchObject({ kind: 'refused', status: 403 });
  });
});

describe('hub read cache', () => {
  it('round-trips a saved answer with its save time', async () => {
    const kv = createMemoryKeyValue();
    const key = scheduleCacheKey(ORIGIN, '2026-12-20', '2026-12-26');
    await writeCache(kv, key, [{ id: 'insp-1' }], 1000);
    await expect(readCache(kv, key)).resolves.toEqual({ savedAt: 1000, value: [{ id: 'insp-1' }] });
  });

  it('answers null for a missing or damaged entry', async () => {
    const kv = createMemoryKeyValue({ bad: 'not json', wrong: JSON.stringify({ savedAt: 'soon' }) });
    await expect(readCache(kv, 'missing')).resolves.toBeNull();
    await expect(readCache(kv, 'bad')).resolves.toBeNull();
    await expect(readCache(kv, 'wrong')).resolves.toBeNull();
  });
  it('lists invoices and requests payment through the web routes', async () => {
    const { api, requests } = rig((req) =>
      req.url.endsWith('/request-payment')
        ? response(200, { success: true, data: { id: 'inv-1', status: 'sent', amountCents: 35000, sentAt: '2026-12-17T10:00:00.000Z' } })
        : response(200, {
            success: true,
            data: [
              {
                id: 'inv-1', inspectionId: 'insp-1', invoiceNumber: 1042, clientName: 'Jane Doe', clientEmail: 'jane@example.test',
                amountCents: 45000, amountPaidCents: 10000, lineItems: [{ description: 'Home inspection', amountCents: 45000 }],
                dueDate: '2026-12-24', notes: null, sentAt: '2026-12-17T10:00:00.000Z', paidAt: null,
                createdAt: '2026-12-17T09:00:00.000Z', status: 'partial', currency: 'USD',
              },
              { id: '', amountCents: 1 },
            ],
          }),
    );
    await expect(api.listInvoices()).resolves.toEqual([
      expect.objectContaining({ id: 'inv-1', invoiceNumber: 1042, status: 'partial', amountPaidCents: 10000 }),
    ]);
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/invoices`);
    await expect(api.requestPayment('insp-1')).resolves.toEqual({ status: 'sent', amountCents: 35000 });
    expect(requests[1]?.method).toBe('POST');
    expect(requests[1]?.url).toBe(`${ORIGIN}/api/invoices/request-payment`);
    expect(JSON.parse(requests[1]?.body ?? '{}')).toEqual({ inspectionId: 'insp-1' });
  });

  it('reassigns through the schedule route with the lead inspector', async () => {
    const { api, requests } = rig((req) =>
      req.url.endsWith('/inspectors')
        ? response(200, { success: true, data: [{ id: 'user-max', email: 'max@example.test', role: 'inspector' }] })
        : response(200, { success: true, data: {} }),
    );
    await expect(api.listInspectors()).resolves.toEqual([{ id: 'user-max', email: 'max@example.test', role: 'inspector' }]);
    await api.reassign('insp-1', 123456789, 'user-max');
    expect(requests[1]?.method).toBe('PATCH');
    expect(requests[1]?.url).toBe(`${ORIGIN}/api/inspections/insp-1/schedule`);
    expect(JSON.parse(requests[1]?.body ?? '{}')).toEqual({ scheduledStartMs: 123456789, leadInspectorId: 'user-max' });
    await api.reassign('insp-1', 123456789, null);
    expect(JSON.parse(requests[2]?.body ?? '{}')).toEqual({ scheduledStartMs: 123456789, leadInspectorId: null });
  });

  it('reads and writes the profile and notification preferences', async () => {
    const { api, requests } = rig((req) => {
      if (req.url.endsWith('/api/profile') && req.method === 'GET') {
        return response(200, {
          success: true,
          data: { name: 'Ivy', email: 'ivy@example.test', phone: null, signatureEnabled: true, timezone: null, dateFormat: 'iso', timeFormat: null },
        });
      }
      if (req.url.endsWith('/api/notification-preferences') && req.method === 'GET') {
        return response(200, {
          success: true,
          data: {
            alwaysSent: [{ id: 'password-reset', label: 'Password reset', channels: ['email'] }],
            youChoose: [{ id: 'booking-created', label: 'New booking', channels: { email: 'on', sms: 'off', in_app: 'on' } }],
            smsConsent: null,
          },
        });
      }
      return response(200, { success: true });
    });
    await expect(api.getProfile()).resolves.toMatchObject({ name: 'Ivy', dateFormat: 'iso' });
    await api.updateProfile({ phone: '+15557654321', timezone: '' });
    expect(requests[1]?.method).toBe('PATCH');
    expect(JSON.parse(requests[1]?.body ?? '{}')).toEqual({ phone: '+15557654321', timezone: '' });
    await expect(api.getNotificationPreferences()).resolves.toEqual({
      alwaysSent: [{ id: 'password-reset', label: 'Password reset', channels: ['email'] }],
      youChoose: [{ id: 'booking-created', label: 'New booking', channels: { email: true, sms: false, in_app: true, push: null } }],
    });
    await api.setNotificationPreference('booking-created', 'sms', true);
    expect(requests[3]?.method).toBe('PUT');
    expect(JSON.parse(requests[3]?.body ?? '{}')).toEqual({ classId: 'booking-created', channel: 'sms', enabled: true });
  });

  it('reads the push channel when the server offers it, and writes it back', async () => {
    const { api, requests } = rig((req) => {
      if (req.url.endsWith('/api/notification-preferences') && req.method === 'GET') {
        return response(200, {
          success: true,
          data: {
            alwaysSent: [],
            youChoose: [
              { id: 'booking-created', label: 'New booking', channels: { email: 'on', sms: 'off', in_app: 'on', push: 'off' } },
              { id: 'message-received', label: 'Client message', channels: { email: 'off', sms: 'off', in_app: 'on', push: 'on' } },
            ],
          },
        });
      }
      return response(200, { success: true });
    });
    const prefs = await api.getNotificationPreferences();
    expect(prefs.youChoose.map((row) => row.channels.push)).toEqual([false, true]);
    await api.setNotificationPreference('booking-created', 'push', true);
    expect(requests[1]?.method).toBe('PUT');
    expect(JSON.parse(requests[1]?.body ?? '{}')).toEqual({ classId: 'booking-created', channel: 'push', enabled: true });
  });

  it('carries the hub invoice and its pay link on the detail', async () => {
    const { api } = rig(() =>
      response(200, {
        success: true,
        data: {
          inspection: { id: 'insp-1', propertyAddress: '123 Main St', status: 'scheduled', reportStatus: 'in_progress', inspectorId: 'user-ivy' },
          people: { inspector: { id: 'user-ivy', name: 'Ivy Inspector' } },
          invoice: {
            id: 'inv-1', status: 'sent', amountCents: 45000, amountPaidCents: 0, currency: 'USD',
            payUrl: 'https://example.test/invoice/insp-1?token=secret-token', payUrlUnavailable: null,
          },
        },
      }),
    );
    const detail = await api.getDetail('insp-1');
    expect(detail.inspectorId).toBe('user-ivy');
    expect(detail.invoice?.payUrl).toBe('https://example.test/invoice/insp-1?token=secret-token');
  });

  it('reads the finance context: company timezone and permission', async () => {
    const { api, requests } = rig(() =>
      response(200, {
        success: true,
        data: {
          branding: { defaultTimezone: 'America/Chicago' },
          user: { capabilities: { companyFinance: true } },
        },
      }),
    );
    await expect(api.getFinanceContext()).resolves.toEqual({
      companyTimeZone: 'America/Chicago',
      canManageFinance: true,
    });
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/session/context`);
  });

  it('refuses a finance context without a usable company timezone', async () => {
    const { api } = rig(() =>
      response(200, { success: true, data: { branding: { defaultTimezone: 'Not/AZone' }, user: { capabilities: {} } } }),
    );
    await expect(api.getFinanceContext()).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('lists, records and corrects invoice payments through the ledger routes', async () => {
    const row = {
      id: 'pay-1', kind: 'balance', amountCents: 20000, method: 'cash', provider: null,
      note: 'at the door', occurredAt: '2026-12-17T06:00:00.000Z',
      recordedBy: 'user-ivy', recordedByName: 'Ivy Inspector', refundsId: null,
    };
    const { api, requests } = rig((req) =>
      req.method === 'GET'
        ? response(200, { success: true, data: [row, { id: '', kind: 'balance', amountCents: 1, occurredAt: 'x' }] })
        : response(201, { success: true, data: row }),
    );
    await expect(api.listInvoicePayments('inv-1')).resolves.toEqual([row]);
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/invoices/inv-1/payments`);

    await expect(
      api.recordInvoicePayment('inv-1', {
        amountCents: 20000, method: 'cash', occurredAt: '2026-12-17T06:00:00.000Z',
        note: 'at the door', allowOverpayment: false,
      }),
    ).resolves.toEqual(row);
    expect(requests[1]?.method).toBe('POST');
    expect(requests[1]?.url).toBe(`${ORIGIN}/api/invoices/inv-1/payments`);
    expect(JSON.parse(requests[1]?.body ?? '{}')).toEqual({
      amountCents: 20000, method: 'cash', occurredAt: '2026-12-17T06:00:00.000Z',
      note: 'at the door', allowOverpayment: false,
    });

    await api.correctInvoicePayment('inv-1', 'pay-1', { correctedAmountCents: 2000, reason: 'Decimal typo' });
    expect(requests[2]?.url).toBe(`${ORIGIN}/api/invoices/inv-1/payments/pay-1/corrections`);
    expect(JSON.parse(requests[2]?.body ?? '{}')).toEqual({ correctedAmountCents: 2000, reason: 'Decimal typo' });
  });

  it('carries the machine-readable code off a refused payment', async () => {
    const { api } = rig(() =>
      response(422, {
        success: false,
        error: { code: 'overpayment_unconfirmed', message: 'This payment exceeds the outstanding balance.' },
      }),
    );
    const failure = await api
      .recordInvoicePayment('inv-1', {
        amountCents: 99999, method: 'cash', occurredAt: '2026-12-17T06:00:00.000Z',
        note: null, allowOverpayment: false,
      })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HubError);
    expect(failure).toMatchObject({ kind: 'refused', status: 422, code: 'overpayment_unconfirmed' });
  });

  it('loads the on-site signing surface and records a signature against its signer', async () => {
    const { api, requests } = rig((req) =>
      req.method === 'GET'
        ? response(200, {
            success: true,
            data: {
              agreement: { id: 'agr-1', name: 'Standard Agreement', content: '<p>Terms</p>' },
              requestId: 'req-1',
              completionPolicy: 'all',
              signers: [
                { id: 's1', name: 'Jane Doe', email: 'jane@example.test', role: 'client', status: 'sent' },
                { id: '', name: 'Broken', email: '', role: 'client', status: 'sent' },
              ],
              disclosure: { label: 'Not part of this agreement', html: '<section role="note"><p>English.</p></section>' },
            },
          })
        : response(200, { success: true, data: { signed: true, signerId: 's1', envelopeStatus: 'signed' } }),
    );
    await expect(api.getAgreement('insp-1')).resolves.toEqual({
      name: 'Standard Agreement',
      content: '<p>Terms</p>',
      signers: [{ id: 's1', name: 'Jane Doe', email: 'jane@example.test', role: 'client', status: 'sent' }],
      disclosure: { label: 'Not part of this agreement', html: '<section role="note"><p>English.</p></section>' },
    });
    expect(requests[0]?.url).toBe(`${ORIGIN}/api/inspections/insp-1/agreement`);

    await expect(
      api.signAgreement('insp-1', { signerId: 's1', signatureBase64: 'data:image/png;base64,AAAA' }),
    ).resolves.toEqual({ alreadySigned: false });
    expect(requests[1]?.method).toBe('POST');
    expect(requests[1]?.url).toBe(`${ORIGIN}/api/inspections/insp-1/sign`);
    expect(JSON.parse(requests[1]?.body ?? '{}')).toEqual({
      signerId: 's1',
      signatureBase64: 'data:image/png;base64,AAAA',
    });
  });

  it('reads no template as null and a repeat signature as already signed', async () => {
    const { api } = rig((req) =>
      req.method === 'GET'
        ? response(200, { success: true, data: { agreement: null } })
        : response(200, { success: true, data: { signed: true, alreadySigned: true, envelopeStatus: 'signed' } }),
    );
    await expect(api.getAgreement('insp-1')).resolves.toBeNull();
    await expect(
      api.signAgreement('insp-1', { signerId: 's1', signatureBase64: 'data:image/png;base64,AAAA' }),
    ).resolves.toEqual({ alreadySigned: true });
  });
});
