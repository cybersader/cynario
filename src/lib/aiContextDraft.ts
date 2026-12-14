import {
  AI_CONTEXT_DRAFT_TTL_MS,
  hasAiContextGuidance,
  normalizeAiContextBrief,
  type AiContextBrief,
} from './aiContextPack';
import { safeSetItem } from './safeStorage';

const STORAGE_KEY = 'cynario_ai_context_pack_draft_v1';
const DRAFT_FORMAT = 'cynario-ai-context-draft/1' as const;

export interface SavedAiContextDraft {
  format: typeof DRAFT_FORMAT;
  savedAt: string;
  expiresAt: string;
  brief: AiContextBrief;
}

function removeStoredDraft(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // An unavailable storage backend already means the draft is inaccessible.
  }
}

export function clearAiContextDraft(): void {
  removeStoredDraft();
}

export function saveAiContextDraft(
  brief: AiContextBrief,
  now = Date.now()
): SavedAiContextDraft | null {
  const normalized = normalizeAiContextBrief(brief);
  if (!hasAiContextGuidance(normalized)) return null;
  const draft: SavedAiContextDraft = {
    format: DRAFT_FORMAT,
    savedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + AI_CONTEXT_DRAFT_TTL_MS).toISOString(),
    brief: normalized,
  };
  return safeSetItem(STORAGE_KEY, JSON.stringify(draft)) ? draft : null;
}

export function loadAiContextDraft(now = Date.now()): SavedAiContextDraft | null {
  if (typeof localStorage === 'undefined') return null;
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<SavedAiContextDraft>;
    if (
      parsed.format !== DRAFT_FORMAT ||
      typeof parsed.savedAt !== 'string' ||
      typeof parsed.expiresAt !== 'string' ||
      !parsed.brief ||
      typeof parsed.brief !== 'object'
    ) {
      removeStoredDraft();
      return null;
    }
    const expiresAt = Date.parse(parsed.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= now) {
      removeStoredDraft();
      return null;
    }
    return {
      format: DRAFT_FORMAT,
      savedAt: parsed.savedAt,
      expiresAt: parsed.expiresAt,
      brief: normalizeAiContextBrief(parsed.brief),
    };
  } catch {
    removeStoredDraft();
    return null;
  }
}
