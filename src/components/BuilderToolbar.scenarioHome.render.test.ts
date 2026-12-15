import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount, type Component } from 'svelte';
import BuilderToolbar from './BuilderToolbar.svelte';

const MountableBuilderToolbar = BuilderToolbar as unknown as Component<Record<string, unknown>>;
const mounted: Array<ReturnType<typeof mount>> = [];

afterEach(async () => {
  for (const instance of mounted.splice(0)) await unmount(instance);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('BuilderToolbar Scenario Home return', () => {
  it('renders the quiet desktop link beside the title and invokes its callback', async () => {
    const onNavigateScenarioHome = vi.fn();
    const target = document.createElement('div');
    document.body.appendChild(target);
    mounted.push(
      mount(MountableBuilderToolbar, {
        target,
        props: {
          title: 'Builder return contract',
          saveStatus: 'saved',
          onTitleInput: vi.fn(),
          onTest: vi.fn(),
          onSave: vi.fn(),
          onCommandPalette: vi.fn(),
          onNavigateScenarioHome,
          onNavigateScenarios: vi.fn(),
          onNavigateMarketplace: vi.fn(),
          onExport: vi.fn(),
          onExportLms: vi.fn(),
          onExportAiEditKit: vi.fn(),
          onApplyAiChanges: vi.fn(),
          onToggleVariables: vi.fn(),
          onToggleSettings: vi.fn(),
          onShare: vi.fn(),
        },
      })
    );
    await tick();

    const titleInput = target.querySelector<HTMLInputElement>('input[type="text"]');
    const homeButton = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Scenario Home'
    );

    expect(titleInput?.value).toBe('Builder return contract');
    expect(homeButton).toBeDefined();
    expect(homeButton?.classList.contains('hidden')).toBe(true);
    expect(homeButton?.classList.contains('sm:inline-flex')).toBe(true);

    homeButton?.click();
    expect(onNavigateScenarioHome).toHaveBeenCalledTimes(1);
  });
});
