import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { createScenario, exportScenario, saveScenario } from '@/lib/storage';
import {
  applyParticipantComfortPatch,
  resolvePlayerLayout,
} from '@/lib/presentation/presentationSettings';
import { resetSettings, settings, updateSetting } from './settingsStore';

beforeEach(() => {
  localStorage.clear();
  resetSettings();
});

describe('browser-local presentation settings', () => {
  it('persists user defaults and opt-in comfort only in cynario_settings', () => {
    updateSetting('presentationDefaults', {
      decision: { v: 1, width: 'wide', placement: 'docked' },
    });
    updateSetting('participantComfort', {
      v: 1,
      enabled: true,
      decision: { width: 'narrow', density: 'relaxed' },
      slides: { layout: 'fit' },
    });

    expect(get(settings).participantComfort.enabled).toBe(true);
    const browser = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
    expect(browser.presentationDefaults.decision.width).toBe('wide');
    expect(browser.participantComfort.decision.density).toBe('relaxed');
    expect(browser.participantComfort.slides.layout).toBe('fit');

    const scenario = createScenario('Local isolation');
    expect(saveScenario(scenario).persisted).toBe(true);
    const storedScenario = JSON.parse(
      localStorage.getItem(`cynario_scenario_${scenario.id}`) ?? '{}'
    );
    const exportedScenario = JSON.parse(exportScenario(scenario)).scenario;
    for (const value of [storedScenario, exportedScenario]) {
      expect(JSON.stringify(value)).not.toContain('presentationDefaults');
      expect(JSON.stringify(value)).not.toContain('participantComfort');
    }
  });

  it('does not let another window overwrite this mounted viewer through a storage event', () => {
    updateSetting('participantComfort', { v: 1, enabled: true, slides: { layout: 'fit' } });
    const local = get(settings).participantComfort;
    const remote = JSON.stringify({ participantComfort: { v: 1, enabled: false } });
    localStorage.setItem('cynario_settings', remote);
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'cynario_settings',
        newValue: remote,
        storageArea: localStorage,
      })
    );
    expect(get(settings).participantComfort).toEqual(local);
  });

  it('loads an explicit Standard choice from storage and clears it when selecting Wide', async () => {
    expect(resolvePlayerLayout(get(settings).participantComfort)).toBe('wide');
    updateSetting(
      'participantComfort',
      applyParticipantComfortPatch(undefined, { room: 'reading' })
    );

    vi.resetModules();
    const reloaded = await import('./settingsStore');
    const saved = get(reloaded.settings).participantComfort;
    expect(saved.room).toBe('reading');
    expect(resolvePlayerLayout(saved)).toBe('standard');

    reloaded.updateSetting(
      'participantComfort',
      applyParticipantComfortPatch(saved, { room: null })
    );
    const browser = JSON.parse(localStorage.getItem('cynario_settings')!);
    expect(browser.participantComfort).toEqual({ v: 1, enabled: false });
    expect(resolvePlayerLayout(get(reloaded.settings).participantComfort)).toBe('wide');
  });

  it('defaults participant comfort to explicitly disabled', () => {
    expect(get(settings).participantComfort).toEqual({ v: 1, enabled: false });
    expect(get(settings).presentationDefaults).toBeUndefined();
  });
});
