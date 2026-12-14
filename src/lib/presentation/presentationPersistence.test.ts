import { beforeEach, describe, expect, it } from 'vitest';
import {
  createScenario,
  exportScenario,
  getScenario,
  saveScenario,
  upgradeScenarioToCurrent,
} from '@/lib/storage';
import { validateScenario } from '@/lib/validateScenario';

describe('authored presentation persistence', () => {
  beforeEach(() => localStorage.clear());

  it('canonically emits and round-trips Scenario defaults plus Scene overrides', () => {
    const scenario = createScenario('Presentation round trip');
    scenario.settings = {
      ...scenario.settings,
      presentation: {
        decision: { v: 1, width: 'wide', density: 'compact', placement: 'docked' },
      },
    };
    scenario.nodes[0].data.presentation = {
      decision: { v: 1, width: 'narrow', placement: 'after-content' },
    };

    const emitted = JSON.parse(exportScenario(scenario)).scenario;
    expect(emitted.settings.presentation).toEqual(scenario.settings.presentation);
    expect(emitted.nodes[0].data.presentation).toEqual(scenario.nodes[0].data.presentation);
    expect(saveScenario(scenario).persisted).toBe(true);
    expect(getScenario(scenario.id)?.settings?.presentation).toEqual(
      scenario.settings.presentation
    );
    expect(getScenario(scenario.id)?.nodes[0].data.presentation).toEqual(
      scenario.nodes[0].data.presentation
    );
  });

  it('prunes empty presentation objects at the current writer boundary', () => {
    const scenario = createScenario('Presentation pruning');
    scenario.settings = { ...scenario.settings, presentation: {} };
    scenario.nodes[0].data.presentation = { decision: { v: 1 } };

    const emitted = JSON.parse(exportScenario(scenario)).scenario;
    expect(emitted.settings).not.toHaveProperty('presentation');
    expect(emitted.nodes[0].data).not.toHaveProperty('presentation');
  });

  it.each([
    ['unknown version', { decision: { v: 2, width: 'wide' } }],
    ['unknown Mode', { slides: { v: 1, width: 'wide' } }],
    ['unknown key', { decision: { v: 1, choiceStyle: 'buttons' } }],
    ['unknown enum', { decision: { v: 1, width: 'full' } }],
  ])('rejects malformed imported %s and drops it during local load coercion', (_label, value) => {
    const scenario = createScenario('Malformed presentation');
    scenario.settings = { ...scenario.settings, presentation: value as never };
    scenario.nodes[0].data.presentation = value as never;

    expect(validateScenario(scenario).ok).toBe(false);
    const loaded = upgradeScenarioToCurrent(scenario);
    expect(loaded.settings).not.toHaveProperty('presentation');
    expect(loaded.nodes[0].data).not.toHaveProperty('presentation');
  });
});
