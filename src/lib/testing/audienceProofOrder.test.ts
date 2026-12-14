import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { ENABLE_HOSTED_AUDIENCE_EXCEPTION_DIAGNOSTIC } from '../../../scripts/audience-csp-browser-suite';
import { RAW_DEPLOY_CONFIG } from '../../../scripts/csp-config-fixture';
import { hostedAudienceNativeExceptionEnabled } from './audienceNativeExceptionDiagnostics';

const builderFilename = fileURLToPath(
  new NodeURL('../../../scripts/production-csp-builder.ts', import.meta.url)
);
if (statSync(builderFilename).size > 256 * 1024)
  throw new Error('Production CSP builder source exceeds extraction bound');
const builderSource = ts.createSourceFile(
  builderFilename,
  readFileSync(builderFilename, 'utf8'),
  ts.ScriptTarget.Latest,
  true
);

function executeBrowserProofsArrow(): ts.ArrowFunction {
  const matches: ts.ArrowFunction[] = [];
  function visit(node: ts.Node): void {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'executeBrowserProofs' &&
      node.initializer &&
      ts.isArrowFunction(node.initializer)
    )
      matches.push(node.initializer);
    ts.forEachChild(node, visit);
  }
  visit(builderSource);
  if (matches.length !== 1) throw new Error('Expected one executeBrowserProofs arrow');
  return matches[0];
}

const actualArrow = executeBrowserProofsArrow();
const actualSource = actualArrow.getText(builderSource);
const transpiledExecute = ts.transpileModule(`const executeBrowserProofs = ${actualSource};`, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.None,
  },
}).outputText;

const ADMITTED_ENV = Object.freeze({
  GITHUB_ACTIONS: 'true',
  GITHUB_EVENT_NAME: 'pull_request',
  GITHUB_REF: 'refs/pull/27/merge',
});
const VIEWPORTS = Object.freeze([
  Object.freeze({ width: 1280, height: 900, label: 'desktop' }),
  Object.freeze({ width: 390, height: 844, label: 'mobile' }),
]);
const CASE_LABELS = Object.freeze([
  'App freshness and explicit incomplete export',
  'direct Builder',
  'Scenario-change lazy review',
  'Your scenarios → Playground',
  'Marketplace → Fork fresh copy',
  'Presenter → stable participant handshake',
  'direct participant fails closed',
]);
const BASE_ORDER = Object.freeze([
  ...VIEWPORTS.flatMap((viewport) => CASE_LABELS.map((label) => `case:${viewport.label}:${label}`)),
  'framing',
  'native-unload',
  'presentation-audit',
]);

type ExecuteBrowserProofs = () => Promise<void>;

function harness(options?: {
  enabled?: boolean;
  env?: Record<string, string | undefined>;
  audienceFailure?: Error;
}): { execute: ExecuteBrowserProofs; events: string[]; audience: ReturnType<typeof vi.fn> } {
  const events: string[] = [];
  const audience = vi.fn(async () => {
    events.push('audience');
    if (options?.audienceFailure) throw options.audienceFailure;
  });
  const bindings = {
    hostedAudienceNativeExceptionEnabled,
    ENABLE_HOSTED_AUDIENCE_EXCEPTION_DIAGNOSTIC:
      options?.enabled ?? ENABLE_HOSTED_AUDIENCE_EXCEPTION_DIAGNOSTIC,
    process: { env: options?.env ?? ADMITTED_ENV },
    runAudienceCspSuite: audience,
    browser: Object.freeze({}),
    APP_ORIGIN: 'https://app.invalid',
    productionHeaders: Object.freeze({}),
    readFileSync: vi.fn(),
    distPath: vi.fn(),
    contentType: vi.fn(),
    VIEWPORTS,
    RAW_DEPLOY_CONFIG,
    freshnessAndExportCase: vi.fn(),
    runCase: vi.fn(
      async (_browser, viewport: (typeof VIEWPORTS)[number], _headers, label: string) => {
        events.push(`case:${viewport.label}:${label}`);
      }
    ),
    provePresenterRoutesCannotBeFramed: vi.fn(async () => {
      events.push('framing');
    }),
    runPresentationAuditNativeUnloadProbe: vi.fn(async () => {
      events.push('native-unload');
    }),
    runPresentationAuditCspSuite: vi.fn(async () => {
      events.push('presentation-audit');
    }),
  };
  const names = Object.keys(bindings);
  const factory = new Function(...names, `${transpiledExecute}\nreturn executeBrowserProofs;`) as (
    ...values: unknown[]
  ) => ExecuteBrowserProofs;
  return {
    execute: factory(...Object.values(bindings)),
    events,
    audience,
  };
}

describe('production CSP audience proof order', () => {
  it('runs the admitted audience proof first exactly once and then continues every existing gate', async () => {
    expect(ENABLE_HOSTED_AUDIENCE_EXCEPTION_DIAGNOSTIC).toBe(false);
    expect((actualSource.match(/hostedAudienceNativeExceptionEnabled\s*\(/g) ?? []).length).toBe(1);
    expect((actualSource.match(/runAudienceCspSuite\s*\(/g) ?? []).length).toBe(1);

    const proof = harness({ enabled: true });
    await proof.execute();

    expect(proof.events).toEqual(['audience', ...BASE_ORDER]);
    expect(proof.audience).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['disabled flag', false, ADMITTED_ENV],
    ['nonmatching admission', true, { ...ADMITTED_ENV, GITHUB_REF: 'refs/pull/28/merge' }],
  ])('restores the original order exactly once for %s', async (_label, enabled, env) => {
    const proof = harness({ enabled, env });
    await proof.execute();

    expect(proof.events).toEqual([...BASE_ORDER, 'audience']);
    expect(proof.audience).toHaveBeenCalledTimes(1);
  });

  it('preserves an admitted audience failure and prevents every later gate', async () => {
    const failure = new Error('audience-first-failure');
    const proof = harness({ audienceFailure: failure, enabled: true });

    await expect(proof.execute()).rejects.toBe(failure);
    expect(proof.events).toEqual(['audience']);
    expect(proof.audience).toHaveBeenCalledTimes(1);
  });
});
