import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync('src/pages/privacy.astro', 'utf8');
const copy = source.replace(/\s+/g, ' ');
const layout = readFileSync('src/layouts/SiteLayout.astro', 'utf8');
const docs = readFileSync('src/content/docs/self-hosting.md', 'utf8');

describe('public privacy page', () => {
  it('uses the shared layout, one heading and labelled sections without extra scripts', () => {
    expect(source).toContain('<SiteLayout');
    expect(source.match(/<h1\b/g)).toHaveLength(1);
    expect(source).not.toMatch(/<main\b|<script\b|client:|<iframe\b/);
    const sections = [...source.matchAll(/<section\b[^>]*>/g)];
    expect(sections).toHaveLength(6);
    for (const [section] of sections) expect(section).toContain('aria-labelledby=');
  });

  it('explains local content, default-off telemetry and separately consented reports and replays', () => {
    for (const text of [
      'localStorage, IndexedDB',
      'OPFS',
      'AES-256-GCM',
      '#fragment',
      'zero outbound telemetry requests',
      'preview the exact data before sending',
      'App version and build commit',
      'route template',
      'operating-system family',
      'viewport size class',
      'Allowlisted event codes',
      'never include scenario content, titles, variables or URLs',
      'separate, explicit consent',
      'non-sensitive or demo scenarios only',
      'Cloudflare Pages',
      'DDoS',
      'Google Search Console and Bing',
      'DNS records only',
      'adds no scripts to pages',
    ]) {
      expect(copy).toContain(text);
    }
  });

  it('links the footer and related guidance', () => {
    expect(layout).toContain("['Security', '/security'],\n      ['Privacy', '/privacy']");
    expect(source).toContain('href="/security"');
    expect(source).toContain('href="/docs/self-hosting"');
  });

  it('documents the optional runtime channels without conflating them with learner records', () => {
    for (const text of [
      'Telemetry, diagnostics, and feedback (off by default)',
      '/config.json',
      'Preserve log',
      'posthog',
      'umami',
      'plausible',
      'webhook',
      'web3forms',
      'formspree',
      'feedbackUrl',
      'issueUrl',
      'jamUrl',
      'sentry-envelope',
      'Bugsink',
      'GlitchTip',
      '"issueUrl": null',
      'SCORM 1.2',
      '.cynario-result',
    ]) {
      expect(docs).toContain(text);
    }
  });
});
