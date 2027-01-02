import tseslint from 'typescript-eslint';

/**
 * Minimal lint: unused variables/imports only, matching the OpenInspection
 * engine repo's rule options. The code-quality bot flags exactly this class
 * of issue, so CI runs the same check the bot does instead of finding out
 * about it after the merge.
 *
 * Everything else is off for now; broader rules can be enabled later
 * without changing this file's shape.
 */
export default tseslint.config(
  // Build output and generated trees are not ours to lint; the bundled
  // disable comments inside them reference rules this config does not define
  // for those files. `npm run lint` runs `eslint .`, so this list is what
  // keeps the whole-tree scan on the tracked sources (Electron, both e2e
  // trees, the root configs and the Maestro script included).
  {
    ignores: [
      'dist/**',
      'dist-electron/**',
      'test-results/**',
      'release-win/**',
      'android/app/build/**',
      'android/build/**',
      'android/.gradle/**',
      'android/capacitor-cordova-android-plugins/**',
      'android/app/src/main/assets/public/**',
      'ios/App/Pods/**',
      'ios/App/App/public/**',
      'ios/DerivedData/**',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      'no-unused-vars': 'off',
      // A leading underscore names a deliberately unused binding: an argument,
      // a destructured key being omitted, or a loop variable only counted.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    rules: {
      'no-unused-vars': 'error',
    },
  },
);
