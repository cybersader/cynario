import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDeck } from './slides/parseDeck';
import { renderDeckSurfaceHtml } from './slides/renderDeck';
import { SLIDES_RUNTIME_ASSETS } from './slides/revealAssets.generated';
import { CONTROLLED_REVEAL_SCRIPT, REVEAL_JS } from './slides/revealAssets';

const root = process.cwd();

function cloudflareCsp(): string {
  const source = readFileSync(resolve(root, 'public/_headers'), 'utf8');
  const match = /^\s*Content-Security-Policy:\s*(.+)$/m.exec(source);
  if (!match) throw new Error('Cloudflare Content-Security-Policy was not found');
  return match[1].trim();
}

function nginxCsp(): string {
  const source = readFileSync(resolve(root, 'nginx-security-headers.conf'), 'utf8');
  const match = /add_header Content-Security-Policy "([^"]+)" always;/.exec(source);
  if (!match) throw new Error('nginx Content-Security-Policy was not found');
  return match[1].trim();
}

function scriptHash(body: string): string {
  return `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`;
}

function directiveTokens(policy: string, name: string): string[] {
  const directive = policy
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === name || part.startsWith(`${name} `));
  if (!directive) throw new Error(`${name} directive was not found`);
  return directive.split(/\s+/).slice(1);
}

describe('production security headers', () => {
  it('serves freshness metadata uncached, preserves nginx security headers and returns real missing-file responses', () => {
    const cloudflare = readFileSync(resolve(root, 'public/_headers'), 'utf8');
    expect(cloudflare).toMatch(/\/build-info\.json\s+Cache-Control: no-store/);
    const nginx = readFileSync(resolve(root, 'nginx.conf'), 'utf8');
    const route = /location = \/build-info\.json \{([^}]+)\}/.exec(nginx)?.[1] ?? '';
    expect(route).toContain('Cache-Control "no-store" always');
    expect(route).toContain('include /etc/nginx/snippets/security-headers.conf');
    expect(route).toContain('try_files $uri =404');
    expect(route).not.toContain('/index.html');
    // Cloudflare's static 404 disables its implicit SPA fallback when a file is absent.
    expect(readFileSync(resolve(root, 'src/pages/404.astro'), 'utf8')).toContain('Page not found');
  });
  it('revalidates plain text distribution notices under the normal security headers', () => {
    const cloudflare = readFileSync(resolve(root, 'public/_headers'), 'utf8');
    for (const path of ['/LICENSE.txt', '/THIRD-PARTY-NOTICES.txt']) {
      expect(cloudflare).toContain(
        `${path}\n  Content-Type: text/plain; charset=utf-8\n  Cache-Control: no-cache`
      );
    }
    const nginx = readFileSync(resolve(root, 'nginx.conf'), 'utf8');
    const route = nginx
      .split('location ~ ^/(LICENSE|THIRD-PARTY-NOTICES)\\.txt$ {')[1]
      ?.split('}')[0];
    expect(route).toContain('default_type text/plain;');
    expect(route).toContain('Cache-Control "no-cache" always');
    expect(route).toContain('include /etc/nginx/snippets/security-headers.conf');
    expect(route).toContain('try_files $uri =404');
  });
  it('keeps Cloudflare and nginx CSP policies identical', () => {
    expect(nginxCsp()).toBe(cloudflareCsp());
  });

  it('permits only the narrow WebAssembly compiler token required by Argon2id', () => {
    const tokens = directiveTokens(cloudflareCsp(), 'script-src');
    expect(tokens).toContain("'wasm-unsafe-eval'");
    expect(tokens).not.toContain("'unsafe-eval'");
    expect(tokens.filter((token) => token === "'wasm-unsafe-eval'")).toHaveLength(1);
  });

  it('allows only local and Blob-backed media playback', () => {
    const tokens = directiveTokens(cloudflareCsp(), 'media-src');
    expect(tokens).toEqual(["'self'", 'blob:']);
    expect(tokens).not.toContain('https:');
    expect(tokens).not.toContain('data:');
  });

  it('allows HTTPS fetches and secure collaboration sockets without permitting insecure WebSockets', () => {
    const tokens = directiveTokens(cloudflareCsp(), 'connect-src');
    expect(tokens).toEqual(["'self'", 'https:', 'wss:']);
    expect(tokens).not.toContain('ws:');
  });

  it('allows exactly the two YouTube origins Video Mode needs, and nothing wider', () => {
    // Owner decision 2026-08-16. The player frame is cross-origin and sealed;
    // the API script runs in this origin and is the part that was weighed. A
    // Scenario author still cannot run code — they control only the video URL,
    // which videoScene.ts validates, and the API URL is hardcoded.
    const script = directiveTokens(cloudflareCsp(), 'script-src');
    expect(script).toContain('https://www.youtube.com');
    // No wildcard or scheme-wide escalation crept in alongside it.
    expect(script).not.toContain('https:');
    expect(script).not.toContain('*');
    expect(script.filter((t) => t.startsWith('http'))).toEqual(['https://www.youtube.com']);

    const frame = directiveTokens(cloudflareCsp(), 'frame-src');
    expect(frame).toEqual([
      "'self'",
      'https://www.youtube-nocookie.com',
      'https://www.youtube.com',
    ]);
  });

  it('keeps remote images out even though remote video is now allowed', () => {
    // The img-src rationale is independent: a remote <img> auto-loads with zero
    // clicks, whereas the video path is behind the Load video consent gate.
    const img = directiveTokens(cloudflareCsp(), 'img-src');
    expect(img).toEqual(["'self'", 'data:', 'blob:']);
    expect(img).not.toContain('https:');
  });

  it('supports both Slides deliveries under unchanged strict script and font policy', () => {
    const deck = parseDeck('# Controlled surface');
    const position = { horizontal: 0, vertical: 0 };
    const inline = renderDeckSurfaceHtml(deck, position);
    expect(inline).toContain(`<script>${CONTROLLED_REVEAL_SCRIPT}</script>`);
    expect(inline).not.toMatch(/<(?:script|link)[^>]+(?:src|href)=/);
    const html = renderDeckSurfaceHtml(deck, position, {
      runtimeDelivery: 'external',
      surfacePolicy: 'ordinary',
    });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('style, script:not([src])')).toBeNull();
    expect(doc.querySelector('script')?.getAttribute('src')).toBe(
      `/runtime/${SLIDES_RUNTIME_ASSETS.controlled}`
    );

    const script = directiveTokens(cloudflareCsp(), 'script-src');
    expect(script).toContain(scriptHash(CONTROLLED_REVEAL_SCRIPT));
    expect(script).not.toContain(scriptHash(REVEAL_JS));
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(directiveTokens(cloudflareCsp(), 'font-src')).toEqual(["'self'", 'data:']);
  });

  it('authorizes the early live-capability fragment stripper without unsafe-inline', () => {
    const tokens = directiveTokens(cloudflareCsp(), 'script-src');
    expect(tokens).toContain("'sha256-6A1oY1HpwIWD6QvIsr6RJnkiqyH8kn+WIRp+VmR/M6Q='");
    expect(tokens).not.toContain("'unsafe-inline'");
  });

  it('preserves fixed sources and the controlled runtime when regenerating hashes', () => {
    const source = readFileSync(resolve(root, 'scripts/csp-hashes.mjs'), 'utf8');
    expect(source).toContain('"\'wasm-unsafe-eval\'"');
    expect(source).toContain('https://www.youtube.com');
    expect(source).toContain('CONTROLLED_REVEAL_SCRIPT');
    expect(source).toContain('nginx-security-headers.conf');
  });
});
