import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync('src/pages/audience.astro', 'utf8');
const bootstrap = source.match(/<script is:inline>([\s\S]*?)<\/script>/)?.[1];
if (!bootstrap) throw new Error('Audience bootstrap missing');

function run(fragment: string, failRemoval = false) {
  const location = { hash: fragment, pathname: '/audience', search: '?not-retained=1' };
  const window: Record<string, unknown> = { location };
  const order: string[] = [];
  const history = {
    replaceState: vi.fn((state: unknown, _title: string, url: string) => {
      order.push('scrub');
      expect(window.__cynarioAudienceFragment).toBeUndefined();
      expect(state).toBeNull();
      expect(url).toBe('/audience');
      if (failRemoval) throw new Error('blocked');
      location.hash = '';
      location.search = '';
    }),
  };
  runInNewContext(bootstrap!, { window, history }, { timeout: 1000 });
  order.push('hydration');
  return { window, location, history, order };
}

describe('/audience secret-fragment bootstrap declarations', () => {
  it('scrubs the secret from address/history before handing bounded memory to hydration', () => {
    const result = run('#synthetic-invite');
    expect(result.location.hash).toBe('');
    expect(result.location.search).toBe('');
    expect(result.window.__cynarioAudienceFragment).toBe('#synthetic-invite');
    expect(result.order).toEqual(['scrub', 'hydration']);
    expect(result.history.replaceState).toHaveBeenCalledTimes(1);
  });

  it('removes oversized fragments without retaining them', () => {
    const result = run(`#${'x'.repeat(512)}`);
    expect(result.location.hash).toBe('');
    expect(result.window.__cynarioAudienceFragment).toBeUndefined();
  });

  it('does not hand off a fragment if address cleanup fails', () => {
    const result = run('#synthetic-invite', true);
    expect(result.window.__cynarioAudienceFragment).toBeUndefined();
  });

  it('keeps the classic scrub before every island/script and avoids shared layout/Scenario hydration', () => {
    expect(source.indexOf('<script is:inline>')).toBeLessThan(
      source.indexOf('<AudienceViewer client:only="svelte">')
    );
    const headBefore = source.slice(source.indexOf('<head>'), source.indexOf('<script is:inline>'));
    expect(headBefore).not.toMatch(/<script|<link[^>]+(?:preload|modulepreload)/);
    expect(source).not.toMatch(
      /SiteLayout|import\s+Layout|ScenarioPlayer|fetch\(|localStorage|sessionStorage|console\.|analytics|<script[^>]+src=/
    );
    expect(source).not.toMatch(/user-scalable\s*=\s*no|maximum-scale/);
    expect(source).toContain('name="referrer" content="no-referrer"');
  });

  it('the viewer deletes the one-time handoff and does not fall back to hash/query/persisted secrets', () => {
    const viewer = readFileSync('src/components/presenter/AudienceViewer.svelte', 'utf8');
    expect(viewer).toContain('delete handoff.__cynarioAudienceFragment');
    expect(viewer).not.toMatch(/location\.(hash|search)|localStorage|sessionStorage/);
    expect(viewer.indexOf('delete handoff.__cynarioAudienceFragment')).toBeLessThan(
      viewer.indexOf('session = createSession')
    );
    expect(viewer.match(/session\.join\(\)/g)).toHaveLength(1);
    expect(viewer).not.toContain('createAudienceHostSession');
  });
});
