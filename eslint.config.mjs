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
  // Build output is generated; the bundled disable comments inside it
  // reference rules this config does not define for those files.
  { ignores: ['dist/**', 'dist-electron/**'] },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['scripts/**/*.mjs', 'scripts/**/*.js'],
    rules: {
      'no-unused-vars': 'error',
    },
  },
);
