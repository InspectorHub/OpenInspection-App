import { useId, useState } from 'react';
import type { ClientPlatform } from '../app/compose';
import type { DesktopSettingsPort } from '../desktop/updater-port';
import { Button, Panel, PanelHeading } from './kit';
import { useUpdateLink } from './update-link';

export interface UpdatePanelProps {
  /** `recommended` is a dismissible notice; `required` is an alert and cannot be dismissed. */
  tone: 'recommended' | 'required';
  title: string;
  body: string;
  platform: ClientPlatform;
  /** The server's update address (untrusted). */
  downloadUrl: string | null;
  openExternal(url: string): Promise<void> | void;
  onDismiss?: () => void;
  desktop?: DesktopSettingsPort;
}

/**
 * The one update panel behind both notices: the packaged Windows updater
 * when it can run, otherwise the server's https link, with the same
 * blocked-restart, restart-failure and link-failure feedback either way.
 */
export function UpdatePanel({ tone, title, body, platform, downloadUrl, openExternal, onDismiss, desktop }: UpdatePanelProps) {
  const titleId = useId();
  const link = useUpdateLink(downloadUrl, openExternal);
  const [blocked, setBlocked] = useState<'uploads' | 'transaction' | null>(null);
  const [restartFailed, setRestartFailed] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const state = desktop?.updater;
  const downloadUpdate = desktop?.downloadUpdate;
  const installAndRestart = desktop?.installAndRestart;
  const canUseUpdater = platform === 'windows' && downloadUpdate !== undefined && installAndRestart !== undefined && state !== undefined;
  const updaterButton =
    canUseUpdater && (state.kind === 'available' || state.kind === 'ready' || state.kind === 'downloading' || state.kind === 'checking');
  const restart = async (): Promise<void> => {
    if (installAndRestart === undefined || restarting) return;
    setRestarting(true);
    try {
      const result = await installAndRestart();
      setBlocked(result === 'blocked-uploads' ? 'uploads' : result === 'blocked-transaction' ? 'transaction' : null);
      setRestartFailed(false);
    } catch {
      setBlocked(null);
      setRestartFailed(true);
    } finally {
      setRestarting(false);
    }
  };
  const variant = tone === 'required' ? 'primary' : 'secondary';
  return (
    <Panel tone={tone === 'required' ? 'bad' : 'info'} role={tone === 'required' ? 'alert' : 'status'} titleId={titleId}>
      <PanelHeading id={titleId}>{title}</PanelHeading>
      <p className="text-sm leading-relaxed">{body}</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        {updaterButton ? (
          <Button
            variant={variant}
            busy={restarting || state.kind === 'downloading' || state.kind === 'checking'}
            onClick={state.kind === 'ready' ? () => void restart() : () => downloadUpdate?.()}
          >
            {state.kind === 'ready'
              ? 'Restart to update'
              : state.kind === 'downloading'
                ? `Downloading update (${Math.round(state.percent)}%)`
                : state.kind === 'checking'
                  ? 'Checking for updates…'
                  : 'Download update'}
          </Button>
        ) : link.href !== null ? (
          <Button variant={variant} onClick={link.open}>
            {platform === 'ios' ? 'Open TestFlight' : 'Download update'}
          </Button>
        ) : tone === 'required' ? (
          <p className="text-sm leading-relaxed">
            {platform === 'ios' ? 'Open the TestFlight app to install the latest build.' : 'Ask your administrator for the latest version of the app.'}
          </p>
        ) : null}
        {tone === 'recommended' && onDismiss !== undefined && (
          <Button variant="quiet" aria-label="Dismiss update notice" onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </div>
      {link.failed && (
        <p role="alert" className="text-sm leading-relaxed">
          The update link could not be opened. Try again, or ask your administrator.
        </p>
      )}
      {blocked === 'uploads' && (
        <p role="status" className="text-sm leading-relaxed">
          Finish uploading before restarting to update.
        </p>
      )}
      {blocked === 'transaction' && (
        <p role="status" className="text-sm leading-relaxed">
          Finish or cancel the current edit before restarting to update.
        </p>
      )}
      {restartFailed && (
        <p role="alert" className="text-sm leading-relaxed">
          The update could not be installed. Try again.
        </p>
      )}
    </Panel>
  );
}
