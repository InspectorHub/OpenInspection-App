#!/usr/bin/env node
// scripts/vendor-hub-ui.mjs
//
// Refresh the vendored @inspectorhub/hub-ui and @inspectorhub/shared-ui
// tarballs under vendor/, and the hub message dictionary in
// src/hub/hub-messages.ts, from a local OpenInspection engine checkout.
//
// Why vendored tarballs: the two packages are not published to npm yet, and
// a file: link to a sibling checkout cannot resolve in CI (or on another
// machine). A packed tarball committed in this repo installs identically
// everywhere with plain `npm ci`. Once the packages are published, replace
// the two file: entries in package.json with the registry ranges (for
// example "~0.1.0"), delete vendor/, and delete this script; the dictionary
// stays, regenerated from the engine catalogue as below.
//
// Usage:
//   npm run hub-ui:vendor -- --engine <path-to-engine-checkout>
//
// Then run `npm install` here to refresh package-lock.json, and commit
// vendor/, package.json, package-lock.json and src/hub/hub-messages.ts
// together. The engine checkout must be on the commit whose packages this
// app should carry; the script builds both packages there before packing.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PACKAGES = ['shared-ui', 'hub-ui'];

function fail(message) {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const engineFlag = args.indexOf('--engine');
const engineArg = engineFlag === -1 ? undefined : args[engineFlag + 1];
if (engineArg === undefined) fail('usage: npm run hub-ui:vendor -- --engine <path-to-engine-checkout>');
const engine = resolve(engineArg);
for (const pkg of PACKAGES) {
  if (!existsSync(join(engine, 'packages', pkg, 'package.json'))) {
    fail(`no packages/${pkg} under ${engine} — point --engine at an OpenInspection checkout`);
  }
}
if (!existsSync(join(engine, 'messages', 'en'))) fail(`no messages/en under ${engine}`);

function npm(argv, cwd) {
  return execFileSync('npm', argv, { cwd, encoding: 'utf8', shell: true }).trim();
}

// Build in the engine checkout, then pack into vendor/. Old tarballs go
// first so a version bump never leaves two copies behind.
const vendorDir = join(ROOT, 'vendor');
mkdirSync(vendorDir, { recursive: true });
for (const name of readdirSync(vendorDir)) {
  if (/^inspectorhub-(hub-ui|shared-ui)-.*\.tgz$/.test(name)) rmSync(join(vendorDir, name));
}
const tarballs = {};
for (const pkg of PACKAGES) {
  console.log(`building @inspectorhub/${pkg} in the engine checkout…`);
  npm(['run', 'build', '-w', `@inspectorhub/${pkg}`], engine);
  const packed = npm(['pack', '--pack-destination', vendorDir, '--silent'], join(engine, 'packages', pkg));
  tarballs[pkg] = packed.split(/\r?\n/).at(-1);
  console.log(`packed vendor/${tarballs[pkg]}`);
}

// Point package.json at the fresh tarballs, keeping the dependency order.
const pkgJsonPath = join(ROOT, 'package.json');
const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
pkgJson.dependencies['@inspectorhub/hub-ui'] = `file:vendor/${tarballs['hub-ui']}`;
pkgJson.dependencies['@inspectorhub/shared-ui'] = `file:vendor/${tarballs['shared-ui']}`;
pkgJson.dependencies = Object.fromEntries(Object.entries(pkgJson.dependencies).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(pkgJsonPath, `${JSON.stringify(pkgJson, null, 2)}\n`);

// The dictionary: every key the hub-ui surfaces read, in both app
// languages, projected from the engine's own message catalogue. The
// package carries no catalogue, so this file is the app's copy; regenerate
// it here whenever the vendored packages move.
const keyLines = ['hub-messages.ts', 'hub-messages-rest.ts'].flatMap((file) =>
  readFileSync(join(engine, 'packages', 'hub-ui', 'src', file), 'utf8').split('\n'),
);
const keys = [];
for (const line of keyLines) {
  const match = /^ {2}([a-z0-9_]+):/.exec(line);
  if (match) keys.push(match[1]);
}
if (keys.length === 0) fail('no dictionary keys found in the engine hub-ui package');

function catalogue(locale) {
  const dir = join(engine, 'messages', locale);
  const entries = {};
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.json')) Object.assign(entries, JSON.parse(readFileSync(join(dir, name), 'utf8')));
  }
  return entries;
}

function entry(key, value) {
  if (typeof value !== 'string') fail(`message ${key} is missing or not a string in the engine catalogue`);
  const placeholders = [...value.matchAll(/\{([a-zA-Z_]+)\}/g)].map((m) => m[1]);
  if (placeholders.length === 0) return `  ${key}: () => ${JSON.stringify(value)},`;
  const body = value
    .split(/(\{[a-zA-Z_]+\})/g)
    .map((part) => {
      const placeholder = /^\{([a-zA-Z_]+)\}$/.exec(part);
      return placeholder ? `\${String(params.${placeholder[1]})}` : part.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
    })
    .join('');
  return `  ${key}: (params) => \`${body}\`,`;
}

function dictionary(name, locale) {
  const cat = catalogue(locale);
  return [`const ${name}: HubMessages = {`, ...keys.map((key) => entry(key, cat[key])), '};'].join('\n');
}

const generated = `// Generated by scripts/vendor-hub-ui.mjs from the engine message catalogue
// (messages/en and messages/es-419). Do not edit by hand: refresh the
// vendored packages with \`npm run hub-ui:vendor -- --engine <checkout>\`
// and this file is regenerated with them.
//
// Every user-facing string the @inspectorhub/hub-ui surfaces render, in the
// app's two languages. The package imports no i18n runtime; the host
// injects this dictionary through HubUiProvider, so a language change
// re-renders the shared surfaces with the rest of the shell.
import type { HubMessages } from '@inspectorhub/hub-ui';
import type { AppLanguage } from '../ui/appearance';

${dictionary('ENGLISH', 'en')}

${dictionary('SPANISH', 'es-419')}

export function hubMessagesFor(language: AppLanguage): HubMessages {
  return language === 'es' ? SPANISH : ENGLISH;
}
`;
writeFileSync(join(ROOT, 'src', 'hub', 'hub-messages.ts'), generated);
console.log(`wrote src/hub/hub-messages.ts (${keys.length} keys, English and Spanish)`);
console.log('next: npm install here, then commit vendor/, package.json, package-lock.json and src/hub/hub-messages.ts together');
