import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildIssueUrl, resolveIssueUrl, PUBLIC_ISSUE_TRACKER_URL } from './issueLink';
import { __setDeployConfigForTest } from './deployConfig';

afterEach(() => __setDeployConfigForTest(null));

describe('deploy issue links', () => {
  it('falls back, hides or uses the configured issue base', () => {
    expect(resolveIssueUrl()).toBe(buildIssueUrl());
    __setDeployConfigForTest({ telemetry: { issueUrl: null } });
    expect(resolveIssueUrl()).toBeNull();
    expect(buildIssueUrl()).toContain(PUBLIC_ISSUE_TRACKER_URL);
    __setDeployConfigForTest({ telemetry: { issueUrl: 'https://issues.example/new' } });
    expect(resolveIssueUrl()).toContain('https://issues.example/new?');
  });
  it('never includes arbitrary supplied body or scenario state', () => {
    const url = resolveIssueUrl('bug', 'CANARY_SCENARIO_TITLE #CANARY_SHARE_KEY');
    expect(url).not.toContain('CANARY');
    expect(url!.length).toBeLessThanOrEqual(4000);
  });
  it('rejects invalid and oversized custom URLs even if the config cache is bypassed', () => {
    __setDeployConfigForTest({ telemetry: { issueUrl: 'javascript:alert(1)' } });
    expect(resolveIssueUrl()).toBeNull();
    __setDeployConfigForTest({
      telemetry: { issueUrl: 'https://example.com/' + 'x'.repeat(5000) },
    });
    expect(resolveIssueUrl()).toBeNull();
  });
});

vi.mock('./version', () => ({
  version: '0.9.0-alpha.1',
  commitHash: 'abc1234',
}));

describe('public issue link', () => {
  it('opens the public bug form with only the app version and commit prefilled', () => {
    expect(PUBLIC_ISSUE_TRACKER_URL).toBe('https://github.com/cybersader/cynario/issues');
    expect(buildIssueUrl()).toBe(
      'https://github.com/cybersader/cynario/issues/new?template=bug_report.yml&version=0.9.0-alpha.1+%28abc1234%29'
    );
  });

  it.each([
    ['bug', 'bug_report.yml'],
    ['feature', 'feature_request.yml'],
  ] as const)('selects the exact %s form with only build metadata', (form, template) => {
    expect(buildIssueUrl(form)).toBe(
      `https://github.com/cybersader/cynario/issues/new?template=${template}&version=0.9.0-alpha.1+%28abc1234%29`
    );
    const url = new URL(buildIssueUrl(form));
    expect([...url.searchParams.entries()]).toEqual([
      ['template', template],
      ['version', '0.9.0-alpha.1 (abc1234)'],
    ]);
    expect(url.hash).toBe('');
  });
});
