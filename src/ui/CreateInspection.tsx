import { useEffect, useId, useRef, useState } from 'react';
import type { ContactOption, HubApi, ServiceOption, TemplateOption } from '../hub/api';
import type { Network } from '../platform/network';
import { civilDay } from './CalendarScreen';
import { BackLink, Body, Button, Heading, INPUT_CLASSES, Notice, Screen } from './kit';
import { fill, useShellStrings } from './shell-strings';
import { useOnline } from './worklist/useOnline';
import { useBackHandler } from './use-back-handler';

export type CreateInspectionApi = Pick<HubApi, 'listTemplates' | 'listServices' | 'searchContacts' | 'createInspection'>;

export interface CreateInspectionProps {
  api: CreateInspectionApi;
  onBack(): void;
  onCreated(inspectionId: string): void;
  network: Pick<Network, 'online' | 'onChange'>;
  now?: () => number;
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Booking a new inspection in four short steps — property and template,
 * customer, services, time — posting the same create the web booking posts.
 * Online only: offline it says so and creates nothing, because a booking the
 * server never heard of is worse than no booking.
 */
export function CreateInspection({ api, onBack, onCreated, network, now = Date.now }: CreateInspectionProps) {
  const strings = useShellStrings();
  const online = useOnline(network);
  useBackHandler(() => {
    onBack();
    return true;
  });
  const [step, setStep] = useState(0);
  const [templates, setTemplates] = useState<TemplateOption[] | null>(null);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloads, setReloads] = useState(0);

  const [address, setAddress] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [existingName, setExistingName] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<ContactOption[]>([]);
  const [serviceIds, setServiceIds] = useState<ReadonlySet<string>>(new Set());
  const [date, setDate] = useState(() => civilDay(new Date(now())));
  const [time, setTime] = useState('09:00');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const searchSeq = useRef(0);

  const addressId = useId();
  const templateIdField = useId();
  const nameId = useId();
  const emailId = useId();
  const phoneId = useId();
  const searchId = useId();
  const dateId = useId();
  const timeId = useId();

  useEffect(() => {
    let live = true;
    setLoadFailed(false);
    void (async () => {
      try {
        const [loadedTemplates, loadedServices] = await Promise.all([api.listTemplates(), api.listServices()]);
        if (!live) return;
        const usable = loadedTemplates.filter((template) => !template.retired);
        setTemplates(usable);
        setServices(loadedServices);
        setTemplateId((current) => (current.length > 0 ? current : (usable[0]?.id ?? '')));
      } catch {
        if (live) setLoadFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [api, reloads]);

  async function runSearch(query: string): Promise<void> {
    const seq = ++searchSeq.current;
    if (query.trim().length < 2) {
      setMatches([]);
      return;
    }
    try {
      const found = await api.searchContacts(query);
      if (searchSeq.current === seq) setMatches(found);
    } catch {
      if (searchSeq.current === seq) setMatches([]);
    }
  }

  function pickContact(contact: ContactOption): void {
    setCustomerName(contact.name);
    setCustomerEmail(contact.email ?? '');
    setCustomerPhone(contact.phone ?? '');
    setExistingName(contact.name);
    setMatches([]);
    setSearch('');
    setError(null);
  }

  function validateStep(): boolean {
    if (step === 0) {
      if (address.trim().length < 5) {
        setError(strings.addressTooShort);
        return false;
      }
      if (templateId.length === 0) {
        setError(strings.templateRequired);
        return false;
      }
    }
    if (step === 1) {
      if (customerName.trim().length === 0) {
        setError(strings.nameRequired);
        return false;
      }
      if (customerEmail.trim().length > 0 && !EMAIL_SHAPE.test(customerEmail.trim())) {
        setError(strings.emailInvalid);
        return false;
      }
    }
    setError(null);
    return true;
  }

  async function create(): Promise<void> {
    if (online === false) {
      setError(strings.createOffline);
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const scheduled = new Date(`${date}T${time}:00`);
      const { id } = await api.createInspection({
        propertyAddress: address.trim(),
        templateId,
        clientName: customerName.trim(),
        ...(customerEmail.trim().length > 0 ? { clientEmail: customerEmail.trim() } : {}),
        ...(customerPhone.trim().length > 0 ? { clientPhone: customerPhone.trim() } : {}),
        ...(Number.isNaN(scheduled.getTime()) ? {} : { date: scheduled.toISOString() }),
        serviceIds: [...serviceIds],
      });
      onCreated(id);
    } catch {
      setError(strings.createFailed);
      setCreating(false);
    }
  }

  const stepTitles = [strings.createStepProperty, strings.createStepCustomer, strings.createStepServices, strings.createStepTime];
  const chosenTemplate = templates?.find((template) => template.id === templateId);
  const chosenServices = services.filter((service) => serviceIds.has(service.id));

  return (
    <Screen wide>
      <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.createTitle}`} onClick={onBack} />
      <Heading>{strings.createTitle}</Heading>
      <p className="text-base font-semibold text-ih-fg-2">
        {stepTitles.map((title, index) => (
          <span key={title} aria-current={index === step ? 'step' : undefined} className={index === step ? 'text-ih-primary-text' : undefined}>
            {index > 0 ? ' · ' : ''}
            {title}
          </span>
        ))}
      </p>
      {online === false && <Notice tone="watch">{strings.createOffline}</Notice>}
      {error !== null && <Notice tone="bad">{error}</Notice>}

      {loadFailed ? (
        <>
          <Notice tone="bad">{strings.createLoadFailed}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : templates === null ? (
        <div role="status" aria-busy="true">
          <Body>{strings.scheduleLoading}</Body>
        </div>
      ) : (
        <>
          {step === 0 && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <label htmlFor={addressId} className="text-base font-semibold text-ih-fg-1">
                  {strings.address}
                </label>
                <input id={addressId} className={INPUT_CLASSES} value={address} onChange={(event) => setAddress(event.target.value)} autoComplete="street-address" />
                <p className="text-sm text-ih-fg-2">{strings.addressHint}</p>
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor={templateIdField} className="text-base font-semibold text-ih-fg-1">
                  {strings.template}
                </label>
                {templates.length === 0 ? (
                  <Notice tone="watch">{strings.noTemplates}</Notice>
                ) : (
                  <select id={templateIdField} className={INPUT_CLASSES} value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
                    {templates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name}
                      </option>
                    ))}
                  </select>
                )}
                <p className="text-sm text-ih-fg-2">{strings.templateHint}</p>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <label htmlFor={searchId} className="text-base font-semibold text-ih-fg-1">
                  {strings.customerSearch}
                </label>
                <input
                  id={searchId}
                  type="search"
                  className={INPUT_CLASSES}
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    void runSearch(event.target.value);
                  }}
                />
                <p className="text-sm text-ih-fg-2">{strings.customerSearchHint}</p>
                {matches.length > 0 && (
                  <ul className="flex flex-col gap-2">
                    {matches.map((contact) => (
                      <li key={contact.id}>
                        <Button variant="secondary" onClick={() => pickContact(contact)}>
                          {[contact.name, contact.email].filter(Boolean).join(' · ')}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {existingName !== null && <Notice tone="info">{fill(strings.customerExisting, { name: existingName })}</Notice>}
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor={nameId} className="text-base font-semibold text-ih-fg-1">
                  {strings.customerName}
                </label>
                <input
                  id={nameId}
                  className={INPUT_CLASSES}
                  value={customerName}
                  onChange={(event) => {
                    setCustomerName(event.target.value);
                    setExistingName(null);
                  }}
                  autoComplete="name"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor={emailId} className="text-base font-semibold text-ih-fg-1">
                  {strings.customerEmail}
                </label>
                <input id={emailId} type="email" className={INPUT_CLASSES} value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} autoComplete="email" />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor={phoneId} className="text-base font-semibold text-ih-fg-1">
                  {strings.customerPhone}
                </label>
                <input id={phoneId} type="tel" className={INPUT_CLASSES} value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} autoComplete="tel" />
              </div>
            </div>
          )}

          {step === 2 && (
            <fieldset className="flex flex-col gap-3">
              <legend className="text-base font-semibold text-ih-fg-1">{strings.services}</legend>
              <p className="text-sm text-ih-fg-2">{strings.servicesHint}</p>
              {services.length === 0 ? (
                <Body>{strings.noServices}</Body>
              ) : (
                services.map((service) => (
                  <label key={service.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-ih-card border border-ih-border bg-ih-bg-card px-3 text-base text-ih-fg-1">
                    <input
                      type="checkbox"
                      checked={serviceIds.has(service.id)}
                      onChange={(event) => {
                        setServiceIds((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(service.id);
                          else next.delete(service.id);
                          return next;
                        });
                      }}
                      className="h-5 w-5 accent-current"
                    />
                    <span className="flex-1">{service.name}</span>
                  </label>
                ))
              )}
            </fieldset>
          )}

          {step === 3 && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <label htmlFor={dateId} className="text-base font-semibold text-ih-fg-1">
                  {strings.date}
                </label>
                <input id={dateId} type="date" className={INPUT_CLASSES} value={date} onChange={(event) => setDate(event.target.value)} />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor={timeId} className="text-base font-semibold text-ih-fg-1">
                  {strings.time}
                </label>
                <input id={timeId} type="time" className={INPUT_CLASSES} value={time} onChange={(event) => setTime(event.target.value)} />
              </div>
              <Body>{strings.review}</Body>
              <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-base">
                <dt className="text-ih-fg-3">{strings.address}</dt>
                <dd className="text-ih-fg-1">{address.trim()}</dd>
                <dt className="text-ih-fg-3">{strings.template}</dt>
                <dd className="text-ih-fg-1">{chosenTemplate?.name ?? ''}</dd>
                <dt className="text-ih-fg-3">{strings.client}</dt>
                <dd className="text-ih-fg-1">{customerName.trim()}</dd>
                <dt className="text-ih-fg-3">{strings.services}</dt>
                <dd className="text-ih-fg-1">{chosenServices.map((service) => service.name).join(', ')}</dd>
                <dt className="text-ih-fg-3">{strings.scheduled}</dt>
                <dd className="text-ih-fg-1">
                  {date} {time}
                </dd>
              </dl>
            </div>
          )}

          <div className="flex flex-col gap-3 sm:flex-row">
            {step > 0 && (
              <Button
                variant="secondary"
                className="sm:flex-1"
                onClick={() => {
                  setError(null);
                  setStep(step - 1);
                }}
              >
                {strings.backLabel}
              </Button>
            )}
            {step < 3 ? (
              <Button
                className="sm:flex-1"
                onClick={() => {
                  if (validateStep()) setStep(step + 1);
                }}
              >
                {strings.continueLabel}
              </Button>
            ) : (
              <Button className="sm:flex-1" busy={creating} onClick={() => void create()}>
                {creating ? strings.creating : strings.createAction}
              </Button>
            )}
          </div>
        </>
      )}
    </Screen>
  );
}
