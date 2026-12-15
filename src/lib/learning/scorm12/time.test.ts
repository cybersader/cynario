import { describe, expect, it } from 'vitest';
import { serializeScorm12SessionTime } from './time';

describe('SCORM 1.2 session time', () => {
  it('floors fractional seconds and pads hours to four digits', () => {
    expect(serializeScorm12SessionTime(3_661_999)).toBe('0001:01:01');
  });

  it('allows hours beyond four digits', () => {
    expect(serializeScorm12SessionTime(12_345 * 3_600_000)).toBe('12345:00:00');
  });

  it('refuses invalid elapsed durations', () => {
    expect(serializeScorm12SessionTime(-1)).toBeNull();
    expect(serializeScorm12SessionTime(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
