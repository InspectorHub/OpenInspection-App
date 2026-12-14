import { afterEach, describe, expect, it, vi } from 'vitest';
import { installCreateImageBitmapCompat } from './create-image-bitmap-compat';

const marker = '__ihBitmapCompatInstalled';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fakeBitmap(): ImageBitmap {
  return { width: 1, height: 1, close() {} } as ImageBitmap;
}

function stubWindow(createImageBitmap: typeof window.createImageBitmap) {
  const win = { createImageBitmap } as unknown as Window & typeof globalThis;
  vi.stubGlobal('window', win);
  delete (win as unknown as Record<string, unknown>)[marker];
  return win;
}

describe('installCreateImageBitmapCompat', () => {
  it('retries with imageOrientation none when from-image fails to decode', async () => {
    const reject = Object.assign(new Error('The source image could not be decoded.'), { name: 'InvalidStateError' });
    const fromImage = vi.fn().mockRejectedValue(reject);
    const none = vi.fn().mockResolvedValue(fakeBitmap());
    const impl = vi.fn((_image: ImageBitmapSource, options?: ImageBitmapOptions) =>
      options?.imageOrientation === 'none' ? none() : fromImage(),
    );
    const win = stubWindow(impl as unknown as typeof window.createImageBitmap);

    installCreateImageBitmapCompat();
    const blob = new Blob(['x'], { type: 'image/jpeg' });
    const result = await win.createImageBitmap(blob, { imageOrientation: 'from-image' });

    expect(result.width).toBe(1);
    expect(fromImage).toHaveBeenCalledOnce();
    expect(none).toHaveBeenCalledOnce();
  });

  it('falls back to <img> decoding when both createImageBitmap orientations fail', async () => {
    const reject = Object.assign(new Error('The source image could not be decoded.'), { name: 'InvalidStateError' });
    const impl = vi.fn().mockRejectedValue(reject);
    const win = stubWindow(impl as unknown as typeof window.createImageBitmap);
    // <img> path: onload fires and createImageBitmap(img) resolves.
    const Img = vi.fn(function (this: { onload?: () => void; onerror?: () => void; src?: string }) {
      queueMicrotask(() => this.onload?.());
      return this;
    });
    vi.stubGlobal('Image', Img);
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    // original(img) after <img> onload: distinguish blob vs img by type.
    impl.mockImplementation((source: ImageBitmapSource) =>
      typeof Blob !== 'undefined' && source instanceof Blob ? Promise.reject(reject) : Promise.resolve(fakeBitmap()),
    );

    installCreateImageBitmapCompat();
    const blob = new Blob(['x'], { type: 'image/jpeg' });
    const result = await win.createImageBitmap(blob, { imageOrientation: 'from-image' });

    expect(result.width).toBe(1);
    expect(Img).toHaveBeenCalledTimes(1);
  });

  it('rejects on a hung <img> decode so callers can fall back to the original file', async () => {
    vi.useFakeTimers();
    try {
      const reject = Object.assign(new Error('The source image could not be decoded.'), { name: 'InvalidStateError' });
      const impl = vi.fn().mockRejectedValue(reject);
      const win = stubWindow(impl as unknown as typeof window.createImageBitmap);
      // An <img> that fires neither onload nor onerror (seen on affected WebViews).
      vi.stubGlobal('Image', vi.fn(function (this: { onload?: () => void; onerror?: () => void; src?: string }) {
        return this;
      }));
      vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });

      installCreateImageBitmapCompat();
      const pending = win.createImageBitmap(new Blob(['x']), { imageOrientation: 'from-image' });
      const assertion = expect(pending).rejects.toThrow('compat: <img> decode timed out');
      await vi.advanceTimersByTimeAsync(5000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes through calls without the from-image option untouched', async () => {
    const plain = vi.fn().mockResolvedValue(fakeBitmap());
    const win = stubWindow(plain as unknown as typeof window.createImageBitmap);

    installCreateImageBitmapCompat();
    const blob = new Blob(['x']);
    await win.createImageBitmap(blob);
    await win.createImageBitmap(blob, { imageOrientation: 'none' });

    expect(plain).toHaveBeenCalledTimes(2);
  });

  it('does not swallow an unrelated from-image error', async () => {
    const boom = new Error('network went away');
    const impl = vi.fn().mockRejectedValue(boom);
    const win = stubWindow(impl as unknown as typeof window.createImageBitmap);

    installCreateImageBitmapCompat();
    const blob = new Blob(['x']);
    await expect(win.createImageBitmap(blob, { imageOrientation: 'from-image' })).rejects.toThrow('network went away');
    expect(impl).toHaveBeenCalledOnce();
  });

  it('forwards the crop overload unchanged', async () => {
    const reject = Object.assign(new Error('The source image could not be decoded.'), { name: 'InvalidStateError' });
    const impl = vi
      .fn()
      .mockImplementation((_image: ImageBitmapSource, _sx?: number, _sy?: number, _sw?: number, _sh?: number, options?: ImageBitmapOptions) =>
        options?.imageOrientation === 'from-image' ? Promise.reject(reject) : Promise.resolve(fakeBitmap()),
      );
    const win = stubWindow(impl as unknown as typeof window.createImageBitmap);

    installCreateImageBitmapCompat();
    const image = {} as ImageBitmap;
    const result = await win.createImageBitmap(image, 0, 0, 10, 10, { imageOrientation: 'from-image' });

    expect(result.width).toBe(1);
    expect(impl).toHaveBeenCalledTimes(2);
    expect(impl.mock.calls[0]!.slice(1, 5)).toEqual([0, 0, 10, 10]);
    expect(impl.mock.calls[1]![5]).toEqual({ imageOrientation: 'none' });
  });

  it('is safe to install twice', () => {
    const impl = vi.fn().mockResolvedValue(fakeBitmap());
    const win = stubWindow(impl as unknown as typeof window.createImageBitmap);

    installCreateImageBitmapCompat();
    const once = win.createImageBitmap;
    installCreateImageBitmapCompat();

    expect(win.createImageBitmap).toBe(once);
  });
});
