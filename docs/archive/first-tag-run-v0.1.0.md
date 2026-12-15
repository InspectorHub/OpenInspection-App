# First tag run (v0.1.0, 2026-10-29) — archived

Historical record moved out of `docs/guides/release.md`. It describes the first tag run only; for the current published release and download assets see the root `README.md`.

## First tag run (`v0.1.0`, 2026-10-29)

The Android `verify`, `build`, `sign` and `release` jobs all passed. The signed APK passed v2/v3 signature verification and reports
`versionName` `0.1.0` and `versionCode` `1000`. Certificate SHA-256:
`5a320a607b0be568400c23fce6daf61b1bdd4f4defb5a3e015a1cd5a7825d738`. APK SHA-256:
`76a04984235dec02221688dbfdbd112258715d1bdd4e58fba2d7de6bee1f2c64`. The GitHub Release is a draft; compare the certificate with
the offline record before publishing.

The iOS `verify` job passed, but `testflight` is waiting for its protected environment. No Apple signing or upload was approved or
performed because the Apple credentials and variables are not configured.


