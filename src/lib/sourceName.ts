import type { MarketplaceSource } from './marketplace';

export const MAX_SOURCE_DISPLAY_NAME_CHARS = 200;

/** Presentation only: retain ordinary letters in every script, without hidden
 * formatting that could change the apparent identity or direction of a label. */
export function cleanDisplayText(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu, '')
    .trim();
}

function hasUnsafeDisplayCodePoint(value: string): boolean {
  return /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}⠀]/u.test(value);
}

export type SourceNameAuthority =
  | 'operator-managed'
  | 'local-alias'
  | 'publisher-suggested'
  | 'legacy';

export interface ResolvedSourceName {
  displayName: string;
  authority: SourceNameAuthority;
}

/**
 * Accept a bounded plain-text source label from an untrusted optional field.
 * Invalid values are dropped rather than rewritten into a potentially different
 * name. The required legacy `name` field remains outside this additive gate.
 */
export function normalizeOptionalSourceName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_SOURCE_DISPLAY_NAME_CHARS ||
    hasUnsafeDisplayCodePoint(trimmed) ||
    /[<>]/u.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

/** Resolve the effective user-facing label without changing source identity. */
export function resolveSourceName(
  source: Pick<
    MarketplaceSource,
    'name' | 'pinned' | 'publisherSuggestedName' | 'operatorManagedName' | 'localAlias'
  >
): ResolvedSourceName {
  if (source.pinned) {
    const operatorManagedName = normalizeOptionalSourceName(source.operatorManagedName);
    if (operatorManagedName) {
      return { displayName: cleanDisplayText(operatorManagedName), authority: 'operator-managed' };
    }
    const publisherSuggestedName = normalizeOptionalSourceName(source.publisherSuggestedName);
    if (publisherSuggestedName) {
      return {
        displayName: cleanDisplayText(publisherSuggestedName),
        authority: 'publisher-suggested',
      };
    }
    return { displayName: cleanDisplayText(source.name) || 'Unnamed source', authority: 'legacy' };
  }

  const localAlias = normalizeOptionalSourceName(source.localAlias);
  if (localAlias) return { displayName: cleanDisplayText(localAlias), authority: 'local-alias' };
  const publisherSuggestedName = normalizeOptionalSourceName(source.publisherSuggestedName);
  if (publisherSuggestedName) {
    return {
      displayName: cleanDisplayText(publisherSuggestedName),
      authority: 'publisher-suggested',
    };
  }
  return { displayName: cleanDisplayText(source.name) || 'Unnamed source', authority: 'legacy' };
}
