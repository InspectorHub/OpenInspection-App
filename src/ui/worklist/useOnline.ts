import { useEffect, useState } from 'react';
import type { Network } from '../../platform/network';

/**
 * Whether the device has a network link, or null until that is known. Link state only: online does not mean the server
 * can be reached. The caller supplies the one link-state source for its shell; there is no page-event fallback.
 */
export function useOnline(network: Pick<Network, 'online' | 'onChange'>): boolean | null {
  const [online, setOnline] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    network.online().then(
      (value) => {
        if (live) setOnline(value);
      },
      () => undefined,
    );
    const off = network.onChange((value) => {
      if (live) setOnline(value);
    });
    return () => {
      live = false;
      off();
    };
  }, [network]);

  return online;
}
