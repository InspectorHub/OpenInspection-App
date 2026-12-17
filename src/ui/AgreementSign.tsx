import { useEffect, useId, useRef, useState } from 'react';
import { HubError, type HubApi, type OnSiteAgreement } from '../hub/api';
import { AgreementHtml } from './agreement-html';
import { BackLink, Body, Button, Heading, INPUT_CLASSES, Notice } from './kit';
import { fill, useShellStrings } from './shell-strings';
import { SignaturePad, type SignaturePadHandle } from './SignaturePad';
import { useBackHandler } from './use-back-handler';
import { useOnline } from './worklist/useOnline';
import type { Network } from '../platform/network';

export interface AgreementSignProps {
  api: HubApi;
  inspectionId: string;
  onBack(): void;
  /** Called after a signature is recorded, so the detail behind can refresh its gate. */
  onSigned(): void;
  network?: Pick<Network, 'online' | 'onChange'>;
}

const TERMINAL = new Set(['signed', 'declined', 'expired']);

/**
 * Signing the agreement on site: the inspector hands the device over, the
 * signer reads the pinned agreement text and draws their signature, and
 * it is recorded against the same envelope the emailed link would have
 * used. Online only — a signature is a legal record the server writes
 * with its audit chain, so offline this refuses plainly rather than
 * queueing a drawing the record cannot attest to.
 */
export function AgreementSign({ api, inspectionId, onBack, onSigned, network }: AgreementSignProps) {
  const strings = useShellStrings();
  const online = useOnline(network);
  const padRef = useRef<SignaturePadHandle>(null);
  const signerFieldId = useId();
  const checkboxId = useId();
  const nameId = useId();
  const disclaimerId = useId();
  const [agreement, setAgreement] = useState<OnSiteAgreement | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [signerId, setSignerId] = useState('');
  const [hasMark, setHasMark] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [onBehalfEnabled, setOnBehalfEnabled] = useState(false);
  const [onBehalfOf, setOnBehalfOf] = useState('');
  const [onBehalfDisclaimer, setOnBehalfDisclaimer] = useState('');
  const inFlight = useRef(false);

  useBackHandler(() => {
    onBack();
    return true;
  });

  useEffect(() => {
    let live = true;
    setAgreement(undefined);
    setLoadError(null);
    api
      .getAgreement(inspectionId)
      .then((loaded) => {
        if (live) setAgreement(loaded);
      })
      .catch((loadFailure: unknown) => {
        if (!live) return;
        setAgreement(null);
        setLoadError(
          loadFailure instanceof HubError && loadFailure.status === 403
            ? strings.signRefused
            : strings.signLoadFailed,
        );
      });
    return () => {
      live = false;
    };
  }, [api, inspectionId, reloads, strings.signLoadFailed, strings.signRefused]);

  const pending = (agreement?.signers ?? []).filter((signer) => !TERMINAL.has(signer.status));
  const selected = pending.find((signer) => signer.id === signerId) ?? pending[0] ?? null;
  const allSigned =
    agreement !== null &&
    agreement !== undefined &&
    agreement.signers.length > 0 &&
    agreement.signers.every((signer) => signer.status === 'signed');

  async function submit(): Promise<void> {
    if (inFlight.current || selected === null) return;
    if (online === false) {
      setError(strings.actionOffline);
      return;
    }
    const pad = padRef.current;
    if (!pad || pad.isEmpty()) {
      setError(strings.signDrawFirst);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.signAgreement(inspectionId, {
        signerId: selected.id,
        signatureBase64: pad.toDataURL(),
        ...(onBehalfEnabled && onBehalfOf.trim() ? { onBehalfOf: onBehalfOf.trim() } : {}),
        ...(onBehalfEnabled && onBehalfDisclaimer.trim()
          ? { onBehalfDisclaimer: onBehalfDisclaimer.trim() }
          : {}),
      });
      setDone(true);
      onSigned();
    } catch (signError) {
      setError(
        signError instanceof HubError && signError.status === 403
          ? strings.signRefused
          : signError instanceof HubError && signError.code === 'no_agreement_template'
            ? strings.signNoTemplate
            : strings.signFailed,
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.signOnSiteTitle}`} onClick={onBack} />
      <Heading>{strings.signOnSiteTitle}</Heading>
      {agreement === undefined ? (
        <div role="status" aria-busy="true">
          <Body>{strings.scheduleLoading}</Body>
        </div>
      ) : loadError !== null ? (
        <>
          <Notice tone="bad">{loadError}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : agreement === null ? (
        <Notice tone="watch">{strings.signNoTemplate}</Notice>
      ) : done ? (
        <>
          <Notice tone="info">{strings.signDone}</Notice>
          <Button onClick={onBack}>{strings.backLabel}</Button>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <p className="font-ih-display text-lg font-bold leading-snug text-ih-fg-1">{agreement.name}</p>
            <Body>{strings.signOnSiteIntro}</Body>
          </div>
          <div
            data-testid="agreement-body"
            className="max-h-80 overflow-y-auto rounded-ih-card border border-ih-border bg-ih-bg-card px-4 py-4"
          >
            <AgreementHtml html={agreement.content} />
          </div>
          {agreement.disclosure !== null && (
            <section
              role="note"
              aria-label={agreement.disclosure.label}
              className="rounded-ih-card bg-ih-bg-muted px-4 py-3"
            >
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-ih-fg-2">
                {agreement.disclosure.label}
              </p>
              <div className="mt-1.5 text-[13px] leading-relaxed text-ih-fg-2">
                <AgreementHtml html={agreement.disclosure.html} />
              </div>
            </section>
          )}

          {allSigned ? (
            <Notice tone="info">{strings.signAllSigned}</Notice>
          ) : selected === null ? (
            <Notice tone="watch">{strings.signLoadFailed}</Notice>
          ) : (
            <>
              {agreement.signers.length > 1 && (
                <div className="flex flex-col gap-2">
                  <label htmlFor={signerFieldId} className="text-base font-semibold text-ih-fg-1">
                    {strings.signSignerLabel}
                  </label>
                  <select
                    id={signerFieldId}
                    className={INPUT_CLASSES}
                    value={selected.id}
                    onChange={(event) => setSignerId(event.target.value)}
                  >
                    {agreement.signers.map((signer) => (
                      <option key={signer.id} value={signer.id} disabled={TERMINAL.has(signer.status)}>
                        {signer.status === 'signed'
                          ? fill(strings.signSignerSigned, { name: signer.name })
                          : signer.status === 'declined'
                            ? fill(strings.signSignerDeclined, { name: signer.name })
                            : signer.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <p className="mb-2 text-sm font-bold text-ih-fg-3">{strings.signDrawPrompt}</p>
                <SignaturePad
                  ref={padRef}
                  disabled={busy}
                  onMarkChange={setHasMark}
                  labels={{
                    heading: strings.signPadHeading,
                    hint: strings.signPadHint,
                    aria: strings.signPadAria,
                    undo: strings.signUndo,
                    redo: strings.signRedo,
                    clear: strings.signClear,
                  }}
                />
              </div>

              <div>
                <label htmlFor={checkboxId} className="flex cursor-pointer select-none items-start gap-2.5">
                  <input
                    id={checkboxId}
                    type="checkbox"
                    checked={onBehalfEnabled}
                    disabled={busy}
                    onChange={(event) => setOnBehalfEnabled(event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-ih-border text-ih-primary focus:ring-ih-primary/30"
                  />
                  <span className="text-[13px] font-medium leading-snug text-ih-fg-2">{strings.signOnBehalf}</span>
                </label>
                {onBehalfEnabled && (
                  <div className="mt-3 flex flex-col gap-3 pl-6">
                    <div className="flex flex-col gap-1">
                      <label htmlFor={nameId} className="text-[10px] font-bold uppercase tracking-widest text-ih-fg-3">
                        {strings.signOnBehalfName}
                      </label>
                      <input
                        id={nameId}
                        type="text"
                        value={onBehalfOf}
                        disabled={busy}
                        maxLength={200}
                        autoCapitalize="words"
                        onChange={(event) => setOnBehalfOf(event.target.value)}
                        placeholder={strings.signOnBehalfNamePlaceholder}
                        className={INPUT_CLASSES}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label htmlFor={disclaimerId} className="text-[10px] font-bold uppercase tracking-widest text-ih-fg-3">
                        {strings.signOnBehalfDisclaimer}
                      </label>
                      <textarea
                        id={disclaimerId}
                        value={onBehalfDisclaimer}
                        disabled={busy}
                        rows={3}
                        maxLength={2000}
                        onChange={(event) => setOnBehalfDisclaimer(event.target.value)}
                        placeholder={strings.signOnBehalfDisclaimerPlaceholder}
                        className={INPUT_CLASSES}
                      />
                    </div>
                  </div>
                )}
              </div>

              {error !== null && <Notice tone="bad">{error}</Notice>}
              <Button busy={busy} disabled={!hasMark} onClick={() => void submit()}>
                {busy ? strings.signSubmitting : strings.signSubmit}
              </Button>
            </>
          )}
        </>
      )}
    </>
  );
}
