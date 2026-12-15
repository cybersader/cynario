import { version, commitHash } from './version';
import { cleanTelemetryUrl, getDeployConfig } from './deployConfig';

export const PUBLIC_ISSUE_TRACKER_URL = 'https://github.com/cybersader/cynario/issues';

// The public Marketplace form never receives Scenario data or feedback tracker overrides.
export const SCENARIO_SUBMISSION_URL = `${PUBLIC_ISSUE_TRACKER_URL}/new?template=scenario_submission.yml`;

export type IssueForm = 'bug' | 'feature';

const issueTemplates: Record<IssueForm, string> = {
  bug: 'bug_report.yml',
  feature: 'feature_request.yml',
};

/** Only build metadata leaves the app; no Scenario or browser state is included. */
export function buildIssueUrl(form: IssueForm = 'bug'): string {
  const params = new URLSearchParams({
    template: issueTemplates[form],
    version: `${version} (${commitHash})`,
  });
  return `${PUBLIC_ISSUE_TRACKER_URL}/new?${params}`;
}

/** Arbitrary extraBody is intentionally ignored: it cannot prove absence of Scenario content. */
export function resolveIssueUrl(form: IssueForm = 'bug', _extraBody?: string): string | null {
  const configured = getDeployConfig()?.telemetry?.issueUrl;
  if (configured === null) return null;
  if (configured === undefined) return buildIssueUrl(form);
  if (!cleanTelemetryUrl(configured)) return null;
  const url = new URL(configured);
  url.searchParams.set('template', issueTemplates[form]);
  url.searchParams.set('version', `${version} (${commitHash})`);
  return url.href.length <= 4000 ? url.href : null;
}
