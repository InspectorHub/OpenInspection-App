import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useId, useState } from 'react';
import { HubError, type ContactDetail, type ContactSummary, type HubApi } from '../hub/api';
import { dayLabel, statusLabel } from './CalendarScreen';
import { BackLink, Body, Button, Heading, INPUT_CLASSES, Notice, Screen } from './kit';
import { fill, useAppearance, useShellStrings, type ShellStrings } from './shell-strings';
import { useBackHandler } from './use-back-handler';

export interface ContactsScreenProps {
  api: HubApi;
  onBack(): void;
  onOpenDetail(inspectionId: string): void;
  /** Opens the conversation with this contact. */
  onMessage(contactId: string): void;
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
 * Contacts, read-only: search by name, open one to see how to reach them and
 * the inspections they appear on. Editing stays in the web app, the same
 * place the contact record is managed today.
 */
export function ContactsScreen({ api, onBack, onOpenDetail, onMessage }: ContactsScreenProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [contacts, setContacts] = useState<ContactSummary[] | null>(null);
  const [failed, setFailed] = useState<'refused' | 'failed' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ContactDetail | null>(null);
  const [detailFailed, setDetailFailed] = useState(false);
  const [reloads, setReloads] = useState(0);

  const load = useCallback(
    async (search: string) => {
      setFailed(null);
      try {
        setContacts(await api.listContacts(search));
      } catch (loadError) {
        setContacts(null);
        setFailed(loadError instanceof HubError && loadError.kind === 'refused' ? 'refused' : 'failed');
      }
    },
    [api],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(query), query.length === 0 ? 0 : 300);
    return () => clearTimeout(timer);
  }, [load, query, reloads]);

  const loadDetail = useCallback(
    async (contactId: string) => {
      setDetailFailed(false);
      try {
        setDetail(await api.getContact(contactId));
      } catch {
        setDetail(null);
        setDetailFailed(true);
      }
    },
    [api],
  );

  useEffect(() => {
    if (openId !== null) void loadDetail(openId);
  }, [openId, loadDetail]);

  useBackHandler(() => {
    if (openId !== null) {
      setOpenId(null);
      setDetail(null);
      return true;
    }
    onBack();
    return true;
  });

  if (openId !== null) {
    return (
      <Screen wide>
        <BackLink
          label={strings.backLabel}
          ariaLabel={`${strings.backLabel}: ${strings.contactsTitle}`}
          onClick={() => {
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
                          {[inspection.date.length >= 10 ? dayLabel(inspection.date.slice(0, 10), locale) : null, statusLabel(inspection.status)]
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
      </Screen>
    );
  }

  return (
    <Screen wide>
      <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.moreTitle}`} onClick={onBack} />
      <Heading>{strings.contactsTitle}</Heading>
      <Body>{strings.contactsHint}</Body>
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
    </Screen>
  );
}
