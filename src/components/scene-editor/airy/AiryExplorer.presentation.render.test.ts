import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import AiryExplorer from './AiryExplorer.svelte';
import { currentScenario, newScenario, selectedNodeId } from '@/stores/scenarioStore';
import { resetSettings } from '@/stores/settingsStore';

let component: ReturnType<typeof mount> | null = null;
let target: HTMLElement;

beforeEach(() => {
  localStorage.clear();
  resetSettings();
  newScenario('Explorer presentation');
  selectedNodeId.set(null);
  target = document.createElement('div');
  document.body.appendChild(target);
});

afterEach(() => {
  if (component) unmount(component);
  component = null;
  currentScenario.set(null);
  selectedNodeId.set(null);
  resetSettings();
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('AiryExplorer Scenario presentation navigation', () => {
  it('renders a persistent 44px navigation row outside the three-tab model', () => {
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    component = mount(AiryExplorer as never, {
      target,
      props: {
        onSelectNode: onSelect,
        onOpenScenarioPresentation: onOpen,
      },
    });
    flushSync();

    const row = target.querySelector<HTMLButtonElement>('[data-scenario-presentation-nav]')!;
    const tablist = target.querySelector<HTMLElement>('[role="tablist"]')!;
    expect(row).toBeTruthy();
    expect(row.textContent).toContain('Scenario presentation');
    expect(row.textContent).toContain('Defaults inherited by Scenes');
    expect(row.className).toContain('min-h-11');
    expect(row.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tablist.querySelectorAll('[role="tab"]')).toHaveLength(3);

    const variables = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (button) => button.textContent?.includes('Variables')
    )!;
    variables.click();
    flushSync();
    target.querySelector<HTMLInputElement>('input[aria-label="Filter the Explorer"]')!.value =
      'none';
    target
      .querySelector<HTMLInputElement>('input[aria-label="Filter the Explorer"]')!
      .dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();

    expect(target.querySelector('[data-scenario-presentation-nav]')).toBe(row);
    expect(get(selectedNodeId)).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();

    row.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(row);
    expect(get(selectedNodeId)).toBeNull();
  });
});
