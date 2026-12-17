# Vendored hub packages

`inspectorhub-hub-ui-*.tgz` and `inspectorhub-shared-ui-*.tgz` are packed
builds of `@inspectorhub/hub-ui` and `@inspectorhub/shared-ui`, referenced
from `package.json` with `file:` so `npm ci` installs them identically in
CI and on any machine. They are carried this way only because the
packages are not published to npm yet; a link to a sibling checkout would
not resolve outside this machine.

Refresh them (and the generated message dictionary) from an
OpenInspection engine checkout:

```sh
npm run hub-ui:vendor -- --engine <path-to-engine-checkout>
npm install
```

Commit `vendor/`, `package.json`, `package-lock.json` and
`src/hub/hub-messages.ts` together. Once the packages are published,
replace the two `file:` entries in `package.json` with the registry
ranges, delete this directory and `scripts/vendor-hub-ui.mjs`, and keep
the dictionary.
