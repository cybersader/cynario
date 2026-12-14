import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import { readFileSync } from 'node:fs';
import type { QRCodeToDataURLOptions } from 'qrcode';
import { parseAudienceInvite, buildAudienceInviteUrl } from '@/lib/presentation/audience/codec';
import type { AudienceHostState, AudienceInvite } from '@/lib/presentation/audience/types';
import AudienceSharePanel, { type AudienceSharePanelProps } from './AudienceSharePanel.svelte';

// Adapt Astro's diagnostic call shape to the actual Svelte runtime, retaining exact props.
const ShareComponent = AudienceSharePanel as unknown as Component<AudienceSharePanelProps>;
const qrMock = vi.hoisted(() => ({
  toDataURL: vi
    .fn<(text: string, options?: QRCodeToDataURLOptions) => Promise<string>>()
    .mockResolvedValue('data:image/png;base64,c3ludGhldGlj'),
}));
vi.mock('qrcode', () => ({ default: qrMock }));
const INVITE = parseAudienceInvite(
  `a1.${'A'.repeat(22)}.${'A'.repeat(22)}.${'A'.repeat(43)}.BA${'A'.repeat(85)}`
)!;
const OTHER_INVITE = parseAudienceInvite(
  `a1.${'B'.repeat(21)}A.${'A'.repeat(22)}.${'A'.repeat(43)}.BA${'A'.repeat(85)}`
)!;
const ORIGIN = 'https://audience.example';
const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

type PanelValues = { open: boolean; state: AudienceHostState; invite: AudienceInvite | null };
function render(
  options: {
    mode?: 'host' | 'viewer';
    values?: Partial<PanelValues>;
    onstart?: () => Promise<unknown>;
    onstop?: () => Promise<unknown>;
    onreplace?: () => Promise<unknown>;
  } = {}
) {
  const target = document.createElement('div');
  document.body.append(target);
  const values = writable<PanelValues>({
    open: true,
    state: { status: 'idle' },
    invite: null,
    ...options.values,
  });
  const current = fromStore(values);
  const onstart = options.onstart ?? vi.fn(async () => {});
  const onstop = options.onstop ?? vi.fn(async () => {});
  const onreplace = options.onreplace ?? vi.fn(async () => {});
  const onclose = vi.fn(() => values.update((v) => ({ ...v, open: false })));
  const component = mount(ShareComponent, {
    target,
    props: {
      get open() {
        return current.current.open;
      },
      get state() {
        return current.current.state;
      },
      get invite() {
        return current.current.invite;
      },
      mode: options.mode ?? 'host',
      origin: ORIGIN,
      onstart,
      onstop,
      onreplace,
      onclose,
    },
  });
  mounted.push({ component, target });
  flushSync();
  return { target, values, onstart, onstop, onreplace, onclose };
}
async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  flushSync();
}
function button(target: HTMLElement, label: string) {
  const result = [...target.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label
  );
  if (!result) throw new Error(`Missing control ${label}`);
  return result;
}
afterEach(async () => {
  for (const item of mounted.splice(0)) {
    await unmount(item.component);
    item.target.remove();
  }
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  qrMock.toDataURL.mockResolvedValue('data:image/png;base64,c3ludGhldGlj');
});

describe('Participant link consent and lifecycle', () => {
  it('does not start on opening and describes read-only, reshareable current-view access', async () => {
    const setup = render();
    await settle();
    expect(setup.onstart).not.toHaveBeenCalled();
    expect(setup.target.textContent).toContain('Anyone with this link can view and reshare');
    expect(setup.target.textContent).toContain('not the full Scenario');
    button(setup.target, 'Start sharing').click();
    await settle();
    expect(setup.onstart).toHaveBeenCalledTimes(1);
  });

  it('allows an explicit Stop while Start is still pending', async () => {
    let resolveStart!: () => void;
    const onstart = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        })
    );
    const setup = render({ onstart });
    button(setup.target, 'Start sharing').click();
    setup.values.update((v) => ({ ...v, state: { status: 'starting' } }));
    await settle();
    expect(button(setup.target, 'Stop sharing').disabled).toBe(false);
    button(setup.target, 'Stop sharing').click();
    await settle();
    expect(setup.onstop).toHaveBeenCalledTimes(1);
    setup.values.update((v) => ({ ...v, state: { status: 'ended' }, invite: null }));
    resolveStart();
    await settle();
    expect(setup.target.querySelector('img')).toBeNull();
  });

  it('closing an active panel does not stop sharing and restores focus', async () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const setup = render({
      values: { state: { status: 'sharing', participantConnections: 0 }, invite: INVITE },
    });
    await settle();
    expect(setup.target.textContent).toContain('does not confirm that anyone has received');
    const closeControl = button(setup.target, 'Close participant link panel');
    expect(document.activeElement).toBe(closeControl);
    expect(closeControl.textContent?.trim()).toBe('');
    expect(closeControl.getAttribute('title')).toBe('Close (Esc)');
    expect(closeControl.querySelector('svg')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    await settle();
    expect(setup.onclose).toHaveBeenCalledTimes(1);
    expect(setup.onstop).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('requires explicit replacement confirmation and hides the old QR before the operation settles', async () => {
    let resolve!: () => void;
    const onreplace = vi.fn(
      () =>
        new Promise<void>((r) => {
          resolve = r;
        })
    );
    const setup = render({
      onreplace,
      values: { state: { status: 'sharing', participantConnections: 1 }, invite: INVITE },
    });
    await settle();
    expect(setup.target.querySelector('img')).not.toBeNull();
    button(setup.target, 'Replace link').click();
    flushSync();
    expect(onreplace).not.toHaveBeenCalled();
    expect(setup.target.textContent).toContain('Everyone must open the new link to rejoin');
    button(setup.target, 'Replace and require rejoin').click();
    flushSync();
    expect(onreplace).toHaveBeenCalledTimes(1);
    expect(setup.target.querySelector('img')).toBeNull();
    expect(setup.target.textContent).not.toContain('Copy link');
    setup.values.update((v) => ({ ...v, invite: OTHER_INVITE }));
    resolve();
    await settle();
    expect(setup.target.textContent).toContain('Copy link');
  });

  it('hides link tools immediately on Stop and on core invalidation', async () => {
    const setup = render({
      values: { state: { status: 'sharing', participantConnections: 0 }, invite: INVITE },
    });
    await settle();
    button(setup.target, 'Stop sharing').click();
    flushSync();
    expect(setup.onstop).toHaveBeenCalledTimes(1);
    expect(setup.target.querySelector('img')).toBeNull();
    setup.values.update((v) => ({
      ...v,
      state: { status: 'blocked', reason: 'source-unavailable' },
      invite: null,
    }));
    await settle();
    expect(setup.target.textContent).not.toContain('Copy link');
    expect(setup.target.textContent).toContain('saved source could not be verified');
  });

  it('never revives a QR from a replaced or invalidated invite', async () => {
    let resolve!: (value: string) => void;
    qrMock.toDataURL.mockImplementationOnce(
      () =>
        new Promise<string>((r) => {
          resolve = r;
        })
    );
    const setup = render({
      values: { state: { status: 'sharing', participantConnections: 0 }, invite: INVITE },
    });
    await settle();
    setup.values.update((v) => ({ ...v, state: { status: 'ended' }, invite: null }));
    await settle();
    resolve('data:image/png;base64,b2xk');
    await settle();
    expect(setup.target.querySelector('img')).toBeNull();
  });
});

describe('Participant capability resharing', () => {
  it.each(['host', 'viewer'] as const)(
    'discloses retention and connection metadata in the %s panel',
    async (mode) => {
      const setup = render({ mode, values: { invite: INVITE } });
      await settle();
      const text = setup.target.textContent?.replace(/\s+/g, ' ') ?? '';
      expect(text).toContain(
        'Trusted-group pilot. Share only with people you trust; recipients can reshare the link. Anyone holding it could deliberately overwhelm browsers and interrupt the session.'
      );
      const warning = setup.target.querySelector<HTMLElement>('[data-audience-pilot]')!;
      expect(warning).not.toBeNull();
      expect(warning.hidden).toBe(false);
      expect(warning.closest('[hidden], [aria-hidden="true"], details')).toBeNull();
      const action = button(setup.target, mode === 'host' ? 'Start sharing' : 'Copy link');
      expect(
        warning.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      expect(setup.onstart).not.toHaveBeenCalled();
      expect(text).toContain('copy and retain what they see');
      expect(text).toContain('cannot recall copies');
      expect(text).toContain('Peers and connection-service operators may see connection metadata');
      expect(text).toContain('not anonymous sharing');
    }
  );
  it('copies only the same viewer invite on deliberate activation and supplies a manual fallback on denial', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('denied');
    });
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, { clipboard: { value: { writeText } }, share: { value: undefined } })
    );
    const setup = render({ mode: 'viewer', values: { invite: INVITE } });
    await settle();
    expect(writeText).not.toHaveBeenCalled();
    expect(setup.target.textContent).not.toContain('Start sharing');
    expect(setup.target.textContent).not.toContain('Replace link');
    button(setup.target, 'Copy link').click();
    await settle();
    await settle();
    expect(writeText).toHaveBeenCalledWith(buildAudienceInviteUrl(ORIGIN, INVITE));
    const input = setup.target.querySelector('textarea')!;
    expect(input.value).toBe(buildAudienceInviteUrl(ORIGIN, INVITE));
    expect(input.readOnly).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
  });

  it('uses device Share only when supported and keeps QR/copy after rejection', async () => {
    const share = vi.fn(async () => {
      throw new Error('cancelled');
    });
    vi.stubGlobal('navigator', Object.create(navigator, { share: { value: share } }));
    const setup = render({ mode: 'viewer', values: { invite: INVITE } });
    await settle();
    expect(share).not.toHaveBeenCalled();
    button(setup.target, 'Share on device').click();
    await settle();
    expect(share).toHaveBeenCalledWith({
      title: 'Participant view',
      url: buildAudienceInviteUrl(ORIGIN, INVITE),
    });
    expect(setup.target.textContent).toContain('Use the QR code or Copy link instead');
    expect(button(setup.target, 'Copy link')).toBeTruthy();
  });

  it('traps Tab within the modal and declares reachable short/narrow-window controls', async () => {
    const setup = render();
    await settle();
    button(setup.target, 'Start sharing').focus();
    const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button(setup.target, 'Close participant link panel'));
    const source = readFileSync('src/components/presenter/AudienceSharePanel.svelte', 'utf8');
    expect(source).toMatch(/min-height:\s*44px/);
    expect(source).toMatch(/overflow:\s*auto/);
    expect(source).toMatch(/max-height:\s*calc\(100dvh/);
    expect(source).toMatch(/flex-wrap:\s*wrap/);
    expect(source).not.toMatch(/localStorage|sessionStorage|console\./);
  });
});
