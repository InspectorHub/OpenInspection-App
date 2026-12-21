import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const SCRIPT = join(ROOT, 'scripts', 'install-google-services.mjs');

type Check =
  | { kind: 'absent' }
  | { kind: 'ok'; text: string }
  | { kind: 'invalid'; problem: string };
const { checkGoogleServices, checkGenerated, PACKAGE_NAME } = (await import(pathToFileURL(SCRIPT).href)) as {
  checkGoogleServices: (value: string | undefined) => Check;
  checkGenerated: (facts: { targetExists: boolean; generatedText: string | null }) => {
    ok: boolean;
    problem?: string;
    skipped?: boolean;
  };
  PACKAGE_NAME: string;
};

const config = (packageName: string = PACKAGE_NAME): string =>
  JSON.stringify({
    project_info: { project_number: '1234567890', project_id: 'example-project' },
    client: [
      {
        client_info: {
          mobilesdk_app_id: '1:1234567890:android:abcdef',
          android_client_info: { package_name: packageName },
        },
        api_key: [{ current_key: 'example-api-key' }],
      },
    ],
  });
const encoded = (text: string): string => Buffer.from(text, 'utf8').toString('base64');

describe('install-google-services', () => {
  it('the package it checks for is the app id', () => {
    expect(PACKAGE_NAME).toBe('io.inspectorhub.app');
    expect(readFileSync(join(ROOT, 'capacitor.config.ts'), 'utf8')).toContain(`appId: '${PACKAGE_NAME}'`);
  });

  it('absent or empty is absent, not invalid: a fork still builds, loudly', () => {
    expect(checkGoogleServices(undefined)).toEqual({ kind: 'absent' });
    expect(checkGoogleServices('')).toEqual({ kind: 'absent' });
    expect(checkGoogleServices('  \n ')).toEqual({ kind: 'absent' });
  });

  it('accepts the publisher shape, whitespace in the base64 included', () => {
    const text = config();
    expect(checkGoogleServices(encoded(text))).toEqual({ kind: 'ok', text });
    const wrapped = encoded(text).replace(/(.{16})/g, '$1\n');
    expect(checkGoogleServices(wrapped)).toEqual({ kind: 'ok', text });
  });

  it('rejects present-but-malformed values, naming the problem without the value', () => {
    for (const [value, problem] of [
      ['not base64!!', 'not base64'],
      [encoded('not json'), 'does not decode to JSON'],
      [encoded('{}'), 'project_info.project_id'],
      [encoded(config('com.example.other')), 'no client for package'],
    ] as const) {
      const result = checkGoogleServices(value);
      expect(result.kind, value).toBe('invalid');
      if (result.kind === 'invalid') {
        expect(result.problem).toContain(problem);
        expect(result.problem).not.toContain('example-api-key');
      }
    }
  });

  it('verify: no installed file skips, an installed file needs the generated resources', () => {
    expect(checkGenerated({ targetExists: false, generatedText: null })).toEqual({ ok: true, skipped: true });
    expect(checkGenerated({ targetExists: true, generatedText: null }).ok).toBe(false);
    const generated =
      '<resources><string name="google_app_id">x</string><string name="gcm_defaultSenderId">1</string><string name="google_api_key">k</string></resources>';
    expect(checkGenerated({ targetExists: true, generatedText: generated })).toEqual({ ok: true });
    expect(checkGenerated({ targetExists: true, generatedText: '<resources/>' }).problem).toContain('google_app_id');
  });

  it('the script installs into android/app, warns when absent, and fails when malformed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'google-services-'));
    try {
      const run = (env: Record<string, string>) =>
        spawnSync(process.execPath, [SCRIPT], { cwd: dir, env: { ...process.env, ...env }, encoding: 'utf8' });
      const absent = run({ GOOGLE_SERVICES_JSON_BASE64: '' });
      expect(absent.status).toBe(0);
      expect(absent.stdout).toContain('::warning::');
      expect(absent.stdout).toContain('without push');
      expect(existsSync(join(dir, 'android', 'app', 'google-services.json'))).toBe(false);

      const malformed = run({ GOOGLE_SERVICES_JSON_BASE64: encoded('{}') });
      expect(malformed.status).toBe(1);
      expect(malformed.stderr).toContain('::error::');
      expect(existsSync(join(dir, 'android', 'app', 'google-services.json'))).toBe(false);

      const installed = run({ GOOGLE_SERVICES_JSON_BASE64: encoded(config()) });
      expect(installed.status).toBe(0);
      const written = readFileSync(join(dir, 'android', 'app', 'google-services.json'), 'utf8');
      expect(JSON.parse(written).project_info.project_id).toBe('example-project');
      // The value itself is never printed.
      expect(installed.stdout).not.toContain('example-api-key');

      // Verify before Gradle has run: installed but nothing generated is a failure.
      const verify = spawnSync(process.execPath, [SCRIPT, '--verify'], { cwd: dir, encoding: 'utf8' });
      expect(verify.status).toBe(1);
      expect(verify.stderr).toContain('did not apply');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the installed file is git-ignored', () => {
    expect(readFileSync(join(ROOT, '.gitignore'), 'utf8')).toContain('android/app/google-services.json');
  });
});
