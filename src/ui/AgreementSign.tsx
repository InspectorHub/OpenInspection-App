import { useEffect, useRef, useState } from 'react';
import {
  AgreementSignModal,
  HubUiProvider,
  type AgreementSignPayload,
} from '@inspectorhub/hub-ui';
import { HubError, type HubApi, type OnSiteAgreement } from '../hub/api';
import { hubMessagesFor } from '../hub/hub-messages';
import { AgreementHtml } from './agreement-html';
import { BackLink, Body, Button, Heading, Notice } from './kit';
import { useAppearance, useShellStrings } from './shell-strings';
import { useBackHandler } from './use-back-handler';
import { useOnline } from './worklist/useOnline';
import type { Network } from '../platform/network';

export type AgreementSignApi = Pick<HubApi, 'getAgreement' | 'signAgreement'>;

export interface AgreementSignProps {
  api: AgreementSignApi;
  inspectionId: string;
  onBack(): void;
  /** Called after a signature is recorded, so the detail behind can refresh its gate. */
  onSigned(): void;
  network: Pick<Network, 'online' | 'onChange'>;
}

/**
 * Signing the agreement on site: the inspector hands the device over, the
 * signer reads the pinned agreement text and draws their signature, and
 * it is recorded against the same envelope the emailed link would have
 * used. The signing surface itself is the shared hub-ui dialog
 * (@inspectorhub/hub-ui), the same signer picking, pad and on-behalf
 * capture as the web app; this screen supplies the agreement, the words
 * and the transport, and rebuilds the agreement text from an allow-list
 * of elements rather than injecting it as HTML. Online only — a
 * signature is a legal record the server writes with its audit chain, so
 * offline this refuses plainly rather than queueing a drawing the record
 * cannot attest to.
 */
export function AgreementSign({ api, inspectionId, onBack, onSigned, network }: AgreementSignProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const online = useOnline(network);
  const [agreement, setAgreement] = useState<OnSiteAgreement | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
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

  // Returning false tells the dialog the submit was refused here, before
  // any write, so its latch unlocks and the signer can try again once
  // the connection is back — the drawing stays on the pad meanwhile.
  function submit(payload: AgreementSignPayload): boolean {
    if (inFlight.current) return false;
    if (online === false) {
      setError(strings.actionOffline);
      return false;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    void (async () => {
      try {
        await api.signAgreement(inspectionId, {
          signerId: payload.signerId,
          signatureBase64: payload.signatureBase64,
          ...(payload.onBehalfOf ? { onBehalfOf: payload.onBehalfOf } : {}),
          ...(payload.onBehalfDisclaimer
            ? { onBehalfDisclaimer: payload.onBehalfDisclaimer }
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
    })();
    return true;
  }

  // Once the agreement is loaded the shared dialog carries the title and
  // its own way out, so the screen's back link and heading would only
  // duplicate it behind the overlay; they stay for the loading, refused
  // and done states the dialog does not cover.
  const dialogOpen = agreement !== undefined && agreement !== null && loadError === null && !done;
  return (
    <>
      {!dialogOpen && (
        <>
          <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.signOnSiteTitle}`} onClick={onBack} />
          <Heading>{strings.signOnSiteTitle}</Heading>
        </>
      )}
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
        <HubUiProvider messages={hubMessagesFor(language)}>
          <AgreementSignModal
            open
            agreementName={agreement.name}
            signers={agreement.signers}
            content={<AgreementHtml html={agreement.content} />}
            {...(agreement.disclosure === null
              ? {}
              : {
                  disclosure: (
                    <section
                      role="note"
                      aria-label={agreement.disclosure.label}
                      className="rounded-ih-card bg-ih-bg-muted px-4 py-3"
                    >
                      <p className="text-xs font-bold uppercase tracking-[0.16em] text-ih-fg-2">
                        {agreement.disclosure.label}
                      </p>
                      <div className="mt-1.5 text-[13px] leading-relaxed text-ih-fg-2">
                        <AgreementHtml html={agreement.disclosure.html} />
                      </div>
                    </section>
                  ),
                })}
            submitting={busy}
            error={error}
            onSign={submit}
            onClose={onBack}
          />
        </HubUiProvider>
      )}
    </>
  );
}
