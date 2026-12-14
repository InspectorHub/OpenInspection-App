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

  window.createImageBitmap = ((image: ImageBitmapSource, options?: ImageBitmapOptions) => {
    if (!options || options.imageOrientation !== 'from-image') {
      return original(image, options);
    }
    return original(image, options).catch((error: unknown) => {
      // Only retry for the specific decode failure; let every other error surface.
      const message = error instanceof Error ? error.message : String(error);
      if (!/could not be decoded|InvalidStateError/i.test(message)) throw error;
      return original(image, { ...options, imageOrientation: 'none' });
    });
  }) as typeof window.createImageBitmap;
}
