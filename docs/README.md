# Documentation index

The root [`README.md`](../README.md) is the single source for the current
published release, download assets, platform availability and minimum
versions, and the Node.js version. Other documents link to it instead of
restating those facts; dependency versions live in `package.json`.

## Guides

- [Development](guides/development.md) — local setup for Android, Windows,
  and iOS, device debugging, end-to-end flows, and visual baselines.
- [Releasing the native app](guides/release.md) — release workflows,
  versioning, signing, and store/TestFlight configuration.

## Behaviour

- [UX contract](behaviour/ux-contract.md) — verified user-visible routes,
  Settings behaviour, and interaction rules.
- [Saving photos to the device gallery](behaviour/photo-gallery.md) — where
  the gallery copy goes per platform, measurements, and licences.
- [`DESIGN.md`](../DESIGN.md) — design tokens and visual conventions
  (kept at the repository root, where design tooling looks for it).

## Testing

- [Keeping the fake engine and the real engine's contract in step](testing/fake-engine-contract.md)
- [iOS simulator: published-report flow](testing/ios-published-flow.md)

## Project

- [Contributing](../CONTRIBUTING.md)
- [Agent guide](../AGENTS.md)
- [Branding](../branding/README.md) — app icon source and generation.

## Archive

Historical records, kept for provenance. They describe the state at the
time and are not current facts; each one points at the current source.

- [First tag run (v0.1.0, 2026-10-29)](archive/first-tag-run-v0.1.0.md)
- [Windows HEIC probe and measured facts (2026-10)](archive/windows-heic-probe-2026-10.md)

## Component notes

- [Windows HEIC helper](../native/win-heic-helper/README.md)
- [Synthetic HEIC fixtures](../src/media/heic/fixtures/README.md)
- [Apple HDR HEIC sample](../e2e-electron/fixtures/third-party/apple-hdr-heic/README.md)
- [CapApp-SPM](../ios/App/CapApp-SPM/README.md) — generated Capacitor Swift package host.
