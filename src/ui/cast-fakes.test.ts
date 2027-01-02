import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Screens take the narrow `Pick<HubApi, …>` / `Pick<OfflineStack, …>` they
 * actually use, so a test fake is checked against exactly those members
 * instead of being cast through the whole interface. A cast back to either
 * wide interface in the UI tree would silently undo that.
 */
const dir = fileURLToPath(new URL('.', import.meta.url));
const files = readdirSync(dir, { recursive: true, encoding: 'utf-8' })
  .map((name) => name.replaceAll('\\', '/'))
  .filter((name) => (name.endsWith('.ts') || name.endsWith('.tsx')) && name !== 'cast-fakes.test.ts');

const WIDE_CAST = /\bas\s+unknown\s+as\s+(?:HubApi|OfflineStack|SettingsStack|SyncStack|RestoreBackupStack)\b/;

describe('UI cast fakes', () => {
  it('the scan sees what it is meant to see', () => {
    expect(WIDE_CAST.test('const api = {} as unknown as HubApi;')).toBe(true);
    expect(WIDE_CAST.test('const stack = {} as unknown as OfflineStack;')).toBe(true);
    expect(WIDE_CAST.test('const stack = {} as unknown as SettingsStack;')).toBe(true);
    expect(WIDE_CAST.test('const api: MessagesApi = fakeApi();')).toBe(false);
    // Reformatting cannot hide the cast: extra spaces and line breaks still match.
    expect(WIDE_CAST.test('const api = {} as  unknown\n  as\tHubApi;')).toBe(true);
    expect(files.length).toBeGreaterThan(50);
  });

  it.each(files)('%s casts no fake to a wide interface', (name) => {
    expect(readFileSync(join(dir, name), 'utf-8')).not.toMatch(WIDE_CAST);
  });
});
