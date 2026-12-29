import type { DesktopBridge } from '../../electron/shared/ipc-contract';
import { realSocketFactory } from '../collab/real';
import type { AppStatePort } from '../offline/lock-monitor';
import type { Network } from '../platform/network';
import { createDesktopUploaderPlugin } from './uploader-ipc';
import { createStackFactory } from '../app/real-stack';
import type { StackFactory } from '../app/use-offline-stack';

export function createDesktopStackFactory(o: { bridge: DesktopBridge; appState: AppStatePort; network: Network }): StackFactory {
  return createStackFactory({
    network: o.network,
    uploaderPlugin: createDesktopUploaderPlugin(o.bridge),
    socketFactory: realSocketFactory,
  }, { appState: o.appState });
}
