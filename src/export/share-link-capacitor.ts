import { Share } from '@capacitor/share';
import { copyLink, type ShareLink } from '../hub/share-link';

/**
 * The payment link through the system share sheet, falling back to the
 * clipboard when the sheet cannot open. A dismissed sheet is not a
 * failure: it reports 'shared' so no error is shown for changing one's
 * mind.
 */
export function createRealShareLink(): ShareLink {
  return async (url, title) => {
    try {
      const { value } = await Share.canShare();
      if (value) {
        await Share.share({ title, dialogTitle: title, url });
        return 'shared';
      }
    } catch (error) {
      if (error instanceof Error && /cancel/i.test(error.message)) return 'shared';
    }
    return copyLink(url, title);
  };
}
