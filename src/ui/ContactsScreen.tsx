import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ContactModal, HubUiProvider, type Contact } from '@inspectorhub/hub-ui';
import { HubError, type ContactDetail, type ContactInput, type ContactSummary, type ContactType, type HubApi } from '../hub/api';
import { hubMessagesFor } from '../hub/hub-messages';
import type { Network } from '../platform/network';
import { dayLabel, statusLabel } from './CalendarScreen';
import { BackLink, Body, Button, Heading, INPUT_CLASSES, Notice, Screen } from './kit';
import { fill, useAppearance, useShellStrings, type ShellStrings } from './shell-strings';
import { useBackHandler } from './use-back-handler';
import { useOnline } from './worklist/useOnline';
import { useStaleGuard } from './use-stale-guard';

export type ContactsApi = Pick<HubApi, 'listContacts' | 'getContact' | 'createContact' | 'updateContact'>;

export interface ContactsScreenProps {
  api: ContactsApi;
  onBack(): void;
  onOpenDetail(inspectionId: string): void;
  /** Opens the conversation with this contact. */
  onMessage(contactId: string): void;
  network: Pick<Network, 'online' | 'onChange'>;
}

function typeLabel(type: string, strings: ShellStrings): string {
  if (type === 'client') return strings.contactTypeClient;
  if (type === 'agent') return strings.contactTypeAgent;
  return strings.contactTypeOther;
}

function inspectionsLabel(count: number, strings: ShellStrings): string {
  return count === 1 ? strings.contactInspectionsOne : fill(strings.contactInspections, { count: String(count) });
}

/**
 * The language choices the contact form offers — the same tags the web
 * app offers, labelled in their own language so someone who cannot read
 * English can still find their option.
 */
const LOCALE_OPTIONS = [
  { value: 'en', label: 'English (US)' },
  { value: 'es-419', label: 'Español (Latinoamérica)' },
];

/** The dialog's contact shape: empty strings where the record holds null. */
function modalContact(detail: ContactDetail): Contact {
  const contact = detail.contact;
  return {
    id: contact.id,
    name: contact.name,
    email: contact.email ?? '',
    phone: contact.phone ?? '',
    type: contact.type,
    agency: contact.agency ?? '',
    locale: contact.locale,
  };
}

/**
 * Contacts: search by name, open one to see how to reach them and the
 * inspections they appear on, add a new one, and edit an existing one.
 * Adding and editing use the shared contact dialog (@inspectorhub/hub-ui),
 * the same form the web app shows — same fields, same validation, same
 * frozen agent email — and save to the same server routes. Online only: a
 * save refuses clearly offline and is never queued.
 */
export function ContactsScreen({ api, onBack, onOpenDetail, onMessage, network }: ContactsScreenProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const online = useOnline(network);
  const searchId = useId();
  const formId = useId();
  const fieldId = useId();
  const [query, setQuery] = useState('');
  const [contacts, setContacts] = useState<ContactSummary[] | null>(null);
  const [failed, setFailed] = useState<'refused' | 'failed' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ContactDetail | null>(null);
  const [detailFailed, setDetailFailed] = useState(false);
  const [reloads, setReloads] = useState(0);
  // The add/edit dialog: null when closed, otherwise the contact being
  // edited (null inside for a new one).
  const [editing, setEditing] = useState<{ contact: Contact | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string[]; email?: string[] }>({});
  const [formError, setFormError] = useState<string | undefined>(undefined);
  const { begin: beginListLoad } = useStaleGuard();
  const { begin: beginDetailLoad, invalidate: invalidateDetailLoad } = useStaleGuard();
  const openIdRef = useRef(openId);
  openIdRef.current = openId;

  const load = useCallback(
    async (search: string) => {
      const current = beginListLoad();
      setFailed(null);
      try {
        const fresh = await api.listContacts(search);
        if (current()) setContacts(fresh);
      } catch (loadError) {
        if (!current()) return;
        setContacts(null);
        setFailed(loadError instanceof HubError && loadError.kind === 'refused' ? 'refused' : 'failed');
      }
    },
    [api, beginListLoad],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(query), query.length === 0 ? 0 : 300);
    return () => clearTimeout(timer);
  }, [load, query, reloads]);

  const loadDetail = useCallback(
    async (contactId: string) => {
      const current = beginDetailLoad();
      setDetailFailed(false);
      try {
        const fresh = await api.getContact(contactId);
        if (current() && openIdRef.current === contactId) setDetail(fresh);
      } catch {
        if (!current() || openIdRef.current !== contactId) return;
        setDetail(null);
        setDetailFailed(true);
      }
    },
    [api, beginDetailLoad],
  );

  useEffect(() => {
    if (openId !== null) void loadDetail(openId);
  }, [openId, loadDetail]);

  useBackHandler(() => {
    if (editing !== null) {
      if (!saving) setEditing(null);
      return true;
    }
    if (openId !== null) {
      invalidateDetailLoad();
      setOpenId(null);
      setDetail(null);
      return true;
    }
    onBack();
    return true;
  });

  function openEditor(contact: Contact | null): void {
    setFieldErrors({});
    setFormError(undefined);
    setEditing({ contact });
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (editing === null || saving) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string): string => {
      const value = data.get(name);
      return typeof value === 'string' ? value.trim() : '';
    };
    const type = text('type');
    const input: ContactInput = {
      type: type === 'agent' || type === 'other' ? type : ('client' satisfies ContactType),
      name: text('name'),
      email: text('email') || null,
      phone: text('phone') || null,
      agency: text('agency') || null,
      // The dialog always renders the whole record, so an empty selection
      // is a deliberate "not set" and travels as an explicit null.
      locale: text('locale') || null,
    };
    // The same validation the web form runs before it posts.
    const errors: { name?: string[]; email?: string[] } = {};
    if (input.name.length === 0) errors.name = [strings.contactNameRequired];
    if (input.email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) errors.email = [strings.contactEmailInvalid];
    setFieldErrors(errors);
    if (errors.name !== undefined || errors.email !== undefined) return;
    if (online === false) {
      setFormError(strings.actionOffline);
      return;
    }
    setSaving(true);
    setFormError(undefined);
    try {
      if (editing.contact === null) {
        const created = await api.createContact(input);
        setEditing(null);
        setReloads((count) => count + 1);
        setDetail(null);
        setOpenId(created.id);
      } else {
        await api.updateContact(editing.contact.id, input);
        setEditing(null);
        setReloads((count) => count + 1);
        if (openId !== null && openIdRef.current === openId) await loadDetail(openId);
      }
    } catch (saveError) {
      if (saveError instanceof HubError && saveError.kind === 'refused' && saveError.status === 409) {
        setFormError(strings.contactEmailTaken);
      } else if (saveError instanceof HubError && saveError.kind === 'refused') {
        setFormError(strings.contactSaveRefused);
      } else {
        setFormError(strings.contactSaveFailed);
      }
    } finally {
      setSaving(false);
    }
  }

  const editor = editing !== null && (
    <HubUiProvider messages={hubMessagesFor(language)}>
      <ContactModal
        open
        onClose={() => {
          if (!saving) setEditing(null);
        }}
        contact={editing.contact}
        formId={formId}
        submitting={saving}
        fields={{
          type: { id: `${fieldId}-type`, name: 'type' },
          name: { id: `${fieldId}-name`, name: 'name', ...(fieldErrors.name === undefined ? {} : { errors: fieldErrors.name }) },
          email: { id: `${fieldId}-email`, name: 'email', ...(fieldErrors.email === undefined ? {} : { errors: fieldErrors.email }) },
          phone: { id: `${fieldId}-phone`, name: 'phone' },
          agency: { id: `${fieldId}-agency`, name: 'agency' },
          locale: { id: `${fieldId}-locale`, name: 'locale' },
        }}
        {...(formError === undefined ? {} : { formError })}
        localeOptions={LOCALE_OPTIONS}
        onSubmit={(event) => void submit(event)}
      />
    </HubUiProvider>
  );

  if (openId !== null) {
    return (
      <Screen wide>
        <BackLink
          label={strings.backLabel}
          ariaLabel={`${strings.backLabel}: ${strings.contactsTitle}`}
          onClick={() => {
            invalidateDetailLoad();
            setOpenId(null);
            setDetail(null);
          }}
        />
        {detailFailed ? (
          <>
            <Heading>{strings.contactsTitle}</Heading>
            <Notice tone="bad">{strings.contactsLoadFailed}</Notice>
            <Button variant="secondary" onClick={() => void loadDetail(openId)}>
              {strings.retry}
            </Button>
          </>
        ) : detail === null ? (
          <>
            <Heading>{strings.contactsTitle}</Heading>
            <div role="status" aria-busy="true">
              <Body>{strings.contactsLoading}</Body>
            </div>
          </>
        ) : (
          <>
            <Heading>{detail.contact.name}</Heading>
            <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-base">
              <dt className="text-ih-fg-3">{typeLabel(detail.contact.type, strings)}</dt>
              <dd className="text-ih-fg-1">{detail.contact.agency ?? inspectionsLabel(detail.inspectionCount, strings)}</dd>
              {detail.contact.email !== null && (
                <>
                  <dt className="text-ih-fg-3">{strings.customerEmail.replace(' (optional)', '').replace(' (opcional)', '')}</dt>
                  <dd className="break-all text-ih-fg-1">{detail.contact.email}</dd>
                </>
              )}
              {detail.contact.phone !== null && (
                <>
                  <dt className="text-ih-fg-3">{strings.customerPhone.replace(' (optional)', '').replace(' (opcional)', '')}</dt>
                  <dd className="text-ih-fg-1">{detail.contact.phone}</dd>
                </>
              )}
              {detail.contact.notes !== null && detail.contact.notes.length > 0 && (
                <>
                  <dt className="text-ih-fg-3">{strings.contactNotes}</dt>
                  <dd className="whitespace-pre-wrap text-ih-fg-1">{detail.contact.notes}</dd>
                </>
              )}
            </dl>
            <Button variant="secondary" onClick={() => onMessage(detail.contact.id)}>
              {strings.contactMessage}
            </Button>
            <Button variant="secondary" onClick={() => openEditor(modalContact(detail))}>
              {strings.contactEdit}
            </Button>
            <section aria-label={inspectionsLabel(detail.inspectionCount, strings)} className="flex flex-col gap-2">
              <h2 className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">
                {inspectionsLabel(detail.inspectionCount, strings)}
              </h2>
              {detail.inspections.length === 0 ? (
                <Body>{strings.contactNoInspections}</Body>
              ) : (
                <ul className="flex flex-col gap-3">
                  {detail.inspections.map((inspection) => (
                    <li key={inspection.id} className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 shadow-ih-card">
                      <button
                        type="button"
                        aria-label={`${strings.details}: ${inspection.address}`}
                        onClick={() => onOpenDetail(inspection.id)}
                        className="min-h-11 w-full rounded-ih-button text-left focus-visible:outline-none focus-visible:shadow-ih-focus"
                      >
                        <span className="block font-ih-display text-base font-semibold leading-snug text-ih-fg-1">{inspection.address}</span>
                        <span className="mt-1 block text-sm text-ih-fg-3">
                          {[inspection.date.length >= 10 ? dayLabel(inspection.date.slice(0, 10), locale) : null, statusLabel(inspection.status, strings)]
                            .filter((part): part is string => part !== null && part.length > 0)
                            .join(' · ')}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
        {editor}
      </Screen>
    );
  }

  return (
    <Screen wide>
      <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.moreTitle}`} onClick={onBack} />
      <Heading>{strings.contactsTitle}</Heading>
      <Body>{strings.contactsHint}</Body>
      <Button onClick={() => openEditor(null)}>{strings.contactAdd}</Button>
      <div className="flex flex-col gap-2">
        <label htmlFor={searchId} className="text-base font-semibold text-ih-fg-1">
          {strings.contactsSearch}
        </label>
        <input
          id={searchId}
          className={INPUT_CLASSES}
          type="search"
          value={query}
          placeholder={strings.contactsSearchHint}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {failed === 'refused' ? (
        <Notice tone="watch">{strings.contactsRefused}</Notice>
      ) : failed === 'failed' ? (
        <>
          <Notice tone="bad">{strings.contactsLoadFailed}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : contacts === null ? (
        <div role="status" aria-busy="true">
          <Body>{strings.contactsLoading}</Body>
        </div>
      ) : contacts.length === 0 ? (
        <Body>{strings.contactsEmpty}</Body>
      ) : (
        <ul className="flex flex-col gap-3">
          {contacts.map((contact) => (
            <li key={contact.id} className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 shadow-ih-card">
              <button
                type="button"
                aria-label={contact.name}
                onClick={() => {
                  setDetail(null);
                  setOpenId(contact.id);
                }}
                className="min-h-11 w-full rounded-ih-button text-left focus-visible:outline-none focus-visible:shadow-ih-focus"
              >
                <span className="block font-ih-display text-base font-semibold leading-snug text-ih-fg-1">{contact.name}</span>
                <span className="mt-1 block text-sm text-ih-fg-3">
                  {[
                    typeLabel(contact.type, strings),
                    contact.agency,
                    contact.email,
                    contact.phone,
                    contact.inspectionCount === null ? null : inspectionsLabel(contact.inspectionCount, strings),
                  ]
                    .filter((part): part is string => part !== null && part.length > 0)
                    .join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editor}
    </Screen>
  );
}
