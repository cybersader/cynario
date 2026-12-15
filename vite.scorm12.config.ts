import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from 'tailwindcss';
import { CONTROLLED_REVEAL_SCRIPT } from './src/lib/slides/revealAssets.generated';

function controlledRevealCsp() {
  const hash = createHash('sha256').update(CONTROLLED_REVEAL_SCRIPT).digest('base64');
  return {
    name: 'controlled-reveal-csp',
    transformIndexHtml(html: string) {
      return html.replace(
        "script-src 'self' 'wasm-unsafe-eval'",
        `script-src 'self' 'wasm-unsafe-eval' 'sha256-${hash}'`
      );
    },
  };
}

function packageRelativeFonts() {
  return {
    name: 'package-relative-fonts',
    enforce: 'post' as const,
    generateBundle(
      _options: unknown,
      bundle: Record<string, { type: string; source?: string | Uint8Array; code?: string }>
    ) {
      for (const output of Object.values(bundle)) {
        if (output.type === 'asset' && typeof output.source === 'string') {
          output.source = output.source
            .replaceAll('url(/fonts/', 'url(../fonts/')
            .replaceAll('url(../../../fonts/', 'url(../fonts/');
        }
        if (output.type === 'chunk' && typeof output.code === 'string') {
          output.code = output.code.replaceAll("url('/fonts/", "url('./fonts/");
        }
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [controlledRevealCsp(), svelte(), packageRelativeFonts()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  css: {
    postcss: { plugins: [tailwindcss()] },
  },
  publicDir: false,
  root: fileURLToPath(new URL('./src/learning/scorm12', import.meta.url)),
  build: {
    outDir: fileURLToPath(new URL('./dist-scorm12', import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('./src/learning/scorm12/index.html', import.meta.url)),
      },
      output: {
        hashCharacters: 'hex',
        entryFileNames: 'runtime/entry-[hash].js',
        chunkFileNames: 'runtime/[hash].js',
        assetFileNames: (assetInfo) =>
          assetInfo.names.some((name) => name.endsWith('.css'))
            ? 'runtime/styles-[hash][extname]'
            : 'runtime/[hash][extname]',
      },
    },
  },
});
