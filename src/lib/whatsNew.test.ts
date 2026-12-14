import { describe, expect, it } from 'vitest';
import { WHATS_NEW, releaseDay } from './whatsNew';

describe('published release notes', () => {
  it('keeps the homepage, feed and roadmap in newest-first editorial order', () => {
    const dates = WHATS_NEW.map((entry) => entry.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it('gives every entry a unique public fragment, including same-day releases', () => {
    const ids = WHATS_NEW.map((entry) => entry.id);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('formats the published day without shifting it to local time', () => {
    expect(releaseDay('2026-01-01')).toBe('Jan 1');
  });
});
