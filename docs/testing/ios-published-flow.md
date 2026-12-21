## iOS simulator: golden flow G5 (a published report)

The CI job `ios-simulator-published (iphone)` runs the same behaviour as the Android flow G5 on the iOS simulator: a published report opens read-only with a banner that names the version; "Edit and republish" opens it; a publish with nothing said is answered "Nothing to publish"; a second publish with a summary and the notice box ticked makes version 4, and the engine records `notifyClient: true`. It is a separate job and one of the required checks: branch protection requires `ios-simulator-published (iphone)`, so a failure blocks merging and is investigated from its logs rather than treated as flaky. On a documentation-only pull request the job is skipped and the skipped check counts as passing.

### Why HTTPS

The iOS build has no App Transport Security exception (`ios/App/App/Info.plist` has no `NSAppTransportSecurity` key), and it will not get one for a test. The fake engine the Android dev build talks to is plain http, so on iOS the fake engine runs over HTTPS (`e2e/fake-engine/serve.mjs --tls-cert <pem> --tls-key <pem>`, the same option the packaged Windows tests use) with a throwaway certificate for `localhost` and `127.0.0.1`. The certificate is added to the simulator's trusted roots (`xcrun simctl keychain <udid> add-root-cert <pem>`) after the simulator has booted and before the app is installed.

The ordinary release-style bundle is used. The "Allow plain http (development only)" switch exists only in a development bundle (`import.meta.env.DEV`) and is not needed for an `https://` address, so the iOS sign-in flow never touches it.

### Pieces

- `scripts/ios-simulator-published.sh <App.app> <engine origin> <control url> <certificate pem> [out]`: boots the iPhone simulator, trusts the certificate, installs and launches the app, runs part A, asks the engine (`scripts/lib/report-state.mjs`), runs part B, asks the engine again, saves screenshots and the app log, and fails on a crash report of the app. If Maestro reports an XCUITest transport loss, it retries that flow once only after the engine confirms no publish occurred; the app is relaunched before retrying. It refuses an `http://` engine address. `SIM_UDID` pins a simulator.
- `maestro/ios/sign-in.yaml`, `g5-a-published-report.yaml`, `g5-b-republish-with-notice.yaml`: the iOS flows. They differ from `maestro/golden/` in three ways: the address field is selected by tapping its last character at a screen percentage, then erasing the default URL; the "checked" assertions on the notice box are left to the engine check (whether a web checkbox reports "checked" to Maestro on iOS is not verified); and sign-in optionally taps "Open" in case iOS asks before returning to the app. The compatibility check retries once only if the sign-in screen does not appear; a failed check leaves the Connect button available and stores no server address.
- `scripts/lib/ios-published.test.ts`: tests the runner with a stand-in `xcrun`, `maestro` and control server (order of calls, refusal of http, what happens when the engine disagrees with the screen).

### What the job does, in order

Build exactly as `ios-simulator` does (Swift package cache included, but without Capacitor logging: only the `ios-simulator` job may turn that on), install GNU timeout, install Maestro 2.12.0 from its release page with the SHA-256 checked before unpacking (same pin as the Android workflow: move `MAESTRO_VERSION` and `MAESTRO_SHA256` together; macOS has `shasum -a 256`, not `sha256sum`), set up Java 21 for Maestro, generate the certificate, start the engine with `--scenario published` on a free port and check from the host that the certificate verifies (and that the same request without it fails), run the script, upload `ios-simulator-published-evidence`.

### Current CI status and remaining limits

The `ios-simulator-published (iphone)` job runs on the `xcode-27` runner and has passed on current `main` after the Capacitor 9
migration. That verifies the simulator flow, including the trusted local certificate, Maestro driver, sign-in redirect, publish
behaviour and engine-side notice check. It does not verify a physical iPhone, a signed release build, or the release workflow's
TestFlight upload.
- (Observed in CI: `simctl keychain add-root-cert` refuses a shut-down simulator on this Xcode (`Unable to lookup in current state: Shutdown`), so the script boots first and adds the root then. A tap on the blank area of the pre-filled address did not replace it; the flow now taps the last character and erases the default URL. The 2026-11-06 G5 attempts reached the app with the correct server address, but the first compatibility request intermittently timed out on the simulator; sign-in retries that safe, read-only connection check once. A prior run also showed Maestro timing out on the "Work list" heading after sign-in had succeeded, so the flow waits for its primary "Download today's work" action instead. Repeated published-flow runs then lost the XCUITest `deviceInfo` transport; a single retry is limited to that specific driver failure and is guarded by an engine-state check so a partially completed publish is never duplicated.)
- That `hideKeyboard` dismisses the keyboard over the summary field, and that the accessible names the Android flows use ("Open 77 Test Photo Lane", "A Roof cover") are what Maestro sees on iOS.
- A simulator that was used before keeps secure-store items across an uninstall (keychain); on a reused machine, erase the simulator first. A fresh CI runner needs nothing.

<!-- docs-only required-check verification; temporary -->
