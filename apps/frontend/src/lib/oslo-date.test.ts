import { describe, expect, test } from 'vitest';
import { isRealDate, osloDay } from './oslo-date';

describe('osloDay', () => {
  test('gives the next Oslo day for a UTC instant late in the evening', () => {
    expect(osloDay(Date.parse('2025-12-13T23:30:00Z'))).toBe('2025-12-14');
    expect(osloDay(Date.parse('2026-06-17T22:30:00Z'))).toBe('2026-06-18');
  });

  test('gives the same day when Oslo has not passed midnight', () => {
    expect(osloDay(Date.parse('2025-12-13T22:59:00Z'))).toBe('2025-12-13');
    expect(osloDay(new Date('2026-06-17T21:59:00Z'))).toBe('2026-06-17');
  });

  test('gives null for an invalid time', () => {
    expect(osloDay(Number.NaN)).toBeNull();
    expect(osloDay(new Date('not a date'))).toBeNull();
  });
});

describe('isRealDate', () => {
  test('accepts a real calendar day', () => {
    expect(isRealDate('2025-12-13')).toBe(true);
    expect(isRealDate('2024-02-29')).toBe(true);
  });

  test('refuses a day the calendar does not have', () => {
    expect(isRealDate('2025-02-29')).toBe(false);
    expect(isRealDate('2025-13-01')).toBe(false);
    expect(isRealDate('2025-04-31')).toBe(false);
  });

  test('refuses text that is not YYYY-MM-DD', () => {
    expect(isRealDate('13.12.2025')).toBe(false);
    expect(isRealDate('2025-12-13T10:00:00Z')).toBe(false);
    expect(isRealDate('')).toBe(false);
  });
});
