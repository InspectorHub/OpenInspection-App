# OpenInspection App agent guide

This repository contains the native client for Android, iOS, and Windows: an offline-first field editor inside an online-first mobile workbench (schedule, booking, inspection detail, report delivery, on-site agreement signing, messages with attachments, contacts, notifications and push registration, invoices and payments, and the recycle bin). It is not a field-only tool: owner, manager, inspector and staff accounts sign in (staff get the online order list and no editor actions; agents cannot sign in). See `DESIGN.md` for the positioning and which surfaces are offline-first versus online-first with a read cache.

## Commands

- `npm ci` installs the locked dependencies.
- `npm run typecheck` checks the renderer, the Electron main process, and the test/tooling TypeScript (e2e specs, script tests, the Electron builder test and Vite config) with separate tsconfigs.
- `npm test` runs the Vitest suite.
- `npm run build` type-checks and builds the web client.
- `npm run check -- bundle` checks the release bundle for development-only UI.
- `npm run test:docs-claims` tests the Markdown claim checker; `npm run lint:docs-claims` enforces its numeric baseline.
- `npm run api:types -- --check <contract-url-or-path>` checks generated API types against an engine contract.

CI is authoritative for the full platform matrix. Check [docs/guides/development.md](docs/guides/development.md) for local setup, Android, Windows, iOS, and platform-specific limitations. The root [README.md](README.md) is the product entry point and the single source for release, download, platform-minimum, and Node.js facts; [docs/README.md](docs/README.md) indexes all documentation. Link to those instead of restating the facts.

## Boundaries

- Keep browser-rendered code in `src/` free of Node.js and Electron imports. Follow the import boundaries tested in `src/electron-boundaries.test.ts` and use the narrow preload bridge for desktop capabilities.
- Do not commit credentials, tokens, real user data, or machine-specific paths. Use synthetic test data and local environment files for machine-specific values.
- Preserve offline-first behavior in the editor and encrypted local storage. Workbench reads may show a labelled cached copy offline; workbench writes must refuse clearly offline, never queue silently. Treat import, export, sync, and deletion as data-sensitive paths; update their tests and user documentation when behavior changes.
- Keep generated API types in sync with the OpenInspection engine contract; edit their source generator or contract inputs rather than hand-editing generated output.
- Local SQLite schema changes go through the versioned `MIGRATIONS` list in `src/platform/schema.ts`. Keep versions contiguous; add a new version for post-release columns, and make statements safe to retry after an interrupted upgrade.
- The server address form uses an `onSubmit` handler. Programmatic submission must call `requestSubmit()`; `form.submit()` bypasses that handler.

## Documentation and changes

Update the relevant platform guide when setup, supported behavior, limitations, or user-facing workflows change. If documentation does not apply, explain why in the pull request. Markdown path and `npm run` references are checked by `lint:docs-claims`; reduce the baseline only when fixing existing stale claims.

Use the repository's existing test and review conventions. Pull requests should state user impact, verification performed, platform coverage, and documentation status. Do not publish, tag, or merge a release from an agent task.
