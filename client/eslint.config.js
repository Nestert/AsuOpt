const eslint = require('@eslint/js');
const ts = require('typescript-eslint');
const globals = require('globals');
const hooks = require('eslint-plugin-react-hooks');
module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'coverage/**', 'src/__mocks__/**'] },
  eslint.configs.recommended,
  { files: ['src/**/*.{ts,tsx}', 'e2e/**/*.ts', '*.ts', '*.mts'], languageOptions: {
    parser: ts.parser, globals: { ...globals.browser, ...globals.node, ...globals.jest },
    parserOptions: { ecmaVersion: 2022, sourceType: 'module', ecmaFeatures: { jsx: true } },
  }, plugins: { '@typescript-eslint': ts.plugin, 'react-hooks': hooks }, rules: {
    'no-unused-vars': 'off', '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true }],
    'react-hooks/exhaustive-deps': 'warn', 'no-undef': 'off', 'no-empty': ['error', { allowEmptyCatch: true }],
  } },
];
