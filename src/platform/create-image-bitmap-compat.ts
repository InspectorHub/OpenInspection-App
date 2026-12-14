/**
 * Work around a WebView regression where createImageBitmap(blob, { imageOrientation:
 * 'from-image' }) rejects a perfectly valid JPEG with InvalidStateError ("the source
 * image could not be decoded"). Observed on the Capacitor 9 / SDK 37 build on an
 * emulator whose WebView was updated independently of the OS (2026-12). On some runs
 * even imageOrientation 'none' fails, so a final decode through an <img> element
 * (a different WebView decoding path) is attempted before giving up.
 *
 * 'from-image' is the spec default. Retrying with 'none' only changes how a rotated
 * JPEG is displayed, and the photo pipeline re-encodes through canvas anyway, so
 * neither fallback changes the final stored image. Normal calls pass straight through.
 *
 * Install once, before any photo-processing code runs (imported at the top of main.tsx).
 */
export function installCreateImageBitmapCompat(): void {
  if (typeof window === 'undefined' || typeof window.createImageBitmap !== 'function') return;

  const original = window.createImageBitmap.bind(window);
  // Guard against double installation (e.g. HMR re-import) so we never wrap twice.
  const marker = '__ihBitmapCompatInstalled';
  if ((window as unknown as Record<string, boolean>)[marker]) return;
  (window as unknown as Record<string, boolean>)[marker] = true;

  const isDecodeFailure = (error: unknown): boolean => {
    const message = error instanceof Error ? error.message : String(error);
    return /could not be decoded|InvalidStateError/i.test(message);
  };

  // Decode a Blob through an <img> (object URL) — a different WebView path from
  // createImageBitmap(blob). Returns an ImageBitmap so callers need no changes.
  const decodeViaImage = (blob: Blob): Promise<ImageBitmap> =>
    new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        URL.revokeObjectURL(url);
        fn();
      };
      // On emulators whose WebView cannot decode the blob at all, <img> can fire
      // neither onload nor onerror. Without a deadline the caller's await hangs
      // forever and the photo never enters the queue. Reject on timeout so the
      // photo pipeline's own "use the original file" fallback can run.
      const timer = setTimeout(() => finish(() => reject(new Error('compat: <img> decode timed out'))), 5000);
      img.onload = () => finish(() => original(img).then(resolve, reject));
      img.onerror = () => finish(() => reject(new Error('compat: <img> could not decode the image')));
      img.src = url;
    });

  window.createImageBitmap = ((...args: Parameters<typeof window.createImageBitmap>) => {
    // The options object is always the last argument (both the 2-arg and the
    // 6-arg crop overloads). Everything else is forwarded verbatim.
    const options = args[args.length - 1];
    const hasFromImage =
      options !== null && typeof options === 'object' && (options as ImageBitmapOptions).imageOrientation === 'from-image';
    if (!hasFromImage) {
      return original(...args);
    }
    const fromImageOptions = options as ImageBitmapOptions;
    return original(...args).catch(async (error: unknown) => {
      // Only retry for the specific decode failure; let every other error surface.
      if (!isDecodeFailure(error)) throw error;
      const retryArgs = [...args] as Parameters<typeof window.createImageBitmap>;
      retryArgs[retryArgs.length - 1] = { ...fromImageOptions, imageOrientation: 'none' };
      try {
        return await original(...retryArgs);
      } catch (retryError: unknown) {
        if (!isDecodeFailure(retryError)) throw retryError;
        const blob = args[0];
        if (blob instanceof Blob) return decodeViaImage(blob);
        throw retryError;
      }
    });
  }) as typeof window.createImageBitmap;
}
