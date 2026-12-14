import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import FeedbackDialog from './FeedbackDialog.svelte';
import SiteFeedbackTrigger from './SiteFeedbackTrigger.svelte';
import { __setDeployConfigForTest, type DeployConfigTelemetry } from '@/lib/deployConfig';
import { buildDiagnosticReport, recordDiagnostic } from '@/lib/telemetry';
import { diagnosticBuffer } from '@/lib/telemetry/ringBuffer';
import { getBetaReplayOptIn, getBetaTelemetryOptIn } from '@/lib/telemetry/preferences';

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];
const fetcher = vi.fn();
const copy = vi.fn();
function configure(telemetry: DeployConfigTelemetry) {
  __setDeployConfigForTest({ telemetry });
}
async function settle() {
  await tick();
  await tick();
  flushSync();
}
async function renderDialog(onClose = vi.fn(), returnFocusTo?: HTMLElement) {
  const target = document.createElement('div');
  document.body.append(target);
  const component = mount(FeedbackDialog as never, { target, props: { onClose, returnFocusTo } });
  mounted.push({ component, target });
  flushSync();
  await settle();
  return target;
}
function button(target: HTMLElement, text: string) {
  return [...target.querySelectorAll('button')].find((item) => item.textContent?.trim() === text)!;
}
function fill(target: HTMLElement, selector: string, value: string) {
  const input = target.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}
function attach(target: HTMLElement) {
  target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
  flushSync();
}

beforeEach(() => {
  __setDeployConfigForTest(null);
  localStorage.clear();
  diagnosticBuffer.clear();
  fetcher.mockReset().mockResolvedValue(new Response('{}', { status: 200 }));
  copy.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('fetch', fetcher);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: false });
  // jsdom has no native dialog top layer; browser focus trapping requires browser proof.
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
afterEach(async () => {
  for (const { component, target } of mounted.splice(0)) {
    await unmount(component);
    target.remove();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('FeedbackDialog', () => {
  it('defaults to offline Copy with no sending, settings or automatic requests', async () => {
    const target = await renderDialog();
    expect(button(target, 'Send feedback')).toBeUndefined();
    expect(target.textContent).not.toContain('Beta settings');
    expect(target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    button(target, 'Copy report').click();
    await settle();
    expect(copy).toHaveBeenCalledWith(JSON.stringify(buildDiagnosticReport(), null, 2));
    expect(target.textContent).toContain('Report copied.');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('previews exact diagnostic JSON and sends that snapshot only after explicit Send under GPC', async () => {
    configure({ feedback: { provider: 'webhook', endpoint: 'https://intake.example/feedback' } });
    Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: true });
    recordDiagnostic('storage_error', { operation: 'write', reason: 'quota' });
    const expected = buildDiagnosticReport();
    const target = await renderDialog();
    expect(button(target, 'Send feedback').disabled).toBe(true);
    fill(target, 'textarea', 'Export clips the footer');
    fill(target, 'input[type="email"]', 'reply@example.test');
    attach(target);
    expect(target.querySelector('pre')!.textContent).toBe(JSON.stringify(expected, null, 2));
    recordDiagnostic('uncaught_error', { kind: 'error' });
    button(target, 'Send feedback').click();
    await settle();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(payload.diagnostics).toEqual(expected);
    expect(payload.replyEmail).toBe('reply@example.test');
    expect(payload.message).toBe('Export clips the footer');
    expect(getBetaTelemetryOptIn()).toBe(false);
    expect(target.textContent).toContain('Feedback sent. Thank you.');
  });

  it('copies message and checked diagnostic JSON without an endpoint', async () => {
    const target = await renderDialog();
    fill(target, 'textarea', 'Please improve PDF spacing');
    attach(target);
    button(target, 'Copy report').click();
    await settle();
    expect(copy).toHaveBeenCalledWith(
      `bug: Please improve PDF spacing\n\n${target.querySelector('pre')!.textContent}`
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps offline HTTP hosts working with the legacy clipboard fallback', async () => {
    copy.mockRejectedValue(new Error('Insecure context'));
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: vi.fn(() => true),
    });
    const target = await renderDialog();
    button(target, 'Copy report').click();
    await settle();
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(target.textContent).toContain('Report copied.');
  });

  it('provides a selectable preview if both clipboard routes are blocked', async () => {
    copy.mockRejectedValue(new Error('Denied'));
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: vi.fn(() => false),
    });
    const target = await renderDialog();
    button(target, 'Copy report').click();
    await settle();
    expect(target.textContent).toContain('Select and copy the report below.');
    expect(target.querySelector('pre')).not.toBeNull();
  });

  it('hides GitHub links when issueUrl is null and preserves configured external links', async () => {
    configure({
      issueUrl: null,
      feedbackUrl: 'https://internal.example/feedback',
      jamUrl: 'https://jam.example/record',
    });
    const target = await renderDialog();
    expect(target.textContent).not.toContain('Open GitHub issue');
    expect(target.querySelector('a[href="https://internal.example/feedback"]')).not.toBeNull();
    expect(target.querySelector('a[href="https://jam.example/record"]')).not.toBeNull();
  });

  it('persists separate usage and replay opt-ins without sending or recording', async () => {
    configure({
      usage: { provider: 'webhook', endpoint: 'https://intake.example/usage' },
      replay: { provider: 'rrweb-local', optInOnly: true, masking: 'strict' },
    });
    const target = await renderDialog();
    const toggles = target.querySelectorAll<HTMLInputElement>('section input');
    expect(toggles).toHaveLength(2);
    toggles[0].click();
    toggles[1].click();
    flushSync();
    expect(getBetaTelemetryOptIn()).toBe(true);
    expect(getBetaReplayOptIn()).toBe(true);
    expect(target.textContent).toContain('No recorder is implemented');
    const second = await renderDialog();
    expect(
      [...second.querySelectorAll<HTMLInputElement>('section input')].every(
        (input) => input.checked
      )
    ).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('sends diagnostics alone only after the report is attached and previewed', async () => {
    configure({
      usage: { provider: 'none', key: 'public-key' },
      errors: { provider: 'posthog', endpoint: 'https://intake.example' },
    });
    const target = await renderDialog();
    expect(button(target, 'Send diagnostics')).toBeUndefined();
    attach(target);
    expect(target.querySelector('pre')!.textContent).toBe(
      JSON.stringify(buildDiagnosticReport(), null, 2)
    );
    button(target, 'Send diagnostics').click();
    await settle();
    const payload = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(payload.api_key).toBe('public-key');
    expect(payload.event).toBe('diagnostic_report');
    expect(target.textContent).toContain('Diagnostics sent.');
  });

  it('does not attach diagnostics unless checked and enforces message and email bounds', async () => {
    configure({ feedback: { provider: 'webhook', endpoint: 'https://intake.example/feedback' } });
    const target = await renderDialog();
    expect(target.querySelector('textarea')!.maxLength).toBe(2000);
    expect(target.querySelector<HTMLInputElement>('input[type="email"]')!.maxLength).toBe(254);
    fill(target, 'textarea', 'A suggestion');
    button(target, 'Send feedback').click();
    await settle();
    const payload = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(payload.diagnostics).toBeUndefined();
    expect(payload.replyEmail).toBeUndefined();
  });

  it('shows send errors and allows retry', async () => {
    configure({ feedback: { provider: 'webhook', endpoint: 'https://intake.example/feedback' } });
    fetcher.mockRejectedValueOnce(new Error('Offline'));
    const target = await renderDialog();
    fill(target, 'textarea', 'Feedback');
    button(target, 'Send feedback').click();
    await settle();
    expect(target.textContent).toContain('Could not send.');
    expect(button(target, 'Send feedback').disabled).toBe(false);
    button(target, 'Send feedback').click();
    await settle();
    expect(target.textContent).toContain('Feedback sent.');
  });

  it('handles native Escape cancellation, backdrop clicks and focus restoration', async () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const close = vi.fn();
    const target = await renderDialog(close, trigger);
    const dialog = target.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(close).toHaveBeenCalledTimes(1);
    dialog.dispatchEvent(new MouseEvent('click', { clientX: -1, clientY: -1, bubbles: true }));
    expect(close).toHaveBeenCalledTimes(2);
    const mountedDialog = mounted.pop()!;
    await unmount(mountedDialog.component);
    mountedDialog.target.remove();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('footer waits for config and never exposes issue links on an internal deployment', async () => {
    configure({ issueUrl: null });
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(SiteFeedbackTrigger, { target });
    mounted.push({ component, target });
    flushSync();
    expect(target.querySelector('a')).toBeNull();
    await settle();
    expect(target.querySelector('a')).toBeNull();
    button(target, 'Send feedback').click();
    await settle();
    expect(target.querySelector('dialog')!.open).toBe(true);
  });
});
