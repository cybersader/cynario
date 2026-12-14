import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { consentKey, recallConsent, rememberConsent } from './consentMemory';

describe('video consent memory — per (scenario, host), session-scoped, fail-safe', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('consentKey is stable and encodes both parts (no `::` collisions)', () => {
    expect(consentKey('s1', 'youtube.com')).toBe(consentKey('s1', 'youtube.com'));
    // a host containing `::` cannot masquerade as a different (scenario, host) pair
    expect(consentKey('a', 'b::c')).not.toBe(consentKey('a::b', 'c'));
  });

  it('does not remember until an explicit opt-in (gate shows first time)', () => {
    expect(recallConsent('s1', 'youtube.com')).toBe(false);
    rememberConsent('s1', 'youtube.com');
    expect(recallConsent('s1', 'youtube.com')).toBe(true);
  });

  it('scopes consent to the exact scenario AND host', () => {
    rememberConsent('s1', 'youtube.com');
    expect(recallConsent('s1', 'youtube.com')).toBe(true);
    expect(recallConsent('s2', 'youtube.com')).toBe(false); // other scenario still gates
    expect(recallConsent('s1', 'vimeo.com')).toBe(false); // other host still gates
  });

  it('persists multiple grants side by side', () => {
    rememberConsent('s1', 'youtube.com');
    rememberConsent('s1', 'vimeo.com');
    expect(recallConsent('s1', 'youtube.com')).toBe(true);
    expect(recallConsent('s1', 'vimeo.com')).toBe(true);
  });

  it('empty scenario id or host never remembers (falls back to gating)', () => {
    rememberConsent('', 'youtube.com');
    rememberConsent('s1', '');
    expect(recallConsent('', 'youtube.com')).toBe(false);
    expect(recallConsent('s1', '')).toBe(false);
  });

  it('recall fails CLOSED when storage read throws (gate still shows)', () => {
    rememberConsent('s1', 'youtube.com');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    expect(recallConsent('s1', 'youtube.com')).toBe(false);
  });

  it('a corrupt stored blob is ignored (recall false, no throw)', () => {
    sessionStorage.setItem('cynario:video-consent', 'not json{');
    expect(() => recallConsent('s1', 'youtube.com')).not.toThrow();
    expect(recallConsent('s1', 'youtube.com')).toBe(false);
  });

  it('remember is a silent no-op when the write throws (no crash)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    expect(() => rememberConsent('s1', 'youtube.com')).not.toThrow();
  });
});
