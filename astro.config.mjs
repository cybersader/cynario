import { defineConfig } from 'astro/config';
import svelte from '@astrojs/svelte';
import tailwind from '@astrojs/tailwind';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { loadEnv } from 'vite';
import { RELAY_REQUIRED_ENV, assertRelayRequiredFlag } from './src/lib/p2p/relayRequiredFlag.ts';

// Fail the build on an unrecognized PUBLIC_CYNARIO_RELAY_REQUIRED (a typo must
// never ship a deploy that silently shares directly). Reads .env files the
// same way Vite does, plus the process environment.
for (const value of [
  process.env[RELAY_REQUIRED_ENV],
  loadEnv('production', process.cwd(), '')[RELAY_REQUIRED_ENV],
  loadEnv('development', process.cwd(), '')[RELAY_REQUIRED_ENV],
]) {
  assertRelayRequiredFlag(value);
}

// One config evaluation supplies both prerendered manifest and client bundle,
// including production builds from a Docker context without .git.
const buildId = randomUUID();

// ── Version single-source-of-truth ──
// package.json is the one place the version lives; we inject it (plus the short
// commit hash) into the bundle at build time via Vite `define`. src/lib/version.ts
// reads these constants. Git may be absent (CI tarball, no .git) — fail soft to 'dev'.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8'));
let gitHash = 'dev';
try {
  gitHash =
    execSync('git rev-parse --short=12 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim() || 'dev';
} catch {
  gitHash = 'dev';
}

// https://astro.build/config
export default defineConfig({
  site: 'https://cynar.io',
  integrations: [svelte(), tailwind()],
  output: 'static',
  // The Astro dev toolbar floats at the bottom and gets in the way on mobile — off.
  devToolbar: { enabled: false },
  // Markdown (the /docs content collection) uses dual Shiki themes: github-light
  // renders inline, github-dark rides in CSS variables. DocsLayout swaps to the
  // dark vars under the `.dark` class, so code blocks follow the theme toggle.
  markdown: {
    shikiConfig: {
      themes: { light: 'github-light', dark: 'github-dark' },
      wrap: false,
    },
  },
  build: {
    assets: 'assets',
  },
  // Bind the dev/preview server to all interfaces so other tailnet devices
  // (phone, laptop) can reach it over Tailscale — both Level 0 (raw port,
  // http://<host>.<tailnet>.ts.net:4321/) and Level 1 (HTTPS root proxy via
  // `tailscale serve 4321`). Without this, Astro binds 127.0.0.1 only and the
  // phone gets nothing regardless of Tailscale. The CLI `--host 0.0.0.0` does
  // the same, but baking it in means dev.bat works even without the flag.
  server: {
    host: true,
    port: 4321,
  },
  vite: {
    // Build-time constants read by src/lib/version.ts (see above).
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __GIT_HASH__: JSON.stringify(gitHash),
      __BUILD_ID__: JSON.stringify(buildId),
    },
    optimizeDeps: {
      // Pre-bundle the Scene editor's LAZY deps up front. AiryEditor is a dynamic
      // import, so its dependency chain isn't seen during Vite's initial cold scan;
      // discovering them on first open triggers a mid-session re-optimize + full
      // page reload that can drop the just-loaded editor chunk (the transient
      // "editor failed to load" the Retry button now recovers from). Listing them
      // here bundles them at boot so the first Scene open is stable. Derived from
      // the editor subtree's runtime imports — sanitize (marked, dompurify), the
      // remark/unified markup chain, Markdoc, the formula parser (jsep), and the
      // CodeMirror packages the source editor pulls in. (type-only imports like
      // `hast` are intentionally omitted — they carry no runtime module.)
      include: [
        'marked',
        'dompurify',
        'jsep',
        '@markdoc/markdoc',
        'unified',
        'remark-parse',
        'remark-rehype',
        'remark-wiki-link',
        'rehype-stringify',
        '@codemirror/state',
        '@codemirror/view',
        '@codemirror/commands',
        '@codemirror/search',
        '@codemirror/autocomplete',
        'minisearch',
        '@codemirror/lang-json',
        '@codemirror/lang-markdown',
        '@codemirror/theme-one-dark',
      ],
      exclude: ['trystero'],
    },
    server: {
      watch: {
        usePolling: true, // Fixes WSL file watching
        interval: 1000,
        // Never watch agent worktrees (full repo copies under .claude/worktrees,
        // each with its own dist/ + node_modules) or build output — polling them
        // melts the dev server on WSL (8-min type-gen, transport disconnects).
        ignored: ['**/.claude/**', '**/dist/**', '**/.astro/**'],
      },
      // Allow the Docker browser AND any Tailscale MagicDNS host. When the app
      // is reached via the `tailscale serve` HTTPS root proxy, Vite sees the
      // tailnet hostname in the Host header and would otherwise reject it with
      // "host not allowed". `.ts.net` covers every tailnet device.
      allowedHosts: ['host.docker.internal', '.ts.net'],
    },
  },
});
