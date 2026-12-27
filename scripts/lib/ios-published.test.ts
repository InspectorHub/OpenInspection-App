import { type ChildProcess, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

/**
 * scripts/ios-simulator-published.sh drives golden flow G5 on the iOS simulator. It is run here with a stand-in xcrun and maestro and a
 * small stand-in for the fake engine's control server, so what is checked is the ORDER of the calls and what the script does when the
 * engine disagrees with the screen. What this cannot show: that a real simulator trusts the certificate, that Maestro finds the texts on
 * iOS, or that the app signs in over https. The first CI run of the ios-simulator-published job shows that.
 */
vi.setConfig({ testTimeout: 120_000 });
const SCRIPT = join(__dirname, '..', 'ios-simulator-published.sh').replace(/\\/g, '/');
const SIGN_IN_FLOW = join(__dirname, '..', '..', 'maestro', 'ios', 'sign-in.yaml');
const REPUBLISH_FLOW = join(__dirname, '..', '..', 'maestro', 'ios', 'g5-b-republish-with-notice.yaml');
const PUBLISHED_FLOW = join(__dirname, '..', '..', 'maestro', 'ios', 'g5-a-published-report.yaml');
const bashAvailable = (() => { try { return spawn('bash', ['-c', 'true']).pid !== undefined; } catch { return false; } })();
const dirs: string[] = [];
const servers: Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// A stand-in xcrun: it records every call and answers what the script's waits need (SpringBoard and the app listed with a pid).
const XCRUN = `#!/usr/bin/env bash
echo "xcrun $*" >> "$STATE/calls.log"
[ "\${1:-}" = simctl ] || exit 0
case "\${2:-}" in
  bootstatus) echo "Device already booted, nothing to do." ;;
  spawn)
    case "$*" in
      *"launchctl list"*) printf '123\\t0\\tcom.apple.SpringBoard\\n4242\\t0\\tUIKitApplication:io.inspectorhub.app[abcd]\\n' ;;
    esac ;;
  io) touch "\${5:-/dev/null}" ;;
esac
exit 0
`;
// A stand-in script(1), which the app is launched under (a bare `simctl launch` needs a terminal that CI does not have): it records what it was
// asked to run, which is all the stand-in xcrun needs, since the app's process is reported by its `launchctl list` answer.
const SCRIPT_STANDIN = `#!/usr/bin/env bash
echo "script $*" >> "$STATE/calls.log"
exit 0
`;
// A stand-in maestro: it records its arguments and fails when asked to (MAESTRO_FAIL_ON: a part of the command line, such as a flow file name).
const MAESTRO = `#!/usr/bin/env bash
echo "maestro $*" >> "$STATE/calls.log"
args="$*"
case "$args" in
  # The screen dump the script asks for when it gives up: answered (or not) without counting as a flow run.
  *" hierarchy"*)
    [ "\${MAESTRO_HIERARCHY_FAIL:-}" != "1" ] || { echo "the driver did not answer" >&2; exit 1; }
    printf '%s\\n' '{"hierarchy":"stand-in"}'
    exit 0
    ;;
esac
output=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--output" ]; then shift; output="$1"; fi
  shift || true
done
if [[ "$args" == *"\${MAESTRO_TRANSPORT_FAIL_ON:-@@never@@}"* ]] && [ ! -e "$STATE/transport-failed" ]; then
  touch "$STATE/transport-failed"
  [ "\${MAESTRO_TRANSPORT_STATE_DRIFT:-}" != "1" ] || touch "$STATE/transport-state-drift"
  printf '%s\\n' '<testsuites><testsuite><testcase classname="flow"><failure>maestro.DeviceUnreachableException: Transport unreachable while processing deviceInfo</failure></testcase></testsuite></testsuites>' > "$output"
  exit 1
fi
if [[ "$args" == *"\${MAESTRO_STARTUP_FAIL_ON:-@@never@@}"* ]] && [ ! -e "$STATE/startup-failed" ]; then
  touch "$STATE/startup-failed"
  # No classname attribute: Maestro never started a step, so the JUnit has no testcase elements.
  printf '%s\\n' '<testsuites><testsuite><failure>Assertion is false: &quot;https://localhost:12345&quot; is visible</failure></testsuite></testsuites>' > "$output"
  exit 1
fi
case "$args" in
  *"\${MAESTRO_FAIL_ON:-@@never@@}"*)
    echo "flow failed on screen"
    printf '%s\\n' '<testsuites><testsuite><testcase classname="flow"><failure>flow failed on screen</failure></testcase></testsuite></testsuites>' > "$output"
    exit 1
    ;;
esac
echo x >> "$STATE/maestro-runs"
exit 0
`;

interface Result { out: string; calls: string[]; status: number | null; outDir: string }

/** The control server's answer depends on how many times maestro ran: before any run, after part A, after part B. */
async function controlServer(state: string, answers: unknown[]): Promise<string> {
  const server = createServer((request, response) => {
    if (request.url !== '/__test__/state') { response.writeHead(404).end(); return; }
    if (existsSync(join(state, 'transport-state-drift'))) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        report: { state: 'locked', version: 4 }, publishes: [UNCHANGED], errors: [],
      }));
      return;
    }
    const runsFile = join(state, 'maestro-runs');
    const runs = existsSync(runsFile) ? readFileSync(runsFile, 'utf8').split('\n').filter(Boolean).length : 0;
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answers[Math.min(runs, answers.length - 1)]));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return `http://127.0.0.1:${String(typeof address === 'object' && address !== null ? address.port : 0)}`;
}

const report = (state: string, version: number, publishes: unknown[]) => ({ report: { state, version }, publishes, errors: [] });
const UNCHANGED = { notifyClient: null, summary: null, outcome: 'unchanged' };
const NEW_VERSION = { notifyClient: true, summary: 'Corrected the roof rating', outcome: 'new_version' };
const START = report('locked', 3, []);
const AFTER_A = report('locked', 3, [UNCHANGED]);
const AFTER_B = report('locked', 4, [UNCHANGED, NEW_VERSION]);
const HAPPY = [START, AFTER_A, AFTER_B];

async function run(answers: unknown[], options: { env?: Record<string, string>; origin?: string; noCert?: boolean } = {}): Promise<Result> {
  const state = mkdtempSync(join(tmpdir(), 'ios-published-test-'));
  dirs.push(state);
  const posix = (p: string): string => p.replace(/\\/g, '/');
  const bin = join(state, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'xcrun'), XCRUN, { mode: 0o755 });
  writeFileSync(join(bin, 'maestro'), MAESTRO, { mode: 0o755 });
  writeFileSync(join(bin, 'script'), SCRIPT_STANDIN, { mode: 0o755 });
  chmodSync(join(bin, 'script'), 0o755);
  chmodSync(join(bin, 'xcrun'), 0o755);
  chmodSync(join(bin, 'maestro'), 0o755);
  mkdirSync(join(state, 'App.app'));
  mkdirSync(join(state, 'crash'));
  writeFileSync(join(state, 'cert.pem'), 'not a real certificate');
  const control = await controlServer(state, answers);
  const certArg = posix(options.noCert ? join(state, 'missing.pem') : join(state, 'cert.pem'));
  const child: ChildProcess = spawn('bash', [SCRIPT, posix(join(state, 'App.app')), options.origin ?? 'https://localhost:9443', control, certArg, posix(join(state, 'out'))], {
    env: {
      ...process.env, PATH: `${posix(bin)}:${process.env.PATH ?? ''}`, STATE: posix(state), SIM_UDID: 'UDID-1', SMOKE_CRASH_DIR: posix(join(state, 'crash')),
      SMOKE_SETTLE_SECONDS: '0', SMOKE_ANSWER_QUICK: '5', SMOKE_BOOT_LIMIT: '30', SMOKE_POLL_SECONDS: '0', ...options.env,
    },
  });
  let out = '';
  child.stdout?.on('data', (d: Buffer) => { out += d.toString(); });
  child.stderr?.on('data', (d: Buffer) => { out += d.toString(); });
  const status = await new Promise<number | null>((resolve) => child.on('close', resolve));
  const callsFile = join(state, 'calls.log');
  const calls = existsSync(callsFile) ? readFileSync(callsFile, 'utf8').split('\n').filter(Boolean) : [];
  return { out, calls, status, outDir: join(state, 'out') };
}
const hierarchyCalls = (calls: string[]): string[] => calls.filter((c) => c.startsWith('maestro ') && c.includes(' hierarchy'));
/** The screen dump taken after a failure only: the driver warm-up is a hierarchy call too, but it never asks to reinstall the driver. */
const failureDumpCalls = (calls: string[]): string[] => hierarchyCalls(calls).filter((c) => c.includes('--no-reinstall-driver'));
/** The flow runs only: the screen dump taken after a failure is a maestro call too, and is counted on its own. */
const maestroCalls = (calls: string[]): string[] => calls.filter((c) => c.startsWith('maestro ') && !c.includes(' hierarchy'));
const indexOf = (calls: string[], needle: string): number => calls.findIndex((c) => c.includes(needle));

describe.skipIf(!bashAvailable)('ios-simulator-published.sh', () => {
  it('waits for the signed-in work-list action rather than its heading before continuing', () => {
    const flow = readFileSync(SIGN_IN_FLOW, 'utf8');
    const fieldReady = flow.indexOf('visible: "https://app.inspectorhub.io"');
    const fieldTap = flow.indexOf('point: "57%,24%"');
    const erase = flow.indexOf('- eraseText: 80', fieldTap);
    const fieldInput = flow.indexOf('- inputText: "${SERVER_URL}"');
    expect(fieldReady).toBeGreaterThan(0);
    expect(fieldTap).toBeGreaterThan(fieldReady);
    expect(erase).toBeGreaterThan(fieldTap);
    expect(fieldInput).toBeGreaterThan(erase);
    expect(flow).toContain('visible: "Download today\'s work"');
    expect(flow).not.toContain('visible: "Work list"');
    expect(flow).toContain('- assertVisible: "Online"');
    expect(flow).not.toContain('point: "95%,23%"');
  });

  it('retries the iOS compatibility connection once only when sign-in does not appear', () => {
    const flow = readFileSync(SIGN_IN_FLOW, 'utf8');
    const connectPrompt = flow.indexOf('assertVisible: "Connect to this server?"');
    const retry = flow.indexOf('maxRetries: 1', connectPrompt);
    const connect = flow.indexOf('- tapOn: "Connect"', retry);
    const signInWait = flow.indexOf('visible: "Sign in"', connect);
    const signInTap = flow.indexOf('text: "Sign in"', signInWait);
    expect(connectPrompt).toBeGreaterThan(0);
    expect(retry).toBeGreaterThan(connectPrompt);
    expect(connect).toBeGreaterThan(retry);
    expect(signInWait).toBeGreaterThan(connect);
    expect(signInTap).toBeGreaterThan(signInWait);
    expect(flow.slice(retry, signInTap)).toContain('timeout: 20000');
  });

  it('ticks the notice box before typing the summary, then submits after a single swipe', () => {
    const flow = readFileSync(REPUBLISH_FLOW, 'utf8');
    const checkbox = flow.indexOf('- tapOn: "Send the report-updated notices"');
    const summary = flow.indexOf('inputText: "${SUMMARY}"', checkbox);
    const scroll = flow.indexOf('- swipe:', summary);
    const publishReady = flow.indexOf('visible: "Publish report"', scroll);
    const publish = flow.indexOf('text: "Publish report"', publishReady);
    expect(checkbox).toBeGreaterThan(0);
    expect(summary).toBeGreaterThan(checkbox);
    expect(scroll).toBeGreaterThan(summary);
    expect(publishReady).toBeGreaterThan(scroll);
    expect(publish).toBeGreaterThan(publishReady);
    expect((flow.slice(summary, publish).match(/- swipe:/g) ?? []).length).toBe(1);
    // Exactly one checkbox tap from the first tap through submission: a second
    // one would toggle the notices back off while the test above still passed.
    expect((flow.slice(checkbox, publish).match(/- tapOn: "Send the report-updated notices"/g) ?? []).length).toBe(1);
    expect(flow.slice(publish, publish + 80)).toContain('index: 1');
  });

  it('scrolls the iOS publish modal so the footer is in the accessibility tree before tapping it', () => {
    const flow = readFileSync(PUBLISHED_FLOW, 'utf8');
    const checkbox = flow.indexOf('- assertVisible: "Send the report-updated notices"');
    const scroll = flow.indexOf('- swipe:', checkbox);
    const publishReady = flow.indexOf('visible: "Publish report"', scroll);
    const publish = flow.indexOf('text: "Publish report"', publishReady);
    expect(checkbox).toBeGreaterThan(0);
    expect(scroll).toBeGreaterThan(checkbox);
    expect(publishReady).toBeGreaterThan(scroll);
    expect(publish).toBeGreaterThan(publishReady);
    expect(flow.slice(publish, publish + 80)).toContain('index: 1');
  });

  it('scrolls back to the published banner after closing the final receipt', () => {
    const flow = readFileSync(REPUBLISH_FLOW, 'utf8');
    const finalClose = flow.lastIndexOf('- tapOn: "Close"');
    const bannerScroll = flow.indexOf('- scrollUntilVisible:', finalClose);
    const finalBanner = flow.indexOf('visible: "Published as version 4.', finalClose);
    expect(finalClose).toBeGreaterThan(0);
    expect(bannerScroll).toBeGreaterThan(finalClose);
    expect(flow.slice(bannerScroll, finalBanner)).toContain('direction: UP');
    expect(finalBanner).toBeGreaterThan(bannerScroll);
  });

  it('a full run: trusts the certificate before the app is installed, runs part A then part B on the pinned device, and checks the engine after each', async () => {
    const r = await run(HAPPY);
    expect(r.out).toContain('ios-simulator-published: G5 passed');
    expect(r.status).toBe(0);
    expect(indexOf(r.calls, 'simctl keychain UDID-1 add-root-cert')).toBeGreaterThanOrEqual(0);
    expect(indexOf(r.calls, 'simctl keychain')).toBeLessThan(indexOf(r.calls, 'simctl install'));
    // The app is launched under script(1) (the smoke job's way): after the install, with the pinned device.
    expect(indexOf(r.calls, 'simctl install')).toBeLessThan(indexOf(r.calls, 'script -q -F'));
    expect(r.calls.some((c) => c.startsWith('script ') && c.includes('simctl launch --console-pty UDID-1 io.inspectorhub.app'))).toBe(true);
    const [a, b, ...more] = maestroCalls(r.calls);
    expect(more).toEqual([]);
    expect(a).toContain('--platform ios --device UDID-1 test -e SERVER_URL=https://localhost:9443');
    expect(a).toContain('g5-a-published-report.yaml');
    expect(b).toContain('--device UDID-1');
    expect(b).toContain('g5-b-republish-with-notice.yaml');
    expect(b).not.toContain('SERVER_URL');
    expect(r.out).toContain('the engine holds version 4, locked');
  });

  it('retries once after XCUITest transport loss only when the engine still has the expected state', async () => {
    const r = await run(HAPPY, { env: { MAESTRO_TRANSPORT_FAIL_ON: 'g5-a' } });
    expect(r.status).toBe(0);
    expect(r.out).toContain('verifying the engine is unchanged before one retry');
    expect(r.out).toContain('ios-simulator-published: G5 passed');
    const calls = maestroCalls(r.calls);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain('g5-a-published-report.yaml');
    expect(calls[1]).toContain('g5-a-published-report.yaml');
    expect(calls[2]).toContain('g5-b-republish-with-notice.yaml');
    expect(calls[0]).toContain('SERVER_URL=https://localhost:9443');
    expect(calls[1]).toContain('SERVER_URL=https://localhost:9443');
    expect(calls[2]).toContain('SUMMARY=Corrected the roof rating');
    const retryLaunch = r.calls.findIndex((call) => call.includes('g5-a-retry.typescript'));
    expect(retryLaunch).toBeGreaterThan(r.calls.findIndex((call) => call.includes('simctl terminate UDID-1 io.inspectorhub.app')));
    const retryFlow = r.calls.findIndex((call, index) => index > retryLaunch && call.startsWith('maestro ') && call.includes('g5-a-published-report.yaml'));
    expect(retryFlow).toBeGreaterThan(retryLaunch);
  });

  it('retries once after startup failure reported without a classname', async () => {
    const r = await run(HAPPY, { env: { MAESTRO_STARTUP_FAIL_ON: 'g5-a' } });
    expect(r.status).toBe(0);
    expect(r.out).toContain('failed before any step passed');
    expect(r.out).toContain('ios-simulator-published: G5 passed');
    const calls = maestroCalls(r.calls);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain('g5-a-published-report.yaml');
    expect(calls[1]).toContain('g5-a-published-report.yaml');
    expect(calls[2]).toContain('g5-b-republish-with-notice.yaml');
  });

  it('names the startup failure when the retry also fails', async () => {
    const r = await run(HAPPY, { env: { MAESTRO_STARTUP_FAIL_ON: 'g5-a', MAESTRO_FAIL_ON: 'g5-a' } });
    expect(r.status).not.toBe(0);
    expect(maestroCalls(r.calls)).toHaveLength(2);
    expect(r.out).toContain('the retry failed too');
    expect(r.out).toContain('failed before any step passed');
    expect(r.out).not.toContain('had lost its XCUITest transport');
  });

  it('does not retry after XCUITest transport loss if the engine state changed', async () => {
    const r = await run(HAPPY, { env: { MAESTRO_TRANSPORT_FAIL_ON: 'g5-a', MAESTRO_TRANSPORT_STATE_DRIFT: '1' } });
    expect(r.status).not.toBe(0);
    expect(maestroCalls(r.calls)).toHaveLength(1);
    expect(r.calls.some((call) => call.includes('g5-a-retry.typescript'))).toBe(false);
    expect(r.out).toContain('expected');
  });

  it('does not retry g5-b after XCUITest transport loss: it continues from part A\'s screen, which a restarted app cannot resume', async () => {
    const r = await run(HAPPY, { env: { MAESTRO_TRANSPORT_FAIL_ON: 'g5-b' } });
    expect(r.status).not.toBe(0);
    const calls = maestroCalls(r.calls);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('g5-a-published-report.yaml');
    expect(calls[1]).toContain('g5-b-republish-with-notice.yaml');
    expect(r.calls.some((call) => call.includes('g5-b-retry.typescript'))).toBe(false);
    expect(r.out).toContain('this flow is not retryable');
  });

  it('names the first failure when the retry fails too, so the log does not end on the second symptom', async () => {
    // The first call to g5-a loses its transport; the retry (the second call) then fails on screen.
    const r = await run(HAPPY, { env: { MAESTRO_TRANSPORT_FAIL_ON: 'g5-a', MAESTRO_FAIL_ON: 'g5-a' } });
    expect(r.status).not.toBe(0);
    expect(maestroCalls(r.calls)).toHaveLength(2);
    expect(r.out).toContain('the retry failed too');
    expect(r.out).toContain('had lost its XCUITest transport');
  });

  it('when a flow fails it keeps the screen as Maestro sees it, asked once, after the failure and without reinstalling the driver', async () => {
    const r = await run(HAPPY, { env: { MAESTRO_FAIL_ON: 'g5-a' } });
    expect(r.status).not.toBe(0);
    const asked = failureDumpCalls(r.calls);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('--platform ios');
    expect(asked[0]).toContain('--device UDID-1');
    expect(asked[0]).toContain('--no-reinstall-driver');
    expect(r.calls.findIndex((c) => c.includes('--no-reinstall-driver'))).toBeGreaterThan(r.calls.findIndex((c) => c.includes('g5-a-published-report.yaml')));
    expect(readFileSync(join(r.outDir, 'hierarchy-at-failure.json'), 'utf8')).toContain('"hierarchy":"stand-in"');
  });

  it('a driver that cannot answer for the screen leaves the failure exactly as it was', async () => {
    const plain = await run(HAPPY, { env: { MAESTRO_FAIL_ON: 'g5-a' } });
    const r = await run(HAPPY, { env: { MAESTRO_FAIL_ON: 'g5-a', MAESTRO_HIERARCHY_FAIL: '1' } });
    expect(failureDumpCalls(r.calls)).toHaveLength(1); // control: it was asked, and could not answer
    expect(r.status).toBe(plain.status);
    expect(r.status).not.toBe(0);
    expect(readFileSync(join(r.outDir, 'hierarchy-at-failure.json'), 'utf8')).toBe('');
    expect(readFileSync(join(r.outDir, 'hierarchy-at-failure.err'), 'utf8')).toContain('the driver did not answer');
  });

  it('a run that passes asks for no screen dump', async () => {
    const r = await run(HAPPY);
    expect(r.status).toBe(0);
    expect(failureDumpCalls(r.calls)).toHaveLength(0);
    // The driver warm-up is a hierarchy call too, but it runs before the flows, not as a dump.
    const warmup = hierarchyCalls(r.calls).filter((c) => !c.includes('--no-reinstall-driver'));
    expect(warmup).toHaveLength(1);
    expect(r.calls.findIndex((c) => c.includes(' hierarchy'))).toBeLessThan(r.calls.findIndex((c) => c.includes('g5-a-published-report.yaml')));
    expect(existsSync(join(r.outDir, 'hierarchy-at-failure.json'))).toBe(false);
  });

  it('g5-a starts from a fresh app or a signed-in one, and signs in only on the first (a retry restarts a signed-in app)', () => {
    // A Windows checkout gives the file CRLF line ends; the patterns below span lines, so compare with LF only.
    const flow = readFileSync(PUBLISHED_FLOW, 'utf8').replace(/\r\n/g, '\n');
    // The old form ran the sign-in flow unconditionally, which asserts the server screen a restarted app no longer shows.
    expect(flow).not.toMatch(/^- runFlow:\n {4}file: sign-in\.yaml/m);
    const waitEither = flow.search(/extendedWaitUntil:\n\s+visible: "Choose your server\|Download today's work"/);
    const guardedSignIn = flow.search(/when:\n\s+visible: "Choose your server"\n\s+file: sign-in\.yaml/);
    const scrollBack = flow.search(/scrollUntilVisible:\n\s+element: "Back to work list"\n\s+direction: UP\n\s+timeout: \d+\n\s+optional: true/);
    const guardedBack = flow.search(/when:\n\s+visible: "Back to work list"\n\s+commands:\n\s+- tapOn: "Back to work list"/);
    const download = flow.indexOf('- tapOn: "Download today\'s work"');
    expect(waitEither).toBeGreaterThan(0);
    expect(guardedSignIn).toBeGreaterThan(waitEither);
    expect(scrollBack).toBeGreaterThan(guardedSignIn);
    expect(guardedBack).toBeGreaterThan(scrollBack);
    expect(download).toBeGreaterThan(guardedBack);
  });

  it('refuses a plain-http engine address before touching the simulator (the app has no ATS exception)', async () => {
    const r = await run(HAPPY, { origin: 'http://localhost:8791' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('must be https');
    expect(r.calls).toEqual([]);
  });

  it('refuses a missing certificate before touching the simulator', async () => {
    const r = await run(HAPPY, { noCert: true });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('no certificate');
    expect(r.calls).toEqual([]);
  });

  it('an engine that is not at the start state stops the run before any flow (a repeated run would otherwise prove nothing)', async () => {
    const r = await run([report('locked', 4, [UNCHANGED])]);
    expect(r.status).not.toBe(0);
    expect(maestroCalls(r.calls)).toEqual([]);
  });

  it('part A passes on screen but the engine saw no publish: the run fails and part B never starts', async () => {
    const r = await run([START]);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('expected');
    expect(maestroCalls(r.calls)).toHaveLength(1);
  });

  it('part A fails on screen: the engine is not asked, part B never starts, and the evidence is saved', async () => {
    const r = await run(HAPPY, { env: { MAESTRO_FAIL_ON: 'g5-a' } });
    expect(r.status).not.toBe(0);
    expect(maestroCalls(r.calls)).toHaveLength(1);
    expect(r.out).toContain('ios-simulator-published failed');
    expect(r.calls.some((c) => c.includes('simctl io UDID-1 screenshot') && c.includes('screen-at-failure.png'))).toBe(true);
  });

  it('part B passes on screen but the engine still holds version 3: the run fails', async () => {
    const r = await run([START, AFTER_A, report('locked', 3, [UNCHANGED])]);
    expect(r.status).not.toBe(0);
    expect(maestroCalls(r.calls)).toHaveLength(2);
    expect(r.out).not.toContain('G5 passed');
  });
});
