import type { ClientPlatform } from '../app/compose';
import type { DesktopSettingsPort } from '../desktop/updater-port';
import { UpdatePanel } from './UpdatePanel';

export interface UpdateRecommendedProps {
  platform: ClientPlatform;
  downloadUrl: string | null;
  openExternal(url: string): Promise<void> | void;
  onDismiss(): void;
  desktop?: DesktopSettingsPort;
}

/** A newer version exists. Nothing is switched off; the banner can be closed and then stays closed for this version. */
export function UpdateRecommended({ platform, downloadUrl, openExternal, onDismiss, desktop }: UpdateRecommendedProps) {
  return (
    <UpdatePanel
      tone="recommended"
      title="Update available"
      body="A newer version of the app is available."
      platform={platform}
      downloadUrl={downloadUrl}
      openExternal={openExternal}
      onDismiss={onDismiss}
      desktop={desktop}
    />
  );
}
