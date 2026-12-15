import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  // Compile .svelte files so component-render smoke tests can mount the real
  // editor tree (catches throws that pure-logic + astro-check never exercise).
  plugins: [svelte({ compilerOptions: { dev: false } })],
  resolve: {
    // mirror the `@/* -> src/*` alias so non-type value imports resolve in tests
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    // resolve Svelte to its client build so `mount()` works under jsdom
    conditions: ['browser'],
  },
  test: {
    // jsdom gives DOMPurify a DOM to sanitize against + a DOM for mount()
    environment: 'jsdom',
    setupFiles: ['./src/testSetup.ts'],
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // Match the two CPUs assigned to a hosted runner container.
    maxWorkers: 2,
    testTimeout: 120000,
    hookTimeout: 120000,
    teardownTimeout: 120000,
  },
});
