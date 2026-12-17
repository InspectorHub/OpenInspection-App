# OpenInspection App

The native client for [OpenInspection](https://github.com/InspectorHub/OpenInspection): the inspector's mobile workbench. Android and iOS use Capacitor; Windows uses Electron. The field editor is offline-first — inspectors capture data without a network and sync when one is available — and the workbench around it (schedule, rescheduling and reassignment, booking a new inspection, inspection detail, sending or retracting a report, collecting the client's agreement signature on site, messages with clients and agents including file attachments, contacts, notifications and push registration, invoices with payment requests and recording payments taken on site, and the recycle bin) works online against the server, showing the last saved copy of the schedule and an inspection's detail when the server cannot be reached. Workbench writes refuse clearly offline instead of queueing. Push delivery also needs the server and platform setup described in [docs/guides/development.md](docs/guides/development.md); without it nothing arrives and the in-app inbox is unaffected.

- App ID: `io.inspectorhub.app`
- Stack: Vite, React 19, TypeScript, Capacitor 9
- API types are generated from the engine's [native contract](https://github.com/InspectorHub/OpenInspection/blob/main/contracts/native-contract.openapi.json)

## Downloads and platforms

The current published release is [v0.1.2](https://github.com/InspectorHub/OpenInspection-App/releases/tag/v0.1.2). This page describes `main`: the mobile-workbench expansion above (and the staff sign-in below) is on `main` and is **not in the v0.1.2 downloads** — `package.json` still carries version 0.1.2, and no release containing the workbench has been cut yet.

| Platform | Availability | Minimum version |
|---|---|---|
| Windows | Download `InspectorHub-Setup-0.1.2.exe` from the release; verify it against `SHA256SUMS-windows` | Windows 10 22H2 or later, x64 |
| Android | Download `InspectorHub-0.1.2.apk` from the release; verify it against `SHA256SUMS` | Android API 26 |
| iOS | TestFlight, invite only; there is no public App Store download or IPA in the GitHub release | iOS 16 |
| macOS / Linux | No packaged desktop build | — |

On first run, the app defaults to the hosted InspectorHub service at `https://app.inspectorhub.io`. You can instead enter the HTTPS address of a self-hosted OpenInspection deployment.

## Who can sign in

**Owner**, **manager**, **inspector**, and **staff** (office staff) accounts can sign in to the app. Staff get the same four workbench tabs (Work, Calendar, Messages, More), with the online order list on Work instead of the offline work list, and without the offline download, editor, publish or retract actions, which belong to field roles. The other workbench surfaces stay subject to the server's permissions: for example the recycle bin is refused for staff, recording a payment needs the company-finance permission, and on-site agreement signing is gated like sending the agreement. **Agent** accounts cannot sign in: after signing in on the server's page, the app refuses the account with "This account type cannot use the app." That is expected, not a password or server problem — agents use the web report links instead.

The complete tenant data-package export, restore, and guided move tools are desktop-only and are available in the Windows app under Settings. They are not available in the Android or iOS app.

## Getting started

Use Node.js 24.24.0 (pinned in `.nvmrc`); `package.json` also allows `^24.15.0` or `>=26.0.0`.

```
npm ci
npm run typecheck
npm test
npm run build
npm run cap:sync
```

Regenerate API types with `OPENINSPECTION_CONTRACT=<path or URL> npm run api:types`.

Local setup for Android, iOS, and Windows is in [docs/guides/development.md](docs/guides/development.md). Cutting a release is in [docs/guides/release.md](docs/guides/release.md).

## License

AGPL-3.0. See [LICENSE](LICENSE).
