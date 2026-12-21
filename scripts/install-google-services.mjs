// Installs the publisher's Firebase configuration for Android push, or
// verifies that Gradle applied it. Called only by release-android.yml:
//
//   node scripts/install-google-services.mjs           decode $GOOGLE_SERVICES_JSON_BASE64 into android/app/google-services.json
//   node scripts/install-google-services.mjs --verify  after Gradle: the google-services plugin generated its resources
//
// The file is git-ignored and never committed. It reaches the build job as
// the GOOGLE_SERVICES_JSON_BASE64 secret of the android-push environment
// (docs/guides/release.md). A fork, or a repository that has not configured
// it, gets an empty value: that is a loud warning and a build without push,
// not a failure — a fork must still build. A value that is present but
// malformed, or for another package, fails: shipping a release that claims
// push and cannot register is worse than not shipping.
//
// google-services.json is client configuration: its contents ship inside
// the APK's resources, readable by anyone who downloads it. It is kept in a
// secret so the publisher's Firebase project is not committed to a public
// repository, not because the values are credentials. Nothing here prints
// a value from it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PACKAGE_NAME = 'io.inspectorhub.app';
export const TARGET = join('android', 'app', 'google-services.json');
export const GENERATED = join(
  'android',
  'app',
  'build',
  'generated',
  'res',
  'google-services',
  'release',
  'values',
  'values.xml',
);

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Decodes and checks the secret's shape.
 * @param {string | undefined} value
 * @returns {{ kind: 'absent' } | { kind: 'ok', text: string } | { kind: 'invalid', problem: string }}
 */
export function checkGoogleServices(value) {
  if (value === undefined || value.trim() === '') return { kind: 'absent' };
  const compact = value.replace(/\s+/g, '');
  if (!BASE64.test(compact) || compact.length % 4 !== 0) {
    return { kind: 'invalid', problem: 'GOOGLE_SERVICES_JSON_BASE64 is not base64' };
  }
  const text = Buffer.from(compact, 'base64').toString('utf8');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'invalid', problem: 'GOOGLE_SERVICES_JSON_BASE64 does not decode to JSON' };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { kind: 'invalid', problem: 'the decoded google-services.json is not a JSON object' };
  }
  const projectId = parsed.project_info?.project_id;
  if (typeof projectId !== 'string' || projectId === '') {
    return { kind: 'invalid', problem: 'the decoded google-services.json has no project_info.project_id' };
  }
  const clients = Array.isArray(parsed.client) ? parsed.client : [];
  const ours = clients.find(
    (client) => client?.client_info?.android_client_info?.package_name === PACKAGE_NAME,
  );
  if (ours === undefined) {
    return {
      kind: 'invalid',
      problem: `the decoded google-services.json has no client for package ${PACKAGE_NAME} (wrong Firebase app?)`,
    };
  }
  const appId = ours.client_info?.mobilesdk_app_id;
  if (typeof appId !== 'string' || appId === '') {
    return { kind: 'invalid', problem: 'the decoded google-services.json client has no mobilesdk_app_id' };
  }
  const apiKey = Array.isArray(ours.api_key) ? ours.api_key[0]?.current_key : undefined;
  if (typeof apiKey !== 'string' || apiKey === '') {
    return { kind: 'invalid', problem: 'the decoded google-services.json client has no api_key current_key' };
  }
  return { kind: 'ok', text };
}

/**
 * After Gradle: when the configuration was installed, the google-services
 * plugin must have generated its resources (google_app_id and friends).
 * Their absence means the plugin did not apply and the APK cannot register
 * for push, whatever the build log claimed.
 * @param {{ targetExists: boolean, generatedText: string | null }} facts
 * @returns {{ ok: boolean, problem?: string, skipped?: boolean }}
 */
export function checkGenerated({ targetExists, generatedText }) {
  if (!targetExists) return { ok: true, skipped: true };
  if (generatedText === null) {
    return {
      ok: false,
      problem:
        'google-services.json was installed but Gradle generated no google-services resources: the google-services plugin did not apply, so this APK cannot register for push',
    };
  }
  for (const name of ['google_app_id', 'gcm_defaultSenderId', 'google_api_key']) {
    if (!generatedText.includes(`name="${name}"`)) {
      return { ok: false, problem: `the generated google-services resources have no ${name}: the plugin did not apply cleanly` };
    }
  }
  return { ok: true };
}

function main(argv) {
  if (argv.includes('--verify')) {
    const targetExists = existsSync(TARGET);
    const generatedText = existsSync(GENERATED) ? readFileSync(GENERATED, 'utf8') : null;
    const result = checkGenerated({ targetExists, generatedText });
    if (!result.ok) {
      console.error(`::error::${result.problem}`);
      process.exit(1);
    }
    if (result.skipped) {
      console.log('::warning::No google-services.json was installed, so there are no generated google-services resources to verify. This APK cannot register for push notifications.');
    } else {
      console.log('ok: the google-services plugin applied and generated its resources; this APK can register for push notifications.');
    }
    return;
  }
  const result = checkGoogleServices(process.env.GOOGLE_SERVICES_JSON_BASE64);
  if (result.kind === 'absent') {
    console.log(
      '::warning::GOOGLE_SERVICES_JSON_BASE64 is not set (the android-push environment secret), so android/app/google-services.json was not installed. This APK will build without push notifications: devices cannot register for FCM. See docs/guides/release.md, "Push notifications".',
    );
    return;
  }
  if (result.kind === 'invalid') {
    console.error(`::error::${result.problem}. Fix the GOOGLE_SERVICES_JSON_BASE64 secret in the android-push environment (docs/guides/release.md) or remove it to build without push.`);
    process.exit(1);
  }
  mkdirSync(dirname(TARGET), { recursive: true });
  writeFileSync(TARGET, result.text.endsWith('\n') ? result.text : `${result.text}\n`, { mode: 0o600 });
  console.log(`ok: installed android/app/google-services.json for ${PACKAGE_NAME} from GOOGLE_SERVICES_JSON_BASE64; the google-services plugin will apply.`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
