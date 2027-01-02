import type { ClientPlatform } from '../app/compose';
import type { DesktopSettingsPort } from '../desktop/updater-port';
import { UpdatePanel } from './UpdatePanel';
import { UPDATE_REQUIRED_TITLE } from './worklist/copy';

export interface UpgradeRequiredProps {
  platform: ClientPlatform;
  /** The server's update address (untrusted). */
  downloadUrl: string | null;
  openExternal(url: string): Promise<void> | void;
  desktop?: DesktopSettingsPort;
}

/**
 * The server will not accept this app version for editing. Editing is off; what is already on the device stays, keeps uploading and
 * can still be looked at. Shown above the work list, which stays usable.
 */
export function UpgradeRequired({ platform, downloadUrl, openExternal, desktop }: UpgradeRequiredProps) {
  return (
    <UpdatePanel
      tone="required"
      title={UPDATE_REQUIRED_TITLE}
      body="This version of the app is no longer accepted by your server, so editing is turned off. Everything saved on this device stays here and keeps uploading."
      platform={platform}
      downloadUrl={downloadUrl}
      openExternal={openExternal}
      desktop={desktop}
    />
  );
}
