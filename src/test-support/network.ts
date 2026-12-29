import type { Network } from '../platform/network';

/**
 * A link that is always up and never changes. For tests whose subject is not link state: the screens take the
 * network port as a REQUIRED prop, so a test that does not care about it says so explicitly with this.
 */
export const onlineNetwork: Network = {
  online: () => Promise.resolve(true),
  onChange: () => () => undefined,
};
