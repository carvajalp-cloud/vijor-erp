/** Entry numbers (CONTRACT §8.1.8): `AS-<year>-<seq>` with at least 6 digits; grows beyond 999999. */
export function entryNumber(year: number, seq: number): string {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) throw new RangeError(`invalid year ${year}`);
  if (!Number.isInteger(seq) || seq < 1) throw new RangeError(`invalid sequence ${seq}`);
  return `AS-${year}-${String(seq).padStart(6, "0")}`;
}
