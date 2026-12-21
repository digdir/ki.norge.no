const OSLO_DAY_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Oslo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * The day in Oslo as YYYY-MM-DD, the day the site shows, not the day in UTC. Built from the parts,
 * since the order and separators format() gives for a locale have changed between ICU versions.
 */
export function osloDay(time: number | Date): string | null {
  const value = time instanceof Date ? time.getTime() : time;
  if (Number.isNaN(value)) return null;
  const parts = OSLO_DAY_PARTS.formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Whether a YYYY-MM-DD text is a day the calendar has, so 2025-02-29 is not. */
export function isRealDate(day: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return false;
  const [year, month, date] = [+match[1], +match[2], +match[3]];
  const utc = new Date(Date.UTC(year, month - 1, date));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === date;
}
