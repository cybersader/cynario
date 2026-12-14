import * as milestones from '@/lib/telemetry/milestones';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { createScenario } from '@/lib/storage';
import type { Scenario } from '@/types/scenario';

import ScormExportSheet, {
  type ScormExportApi,
  type ScormPreflightReport,
} from './ScormExportSheet.svelte';

let cleanup: (() => void) | null = null;
const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;

function fixtureScenario(): Scenario {
  const scenario = createScenario('Incident Response Drill');
  scenario.nodes[0].data.sceneMode = 'decision';
  scenario.nodes.push({
    id: 'ending',
    type: 'outcome',
    position: { x: 200, y: 0 },
    data: { title: 'Contained', content: 'Resolved', sceneMode: 'quiz', outputs: [] },
  });
  return scenario;
}

function readyReport(overrides: Partial<ScormPreflightReport> = {}): ScormPreflightReport {
  return {
    ok: true,
    contentKind: 'scenario',
    sceneCount: 2,
    modes: [
      { label: 'Decision', count: 1 },
      { label: 'Quiz', count: 1 },
    ],
    assetCount: 2,
    assetBytes: 2048,
    packageClosed: true,
    unsupportedDependencies: [],
    errors: [],
    ...overrides,
  };
}

function api(report = readyReport()): ScormExportApi & {
  preflight: ReturnType<typeof vi.fn>;
  build: ReturnType<typeof vi.fn>;
} {
  return {
    preflight: vi.fn().mockResolvedValue(report),
    build: vi.fn().mockResolvedValue({
      blob: new Blob(['zip'], { type: 'application/zip' }),
      filename: 'incident-response-drill.scorm12.zip',
      sha256: 'a'.repeat(64),
      compressedBytes: 4321,
      versions: {
        packageFormat: 'cynario-learning-package/1',
        adapter: 1,
        resumeCodec: 1,
        runtime: '0.9.0-alpha.1',
      },
    }),
  };
}

function renderSheet(exportApi: ScormExportApi, scenario = fixtureScenario()) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScormExportSheet as never, {
    target,
    props: {
      open: true,
      content: { kind: 'scenario', scenario },
      api: exportApi,
    },
  });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

function buttonByText(target: ParentNode, text: string): HTMLButtonElement {
  const button = [...target.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
    candidate.textContent?.replace(/\s+/g, ' ').trim().includes(text)
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  return button;
}

function radio(target: HTMLElement, value: string): HTMLInputElement {
  const input = target.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`);
  if (!input) throw new Error(`Missing radio: ${value}`);
  return input;
}

function selectRadio(target: HTMLElement, value: string) {
  radio(target, value).click();
  flushSync();
}

beforeEach(() => {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => 'blob:scorm-package'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.restoreAllMocks();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: originalCreateObjectUrl,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: originalRevokeObjectUrl,
  });
});

describe('ScenarioBuilder SCORM export wiring', () => {
  it('reuses the protected-source confirmation before opening the LMS sheet', () => {
    const source = readFileSync(resolve('src/components/ScenarioBuilder.svelte'), 'utf8');
    const handler = source.slice(
      source.indexOf('async function handleExportForLms()'),
      source.indexOf(
        'async function handleExport()',
        source.indexOf('async function handleExportForLms()')
      )
    );

    expect(handler).toContain('getScenarioProvenance(scenario.id)');
    expect(handler).toContain("title: 'Export this protected-source scenario for an LMS?'");
    expect(handler).toContain('The SCORM ZIP contains plaintext Scenario prose and media');
    expect(handler.indexOf('confirmAction')).toBeLessThan(
      handler.indexOf('showScormExport = true')
    );
  });
});

describe('ScormExportSheet', () => {
  it('shows the fixed target, focused preflight, resume, and plaintext disclosures', async () => {
    const exportApi = api();
    const target = renderSheet(exportApi);

    await vi.waitFor(() => expect(target.textContent).toContain('Self-contained'));
    const copy = target.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(copy).toContain('SCORM 1.2 (single activity)');
    expect(copy).toContain('Incident Response Drill');
    expect(copy).toContain('2 total: Decision 1, Quiz 1');
    expect(copy).toContain('2 (2 KB)');
    expect(copy).toContain(
      'Exact portable resume is available only while the complete validated checkpoint fits within 4,096 ASCII characters.'
    );
    expect(copy).toContain(
      'Same-browser recovery, when available, is separate and is not portable SCORM resume.'
    );
    expect(copy).toContain('The ZIP gives the LMS plaintext Scenario prose and packaged media.');
    expect(copy).toContain('Exact suspend state may include captured input');
    expect(copy).not.toContain('Moodle');
    expect(copy).not.toContain('Cornerstone');
    expect(copy).not.toContain('Knowledge App');
  });

  it('requires an explicit coherent score policy and sends it to mocked preflight', async () => {
    const exportApi = api();
    const target = renderSheet(exportApi);
    await vi.waitFor(() => expect(exportApi.preflight).toHaveBeenCalled());
    expect(exportApi.preflight).toHaveBeenLastCalledWith({
      content: expect.objectContaining({ kind: 'scenario' }),
      scorePolicy: { kind: 'none' },
    });

    selectRadio(target, 'percentage');
    await vi.waitFor(() =>
      expect(exportApi.preflight).toHaveBeenLastCalledWith({
        content: expect.objectContaining({ kind: 'scenario' }),
        scorePolicy: { kind: 'percentage' },
      })
    );

    selectRadio(target, 'bounded-points');
    await vi.waitFor(() =>
      expect(target.querySelectorAll<HTMLInputElement>('input[type="number"]')).toHaveLength(2)
    );
    const inputs = target.querySelectorAll<HTMLInputElement>('input[type="number"]');
    inputs[0].value = '10';
    inputs[0].dispatchEvent(new InputEvent('input', { bubbles: true }));
    inputs[1].value = '10';
    inputs[1].dispatchEvent(new InputEvent('input', { bubbles: true }));
    inputs[1].dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    flushSync();

    expect(target.textContent).toContain('Maximum points must be greater than minimum points.');
    expect(buttonByText(target, 'Download SCORM package').disabled).toBe(true);

    inputs[1].value = '50';
    inputs[1].dispatchEvent(new InputEvent('input', { bubbles: true }));
    inputs[1].dispatchEvent(new FocusEvent('blur', { bubbles: true }));
    await vi.waitFor(() =>
      expect(exportApi.preflight).toHaveBeenLastCalledWith({
        content: expect.objectContaining({ kind: 'scenario' }),
        scorePolicy: { kind: 'bounded-points', min: 10, max: 50 },
      })
    );
  });

  it('blocks download and renders actionable package validation errors', async () => {
    const exportApi = api(
      readyReport({
        ok: false,
        packageClosed: false,
        unsupportedDependencies: ['Remote HTTPS video in Scene “Briefing”'],
        errors: [
          {
            message: 'Package contains a remote video',
            detail: 'Upload the video to Cynario or remove it, then run preflight again.',
            path: 'nodes[0].data.video.src',
          },
        ],
      })
    );
    const target = renderSheet(exportApi);

    await vi.waitFor(() => expect(target.textContent).toContain('Fix these before exporting'));
    const copy = target.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(copy).toContain('Remote HTTPS video in Scene “Briefing”');
    expect(copy).toContain('Package contains a remote video');
    expect(copy).toContain('Upload the video to Cynario or remove it');
    expect(buttonByText(target, 'Download SCORM package').disabled).toBe(true);
    expect(exportApi.build).not.toHaveBeenCalled();
  });

  it('re-runs strict preflight, downloads all-or-nothing, and reports the artifact receipt', async () => {
    const completed = vi.spyOn(milestones, 'exportCompleted');
    let downloadedFilename = '';
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloadedFilename = this.download;
    });
    const exportApi = api();
    const target = renderSheet(exportApi);
    await vi.waitFor(() =>
      expect(buttonByText(target, 'Download SCORM package').disabled).toBe(false)
    );

    buttonByText(target, 'Download SCORM package').click();

    await vi.waitFor(() => expect(exportApi.build).toHaveBeenCalledTimes(1));
    expect(exportApi.preflight).toHaveBeenCalledTimes(2);
    expect(exportApi.build).toHaveBeenCalledWith({
      content: expect.objectContaining({ kind: 'scenario' }),
      scorePolicy: { kind: 'none' },
      preflight: expect.objectContaining({ ok: true, packageClosed: true }),
    });
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:scorm-package');
    expect(completed.mock.calls).toEqual([['scorm', 3]]);
    expect(downloadedFilename).toBe('incident-response-drill.scorm12.zip');

    await vi.waitFor(() => expect(target.textContent).toContain('Package downloaded'));
    const copy = target.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(copy).toContain('incident-response-drill.scorm12.zip');
    expect(copy).toContain('a'.repeat(64));
    expect(copy).toContain('4 KB');
    expect(copy).toContain('cynario-learning-package/1, adapter 1, codec 1');
  });

  it('keeps unknown content kinds visible and fail-closed without surfacing unbuilt choices', async () => {
    const exportApi = api(
      readyReport({
        ok: false,
        contentKind: 'knowledge-app',
        sceneCount: 0,
        modes: [],
        assetCount: 0,
        assetBytes: 0,
        packageClosed: false,
        errors: [{ message: 'Unsupported learning content kind: knowledge-app' }],
      })
    );
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(ScormExportSheet as never, {
      target,
      props: {
        open: true,
        content: { kind: 'knowledge-app', title: 'Future content' },
        api: exportApi,
      },
    });
    flushSync();
    cleanup = () => {
      unmount(component);
      target.remove();
    };

    await vi.waitFor(() =>
      expect(target.textContent).toContain('Unsupported learning content kind')
    );
    expect(buttonByText(target, 'Download SCORM package').disabled).toBe(true);
    expect(target.querySelector('select')).toBeNull();
    expect(target.textContent).not.toContain('Choose content type');
  });
});
