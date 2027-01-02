# Development



This page covers the local setup for Android and Windows (Electron), and what is known about building and checking the iOS app (see "iOS" below; it builds on macOS only).



## Prerequisites



| Tool | Version | Note |

|---|---|---|

| Node.js | see `README.md` ("Getting started") | pinned in `.nvmrc`; allowed range in `package.json` engines |
| JDK | 21 | Used only through `scripts/dev-env.ps1`; your global `JAVA_HOME` is not changed |

| Maestro | 2.11+ | End-to-end flows; unzip the release to a directory of your choice and put its `bin` on PATH (`dev-env.ps1` does this when `MAESTRO_HOME` is set) |

| Android SDK | platform 37, build-tools, platform-tools | Command-line tools are enough; Android Studio is optional |



Set two user-level variables once: `ANDROID_HOME` and `GRADLE_USER_HOME` (Gradle's cache is large; keep it off the system drive).



## Session setup (PowerShell)



```powershell

. .\scripts\dev-env.ps1

```



Machine-specific paths go in a gitignored override file named scripts/dev-env.local.ps1, which `dev-env.ps1` loads when present. Start from the committed template:



```powershell

Copy-Item scripts\dev-env.local.ps1.example scripts\dev-env.local.ps1

```



Then edit the copy with your own paths. The example file is tracked; the copy is gitignored, so real machine paths never get committed. There is no `.env` template because the app reads no `.env` file (`.env*` is gitignored so a stray one cannot be committed either); configuration is the variables below.



| Variable | Set where | Needed for |

|---|---|---|

| `JDK_HOME_21` (or `$JdkHome` in dev-env.local.ps1) | user environment, or the local override | Android builds and Maestro; JDK 21, must contain `bin\java.exe`. `dev-env.ps1` refuses to run without it |

| `ANDROID_HOME` (or `$AndroidSdk`) | user environment, or the local override | Android SDK location; required by `dev-env.ps1` |

| `GRADLE_USER_HOME` (or `$GradleHome`) | user environment, or the local override | Gradle's cache; optional, but large — keep it off the system drive |

| `MAESTRO_HOME` (or `$MaestroHome`) | user environment, or the local override | Maestro install; optional, its `bin` is added to PATH when set |

| `OPENINSPECTION_CONTRACT` | shell, for one command | Path or URL of the engine's native contract for `npm run api:types` (see `README.md`) |

| `OI_E2E_EMAIL` / `OI_E2E_PASSWORD` | shell, for one session | Account on your local engine for the Maestro flows (see "End-to-end flows with Maestro"); never put them in a file in this repository |

| `APP_BUILT_AT` | shell, for one build | Overrides the build timestamp, to try the iOS test-build expiry warning (see "Trying the version states on a device") |



`dev-env.ps1` reads the environment first and then dot-sources dev-env.local.ps1, so a `$JdkHome`-style value in the override wins over the matching environment variable for this checkout; delete the line to fall back to the environment. It changes the current shell only and never edits global environment variables. Release signing secrets are not development variables: they live in GitHub environments only (see `docs/guides/release.md`), never in a local file in this repository.



## Running Gradle on Windows



Call the wrapper with an explicit `.\` prefix from the `android` directory:



```

cd android

cmd /c ".\gradlew.bat assembleDebug --console=plain"

```



Without the prefix, cmd may report that `gradlew.bat` is not recognized when `NoDefaultCurrentDirectoryInExePath` is set.

A cold first build takes roughly 15-20 minutes; run `gradlew --stop` afterwards to release the daemon's memory.



## Debugging on a real Android device (USB)



1. Enable Developer options, then USB debugging. Choose "File transfer" as the USB mode.

2. Confirm `adb devices` lists the phone as `device` (not `unauthorized`).

3. Forward the engine and the Vite dev server to the phone:



```

adb reverse tcp:8787 tcp:8787

adb reverse tcp:5173 tcp:5173

```



4. Start the engine from your OpenInspection checkout with `NATIVE_CLIENT_ENABLED=1` in `.dev.vars`, then the app's Vite server, then:



```

npx cap run android --live-reload --host localhost --port 5173

```



5. In the app, enter `http://localhost:8787` as the server address. Cleartext HTTP is allowed in debug builds only.



When you are done, stop the dev servers first, then run `adb reverse --remove-all`.



`capacitor.config.ts` must not contain a committed `server.url` for normal or release builds. The one exception is the Android emulator CI job: it sets `OI_EMULATOR_DEV_SERVER=http://localhost:5173` for its second `cap sync`, and the config then emits exactly that loopback dev-server URL. Any other value leaves `server` unset. Live reload on a real device exists only as command-line flags. CI checks this boundary.


### Huawei / Honor (EMUI) devices



`adb devices` can stay empty even with USB debugging on:



- Turn off "Allow HiSuite to connect via HDB" in Security settings, then toggle USB debugging off and on.

- HiSuite's background service can hold the ADB interface open (`adb` logs `Failed to open device handle ... Error [5]`). Stop `HuaweiHiSuiteService64.exe` and its `hdbtransport`/`hwtransport` processes from an elevated shell, or uninstall HiSuite.

- `adb install` may wait for a confirmation dialog on the phone.



## Windows (Electron)



The Windows app runs the same `src/` app as Android in an Electron shell. Use the Node.js version in the root `README.md` ("Getting started"); on Windows, install the dependencies from the repository root with `npm ci`.


```

npm run dev:electron

```



`dev:electron` watches and builds the Electron renderer and main/preload bundles, then launches Electron. It does not start the web Vite development server: the desktop shell must exercise the same local `https://localhost` protocol handler and strict CSP used by the packaged app. For the normal local sign-in flow, start the OpenInspection engine separately with `NATIVE_CLIENT_ENABLED=1` in its `.dev.vars`; its default local address is `http://localhost:8787`. In the app, enter that address as the server URL. The desktop app uses the system browser for OAuth and returns through the registered `io.inspectorhub.app` protocol.



`npm run build -- electron` builds the main process and preload script to CommonJS with esbuild, then builds the renderer. `npm run typecheck` checks `src/`, `electron/` and the test/tooling TypeScript (`e2e/`, `e2e-electron/`, the script tests, the Electron builder test and `vite.electron.config.ts`, through `tsconfig.tools.json`) with separate tsconfigs. The Electron main config carries Node types and no DOM library, so main-process code cannot reach for `document`; the renderer and tooling configs carry both the DOM library and Node types, because the tests and build scripts they cover run under Node while exercising DOM code.



### Local data, logs, and reset



By default, the app stores its profile under `%APPDATA%\InspectorHub` (typically `C:\Users\<you>\AppData\Roaming\InspectorHub`). The profile includes the encrypted database under `db/`, OS-protected secrets under `secrets/`, media/cache files, `kv.json`, and rotating logs under `logs/`. Settings → Open logs opens the log directory. Do not copy the `secrets/` directory to another Windows account or machine: Electron `safeStorage` protects it with the current Windows user context.



To run an isolated development instance, pass Electron's standard `--user-data-dir` switch, for example:



```powershell

npm run build -- electron

npx electron . --user-data-dir="$env:TEMP\InspectorHub-dev-profile"

```



The switch changes only that instance's profile; it is separate from the development-only `OI_USER_DATA_DIR` override. To reset a profile, quit the app first, rename or back up its whole profile directory, then start the app again. Resetting or uninstalling deletes local offline work only if you delete that profile yourself. The NSIS uninstaller is configured to preserve AppData.



Development builds register `io.inspectorhub.app` to the Electron executable and current app script. A forced process termination can leave that Windows protocol registration pointing to the development tree; start and cleanly quit the same development build, or install another build, to refresh/remove it. Packaged builds register the installed app. Avoid launching a stale development checkout from OAuth callbacks.



### Electron tests and installer smoke



Run the desktop Playwright suite against the fake loopback engine with:



```powershell

npm run test:e2e:electron

```



This launches a development build and uses isolated temporary profiles and test-only engine routes; it does not test a production server or real Windows HEIF codecs. To create and inspect a local unsigned x64 installer:



```powershell

npm run package:win

npm run check -- electron-package

```



Then run the install/launch/protocol/uninstall smoke (it uses a temporary install and profile, and checks that user data survives uninstall):



```powershell

npm run smoke:installer

```



The smoke script stops if the current-user `io.inspectorhub.app` protocol handler already exists. `-Force` is only for a maintainer who has verified that the existing registry entry can be restored; the script exports and restores that entry. An unsigned pilot installer may trigger Microsoft SmartScreen; the pilot has no signing certificate and automatic updates are disabled for unsigned builds.



`npm run check -- electron-package` inspects `release-win` by default; pass a directory to check another output, for example `npm run check -- electron-package C:\temp\oi-1.0.0`.



### Local update rehearsal (two versions, loopback feed)



Never hand electron-builder `-c.publish.provider=generic -c.publish.url=...` on the command line: it is rejected ("configuration.publish should be one of these") because the config already sets a GitHub `publish` block. Instead set `OI_UPDATE_FEED_URL`, which `electron/builder/config-factory.mjs` honours for rehearsals only. It is off by default, and it accepts only an `http(s)` URL on `127.0.0.1` or `localhost` (no credentials); anything else makes the build fail, so a release build can never point at a stray feed. `-c.extraMetadata.oiSigned=true` is still needed: automatic updates stay disabled for builds that are not marked signed, and this flag marks the rehearsal build as one without producing a real signature.



1. Build version A and version B into separate output directories (bump `version` in `package.json` between the two, and restore it afterwards):



```powershell

$env:OI_UPDATE_FEED_URL = 'http://127.0.0.1:4545/'

npm run build; npm run build -- electron; npm run build:heic

npx electron-builder --config electron/builder/electron-builder.config.mjs --publish never -c.extraMetadata.oiSigned=true -c.directories.output=C:\temp\oi-rehearsal\a

# change the version, then repeat with output ...\b

Remove-Item Env:OI_UPDATE_FEED_URL

```



2. Serve version B's directory (it holds `latest.yml` and the installer) with `npm run serve:update-feed -- C:\temp\oi-rehearsal\b 4545`.

3. Silently install version A (`InspectorHub-Setup-<A>.exe /S`), start it, and let the updater download B and reach `ready`; `installAndRestart` then relaunches the app as B.



**Profile hazard.** A packaged build ignores `OI_USER_DATA_DIR` (the development-only overrides are dropped when `app.isPackaged`), and only honours Chromium's `--user-data-dir` when it is passed on the command line. The updater's relaunch (`quitAndInstall`) does not forward `--user-data-dir`, and an app started from the Start menu or a protocol callback never has it. A rehearsal that does not isolate the profile therefore reads and writes your real `%APPDATA%\InspectorHub`. Do not run the packaged rehearsal on a machine or Windows account that holds real InspectorHub data: use a throwaway Windows user, a VM, or a machine with no real data. The app's behaviour is deliberately unchanged here.



The installer also registers nothing for `io.inspectorhub.app`; the app writes `HKCU\Software\Classes\io.inspectorhub.app` itself on first run. The NSIS uninstaller (`electron/builder/installer.nsh`) deletes that key, but only when its command launches the executable in the install directory being removed, so a stale key pointing elsewhere is left alone. It is skipped during an update. This script runs only inside a real NSIS uninstall and has not been executed in automated tests.



Budget 0.5–1 GB for the Electron app itself. Packaging and Playwright are also memory intensive: on a 16 GB development machine, do not run a full engine type-check, Gradle build, or emulator at the same time as `npm run package:win` or the full Electron E2E suite.



When recording acceptance evidence, keep screenshots in `test-results/screenshots/<task>/`, use descriptive names, and record the window size and light/dark scheme in the matching progress note. Capture only synthetic or otherwise non-sensitive test data; Playwright screenshots show renderer content, not Windows-native dialogs, title bars, installer UI, taskbar, notifications, or SmartScreen.



Import boundaries, enforced by `src/electron-boundaries.test.ts`:



- Code in `src/` outside `src/desktop/` never imports `electron`.

- `src/desktop/` reaches the main-process directory only through `electron/shared/`.

- `electron/` imports only a short allowlist of pure `src` modules (database, schema, path helpers, callback constants, media types).



The local database uses `better-sqlite3-multiple-ciphers`, which ships prebuilt binaries for Electron's N-API ABI; no native compiler is needed.


### Local SQLite schema changes

The app uses a versioned migration list in `src/platform/schema.ts`; it does not use Drizzle migrations or a Drizzle metadata journal. `MIGRATIONS` is the source of truth for both the Capacitor SQLite upgrade statements and the SQL.js test database. Keep migration versions contiguous and ascending. Once a schema version has shipped, do not edit its migration to add a column: add a new migration at the next version instead. In particular, `ALTER TABLE ... ADD COLUMN` needs an idempotency guard because the SQLite plugin may finish the statements before persisting the new schema version, causing that migration to run again after an interruption.

The server address form in `src/ui/ServerSetup.tsx` handles submission through its `onSubmit` callback. If code needs to trigger that form programmatically, use `requestSubmit()` so the normal submit event and handler run; do not use `form.submit()`, which bypasses the submit event.


The desktop shell serves local renderer files from `https://localhost`. Its page, script, and Worker responses share one strict CSP, including in development: neither `unsafe-eval` nor `wasm-unsafe-eval` is allowed. An earlier plan relaxed the Worker policy for a bundled WASM HEIC decoder. The 2026-10-27 revision moved decoding to a main-process system helper and removed that relaxation entirely. A future bundled decoder (L2) must revisit this decision together with the CSP tests.



### Packaged Windows import smoke (manual; changes the registry, then restores it)



`scripts/windows-packaged-import-smoke.mjs` drives the **packaged** (unpacked) Windows build through the import path: it signs in to the repo's fake engine (`e2e/fake-engine/serve.mjs`) over HTTPS, then imports a small package and a package of about 22 MiB of incompressible data through Settings > Import package. For each import the fake engine records the received byte count, `Content-Length` and SHA-256, and the script requires them to equal the file and the app to show "All N inspections were imported." It also records every `404` the renderer logs, with its URL.



What it does **not** prove: a signed installer or NSIS behaviour, auto-update, any other OS, a real network or a real CA-signed certificate (the exe is started with `--ignore-certificate-errors` to accept the fake engine's self-signed one), and a real OpenInspection server (the peer is the fake engine, which only measures bytes).



**Build the unpacked directory** (unsigned, no installer; about 20 s once `dist-electron/` is built by `npm run build -- electron` and `npm run build:heic`):



```powershell

npx electron-builder --config electron/builder/electron-builder.config.mjs --publish never --dir -c.directories.output=D:\tmp\win-smoke\release

```



**Run it** (one heavy process at a time; it needs a free CDP port, 9333 by default):



```powershell

node scripts/windows-packaged-import-smoke.mjs --app D:\tmp\win-smoke\release\win-unpacked\InspectorHub.exe --allow-registry-change --out D:\tmp\win-smoke\run1

```



Both `--app` and `--allow-registry-change` are required, or it refuses. `--out` receives `results.json`, `smoke.log`, `shots/` and the registry backup. Exit code 0 is a pass, 1 a failed check, 3 a registry key that could not be restored identically.



**Side effects.**



- **The registry.** Every launch of the packaged exe calls `app.setAsDefaultProtocolClient('io.inspectorhub.app')`, which rewrites `HKCU\Software\Classes\io.inspectorhub.app\shell\open\command` of an installed copy of the app to point at the exe that ran. The script runs everything inside `withRegistryGuard` (`scripts/lib/registry-guard.mjs`): it exports the key into a fresh directory `<out>\registry-backup\<timestamp>\`, runs, then deletes and re-imports the key and exports it again to compare with the backup. A mismatch prints the differing lines and the two commands that restore it by hand (`reg delete <key> /f`, then `reg import <backup>\backup-0.reg`), and exits with 3. The same commands are printed at the start of every run. Only `io.inspectorhub.app` and a test-only scratch key are accepted by the guard, and its unit test touches only the scratch key.

  What the restore covers: the run returning or throwing; Ctrl+C, a closed terminal, SIGTERM; an uncaught exception or an `exit` anywhere (a synchronous restore runs from the signal and `exit` handlers, after the processes the run started are stopped). What it cannot cover: a process killed outright (`taskkill /F`, power loss), where nothing can run. For that case the guard keeps a lock file (named after the key) in `%LOCALAPPDATA%\InspectorHub\registry-guard\` (a fixed per-user place, not the temp directory, which follows `TEMP` and is emptied by cleaners) from the start of the backups until a **verified** restore: the next run finds it, refuses to start, and prints the backup and the commands above, so a modified key is never backed up again as "the original". A stop during the backups, before anything was changed, frees the locks at once. If a restore fails for one of several keys, only that key keeps its lock. After restoring by hand, delete the lock file it names. The script also refuses to start when the open command already points at a `win-unpacked` or temp path (the leftover of an earlier run), when `CI` or `GITHUB_ACTIONS` is set, or without `--allow-registry-change`. Every wait in the script has a time limit, and after the run it checks with `tasklist` that every process it started is gone and reports any that is not.

- **The default browser.** Signing in calls `shell.openExternal`, which opens your default browser on the fake engine's self-signed authorisation page. The page is not used (the script completes the callback itself by relaunching the exe with the same profile and the callback URL); close that tab.

- **Profile and files.** The exe gets a fresh `--user-data-dir` under the OS temp directory, never `%APPDATA%\InspectorHub`; that directory and the generated packages are removed at the end. Only the processes the script started are killed.



The owner's installed app and its data must be left exactly as they are: the script refuses an `--app` under `%LOCALAPPDATA%\Programs`, and you should still check the key after a run with `reg query "HKCU\Software\Classes\io.inspectorhub.app\shell\open\command" /ve`. This is manual only; no workflow runs it (a test in `src/release-workflows.test.ts` fails if one mentions it).



### HEIC photos on Windows



HEIC import relies on Microsoft's Windows HEIF Image Extensions and HEVC Video Extensions. The app ships no HEVC decoder: `native/win-heic-helper/` builds a small native WIC helper, which is individually signed in Azure-signed builds. The main process checks the helper's SHA-256 against the value recorded in the packaged app before starting it. If Windows cannot create the required WIC decoder, the app rejects that photo with a short explanation and links to the Microsoft Store extension guidance; exporting the photo as JPEG on the phone is another option. The renderer has no bundled WASM decoder, which is why its CSP does not allow WASM execution. HDR PQ/HLG is not tone-mapped.



The only H0 extension-positive measurement recorded (see below) is on Windows 11 Pro build 26300 with both extensions present. Windows 10 22H2, Windows 11 without one or both extensions, and default extension availability have not been compared, so do not infer a preinstall difference from that measurement.



The dated probe measurements behind this section (synthetic HEIC decode, colour, and performance results from 2026-10-27 to 2026-10-30, and the dependency versions measured then) were recorded in the October 2026 HEIC probe record, deleted after distillation (see `docs/archive/README.md`; the original remains in git history). They characterize one development machine only; current dependency versions are in `package.json`.

The Microsoft Store listings verified for the user-facing install guidance are [HEIF Image Extension](https://apps.microsoft.com/detail/9pmmsr1cgpwg) and [HEVC Video Extensions from Device Manufacturer](https://apps.microsoft.com/detail/9n4wgh0z6vhq). The paid [HEVC Video Extensions](https://apps.microsoft.com/detail/9nmzlz57r3t7) listing is separate. The user's Store availability and regional behavior were not tested.

Run the shell smoke test after `npm run build -- electron` with `npm run test:e2e:electron -- --project=ci shell.spec.ts`. The fixture checks renderer isolation, navigation, single-instance focus, and loopback WebSocket, HTTPS Range and streamed responses. Its loopback certificate and private key are public test fixtures, never production credentials. Real-server `wss://` coverage belongs to the Diagnostics collaboration-ticket checks in the later integration tasks.

Development-only `OI_USER_DATA_DIR`, `OI_RENDERER_ROOT`, `OI_E2E_HEIC_HELPER`, and `OI_E2E_NO_HEIC_DECODER` overrides are ignored before access in packaged builds. Chromium's own `--user-data-dir` switch is separate from these test overrides.

For the supported Windows version and architecture, see the root `README.md`. This client is only tested on Windows 11 and on the `windows-latest` CI image. An `arm64` machine runs the x64 build under Windows 11's x64 emulation. A native `arm64` build is possible later because the database module ships a `win32-arm64` prebuild.

## Standalone fake engine (test-only)



The loopback engine behind the Electron E2E also runs on its own, so the same behaviour can serve Android emulator and iOS simulator tests (`e2e/fake-engine/`). It runs on the same Node.js version as the rest of the repository (see `README.md`, "Getting started"; the pinned version's built-in type stripping is what it relies on) and needs no build step.



```

node e2e/fake-engine/serve.mjs --port 0 --host 127.0.0.1 [--scenario default|inspection] [--upload-delay-ms 0]

```



It prints one JSON line when ready, for example `{"origin":"http://127.0.0.1:51234","control":"http://127.0.0.1:51235"}`, and exits cleanly on SIGINT/SIGTERM on POSIX (on Windows a signal terminates the process without the handler).



- Android emulator: start with `--host 0.0.0.0` and point the app at `http://10.0.2.2:<port>`. iOS simulator: `http://localhost:<port>`.

- `--allow-origin <origin>` (repeatable) adds a bare http(s) origin to the CORS list, on top of the built-in ones. The Android emulator job uses it for `http://localhost:5173`, the origin of a WebView that loads the Vite dev bundle through `adb reverse`. A wildcard or an origin with a path is refused at start.

- The `control` origin is a second, loopback-only listener. Fault injection lives there, under `/__test__/` only: `GET /state`, `POST /unavailable {"value":true|false}`, `POST /upload-delay {"ms":n}`, `POST /compatibility {...}`. The engine port itself serves no test routes. `--host 0.0.0.0` exposes an unauthenticated server (fixed bearer token) to the whole LAN: use it on a trusted network only (the CLI prints a warning to stderr).

- `GET /oauth/authorize` redirects straight back to the app (`io.inspectorhub.app:/oauth/callback` or an `http(s)://127.0.0.1|localhost` address) with a fixed code and the state echoed, so a real device's Custom Tab sign-in completes without interaction; any other `redirect_uri` is refused with 400.

- The sign-in the engine offers (`/oauth/register`, `/oauth/token` hand out a fixed test token with no user interaction) exists only in this fake server. The client only knows a server address, and the release bundle contains none of the fake engine or its `/__test__/` prefix (`npm run check -- bundle` and a grep of `dist` and `dist-electron` confirm it).



## Regenerating the app icons



The Windows and Android icons (and the iOS marketing icon) are generated from `branding/inspectorhub-mark.svg`:



```powershell

npm run build -- icons

```



It rasterises the SVG with Playwright's Chromium and writes `electron/builder/icon.png`, `icon.ico`, the Android `mipmap-*` launcher set, and the iOS 1024 icon (on white, no alpha). The output is deterministic for a given Chromium build (a different Chromium may rasterise slightly differently); each file's SHA-256 is printed. If Playwright's own Chromium is not downloaded, the script falls back to the newest Chromium in the Playwright cache (or `OI_ICON_CHROMIUM=<chrome.exe>`). See `branding/README.md`.



## iOS



The iOS project is `ios/App/App.xcodeproj` (scheme `App`, a local Swift package at `ios/App/CapApp-SPM`). Facts read from the project: bundle id

`io.inspectorhub.app`, iPhone and iPad (`TARGETED_DEVICE_FAMILY = "1,2"`), `MARKETING_VERSION` written by

`scripts/sync-ios-version.mjs`.



### Where it builds



iOS needs Xcode, which runs on macOS only. A Windows development machine can edit and unit-test the TypeScript but cannot build or run the iOS app.

The macOS builds in this repository run on the `xcode-27` GitHub runner, and both the CI simulator job and the release job fail unless

`xcodebuild -version` reports a major version of 27 or higher. (Capacitor 9 requires Xcode 27 or newer according to

<https://capacitorjs.com/docs/ios>; that page was not re-read for this document.)



| Job | Where | What it does |

|---|---|---|

| `ios-sync` | `.github/workflows/ci.yml` | `npm ci`, `npm run build`, `npx cap sync ios`. It does not compile. |

| `ios-simulator` | `.github/workflows/ci.yml` | One job per device (iPhone, iPad). Compiles the Debug configuration for the simulator, signed ad hoc (`CODE_SIGN_IDENTITY=-`), then runs `scripts/ios-simulator-smoke.sh` and keeps its screenshots and console capture for 7 days. It uses no secret. |

| `testflight` | `.github/workflows/release-ios.yml` | The signed release build. See `docs/guides/release.md`. |



**Status after the Capacitor 9 migration.** The iPhone and iPad simulator jobs run on the `xcode-27` runner and passed on current `main` after the migration. The earlier pre-migration evidence was read, not just the green mark: the app's console showed the database secret stored, the database created and migrated, and no error line; the screenshots showed the "Choose your server" screen; both data directories carried the backup attribute. Simulator success still says nothing about the signed release workflow uploading to TestFlight. That workflow upload path remains unverified (for iOS availability, see the root `README.md`).


The smoke script (`scripts/ios-simulator-smoke.sh`, `SMOKE_DEVICES=iphone|ipad|both`, default both) checks, per device: that `Info.plist` and

`PrivacyInfo.xcprivacy` pass `plutil -lint` and the manifest is inside the built app; that the app installs, launches and is running; that

opening the sign-in callback URL (`io.inspectorhub.app:/oauth/callback?...`) with `xcrun simctl openurl` does not end the process; that every

directory listed in `BackupExclusion.relativeDirectories` carries the backup-exclusion attribute (an untouched directory is the control that

must not carry it); that the app's console contains plugin-call lines (proof the capture can see the app) and no `storage open failed` line;

and it saves one screenshot per device. It also reads two things for "Save photos I take to my gallery" from the BUILT app: `NSPhotoLibraryAddUsageDescription` in its `Info.plist`, and `MediaPlugin` in the `packageClassList` of the `capacitor.config.json` inside the bundle (a name nobody registered is the control). It does not take or save a photo: the simulator has no camera and the release build has no Diagnostics screen, so the permission prompt and a real save are checked on an iPhone. It signs in to nothing and contacts no server.



Four things this job taught, each of which looked like a green run while the app was broken or the check was blind:



- **Sign the simulator build ad hoc.** Built with `CODE_SIGNING_ALLOWED=NO` the app has no entitlements and the Keychain refuses the database

  key (`KeychainWrapperError`), so the app stops on its "could not open its storage" screen while the process stays alive. "The process is still

  running" is not "the app works": read the screenshot.

- **The backup attribute is named `com.apple.metadata:com_apple_backup_excludeItem`** and its value is `com.apple.MobileBackup`. Looking for

  an attribute named `com.apple.MobileBackup` fails on a correctly excluded directory.

- **Capacitor's console is silent on purpose** (`loggingBehavior: 'none'`: its debug output carries secure-store keys and values and the

  callback URL). Only this job turns it on, with `OI_NATIVE_LOGGING=debug` on the sync step; tests keep every release workflow and every other

  job from setting it.

- **Capacitor logs through `print()` on stdout, which is block-buffered when redirected to a file**, so a `--stdout=<file>` capture stays

  empty. The script runs `simctl launch --console-pty` under `script -q -F` (a terminal for simctl, and a flush after every write).



### Running it on a Mac



These are the Capacitor and Xcode commands the repository's own jobs use or rely on. `npx cap run ios` is the Capacitor CLI's run command and

has not been run for this page.



```

npm ci

npm run build          # the web bundle that cap sync copies into the iOS project

npx cap sync ios       # copies the bundle and syncs the plugins' Swift packages

npx cap run ios        # pick a simulator or a connected device

```



The command the CI job runs for a simulator build is in `.github/workflows/ci.yml` (`xcodebuild -project ios/App/App.xcodeproj -scheme App

-configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' ... CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO CODE_SIGNING_ALLOWED=YES build`; ad hoc signing, not `CODE_SIGNING_ALLOWED=NO`, because an unsigned app cannot use the Keychain). A server on the same

Mac is reachable from the simulator as `http://localhost:<port>` (see "Standalone fake engine"). Running on a physical device needs signing

with a team of your own; this repository does not document that path.



### The native tab bars

On iOS the signed-in bottom tabs are the native `UITabBar` — Liquid Glass on iOS 26, the classic bar before it — through `@capacitor/native-tabs` (version range in `package.json`), driven from `src/ui/native-tab-bar.ts` and enabled only when the platform is iOS. `npx cap sync ios` copies the plugin's Swift package into `ios/App/CapApp-SPM`, so a sync is required after installing or updating it. The four tabs carry the same worded labels as the web bar, SF Symbol icons, and system badges for unread messages and notifications (capped at `99+`). The bar stays visible over pushed detail and list surfaces and hides for task flows (the editor, booking, Settings, import).

On Android the signed-in bottom tabs are a native Material-style bar (a floating capsule) through `@capgo/capacitor-native-navigation`, driven from `src/ui/capgo-tab-bar.ts` through the same interface as the iOS bar and enabled only when the platform is Android. It reports its height to the WebView so in-page touches keep working.

Windows and web keep the web tab bar (`src/ui/TabBar.tsx`). It is also the fallback on iOS and Android: if a native plugin fails to load, or a `setTabs`/`show` call fails, the hook reports inactive and the caller renders the web bar instead, so navigation never disappears. There is no switch to force the fallback by hand; `src/ui/native-tab-bar.test.tsx` covers it with a fake plugin, together with the label/icon/badge mapping, selection sync and tap forwarding.

**Verification.** The simulator smoke job signs in to nothing and screenshots the server-setup screen, so it does not verify the signed-in native bar's appearance, taps or badges. Check those signed in, on a simulator or a device: the four tabs with worded labels, tapping each tab, unread badges, the bar hiding in the editor and booking and returning afterwards, and both looks — iOS 26 (Liquid Glass) and an earlier iOS (classic bar). Until that check is recorded for a build, treat the native bar's on-device appearance as unverified; the unit tests prove the wiring, not the rendering.

### Inspecting the web view



Capacitor 9 builds its iOS source from `node_modules/@capacitor/ios` and checks the `DEBUG` compiler condition directly.
Capacitor's iOS source (`node_modules/@capacitor/ios/Capacitor/Capacitor/CapacitorBridge.swift`) makes the web view inspectable when it
is built with `DEBUG`, so a Debug build is inspectable and a Release build is not. Attaching Safari's Web Inspector to a simulator or a
device is standard Safari behaviour and was not tried for this page.


### Test-build expiry



To see the warning for an old TestFlight build, build with `APP_BUILT_AT` set; the exact command is in the table under "Trying the version

states on a device" above.



### Local data and backups



`ios/App/App/BackupExclusion.swift` runs at launch (`AppDelegate.swift` calls it; a failure is logged, not fatal). It creates and then marks

excluded from iCloud and device backups two directories under `Library`: `CapacitorDatabase` (the value of `iosDatabaseLocation` in

`capacitor.config.ts`) and `NoCloud` (where `Directory.LibraryNoCloud` is expected to point; the code comment states this and

`src/ios-config.test.ts` checks the names against the configuration, and the simulator job lists `Library` so the real layout is visible in its log). In CI run 41269612566 both directories existed after launch and carried the attribute on the iPhone and the iPad simulator.



The trade-off: the database key is stored in the iOS keychain by the SQLite plugin (`isSecretStored` and `setEncryptionSecret` in

`src/platform/db-capacitor.ts`), and the comment in `BackupExclusion.swift` states that this key does not travel with a backup. That was not

checked on a device here. If it holds, a restored copy of the database file could never be opened, so the files are left out of backups: a new or

restored device starts clean (install, sign in, let the work list load again), and anything captured offline and not yet uploaded does not move to

the new device. If the database file exists but its key does not, the app refuses to open it, changes and deletes nothing, and shows "This device

cannot read its saved data" (`DbKeyLostError` in `src/platform/db-capacitor.ts`, `DbKeyLost` in `src/ui/Blocking.tsx`); that screen has no

clear-data button.



### Privacy manifest



`ios/App/App/PrivacyInfo.xcprivacy` declares no tracking and no tracking domains, an empty `NSPrivacyCollectedDataTypes`, and the

required-reason categories `NSPrivacyAccessedAPICategoryFileTimestamp` (reason `C617.1`) and `NSPrivacyAccessedAPICategoryUserDefaults` (reason

`CA92.1`). `src/ios-privacy-manifest.test.ts` scans the app's Swift sources and the plugins' iOS sources under `node_modules` and fails when a used

category has no declared reason, or a declared one is not used. The category and reason tables in `src/ios-test-support/required-reason-scan.ts`

say they were fetched from Apple's documentation on 2026-10-31; they were not re-checked for this page. `NSPrivacyCollectedDataTypes` is empty

because the App Store Connect privacy answers have not been entered into the repository; it is not a statement that the app collects nothing.



### Background uploads: not measured



What happens to an upload when the app is suspended, killed or the screen is locked has not been measured on a device, and nothing in this repository

records it. This section will carry the result, with the date and the device, once the device test has been done. Until then do not assume more

than the plugin's own documentation promises.



## Push notifications

The app registers for push once the notification permission is granted and the person is signed in — granting the permission in the ask, in Settings, or in system Settings registers at once, not at the next sign-in. Signing out and clearing local data unregister the device first, while the sign-in can still prove itself; the token is remembered across restarts for exactly that unregister, and forgotten afterwards. Settings shows the registration state as it is (on, registering, registered with a server that cannot send yet, or failed with a retry), so a build that cannot register is visible on the device instead of silent. A foreground push shows a banner (no sound) and refreshes the unread badges; tapping a push marks its in-app notification read and opens what it names, routed by entity type — an inspection's detail, a contact's conversation, Invoices, or the notifications list for anything unrecognised. A tap that arrives on cold start is queued until the workbench mounts, and a tap while the editor (or an export or import) is open is held until that surface closes rather than forced over the work.

Delivery needs three things outside this repository, and without any of them the app still works — registration answers, nothing arrives, and the in-app inbox is unaffected:

- **Android:** a Firebase project whose `google-services.json` is placed in `android/app/` (the Gradle build applies the google-services plugin only when the file is present, and warns loudly when it is not; a present-but-empty file fails the build). Without it the device gets no FCM token and Settings shows the registration failure; the app itself runs as usual — registration is gated on Firebase actually being configured (`PushConfigPlugin`), because the push plugin's native register call would otherwise crash a build with no Firebase app. The file is git-ignored; the release workflow installs it into its build job from the `GOOGLE_SERVICES_JSON_BASE64` secret of the `android-push` environment and verifies the plugin applied — see `docs/guides/release.md` for the owner's one-time setup. For a local build, place the file there yourself.
- **iOS:** the Push Notifications capability enabled on the `io.inspectorhub.app` app identifier, with the provisioning profile regenerated afterwards. The `aps-environment` entitlement is in `ios/App/App/App.entitlements`, `UIBackgroundModes` carries `remote-notification`, the Xcode project declares the capability, and the registration forwarding is in `AppDelegate.swift`; signing refuses the entitlement until the capability exists on the identifier, and the release workflow's IPA check asserts `aps-environment` = `production` before upload. A build that runs without the capability (a simulator build, say) simply fails registration, and Settings shows that failure with a retry.
- **Server:** the deployment's push credentials (`PUSH_FCM_SERVICE_ACCOUNT` for Android; `PUSH_APNS_KEY`, `PUSH_APNS_KEY_ID` and `PUSH_APNS_TEAM_ID` for iOS), documented with the server's integration guides. The credentials belong to the app identity that issued the device token, so only the publisher's deployment can push to the published app. Which notifications arrive by push is a per-class choice beside email, text and in-app in Profile and notifications, shown only when the server offers the `push` channel.

## Memory



Gradle, the Android emulator and the engine's type-checks are all memory hungry. On a 16 GB machine, do not run a Gradle build and a full type-check of the engine at the same time.



## Trying the version states on a device



The app reads the server's version policy (`GET /api/client/compat`) when a signed-in session starts and each time it returns to the

foreground. To see each state, point the app at a local engine and change that engine's settings:



| State | How to trigger it |

|---|---|

| Update available (dismissible banner, shown once per app version) | Set `NATIVE_RECOMMENDED_VERSION_ANDROID` (or `_IOS`) above the app version, restart the engine, bring the app to the foreground. |

| Update required (editing off, uploads continue) | Set `NATIVE_MIN_VERSION_ANDROID` above the app version. Set `NATIVE_DOWNLOAD_URL_ANDROID` to an https address to get the button. |

| Server version too old (nothing syncs, local work continues; editor writes answer that the server is too old) | Build the app with a higher `MIN_SERVER_CONTRACT_VERSION` in `src/auth/server-config.ts` than the engine's `SERVER_CONTRACT_VERSION`. |

| Server without the check for removed inspections (a notice, and that one check is skipped; everything else syncs) | Point the app at an engine whose `SERVER_CONTRACT_VERSION` is below `MIN_CONTRACT_FOR_RECONCILE` in `src/auth/server-config.ts` (or temporarily raise that constant above the engine's). The notice shows once per server and can be dismissed. |

| Test build expiry (iOS only) | Build with `APP_BUILT_AT` set to a UTC ISO instant 76 or more days ago, for example `APP_BUILT_AT=2026-07-01T00:00:00.000Z npm run build`. The warning only ever shows on iOS builds, and also on the lock, sign-in and server screens. |



## The inspection editor



The editor is `@inspectorhub/field-ui` (version in `package.json`), mounted by `src/ui/EditorScreen.tsx` over the device's own

data source. Tapping a row of the work list opens it. Its styles come from the package: `src/styles.css` imports `@inspectorhub/field-ui/theme.css`

and points Tailwind's `@source` at the package build, and Vite resolves the two third-party stylesheets the package imports. Check on a device:



| Area | How to check it |

|---|---|

| Back key | With a dialog or drawer open, back closes it; with none open, back returns to the work list; only on the work list does back leave the app. |

| Read-only | With an update required (see above) the editor shows a notice; commands, uploads and media saves are refused with "Editing is turned off until you update the app.". The editor is read-only (field-ui `readOnly`): no edits to the shared document, no host writes, write controls hidden; the data source's refusal stays as a second guard. |

| Removed inspection | Remove or quarantine the open inspection from another session and reconcile: the editor leaves for the list. |

| Equipment recall check | On an item with brand, model and serial attributes (a water heater, say), the equipment panel under the attributes decodes the manufacture year from the serial on the device, online or offline. "Check recalls" asks the server (`POST /api/equipment/recall-check`) and shows the verdict inline; offline the button is disabled with a needs-connection note and nothing is queued, and a server without the route reads as unavailable. |



## The shared hub surfaces

Sending a report or a text, the message thread, the contact dialog, the invoice status and
amount cells, the payments dialog (including its confirm before an amount over the balance is
recorded) and the on-site agreement signing dialog are `@inspectorhub/hub-ui` — the same surfaces the web app
renders, so the operation logic cannot drift between the phone and the desktop. The screens in
`src/ui/` supply the data, the words (`src/hub/hub-messages.ts`, generated from the engine
catalogue in both app languages) and the transport ports; the packages import no router and no
i18n runtime. Their styles ride the field-ui theme: `src/styles.css` points Tailwind's `@source`
at both package builds.

The two packages are published to npm and referenced with registry ranges in `package.json`,
like `@inspectorhub/field-ui`. The dictionary is the one generated piece: whenever the hub-ui
dependency moves, regenerate it from an engine checkout matching the installed hub-ui version
with `npm run hub-ui:messages -- --engine <path-to-engine-checkout>`, then `npm install` here,
and commit `package.json`, `package-lock.json` and `src/hub/hub-messages.ts` together.

## Trying Settings and the platform details on a device



Open Settings from the work list. Check each of these in the light and the dark scheme, on a phone and a tablet width, at font scale 1.3 and with

"Remove animations" on:



| Area | How to check it |

|---|---|

| Sync window | Choose 7, 30, then 14 days: one download starts per change, nothing disappears from the list, the choice survives a restart. |

| Back key and gesture | From Settings: a dialog closes first, then Settings returns to the list, then the app exits. On the server-address check and on a sign-in reached from the lock screen, back returns one step. |

| Notification question | On Android 13 or later, with a fresh install and one photo waiting to upload (offline), our explanation appears once; "Allow notifications" shows the system prompt; "Not now" never asks again and Settings shows the state. Turning notifications off in Android Settings and coming back updates the Notifications section. |

| Pull to refresh | At the top of the work list, drag down with one finger: the same download as the button. A drag that starts lower down only scrolls. |

| Haptics | A short vibration on the destructive confirmations, on a finished export and on signing out. |

| Open source | "Source code" and "Read the licence" open in the browser; the version and build date are shown. |

| Delete account | The row appears only when the server's compat answer carries an `accountUrl` (https). |



## End-to-end flows with Maestro



`maestro/` holds the device flows. They cover the screens that exist in this build: server setup and sign-in, the work list and its "Needs attention" panel, Settings (including "Photos not attached"), and the lock screen's two-step clear. They do not yet cover the inspection editor or the import entry; add flows for those when the device checks above have been done by hand.



| Flow | What it does |

|---|---|

| `01-sign-in.yaml` | Fresh install: enters the server address, allows plain http (debug builds only), connects, signs in on the engine's login page. |

| `02-seed-and-needs-attention.yaml` | Seeds demo rows from the development Diagnostics screen ("Seed demo data"), turns the network off, restarts the app and checks the work list and "Needs attention". |

| `03-settings-photos-not-attached.yaml` | Opens Settings and checks the "Photos not attached" section and its "Check again" button. |

| `04-lock-two-step-clear.yaml` | With the clock moved past the offline limit: the lock screen, then "Clear local data" asked twice, cancelled once and confirmed once. |



The flows depend on each other and must run in this order. `maestro/run-emulator.ps1` runs them and moves the emulator's clock for the last one (an emulator image without Play Store, so `adb root` works; the script always switches automatic date and time back on).



Run them against the emulator and a local engine:



1. Start the engine from your OpenInspection checkout with `NATIVE_CLIENT_ENABLED=1` in `.dev.vars` (port 8787) and have an account that can sign in without two-step verification.

2. Start the emulator (one at a time; it needs 2-4 GB, so never together with a Gradle build or an engine type-check) and install the debug build: `cap sync android`, `assembleDebug`, `adb install -r`.

3. In a PowerShell session:



```powershell

. .\scripts\dev-env.ps1

$env:OI_E2E_EMAIL = '<account on the local engine>'

$env:OI_E2E_PASSWORD = '<its password>'

.\maestro\run-emulator.ps1

```



The script runs `adb reverse tcp:8787 tcp:8787`, checks `http://localhost:8787/status`, and passes the account to Maestro as `-e` values. The account is read from the environment only; never put it in a flow or a file. A single flow can be run by hand with `maestro test -e SERVER_URL=http://localhost:8787 -e E2E_EMAIL=... -e E2E_PASSWORD=... maestro/01-sign-in.yaml`.



Notes from running them on the emulator: the runner pins adb and Maestro to the emulator, so a phone plugged in at the same time is left alone. The first sign-in after wiping the browser's data shows Chrome's first-run screen; dismiss it once by hand ("Use without an account"). The browser keeps the engine session between runs, so on later runs sign-in goes straight to the "Allow" page. In the Diagnostics page the WebView's accessibility bounds for elements far down the page do not match where they are drawn, so flow 02 brings "Seed demo data" into view with one slow swipe from the top of the page and taps it by screen position. If the emulator shows "System UI isn't responding" (low host memory), tap Wait and run the flow again.



The flows wait for elements to appear (`extendedWaitUntil`, `scrollUntilVisible`); none sleeps. A full run takes a few minutes once the emulator is up. Maestro needs JDK 21 (set by `dev-env.ps1`).



The ordered flows above are not run in CI (they need an account on a real engine); the golden flow G2 is, see "Android emulator in CI" below. `npm test` runs `src/maestro-flows.test.ts`, which checks that every flow is well formed, that each text it taps or waits for still exists in the app, and that no flow holds a credential. It does not run Maestro. The email, password and authorize strings come from the engine's own pages and are listed in that test.



## Android emulator in CI (G1 to G5)


`.github/workflows/android-emulator.yml` runs on pull requests and by hand (`gh workflow run android-emulator.yml --ref main`); **a push to main does not run it**, so a green main CI says nothing about these flows. It starts one emulator and runs four scripts in it (G1, G2, then G3 and G4, then G5, described below):



- **G1, the launch smoke** (`scripts/android-emulator-smoke.sh`): installs the debug APK with its assets bundled inside, as shipped, starts it, and requires the first screen ("Choose your server"), a live process and no crash.

- **G2, controlled sign-in** (`scripts/android-emulator-golden.sh` and `maestro/golden/g2-controlled-sign-in.yaml`): the work list with nothing waiting to upload and the status dot Online, reached through the fake engine's sign-in, which completes the browser step by itself.



Why two APKs: plain http is accepted only by a development bundle served by Vite (`import.meta.env.DEV`), never by a built bundle, and the fake engine is plain http. So the workflow builds the debug APK twice. The second time `cap sync android` runs with `OI_EMULATOR_DEV_SERVER=http://localhost:5173`, and `capacitor.config.ts` then sets `server: { url, cleartext: true }` so the WebView loads the Vite server running on the runner. The emulator reaches it through `adb reverse tcp:5173 tcp:5173` (and `tcp:8791` for the fake engine), which the golden script runs. The address is deliberately `localhost`, not the emulator's host alias `10.0.2.2`: only localhost is a secure context in the WebView, and the app calls `crypto.randomUUID` and `crypto.subtle` (device id, outbox, lease, photo cache), which do not exist on a plain-http origin that is not localhost. `localhost` is also a loopback host, so the app accepts the engine address `http://localhost:8791`. The config honours exactly that one value and nothing else; only this workflow sets it, and `src/release-workflows.test.ts` fails if any CI or release workflow mentions it. The release build, its manifest (no cleartext) and `capacitor.config.ts` without the variable are unchanged. The launch smoke installs the bundled APK and does not depend on any of the dev-server steps.



On the runner, before the emulator starts: the fake engine on `127.0.0.1:8791` with `--allow-origin http://localhost:5173`, and `vite --host 127.0.0.1 --port 5173`. G2 is not guarded: if the dev-server APK is missing, the job fails rather than skipping the flow. Maestro 2.12.0 comes from its release page (downloaded with retries), checked against a pinned SHA-256 before it is unpacked (to move the version, change `MAESTRO_VERSION` and `MAESTRO_SHA256` together).



G2 starts the app with `adb shell pm clear` and `start_app`, because Maestro's own launch does not bring the app to the front on some phones. `start_app` waits for the first screen and retries if clearing the old task races with launch; the flow has no `launchApp`. Evidence (Maestro report, logcat, screenshots, engine and Vite logs) is uploaded as `android-emulator-evidence`.


**Current CI status.** G2 has run successfully in CI, including on the Capacitor 9 migration branch and current `main` after it merged. A green G2 run proves the controlled sign-in path against the fake engine on the emulator image; it does not prove sign-in against a real hosted or self-hosted server, a physical device, or a release APK.


### G3 and G4: the photo taken offline, the restart, the upload, the thumbnail



`scripts/android-emulator-offline-photo.sh` runs after G2 in the same emulator session, on its **own fake engine** (port 8792, `--scenario inspection`, so insp-7 "77 Test Photo Lane" is on the work list). It needs its own because its flow switches the engine off, and the control server of that engine is the only thing that can do it: the workflow writes the control url the engine printed to `g3-control-url` and passes it in. The script, in order:



1. Switches the engine on (a leftover from an earlier run is written down, not assumed), clears the app, starts it, and runs **part A** (`maestro/golden/g3-a-offline-photo.yaml`): G2's sign-in through `runFlow`, download today's work, open the item, switch the engine **off** (a Maestro `runScript` calling `POST /__test__/unavailable`), add the fixture photo from the library through the system photo picker, and require the tile (it says UPLOADING), "1 photo" and "Can't reach the server".

2. Asks the engine whether anything was uploaded (`scripts/lib/engine-state.mjs <control> none-uploaded`). Nothing may have been: this is what proves the photo was taken offline. A control server that cannot be read fails this check; it is never read as "nothing".

3. Kills the app (`am force-stop`, and checks the process is gone), starts it again without clearing it, and runs **part B** (`g3-b-after-restart.yaml`): the work list, the item, the photo is still there and still UPLOADING. This is also **G4**: part B takes a screenshot of the tile (cropped on its UPLOADING badge, the node covers the whole tile) and the script judges it with `scripts/lib/thumbnail-check.mjs`: a photo has many distinct colours and mostly coloured pixels, an empty tile, a placeholder or a flat colour has one colour and almost none. The judgement does not depend on the crop's size or on exact pixels (it was 168 x 173 px on one emulator image and 168 x 171 on another, and Maestro's `assertScreenshot`, which was tried first, refuses two sizes); the real tiles measured 46 colours and 95 % coloured for the photo against 1 colour and under 3 % for the empty and the glyph tile. PNG decoding is `pngjs`.
4. Asks again that nothing was uploaded, then switches the engine on and waits up to 180 s for **exactly one** completed upload (`one-uploaded 180`). The same upload completing twice, a second upload, or an error logged by the engine fails it.



Before each flow the script waits for the app's first screen by its text (`scripts/lib/android-start-app.sh`) and, when it does not come within 90 s, saves a screenshot and the screen tree, stops the app and starts it again, up to three launches, each one a `::warning::`. This exists because a CI run handed Maestro an app that never drew its first screen and left nothing to explain it. The photo is put into the device's media index by the script, minutes before the flow opens the picker, and the script checks the index by a query: Maestro's own `addMedia` raced the index on API 34 and the picker listed nothing.

The photo is `maestro/fixtures/roof-photo.jpg`, a gradient with shapes, on purpose: a mostly white photo would make a placeholder look almost right (the first fixture did). The checker's thresholds and fixtures (`scripts/lib/fixtures/thumbnail-*.png`, real crops from emulator screenshots) are in `scripts/lib/thumbnail-check.test.ts`.


What is **not** covered: the photo picker is the Android 13+ system picker and the flow taps its newest tile (`Photo taken on…`), so a different picker (an older image, a vendor build) is not exercised; the camera (`Take photo`) is not; and "the app asked the engine for the thumbnail with its session" (the `photoRequests` list of the state endpoint) is not asserted, because this tile is drawn from the local copy, which is the point of G4.



Running it by hand on a machine with a phone attached: set `ANDROID_SERIAL=emulator-5554`, start the engine yourself (`node e2e/fake-engine/serve.mjs --host 127.0.0.1 --port 8792 --scenario inspection --allow-origin http://localhost:5173`; a fresh one for every run, because its counters are kept), run Vite with `--host 127.0.0.1` (the default `localhost` binds IPv6 only on Windows and `adb reverse` cannot reach it), and pass the printed control url.



### G5: a report that was published (read-only, "Edit and republish", the notice choice)

`scripts/android-emulator-published.sh` runs after G3 and G4 in the same emulator session, on a **third fake engine** (port 8793, `--scenario published`, so the seeded inspection insp-7 has a report published as version 3, locked). It has an engine of its own because the checks depend on that engine's counters (the publishes it has seen) and on the report's state, which a flow that ran before would have changed. The workflow writes the control url the engine printed to `g5-control-url` and passes it in. The script, in order:

1. Asks the engine whether it starts as expected: the report locked at version 3, no publishes (`scripts/lib/report-state.mjs <control> locked 3 '[]'`). A repeated run on the same engine would start from the end of the last one, so the start is checked rather than assumed.
2. Clears the app, starts it, and runs **part A** (`maestro/golden/g5-a-published-report.yaml`): sign in, download, open the inspection. The report is read-only and a banner names the version; "Edit and republish" opens it; a publish with nothing said answers "Nothing to publish".
3. Asks the engine what it saw: one publish, with no notice choice and the outcome `unchanged`, and the report still locked at version 3. The screen can say "queued" or "nothing changed" for a request that never went out, so the engine is the judge of what was sent.
4. Runs **part B** (`g5-b-republish-with-notice.yaml`) in the same app session: publish with a summary and the notice box ticked.
5. Asks the engine again: version 4, locked, and the second publish carried `notifyClient: true`, the summary and the outcome `new_version`. Then the logcat check: a `FATAL EXCEPTION` in the app's own process fails the run.

To run it locally, use the same pattern as G2 and G3: set `ANDROID_SERIAL` to the emulator, start a fresh engine (`node e2e/fake-engine/serve.mjs --host 127.0.0.1 --port 8793 --scenario published --allow-origin http://localhost:5173`; fresh for every run, because its counters are kept), run Vite with `--host 127.0.0.1`, install the dev-server APK, and run `bash scripts/android-emulator-published.sh <dev-server APK> http://localhost:8793 <the control url the engine printed> <output directory>`. `scripts/lib/android-scripts.test.ts` runs the script whole against stand-in `adb`, `maestro` and control server (a passing run, then a wrong start state, wrong publishes after part A, a failing part A and a crash in logcat), and `scripts/lib/report-state.test.ts` covers the engine questions.

What is **not** covered: iOS on the device itself (the same flow runs on the simulator in the `ios-simulator-published` CI job, see `docs/testing/ios-published-flow.md`; it is a required check); the real server's behaviour (the fake engine answers the way the contract in `docs/testing/fake-engine-contract.md` says the engine does, so a difference between the two is not seen here); the notice actually being delivered to a client (the engine's job, not the app's); and a report published by someone else while the app is open.

## Visual layout baselines



`e2e-electron/layout.visual.spec.ts` takes Playwright `toHaveScreenshot` shots of nine screen states: the work list, the editor, Settings, Settings bottom, the export dialog, and four blocking pages (database locked, encryption unavailable, unreadable, key lost). Each is taken in light and dark, at 1280 wide and at 480 wide, for 36 committed baselines. **It checks layout only**: a block that moved, overflowed or lost its theme. It does not say a screen is right, and it does not replace looking at the app. The app screens run in the real Electron window against the fake engine (the same harness as the other specs); the blocking pages are rendered from `e2e-electron/fixtures/blocking.html` through a Vite dev server in a Chromium page. Three texts that change between runs (the engine's random port, today's date under "Last verified", "Checked ... ago") are rewritten to fixed text before each shot.


The `visual` project in `e2e-electron/playwright.config.ts` runs it; the sharded `ci` project ignores it. Baselines live in `e2e-electron/visual-baselines/<screen>-<theme>-<width>-win32.png`. **They are made on the Windows CI runner and never on a developer machine**, because font rendering differs between machines and a baseline from another machine would fail every run. Do not commit images produced locally.



One-time procedure to create them:



1. Let the "Visual layout baselines" workflow run with no baselines committed. It generates a set on the runner and uploads it as the `visual-baselines-win32` artifact. A manual run (Actions, Run workflow, which needs this workflow file on the default branch) then passes with a warning; a pull request run **fails** with an explanation, after the upload, so a pull request can never go green without having been compared with anything. On the first pull request the failing run is therefore where the artifact comes from.

2. Download the artifact and look at every image once. This is the only human review of the baselines; a wrong layout accepted here stays accepted.

3. Put the PNGs in `e2e-electron/visual-baselines/` and commit them.

4. From then on the workflow compares on every pull request that touches `src/`, `electron/`, `e2e-electron/` or the renderer build files, and fails on any difference or missing image, uploading the expected, actual and diff images as `visual-diff-context`.



The job runs on `windows-2025`, not `windows-latest`, so a runner image change cannot shift the fonts unannounced. Moving to a newer image means regenerating every baseline by the procedure above, and reviewing them again.



To accept a deliberate layout change, delete the affected PNGs and push: with some baselines missing the comparison fails on the missing images and uploads what it found as `visual-diff-context`; to regenerate the whole set, delete every PNG so the workflow takes the no-baselines path above. Review the new images and commit them in the same change as the layout. Locally, `npx playwright test -c e2e-electron/playwright.config.ts --project=visual` shows whether the spec executes (run `node scripts/build-electron.mjs` first), but it writes images under `e2e-electron/visual-baselines/` that must not be committed: delete that folder afterwards. If your Playwright has no matching Chromium, set `OI_VISUAL_CHROMIUM` to an older Chromium executable for the blocking pages.



## Pre-push: tests related to your change



The type check runs before a commit, but vitest does not, so a change to shared code can reach CI red. Install the repo hooks once per clone:



```

npm run hooks:install

```



This points `core.hooksPath` at `.githooks` and marks the hooks executable (`chmod +x`), so a clone that lost the executable bit still works. `.gitattributes` keeps the hooks LF on Windows checkouts.



The `commit-msg` hook asks that a commit which changes code says an independent review of its diff came first: a line below the subject such as `Reviewed: independent read-only review of the staged diff, PASS WITH FIXES (fixes applied)` (at least 20 characters and 3 words, with a `PASS` or `PASS WITH FIXES` verdict), or `review-allow: <reason>` when a commit genuinely cannot be reviewed first. Documentation-only commits are exempt; `scripts/check-reviewed-trailer.mjs` has the full rules, and it records that a review happened without being able to prove it.



`.githooks/pre-push` runs `scripts/prepush-related-tests.mjs`. It diffs the pushed range (against the remote sha, or the merge-base with `origin/main` for a new branch) and runs `vitest related` on (five files at once by default; each file keeps its own isolated environment):



- the changed `.ts`/`.tsx` files under `src/`, `electron/` and `e2e/`;

- the field-ui contract test (`src/field/field-ui-contract.test.ts`) whenever `package.json`, `package-lock.json`, a vite/vitest/tsconfig file or a `scripts/*.mjs` file changed, because such a change can break tests that no import reveals (it says so when it does this; `npm test` is the full suite);

- the sibling tests of a deleted source file. Deleted files are reported as not covered, since a deleted file has no importers to follow.



It skips with a message when none of that changed. It prints `N test file(s) run, P/T tests passed, F failed, S skipped`, fails the push on a red test or a suite that cannot load, and says so loudly when no test file is related or every test was skipped, instead of reporting green.



**Speed.** The hook used to run one worker. On 8 logical CPUs, with one fixed set of 7 changed files that relate to 238 test files (4253 tests), it took 404 s with 1 worker, 211 s with 3, 166 s with 5 (about 2.1 GB at the peak) and 153 s with 7, so the default is `min(5, CPUs - 2)`. `OI_PREPUSH_WORKERS=<1..16> git push` overrides it; `1` restores the serial run for a machine that is busy with something heavy. `--no-isolate` was measured at 217 s but made 40 tests in 7 files fail by polluting each other, so it is not used.



The tests run on your working tree, so the hook refuses when the pushed commit is not `HEAD` or tracked files have uncommitted changes. `OI_SKIP_PREPUSH_VITEST=1 git push` is only for when the hook itself cannot run: it skips the tests and prints a warning listing the files that went untested. To preview a selection: `node scripts/prepush-related-tests.mjs src/export/copy.ts`.


## Script entry points

Developer tools under `scripts/` are registered in `package.json` and run with `npm run <name>`; pass tool arguments after `--`. Related variants share one entry point and take the variant as the first argument after `--`: `npm run build` builds the web client, and `npm run build -- dev`, `npm run build -- electron`, `npm run build -- electron-renderer` and `npm run build -- icons` build the development-mode web client, the Electron bundles, only the Electron renderer, and the app icons; `npm run build:heic` builds the Windows HEIC helper and `npm run build:heic -- e2e` the end-to-end test helper; `npm run check -- bundle`, `npm run check -- electron-bundle` and `npm run check -- electron-package` check the release web bundle, the Electron renderer bundle and the packaged Windows output; `npm run ios -- sync-version` and `npm run ios -- release-preflight` are the iOS version sync and release preflight; and `npm run api:types -- --check` checks the generated API types against the engine contract instead of rewriting them. Arguments after the variant are forwarded to the underlying tool. The remaining standalone tools keep their own names: `field-ui:upgrade`, `hub-ui:messages`, `serve:update-feed`, `smoke:installer`, `capture:blocking-screenshots` and `measure:electron-db-ipc`.

The remaining files under `scripts/` are deliberately not npm scripts. The Android emulator and iOS simulator shell scripts are CI entry points that workflows call directly with positional arguments, as is `scripts/install-google-services.mjs`, which the Android release workflow calls to install and verify the Firebase configuration. The reviewed-trailer and pre-push checks are called by the git hooks in `.githooks/`. The packaged Windows import smoke is manual only and must not gain an npm script or workflow caller; a test enforces that. `dev-env.ps1` is sourced into a PowerShell session rather than run as a child process. The HEIC fixture generators need platform tooling described beside the fixtures they regenerate. Everything under `scripts/lib/`, the `*.test.*` files, and the JSON, C++ and template files are libraries, tests, fixtures or inputs for the entry points above, not entry points themselves.
