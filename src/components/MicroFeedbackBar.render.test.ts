import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import MicroFeedbackBar from './MicroFeedbackBar.svelte';
import { __setDeployConfigForTest } from '@/lib/deployConfig';
import {
  markMicroPromptShown,
  dismissMicroPrompt,
  setBetaTelemetryOptIn,
  MICRO_PROMPT_COOLDOWN_MS,
} from '@/lib/telemetry/preferences';

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];
const fetcher = vi.fn();
function configured() {
  __setDeployConfigForTest({
    telemetry: {
      feedback: {
        provider: 'webhook',
        endpoint: 'https://intake.example/feedback',
        microPrompts: true,
      },
    },
  });
}
async function settle() {
  await tick();
  await tick();
  flushSync();
}
async function renderBar() {
  const target = document.createElement('div');
  document.body.append(target);
  const component = mount(MicroFeedbackBar as never, { target, props: { surface: 'export' } });
  mounted.push({ component, target });
  flushSync();
  await settle();
  return target;
}
function button(target: HTMLElement, label: string) {
  return target.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
}
beforeEach(() => {
  __setDeployConfigForTest(null);
  localStorage.clear();
  fetcher.mockReset().mockResolvedValue(new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetcher);
  Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: false });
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

describe('MicroFeedbackBar', () => {
  it('renders nothing when unconfigured, without background opt-in, or under GPC', async () => {
    expect((await renderBar()).querySelector('aside')).toBeNull();
    configured();
    expect((await renderBar()).querySelector('aside')).toBeNull();
    setBetaTelemetryOptIn(true);
    Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: true });
    expect((await renderBar()).querySelector('aside')).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('renders only when configured and permitted, then sends a positive rating', async () => {
    configured();
    setBetaTelemetryOptIn(true);
    const target = await renderBar();
    expect(target.textContent).toContain('Did this export look right?');
    expect(fetcher).not.toHaveBeenCalled();
    button(target, 'Export looked right').click();
    await settle();
    expect(JSON.parse(fetcher.mock.calls[0][1].body).fields).toEqual({
      surface: 'export',
      rating: 'positive',
    });
    expect(target.textContent).toContain('Thank you for the feedback.');
  });
  it('reveals a bounded optional note for a negative rating and sends explicitly after consent revocation', async () => {
    configured();
    setBetaTelemetryOptIn(true);
    const target = await renderBar();
    button(target, 'Export did not look right').click();
    flushSync();
    expect(fetcher).not.toHaveBeenCalled();
    const input = target.querySelector('input')!;
    expect(input.maxLength).toBe(500);
    input.value = 'Footer clipped';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    setBetaTelemetryOptIn(false);
    Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: true });
    target
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    const payload = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(payload.fields).toEqual({ surface: 'export', rating: 'negative' });
    expect(payload.note).toBe('Footer clipped');
  });
  it('respects cooldown across mounts and remembered dismissal after cooldown', async () => {
    configured();
    setBetaTelemetryOptIn(true);
    const target = await renderBar();
    expect(target.querySelector('aside')).not.toBeNull();
    expect((await renderBar()).querySelector('aside')).toBeNull();
    markMicroPromptShown('export', Date.now() - MICRO_PROMPT_COOLDOWN_MS - 1);
    const again = await renderBar();
    expect(again.querySelector('aside')).not.toBeNull();
    button(again, 'Dismiss export feedback').click();
    flushSync();
    expect(again.querySelector('aside')).toBeNull();
    markMicroPromptShown('export', Date.now() - MICRO_PROMPT_COOLDOWN_MS - 1);
    expect((await renderBar()).querySelector('aside')).toBeNull();
  });
  it('honors existing dismissal and disabled micro prompts', async () => {
    configured();
    setBetaTelemetryOptIn(true);
    dismissMicroPrompt('export');
    expect((await renderBar()).querySelector('aside')).toBeNull();
    localStorage.clear();
    setBetaTelemetryOptIn(true);
    __setDeployConfigForTest({
      telemetry: {
        feedback: {
          provider: 'webhook',
          endpoint: 'https://intake.example/feedback',
          microPrompts: false,
        },
      },
    });
    expect((await renderBar()).querySelector('aside')).toBeNull();
  });
  it('keeps failed submissions retryable', async () => {
    configured();
    setBetaTelemetryOptIn(true);
    fetcher.mockRejectedValueOnce(new Error('Offline'));
    const target = await renderBar();
    button(target, 'Export looked right').click();
    await settle();
    expect(target.textContent).toContain('Could not send.');
    button(target, 'Export looked right').click();
    await settle();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(target.textContent).toContain('Thank you for the feedback.');
  });
});
