/**
 * Handing a payment link to the person. The link itself is a credential
 * (it opens the client's payment page), so it is never logged or stored —
 * it goes straight to the share sheet or the clipboard and nowhere else.
 *
 * The platform sheet is injected through the app services (the desktop
 * renderer must not reach a Capacitor module); this default is the
 * clipboard, which every platform has.
 */
export type ShareLink = (url: string, title: string) => Promise<'shared' | 'copied' | null>;

export const copyLink: ShareLink = async (url) => {
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return null;
  }
};
