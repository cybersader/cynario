import { beforeEach, describe, expect, it } from 'vitest';
import { AI_CONTEXT_DRAFT_TTL_MS } from './aiContextPack';
import { clearAiContextDraft, loadAiContextDraft, saveAiContextDraft } from './aiContextDraft';

const brief = {
  audience: 'Team leads',
  practice: 'Practice a difficult decision.',
  decisions: 'Choose when to pause and escalate.',
};

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

describe('AI Context Pack guidance retention', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: memoryStorage(),
    });
  });

  it('persists only explicit guidance and expires after seven days', () => {
    const now = Date.UTC(2026, 6, 23, 12);
    expect(loadAiContextDraft(now)).toBeNull();

    const saved = saveAiContextDraft(brief, now);
    expect(saved?.brief).toEqual(brief);
    expect(Date.parse(saved?.expiresAt ?? '') - now).toBe(AI_CONTEXT_DRAFT_TTL_MS);
    expect(loadAiContextDraft(now + 1)?.brief).toEqual(brief);

    const stored = localStorage.getItem('cynario_ai_context_pack_draft_v1') ?? '';
    expect(stored).not.toMatch(/COPY-PASTE|JSON Schema|payloadFingerprint|selection/);
    expect(loadAiContextDraft(now + AI_CONTEXT_DRAFT_TTL_MS)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('supports partial guidance and refuses empty saves', () => {
    const now = Date.UTC(2026, 6, 23, 12);
    const partial = { audience: '', practice: 'Practice verification.', decisions: '' };

    expect(saveAiContextDraft(partial, now)?.brief).toEqual(partial);
    expect(loadAiContextDraft(now + 1)?.brief).toEqual(partial);

    clearAiContextDraft();
    expect(saveAiContextDraft({ audience: '', practice: '', decisions: '' }, now)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('restores existing v1 freeform records', () => {
    const now = Date.UTC(2026, 6, 23, 12);
    const saved = saveAiContextDraft(
      { audience: '', practice: '', decisions: '', freeform: 'Create a tabletop exercise.' },
      now
    );

    expect(saved?.format).toBe('cynario-ai-context-draft/1');
    expect(loadAiContextDraft(now + 1)?.brief.freeform).toBe('Create a tabletop exercise.');
  });

  it('clears saved guidance and drops malformed values fail-closed', () => {
    saveAiContextDraft(brief, Date.UTC(2026, 6, 23));
    clearAiContextDraft();
    expect(loadAiContextDraft()).toBeNull();

    localStorage.setItem('cynario_ai_context_pack_draft_v1', '{bad json');
    expect(loadAiContextDraft()).toBeNull();
    expect(localStorage.length).toBe(0);
  });
});
