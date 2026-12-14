import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';

vi.mock('@/lib/p2p/liveSession', async () => {
  const { writable } = await import('svelte/store');
  const liveSessionStatus = writable('idle');
  return {
    liveSessionStatus,
    liveSessionError: writable(null),
    liveSessionPeerCount: writable(0),
    isLiveSessionHost: writable(false),
    peerAdvisoriesStore: writable(new Map()),
    mutedPeerIdsStore: writable(new Set()),
    ignorePeerActivity: vi.fn(),
    resumePeerActivity: vi.fn(),
    ejectPeer: vi.fn(),
    isLiveSessionActive: vi.fn(() => false),
    startLiveSession: vi.fn(async () => liveSessionStatus.set('alone-in-session')),
    endLiveSession: vi.fn(async () => liveSessionStatus.set('ended')),
  };
});

vi.mock('@/lib/shareLink', () => ({
  buildShareLink: vi.fn(async () => ({
    url: 'https://cynar.io/shared#fixture',
    key: 'fixture-key',
    fragmentLength: 16,
    qrEligible: false,
  })),
}));

vi.mock('@/lib/liveInvite', () => ({
  buildHandoffInvite: vi.fn(() => ({
    url: 'https://cynar.io/receive#AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    fragment: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    capability: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  })),
  buildLiveInvite: vi.fn(() => ({
    url: 'https://cynar.io/live#AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    fragment: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    capability: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  })),
}));

vi.mock('@/lib/p2p/handoffSession', () => ({ startHandoffSender: vi.fn() }));
vi.mock('@/lib/storage', () => ({ downloadScenario: vi.fn() }));
vi.mock('@/lib/scenarioProvenance', () => ({ getScenarioProvenance: vi.fn(() => null) }));
vi.mock('@/stores/confirmStore', async (original) => ({
  ...(await original<typeof import('@/stores/confirmStore')>()),
  confirmAction: vi.fn(async () => true),
}));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,') } }));

import BuilderToolbar from './BuilderToolbar.svelte';
import ShareModal from './ShareModal.svelte';
import { buildLiveInvite } from '@/lib/liveInvite';
import { startLiveSession } from '@/lib/p2p/liveSession';

const SHARE_ICON_PATH = 'M12 16V4m0 0L8 8m4-4 4 4M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4';

const scenario: Scenario = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  version: '2.0',
  meta: {
    title: 'Share fixture',
    created: '2026-07-26T00:00:00.000Z',
    modified: '2026-07-26T00:00:00.000Z',
  },
  nodes: [],
  edges: [],
};

const mounted: Array<ReturnType<typeof mount>> = [];
const targets: HTMLElement[] = [];

function render(component: unknown, props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  targets.push(target);
  mounted.push(mount(component as never, { target, props }));
  flushSync();
  return target;
}

function btnWith(root: ParentNode, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes(text)
    ) ?? null
  );
}

afterEach(() => {
  for (const component of mounted.splice(0)) unmount(component);
  for (const target of targets.splice(0)) target.remove();
  vi.clearAllMocks();
});

describe('editor Share affordance', () => {
  it('renders a centered, non-shrinking Share glyph in the narrow toolbar action', () => {
    const onShare = vi.fn();
    const noop = vi.fn();
    const target = render(BuilderToolbar, {
      title: 'Fixture',
      saveStatus: 'saved',
      onTitleInput: noop,
      onTest: noop,
      onSave: noop,
      onCommandPalette: noop,
      onNavigateScenarios: noop,
      onNavigateMarketplace: noop,
      onExport: noop,
      onToggleVariables: noop,
      onToggleSettings: noop,
      onShare,
    });

    const button = target.querySelector<HTMLButtonElement>(
      'button[aria-label="Share this scenario"]'
    );
    expect(button).not.toBeNull();
    expect(button?.className).toContain('min-w-11');
    expect(button?.className).toContain('min-h-11');
    expect(button?.className).toContain('sm:min-h-9');
    expect(button?.className).toContain('shrink-0');

    const icon = button?.querySelector('svg');
    expect(icon?.classList.contains('shrink-0')).toBe(true);
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.querySelector('path')?.getAttribute('d')).toBe(SHARE_ICON_PATH);

    button?.click();
    expect(onShare).toHaveBeenCalledOnce();
  });

  it('puts a neutral accessible X in the modal header while retaining Escape and backdrop close', () => {
    const onclose = vi.fn();
    const target = render(ShareModal, { open: true, scenario, onclose });
    const dialog = target.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();

    const closeButton = dialog?.querySelector<HTMLButtonElement>(
      'header button[aria-label="Close share dialog"]'
    );
    expect(closeButton).not.toBeNull();
    expect(closeButton?.title).toBe('Close (Esc)');
    expect(closeButton?.className).toContain('flex-none');
    expect(closeButton?.className).toContain('!h-11');
    expect(closeButton?.className).not.toMatch(/failure|destructive|danger/);
    expect(closeButton?.querySelector('path')?.getAttribute('d')).toBe('M6 6l12 12M18 6L6 18');
    expect(dialog?.querySelector('footer button')).toBeNull();

    const backdrop = dialog?.querySelector<HTMLButtonElement>(':scope > button');
    expect(backdrop?.tabIndex).toBe(-1);
    expect(backdrop?.getAttribute('aria-hidden')).toBe('true');

    closeButton?.click();
    expect(onclose).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onclose).toHaveBeenCalledTimes(2);

    backdrop?.click();
    expect(onclose).toHaveBeenCalledTimes(3);
  });

  it('opens on a three-intent gateway with no premature encryption or roster', async () => {
    const { buildShareLink } = await import('@/lib/shareLink');
    const target = render(ShareModal, { open: true, scenario });

    expect(btnWith(target, 'Work on this together, live')).toBeTruthy();
    expect(btnWith(target, 'Send someone a copy')).toBeTruthy();
    expect(btnWith(target, 'Share by QR code')).toBeTruthy();
    // The gateway itself encrypts nothing and shows no session affordances.
    expect(vi.mocked(buildShareLink)).not.toHaveBeenCalled();
    expect(btnWith(target, 'Start live session')).toBeNull();
    expect(target.querySelector('[aria-label="Participants in this live session"]')).toBeNull();

    // Entering "Send someone a copy" builds the encrypted link on demand.
    btnWith(target, 'Send someone a copy')!.click();
    flushSync();
    await vi.waitFor(() => {
      expect(
        target.querySelector<HTMLInputElement>('input[aria-label="Encrypted share link"]')
      ).toBeTruthy();
    });
    expect(vi.mocked(buildShareLink)).toHaveBeenCalledOnce();

    // Back returns to the gateway.
    target.querySelector<HTMLButtonElement>('button[aria-label="Back to share options"]')!.click();
    flushSync();
    expect(btnWith(target, 'Send someone a copy')).toBeTruthy();
  });

  it('requires protected-source confirmation before opening a QR room', async () => {
    const { getScenarioProvenance } = await import('@/lib/scenarioProvenance');
    const { confirmAction } = await import('@/stores/confirmStore');
    const { startHandoffSender } = await import('@/lib/p2p/handoffSession');
    vi.mocked(getScenarioProvenance).mockReturnValueOnce(
      {} as NonNullable<ReturnType<typeof getScenarioProvenance>>
    );
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    const target = render(ShareModal, { open: true, scenario });
    btnWith(target, 'Share by QR code')!.click();
    flushSync();
    await vi.waitFor(() => expect(vi.mocked(confirmAction)).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(btnWith(target, 'Share by QR code')).toBeTruthy());
    expect(vi.mocked(startHandoffSender)).not.toHaveBeenCalled();
    expect(vi.mocked(startLiveSession)).not.toHaveBeenCalled();
  });

  it('warns about uploaded media and offers file export without opening a room', async () => {
    const { downloadScenario } = await import('@/lib/storage');
    const { startHandoffSender } = await import('@/lib/p2p/handoffSession');
    const source: Scenario = {
      ...scenario,
      meta: { ...scenario.meta, cover: { image: `asset:sha256-${'a'.repeat(64)}` } },
    };
    const target = render(ShareModal, { open: true, scenario: source });
    btnWith(target, 'Share by QR code')!.click();
    flushSync();
    await vi.waitFor(() => expect(target.textContent).toContain("Uploaded media won't come along"));
    expect(btnWith(target, 'Continue')).toBeTruthy();
    btnWith(target, 'Send file instead')!.click();
    await vi.waitFor(() =>
      expect(vi.mocked(downloadScenario)).toHaveBeenCalledWith(source, {
        allowProtectedDisclosure: false,
      })
    );
    expect(vi.mocked(startHandoffSender)).not.toHaveBeenCalled();
  });

  it('distinguishes cancelled file export from downloaded and keeps the Share dialog open', async () => {
    const { downloadScenario } = await import('@/lib/storage');
    vi.mocked(downloadScenario).mockResolvedValueOnce('cancelled');
    const onclose = vi.fn();
    const target = render(ShareModal, { open: true, scenario, onclose });
    btnWith(target, 'Send someone a copy')!.click();
    flushSync();
    await vi.waitFor(() => expect(btnWith(target, 'Download as a .cynario file')).not.toBeNull());
    btnWith(target, 'Download as a .cynario file')!.click();
    await vi.waitFor(() => expect(target.textContent).toContain('Export cancelled.'));
    expect(target.textContent).not.toContain('Scenario downloaded.');
    expect(onclose).not.toHaveBeenCalled();
  });

  it('starts a compact live room and exposes a dedicated Copy action', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const target = render(ShareModal, { open: true, scenario });

    btnWith(target, 'Work on this together, live')!.click();
    flushSync();
    await vi.waitFor(() => {
      expect(btnWith(target, 'Start live session')).toBeTruthy();
    });
    btnWith(target, 'Start live session')!.click();

    await vi.waitFor(() => {
      expect(
        target.querySelector<HTMLInputElement>('input[aria-label="Live session link"]')
      ).toBeTruthy();
    });
    const liveInput = target.querySelector<HTMLInputElement>(
      'input[aria-label="Live session link"]'
    )!;
    expect(liveInput.value).toMatch(/^https:\/\/cynar\.io\/live#[A-Za-z0-9_-]{43}$/);
    expect(vi.mocked(buildLiveInvite)).toHaveBeenCalledWith('http://localhost:3000');
    expect(vi.mocked(startLiveSession)).toHaveBeenCalledWith(
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    );
    const roster = target.querySelector('[aria-label="Participants in this live session"]');
    expect(roster).not.toBeNull();
    expect(roster?.querySelectorAll('li')).toHaveLength(1);
    expect(roster?.textContent).toContain('You');

    const endButton = btnWith(target, 'End live session');
    expect(endButton?.className).toContain('border-failure/30');
    expect(endButton?.className).toContain('text-failure');
    expect(endButton?.className).toContain('hover:bg-failure/10');

    target.querySelector<HTMLButtonElement>('button[aria-label="Copy live session link"]')!.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(liveInput.value));
  });
});
