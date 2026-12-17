import { Share } from '@capacitor/share';

/**
 * Hand a payment link to the person: the system share sheet where the
 * platform offers one, else the clipboard. The link itself is a credential
 * (it opens the client's payment page), so it is never logged or stored —
 * it goes straight to the sheet or the clipboard and nowhere else.
 *
 * Returns how it was handed over, or null when neither route worked (the
 * caller says so instead of pretending). A dismissed sheet is not a
 * failure: it returns 'shared' so no error is shown for changing one's mind.
 */
export async function shareLink(url: string, title: string): Promise<'shared' | 'copied' | null> {
  try {
    const { value } = await Share.canShare();
    if (value) {
      await Share.share({ title, dialogTitle: title, url });
      return 'shared';
    }
  } catch (error) {
    if (error instanceof Error && /cancel/i.test(error.message)) return 'shared';
    // Fall through to the clipboard: a sheet that cannot open should not
    // strand the link.
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return null;
  }
}
