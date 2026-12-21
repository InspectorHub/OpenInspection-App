# Releasing the native app

This page is the release checklist for the Android, iOS and Windows apps. Releases are cut from git tags; three workflows do the
building:

| Workflow | Runs on | Produces |
|---|---|---|
| `.github/workflows/release-android.yml` | a pushed tag `vX.Y.Z`, or a manual run | on a tag: a signed APK, `SHA256SUMS` and a **draft** GitHub Release; from a branch: an unsigned APK as a pipeline check |
| `.github/workflows/release-ios.yml` | a pushed tag `vX.Y.Z`, or a manual run on a tag | a signed build uploaded to TestFlight |
| `.github/workflows/release-windows.yml` | a pushed tag `vX.Y.Z`, or a manual run | on a tag: a Windows installer and a **draft** GitHub Release; a manual run: an unsigned unpacked app artifact |

> **iOS is available through invite-only TestFlight, but this repository's iOS workflow upload is still unverified.** The existence of
> TestFlight distribution does not prove that `.github/workflows/release-ios.yml` can sign and upload a build: no successful workflow
> upload is recorded here. Treat the first workflow upload as a trial, and expect to adjust it. The prerequisites are listed under
> "iOS: what the workflow cannot do for you" below.

> **Do not cut a release before the editor package that understands the `kept` upload answer is adopted** (`@inspectorhub/field-ui`
> 0.3.0 or later in `package.json`). An older editor treats that answer as a failure, so a photo the server has already kept would be
> reported as lost. Check the dependency before tagging.

Check the `@inspectorhub/field-ui` version in `package.json` against that prerequisite when tagging.

## First tag run

The first tag run (`v0.1.0`, 2026-10-29) is a historical checkpoint, not the current release state; its record was distilled and deleted (see `docs/archive/README.md`; the original remains in git history). For the current published release and its download assets, see the root `README.md`.

## The version

`package.json` is the single source of the version. Nothing else carries a number you have to edit.

- The web bundle, the `X-Client-Version` header and the Settings screen read it through `vite.config.ts`.
- Android: `versionName` is the whole string; `versionCode` is `major * 1000000 + minor * 1000 + patch` (a pre-release suffix is
  ignored). Minor and patch must stay below 1000, and major up to 2100. The build refuses anything else.
- iOS: `MARKETING_VERSION` in the Xcode project must equal the version without a pre-release suffix. `npm run ios -- sync-version`
  writes it, `npm run ios -- sync-version --check` fails when it differs, and a test (`src/ios-version.test.ts`) fails the
  build when the committed project drifts. The iOS workflow runs the script itself and sets the build number
  (`CURRENT_PROJECT_VERSION`) to the run number times 100 plus the run attempt, so it never repeats across runs or re-runs. Run the script and commit the result whenever you bump the version.

For the current published version, see the root `README.md`. Use semantic versioning: a breaking change in what the app needs from the server, or
in the data it keeps on the device, is a major version.

### The version and the server's policy

The app sends its version as `X-Client-Version`. The engine can refuse versions below a minimum:

- `NATIVE_MIN_VERSION_ANDROID` / `NATIVE_MIN_VERSION_IOS` / `NATIVE_MIN_VERSION_WINDOWS`: a version below this answers **426 Upgrade Required** for editor writes; the
  app turns editing off, keeps uploading what it already holds, and shows an update-required screen. `NATIVE_DOWNLOAD_URL_ANDROID`
  (an https address) gives that screen its button.
- `NATIVE_RECOMMENDED_VERSION_ANDROID` / `NATIVE_RECOMMENDED_VERSION_IOS` / `NATIVE_RECOMMENDED_VERSION_WINDOWS`: a dismissible banner, shown once per app version.
- `NATIVE_DOWNLOAD_URL_WINDOWS`: an HTTPS download URL used by the Windows update-required screen; point it at the GitHub Releases page.

Before you publish a release:

1. Do not raise a `NATIVE_MIN_VERSION_*` above a version users can still get. Raise it only after the new release is published and
   installable, or every installed app is locked out of editing in the meantime.
2. The version in `package.json` must not be below any minimum already set on a server you operate.
3. Self-hosted operators set these variables on their own engine; tell them the version in the release notes.

See "Trying the version states on a device" in `docs/guides/development.md` for how to see each state before shipping.

## Cutting a release

1. Merge everything that belongs in the release. Confirm the `field-ui` dependency (see the warning above).
2. Bump `version` in `package.json` (and the lock file's two copies, for example with `npm version --no-git-tag-version X.Y.Z`), then
   run `npm run ios -- sync-version` and commit the result with the bump.
3. Wait for CI to be green on that commit.
4. Tag that commit and push the tag to the `InspectorHub/OpenInspection-App` repository. The commands below write that
   remote as `<remote>` because its name depends on your clone: it is usually `origin`, but a clone made from a fork may
   call it `upstream` (or anything else). Check with `git remote -v` and use the name whose URL is
   `InspectorHub/OpenInspection-App`; pushing the tag to a fork starts no release workflow.

   ```bash
   git tag vX.Y.Z
   git push <remote> vX.Y.Z
   ```

   The tag must equal `v` plus the `package.json` version exactly. The workflow fails in its first job when it does not.
5. Each workflow runs its verification checks. Android builds an unsigned APK before waiting for approval of the
   `android-release` environment and signing it. Windows builds an unsigned unpacked package before the pushed-tag `sign` job enters
   the `windows-release` environment, optionally signs it, builds the x64 NSIS installer, and creates `SHA256SUMS-windows`. iOS
   enters `ios-release` only for a tag. Review the tagged commit's diff **before** you approve any environment: the approval screen
   does not show it.
6. Android and Windows each attach their assets to a draft GitHub Release. Open the draft, compare the Android signing certificate
   fingerprint and both checksum files (`SHA256SUMS` and `SHA256SUMS-windows`) with the job summaries, write the release notes, and
   publish by hand. The workflows never publish the Release.
7. A manual run (`workflow_dispatch`) from a **branch** is a pipeline check. Android builds an unsigned APK and keeps it as a
   workflow artifact for 7 days; it never enters the `android-release` environment, never reads a signing secret, and never signs or
   creates a Release. Its build job does enter the `android-push` environment (no reviewers) for the Firebase client configuration,
   so a pipeline-check APK registers for push exactly like a release APK; without that secret it warns and builds without push. Windows produces an unsigned unpacked artifact and likewise does not enter `windows-release`, sign, or create a Release.
   iOS refuses a manual run that is not on a tag. A manual Android run on a tag ref does sign (after approval) and keeps the signed
   files for 30 days, but still creates no Release: only a pushed tag does.

### Pre-release versions

The Android version code ignores a pre-release suffix, so `0.1.0-rc.1` and `0.1.0` get the same `versionCode` (1000), and Android
cannot tell which is newer: it will not update one to the other without an uninstall, and an uninstall deletes data that has not
been uploaded. iOS also drops the suffix. So do not hand a pre-release to people who will later receive the final of the same
number as an update. Either test candidates on throwaway installs only, or bump the patch (`0.1.1`) for the final.

### Checklist

- [ ] `@inspectorhub/field-ui` is 0.3.0 or later.
- [ ] Version bumped in `package.json`; `sync-ios-version` run; tag equals `vX.Y.Z`.
- [ ] No server minimum was raised above an installable version (see above).
- [ ] CI green; every job of each release workflow runs green (Android: verify, build, sign, release; Windows: verify, build,
      sign, release; iOS: verify, testflight).
- [ ] Checksums published: `SHA256SUMS` and `SHA256SUMS-windows` are attached to the Release, and the Android signing certificate
      fingerprint is in the notes.
- [ ] The release signing key still has **two offline backups** (see below).
- [ ] iOS: the encryption compliance code is recorded in `Info.plist` (see below).
- [ ] iOS: the TestFlight build is still inside its 90-day window and the 60-day release cadence is kept (see below).
- [ ] Push: the `GOOGLE_SERVICES_JSON_BASE64` secret is set in the `android-push` environment (the build log says the google-services plugin applied, with no warning) and the iOS Push Notifications capability is on the app identifier with a regenerated profile (the IPA check asserts `aps-environment`), or the release notes say push does not arrive in this build (see "Push notifications" below).
- [ ] Device verification recorded for this build: the iOS native tab bar signed in (tabs, taps, badges, hiding in the editor/booking; iOS 26 and an earlier iOS), and push end to end on Android and iOS (see below).

### Gradle wrapper, build tools and alignment

- The workflow runs `chmod +x ./gradlew` before calling the wrapper, because the file is committed without the executable bit and a
  Linux runner would otherwise answer "Permission denied".
- The signing job uses one pinned build-tools version (`BUILD_TOOLS_VERSION` in the workflow, 36.0.0) for `zipalign`, `apksigner`
  and `aapt2`. That pin is separate from the compile SDK: `android/variables.gradle` currently sets `compileSdkVersion` and
  `targetSdkVersion` to 37. The workflow installs build-tools 36.0.0 with `sdkmanager` when the runner image lacks it, and stops with
  a clear message when it still cannot find `apksigner`. Raise either version deliberately and re-check the other.
- The signing step runs `zipalign -c -P 16 4` as a **check only**. The maintainer's local unsigned build passed this check
  before signing. If the unsigned APK is ever misaligned, the check fails the job instead of shipping a misaligned file (signing with `apksigner` must come after
  alignment, so the workflow cannot align afterwards).

## Verifying a download

```bash
# the checksum
sha256sum -c SHA256SUMS

# the signature and the certificate (needs the Android SDK build-tools)
apksigner verify --verbose --print-certs InspectorHub-X.Y.Z.apk
```

`apksigner` must report `Verified using v2 scheme (APK Signature Scheme v2): true` and the same for v3. Compare
`Signer #1 certificate SHA-256 digest` with the fingerprint printed in the release job summary and in the release notes. The
fingerprint never changes for a given signing key; if it differs from earlier releases, do not install the file.

## Push notifications

The app registers the device for push once the notification permission is granted and the person is signed in, and unregisters on sign-out and on clear-local-data (`docs/guides/development.md`, "Push notifications"). Settings shows the registration state as it is — on, registering, registered with a server that cannot send yet, or failed with a retry — so a build that cannot register says so on the device. Registration alone delivers nothing: each platform needs its configuration in the shipped build, and the server needs its push credentials. Do not claim push works in a release until both sides below are done and verified on a device.

### Android: the Firebase configuration (owner, once)

FCM needs `google-services.json` from the publisher's Firebase project in `android/app/` at build time. The file is git-ignored and never committed; the release workflow's **build** job installs it from a secret before Gradle runs (`scripts/install-google-services.mjs`), because the configuration must be inside the APK the signing job later signs. Without the secret — a fork, or this repository before the steps below — the build prints a loud warning and builds an APK that cannot register for push. A secret that is present but malformed, or for another package, fails the build. After Gradle, the workflow verifies the google-services plugin actually generated its resources, and fails if it did not.

`google-services.json` is client configuration, not a credential: its values ship inside the APK's resources, readable by anyone who downloads it. It is kept out of this public repository so the publisher's Firebase project is not committed, which is also why it lives in its own environment with no reviewers (below) rather than behind the signing approval.

1. In the [Firebase console](https://console.firebase.google.com), open the project whose service account the server sends with (the same project, or tokens will not match the sender). If the Android app is not registered there yet, **Add app**, choose Android, and enter the package name `io.inspectorhub.app`. Download `google-services.json`.
2. Base64-encode the file as one line, for example:
   - macOS: `base64 -i google-services.json | tr -d '\n'`
   - Linux: `base64 -w0 google-services.json`
   - Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes('google-services.json'))`
3. In GitHub, open the repository's **Settings, Environments, New environment** and create `android-push`. Add **no required reviewers** and leave **Deployment branches and tags** on the default (all branches): the build job runs from branches as a pipeline check as well as from tags, and a restriction would block or stall it. This environment must never hold a signing secret.
4. In that environment, add the secret `GOOGLE_SERVICES_JSON_BASE64` with the encoded value.
5. Prove it before tagging: run the **Release Android** workflow by hand from a branch. The "Install the Firebase configuration for push notifications" step must print `ok: installed android/app/google-services.json`, Gradle must print `google-services plugin applied`, and "Verify the google-services plugin applied" must pass, with no `::warning::` about push. Install that unsigned APK (it will not update a signed install; use a throwaway device or uninstall first, knowing an uninstall deletes unuploaded data), sign in, grant notifications, and check Settings says push is on for the device.

For a local build, place the same `google-services.json` file in `android/app/` yourself; it stays git-ignored. Removing it builds without push, with the same warning from Gradle.

### iOS: the Push Notifications capability (owner, once)

The `aps-environment` entitlement is already declared in `ios/App/App/App.entitlements`, `UIBackgroundModes` carries `remote-notification`, and the Xcode project declares the Push capability. What the repository cannot do is enable it on the identifier:

1. In the [Apple developer portal](https://developer.apple.com/account/resources/identifiers/list), open **Certificates, Identifiers & Profiles, Identifiers**, select `io.inspectorhub.app`, enable **Push Notifications**, and save.
2. Regenerate the App Store provisioning profile afterwards: a profile created before the capability was added does not gain it. Edit or recreate the profile for the identifier and remove the old one, so the profile the workflow downloads is the one that carries `aps-environment`.
3. The server also needs an APNs auth key (portal, **Keys**, a key with Apple Push Notifications service enabled) for its `PUSH_APNS_*` credentials; that key is the server's, never this repository's.
4. Tag a build. The workflow's IPA check now asserts the signed entitlements carry `aps-environment` = `production` and that `UIBackgroundModes` contains `remote-notification`, and fails before upload when they do not — so a profile without the capability is caught in the workflow, not on a tester's phone.

### Server

The deployment's push credentials (see the development guide). Only the publisher's deployment can push to the published app, because the credentials belong to the app identity that issued the device token. A server without them still answers registration, and Settings then says the server is not set up to send push yet.

Verify on real devices before publishing, with the app closed: a client message or office alert arrives as a push on Android and on iOS, tapping it opens what it names (the inspection, the conversation, or the notifications list) and marks it read, a tap while the editor is open waits until the editor closes, signing out unregisters the device, and a server without push credentials still registers and simply sends nothing, with the in-app inbox unaffected.

## What the owner configures in GitHub

Check this configuration before each release. The Android, iOS and Windows workflows name the `android-release`, `ios-release` and
`windows-release` environments respectively, and the Android build job additionally names `android-push` for the Firebase client
configuration (see "Push notifications" above). Invite-only TestFlight distribution exists, but that alone does not verify this
repository's iOS workflow signing/upload path. Secret values and offline keystore backups cannot be verified from the repository API.

All three items below are **required**, not suggestions. The workflows only gate who can reach a secret by naming an environment,
so the settings are the actual protection.

1. **Environments** (Settings, Environments): create `android-release`, `ios-release` and `windows-release`, each with:
   - **Deployment branches and tags** limited to the `v*` tag pattern only (no branches). A run from a branch can then never enter the
     environment.
   - **Required reviewers** who are not the person who pushes the tag, with **Prevent self-review** switched on. While the project has a
     single maintainer this is a deliberate trade-off: that person is the only reviewer and **Prevent self-review** is off, because
     with it on nobody could approve a run. The approval is then a pause to re-read the tagged commit, not a second pair of eyes. Add
     a second reviewer and switch **Prevent self-review** on as soon as another maintainer exists.
   The fourth environment, `android-push`, is the deliberate exception: no required reviewers and no deployment-branch limit,
   because the build job it serves runs from branches as a pipeline check and the one value it holds is client configuration that
   ships inside the APK. It must never hold a signing secret; `src/release-workflows.test.ts` pins the build job to that one secret.
2. **Environment-scoped secrets only.** Put every secret below in its environment, and keep **no** signing secret at repository or
   organization level: a workflow on a branch that does not name the environment could read a repository-level secret.
3. **A tag ruleset** (Settings, Rules) limiting creation of `v*` tags to maintainers. A tag push is what starts a signing run.

**Residual exposure, stated plainly.** These settings do not make a leak impossible. A maintainer who tags a malicious commit, and a
reviewer who approves without reading it, still hand the secrets to that commit's code. The Android key lives in a file and a
repository secret, not in a hardware module. The reviewer approves a run without seeing the diff, which is why you review the tagged
commit first. Keep the number of people who can tag or approve small, and treat a change to the release workflows or to anything
they run (`package.json` scripts, Gradle files, dependencies) as security sensitive. On iOS the distribution certificate is imported
into a keychain in the same approved job that ran `npm ci` and the build, so a detached process started by a dependency's install
script could use that keychain; the Android flow avoids this by building unsigned in one job and signing in another. The Android
build job and the signing job each record the unsigned APK's SHA-256 in their summaries; compare the two before you publish.

`ci.yml` is not covered by this: its actions are referenced by tag, not by commit, and it holds no secrets. The release workflows pin
every action to a full commit.

The Firebase configuration for Android push (the `android-push` environment, no reviewers — see "Push notifications"):

   | Secret | Holds |
   |---|---|
   | `GOOGLE_SERVICES_JSON_BASE64` | `google-services.json` for `io.inspectorhub.app`, base64 encoded as one line |

Secrets for Android signing (the `android-release` environment):

   | Secret | Holds |
   |---|---|
   | `ANDROID_KEYSTORE_BASE64` | the PKCS12 keystore file, base64 encoded |
   | `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
   | `ANDROID_KEY_ALIAS` | the key alias (`inspectorhub`) |
   | `ANDROID_KEY_PASSWORD` | the key password (the same as the keystore password for a PKCS12 keystore) |

Secrets and variables for iOS (the `ios-release` environment; the variables are not secret):

   | Name | Kind | Holds |
   |---|---|---|
   | `IOS_DISTRIBUTION_CERT_P12_BASE64` | secret | the Apple Distribution certificate and key, as a base64 encoded `.p12` |
   | `IOS_DISTRIBUTION_CERT_PASSWORD` | secret | the password of that `.p12` |
   | `APPSTORE_API_PRIVATE_KEY` | secret | the contents of the App Store Connect API key (`AuthKey_*.p8`) |
   | `APPSTORE_ISSUER_ID` | variable | the App Store Connect API issuer id |
   | `APPSTORE_API_KEY_ID` | variable | the App Store Connect API key id |
   | `APPLE_TEAM_ID` | variable | the Apple developer team id |

### The Android signing key

The keystore is created once, with the JDK's `keytool`, for example:

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore release.p12 -keyalg RSA -keysize 4096 -validity 10000 -alias inspectorhub
```

**Keep two offline backups of the keystore and its password, in separate places.** Android only installs an update that is signed by
the same key as the installed app. Losing the key means every user has to uninstall and reinstall, which deletes any inspection data
that has not been uploaded. Never commit the keystore, never put its password in a file in the repository, and never paste a secret
into a workflow run's inputs.

Record the certificate SHA-256 fingerprint somewhere that is not the repository's own Release page (for example the project website
or the maintainer's notes), so a downloaded file can be checked against two independent places.

### Optional: Google Play

The workflow does not publish to Google Play. If you decide to use it: create the app record in the Play Console, enrol in Play App
Signing (the key in `ANDROID_KEYSTORE_BASE64` then becomes the upload key), and build an `.aab` with `./gradlew bundleRelease`
(this needs an extra step in the workflow that signs the bundle with `jarsigner`, which is what Play expects for bundles). Play
re-signs what you upload, so the fingerprint users see on a Play install is Play's, not the one in the release notes.

## iOS: what the workflow cannot do for you

These belong to the Apple developer account holder. The workflow cannot create any of them.

- [ ] An Apple developer account, and the Apple Distribution certificate exported as a `.p12`.
- [ ] The app record in App Store Connect for the bundle id `io.inspectorhub.app`.
- [ ] An App Store Connect API key with the App Manager role (issuer id, key id and the `.p8` file).
- [ ] **Encryption export compliance.** The app declares `ITSAppUsesNonExemptEncryption = YES` because its local database library ships
  an encryption implementation. Upload the classification documents in App Store Connect, wait for Apple to issue the compliance
  code, then record it as `ITSEncryptionExportComplianceCode` in `ios/App/App/Info.plist` and commit it. The workflow prints a
  warning when the key is missing; App Store Connect then asks for the answer on every build. The owner is the account holder; verify
  every regulation you cite against its primary text. The code is not a secret, but it belongs only in `Info.plist`. Once it is
  committed the warning step stays in the workflow, so removing the key later is noticed. Whether App Store Connect then stops asking for the
  answer on a build is to be confirmed by the owner after the first successful upload.
- [ ] **Push Notifications capability** on the `io.inspectorhub.app` app identifier, with the provisioning profile regenerated afterwards so it carries `aps-environment` (see "Push notifications" above).
- [ ] Beta App Review material for external testing: review notes and a demo account. App Store Connect's TestFlight "Test
  Information" (description, feedback email, locale) must also be filled in, because the upload step checks it before uploading.

Review notes can say how to check the native abilities by hand: switch on airplane mode, fill in a section and take a photo, force-quit
and reopen to see the data is still there, then reconnect and watch it sync; the encrypted local storage, background upload and the
system share sheet.

### Making the certificate request and the .p12 without a Mac

**Unverified.** These `openssl` steps are community practice. They were not checked against Apple's documentation and have not been run for
this project; the owner confirms or corrects them after the first successful signed upload. Keep the private key and the `.p12` in two
offline backups, in separate places, as for the Android keystore, and never commit them or paste them into an issue, a pull request or a chat.

```bash
# 1. A private key and a certificate signing request. Keep the .key file; Apple only ever sees the .csr.
openssl genrsa -out ios_distribution.key 2048
openssl req -new -key ios_distribution.key -out ios_distribution.csr -subj "/emailAddress=<your email>/CN=<your name>/C=<country code>"

# 2. In the Apple developer portal (Certificates, Identifiers & Profiles) create an Apple Distribution certificate from the .csr and
#    download the .cer file. The portal's wording was not checked here.

# 3. Combine the certificate and the key into a .p12. The password comes from the environment so it is not left in the shell history.
openssl x509 -inform DER -in distribution.cer -out distribution.pem
P12_PASSWORD='<choose one>' openssl pkcs12 -export -inkey ios_distribution.key -in distribution.pem -out distribution.p12 -passout env:P12_PASSWORD

# 4. Encode it as one line of base64 for the IOS_DISTRIBUTION_CERT_P12_BASE64 secret (GNU coreutils; on macOS use: base64 -i distribution.p12).
base64 -w0 distribution.p12
```

The preflight below checks that the encoded value is a single line of base64 whose first decoded byte is `0x30`. It cannot tell whether the
certificate is the right one. Reports from others say that a `.p12` written by OpenSSL 3 with its default encryption can fail to import on a Mac
and needs the `-legacy` option; that is also unverified here.

### TestFlight cadence

A TestFlight build expires **90 days** after upload. The release rule is to ship a new build at least every **60 days** while testers
depend on it, which leaves a month of slack; a new tag is all it takes. External testing also needs the first build of each version to pass Beta App Review.

### What the `testflight` job does, in order

The job runs only for a tag, in the `ios-release` environment, on the `xcode-27` runner.

1. **Preflight.** `scripts/ios-release-preflight.mjs` runs first, before `npm ci` and before any certificate is imported. It reads the six
   names in the table above and fails the job, with one `::error::` line per problem, when any is unset or empty, has leading or trailing
   whitespace, or has the wrong shape: the certificate must be a single line of base64 whose first decoded byte is `0x30`, and the API key
   must contain a `BEGIN PRIVATE KEY` line (a final line break is allowed on the key, because a pasted `.p8` file ends with one). Each message
   names the variable and the reason and never contains the value. It checks the shape only: it cannot tell whether a value is correct, and
   it knows no Apple rule. The values reach the step only through `env:`; no `run:` block in the workflow mentions a secret, and
   `src/release-workflows.test.ts` checks both.
2. `npm ci`, `npm run build`, the version and build number (see "The version"), `npx cap sync ios`.
3. **Xcode.** The job prints `xcodebuild -version` and fails unless the major version is 27 or higher.
4. The encryption compliance warning, then the certificate import and the provisioning profile download.
5. **ExportOptions.plist.** `ios/ExportOptions.plist` is a template that names the export method (`app-store-connect`), manual signing and
   the bundle id, with placeholders for the team id and the profile name. The job copies it to the runner's temporary directory and fills the
   team id (the `APPLE_TEAM_ID` variable) and the profile name (from the download step) in with `plutil`, so neither is stored in the
   repository.
6. **Build.** `xcodebuild archive` (Release, `generic/platform=iOS`, manual signing, the `Apple Distribution` identity and the profile name as
   build settings), then `xcodebuild -exportArchive` with that options file. No secret is passed on either command line: the certificate is already
   in the keychain.
7. **IPA check.** The job requires `App.ipa` to exist in the export directory and then checks that it contains
   `Payload/App.app/PrivacyInfo.xcprivacy`, that `codesign -dvv` reports an `Authority` of `Apple Distribution`, that
   `ITSAppUsesNonExemptEncryption` in its `Info.plist` is `true`, that the signed entitlements carry `aps-environment` =
   `production`, and that `UIBackgroundModes` contains `remote-notification`. The upload step reads the same file.
8. **Upload** to TestFlight with `apple-actions/upload-testflight-build`.

### What was assumed and is unverified

Invite-only TestFlight distribution exists, but this workflow's signing and upload path remains unverified: no successful
`release-ios.yml` upload is recorded here. `release-ios.yml` follows the plan text and the action documentation. The following are
specifically untested in that workflow; fix what the first successful run shows and tighten this page:

- The spelling and effect of the `xcodebuild archive` and `-exportArchive` arguments, and that the `App` scheme archives with the settings
  given on the command line.
- That the first entry of the download step's `profiles` output carries the profile's name in a field called `name`, and that this name (not an
  id) is what `PROVISIONING_PROFILE_SPECIFIER` and the options file expect.
- That `plutil -replace provisioningProfiles -json ...` and `plutil -extract ITSAppUsesNonExemptEncryption raw` behave as the job assumes.
- That the export writes `App.ipa` into the export directory (the check and the upload both read that exact name).
- That the `codesign -dvv` output contains an `Authority=Apple Distribution` line for an App Store export.
- The upload step's wait for TestFlight processing.
- The CI simulator jobs and `scripts/ios-simulator-smoke.sh` (see `docs/guides/development.md`) run on the `xcode-27` runner after the
  Capacitor 9 migration. Those are simulator results only; they do not verify a signed workflow upload to TestFlight.
- The `openssl` steps for the certificate (above).

## If a release is wrong

Delete the draft Release and the tag (`git push <remote> :refs/tags/vX.Y.Z`, with `<remote>` as in "Cutting a release")
and cut the next patch version. Do not move a tag that
anyone may have built from, and never reuse a published version: Android refuses to install a lower `versionCode` over a higher one.

## Windows desktop

The Windows workflow builds x64 NSIS installers. A pushed `vX.Y.Z` tag runs verification, creates the installer, and leaves a draft
GitHub Release for a maintainer to review and publish. A `workflow_dispatch` run produces an unsigned unpacked application artifact
for CI inspection; it does not enter `windows-release`, sign files, or create a Release. The initial pilot is unsigned, so Windows
SmartScreen may show its usual first-run warning. Unsigned builds do not use the in-app updater; install a newer version manually
from the Releases page. Uninstalling keeps the local InspectorHub data directory.

Before distributing a Windows build, configure the engine variables `NATIVE_MIN_VERSION_WINDOWS`,
`NATIVE_RECOMMENDED_VERSION_WINDOWS`, and `NATIVE_DOWNLOAD_URL_WINDOWS`. The download URL should point to the Releases page. Follow
the version policy above: never set a minimum above a version users can install.

To check a downloaded installer in PowerShell, compare its hash with `SHA256SUMS-windows` and inspect its signature:

```powershell
Get-FileHash -Algorithm SHA256 .\InspectorHub-Setup-X.Y.Z.exe
Get-AuthenticodeSignature .\InspectorHub-Setup-X.Y.Z.exe | Format-List Status,SignerCertificate
```

The unsigned pilot should report `NotSigned`. When Azure signing is enabled, the workflow requires `Valid`; compare the publisher
shown in the job summary before publishing the draft.

### Windows signing configuration

The protected GitHub environment is `windows-release`; the repository owner must create it, add required reviewers, and protect
`v*` tags. The default `OI_WINDOWS_SIGNING` environment variable is `none`, matching the unsigned pilot. To switch to Azure Artifact
Signing (formerly Trusted Signing), the owner must create the service account and certificate profile first, then set the following
environment-scoped entries:

| Name | Kind | Holds |
|---|---|---|
| `OI_WINDOWS_SIGNING` | variable | `none` or `azure` |
| `AZURE_TENANT_ID` | secret | Microsoft Entra tenant ID |
| `AZURE_CLIENT_ID` | secret | Signing app registration client ID |
| `AZURE_CLIENT_SECRET` | secret | Signing app registration client secret |
| `AZURE_SIGNING_ENDPOINT` | variable | Region-specific Artifact Signing endpoint |
| `AZURE_SIGNING_ACCOUNT` | variable | Artifact Signing account name |
| `AZURE_SIGNING_PROFILE` | variable | Certificate profile name |
| `WINDOWS_PUBLISHER_NAME` | variable | Exact publisher name in the signing certificate |

The helper is signed before its SHA-256 is embedded in the packaged metadata; electron-builder then signs the app and installer
without changing those helper bytes. Only the tag-triggered `sign` job can read environment credentials. A draft release is never
published automatically.

### HEIC photos on Windows

The Windows application does not include a HEIC or HEVC decoder. A small helper installed with the app calls Windows imaging
components. Computers without Microsoft's HEIF Image Extensions and HEVC Video Extensions cannot decode iPhone HEIC photos; the app
explains how to install the extensions, or users can export the photo as JPEG from the phone. The helper source is in
`native/win-heic-helper/` and is signed together with the app when signing is enabled.

The Web editor does not include an image decoder. Android and iOS apps continue to use the system WebView decoder. This release has
no decoder sign-off record or license-approval step; if a bundled decoder is added later, revisit this documentation and the release
process. Published versions are not recalled because update clients may already have seen them; ship a corrected patch version.
