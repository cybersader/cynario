import eslint from '@eslint/js';
import tseslint from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import sveltePlugin from 'eslint-plugin-svelte';
import svelteParser from 'svelte-eslint-parser';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default [
  eslint.configs.recommended,
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      '.astro/**',
      '*.config.*',
      'scripts/**',
      'src/lib/slides/vendor/slides-ng/**',
    ],
  },
  {
    files: ['src/lib/homeInteractions.js', 'src/lib/phoneMenu.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      '@typescript-eslint': tseslint,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      // `no-undef` is wrong for TypeScript (typescript-eslint's own guidance):
      // the base rule doesn't know TS types/DOM interfaces (`ParentNode`,
      // `Element`, …) or ambient globals and flags them as undefined. `tsc` /
      // astro-check already catch genuinely-undefined refs. Off avoids the
      // false positives that bite every re-staged .ts file using a DOM type.
      'no-undef': 'off',
    },
  },
  {
    files: ['**/*.svelte'],
    languageOptions: {
      parser: svelteParser,
      parserOptions: {
        parser: tsParser,
      },
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      svelte: sveltePlugin,
      '@typescript-eslint': tseslint,
    },
    rules: {
      ...sveltePlugin.configs.recommended.rules,
      // Use the TS-aware unused-vars rule (as the **/*.ts block does): the base
      // `no-unused-vars` flags param NAMES in typed callback-prop signatures
      // (`onFoo?: (id: T) => void`), which aren't real bindings — a false
      // positive that bit every re-staged .svelte file with typed props.
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // Same as the .ts block: `no-undef` is wrong for TS-parsed .svelte files
      // (DOM types / ambient globals); tsc + astro-check cover real undefined refs.
      'no-undef': 'off',
    },
  },
  {
    // Vitest component tests + Svelte rune modules (*.svelte.{js,ts}) use Svelte 5
    // runes, which the compiler provides as ambient globals — declare them so
    // `no-undef` doesn't flag `$state`/`$derived`/… in a plain-.ts test harness
    // (e.g. a mount() test that builds reactive props). Without this, any test
    // file using a rune fails eslint the moment it is re-staged.
    files: ['**/*.test.ts', '**/*.svelte.js', '**/*.svelte.ts'],
    languageOptions: {
      globals: {
        $state: 'readonly',
        $derived: 'readonly',
        $effect: 'readonly',
        $props: 'readonly',
        $bindable: 'readonly',
        $inspect: 'readonly',
        $host: 'readonly',
      },
    },
  },
  prettier,
];
