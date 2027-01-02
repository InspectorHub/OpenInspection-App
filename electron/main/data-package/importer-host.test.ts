import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWholeFile } from './importer-host';

describe('readWholeFile', () => {
  it('reads a file larger than one chunk byte-for-byte', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dp-import-read-'));
    try {
      const path = join(dir, 'package.zip');
      const size = 17 * 1024 * 1024 + 123; // crosses the 8 MiB chunk boundary twice
      const data = Buffer.alloc(size);
      for (let i = 0; i < size; i += 4096) data[i] = i / 4096 % 251;
      data[size - 1] = 0xab;
      writeFileSync(path, data);
      const read = await readWholeFile(path, 4 * 1024 * 1024 * 1024);
      expect(read.byteLength).toBe(size);
      expect(read[size - 1]).toBe(0xab);
      expect(Buffer.from(read).equals(data)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a file over the size cap', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dp-import-read-'));
    try {
      const path = join(dir, 'package.zip');
      writeFileSync(path, Buffer.alloc(1024));
      await expect(readWholeFile(path, 512)).rejects.toThrow('package-too-large');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('cancelling stops the read instead of waiting for the whole file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dp-import-read-'));
    try {
      const path = join(dir, 'package.zip');
      writeFileSync(path, Buffer.alloc(64 * 1024 * 1024));
      const controller = new AbortController();
      const pending = readWholeFile(path, 4 * 1024 * 1024 * 1024, controller.signal);
      controller.abort();
      await expect(pending).rejects.toThrow('cancelled');

      const preAborted = new AbortController();
      preAborted.abort();
      await expect(readWholeFile(path, 4 * 1024 * 1024 * 1024, preAborted.signal)).rejects.toThrow('cancelled');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
