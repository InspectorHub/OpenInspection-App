/**
 * Work around a WebView regression where createImageBitmap(blob, { imageOrientation:
 * 'from-image' }) rejects a perfectly valid JPEG with InvalidStateError ("the source
 * image could not be decoded"). Observed on the Capacitor 9 / SDK 37 build on an
 * emulator whose WebView was updated independently of the OS (2026-12). The same
 * blob decodes fine with imageOrientation: 'none'.
 *
 * 'from-image' is the spec default and only honours EXIF orientation; retrying with
 * 'none' changes only how a rotated JPEG is displayed, and the photo pipeline then
 * re-encodes through canvas anyway. Normal calls are passed straight through.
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
    return original(...args).catch((error: unknown) => {
      // Only retry for the specific decode failure; let every other error surface.
      const message = error instanceof Error ? error.message : String(error);
      if (!/could not be decoded|InvalidStateError/i.test(message)) throw error;
      const retryArgs = [...args] as Parameters<typeof window.createImageBitmap>;
      retryArgs[retryArgs.length - 1] = { ...fromImageOptions, imageOrientation: 'none' };
      return original(...retryArgs);
    });
  }) as typeof window.createImageBitmap;
}
