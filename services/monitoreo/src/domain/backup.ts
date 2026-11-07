/**
 * Backup health of one device (F10, REQ-15): failing when the last result was not ok, when no good backup was
 * ever recorded, or when the last good backup is older than `maxAgeHours` (RMM_BACKUP_MAX_AGE_HOURS, 36).
 */
const HOUR_MS = 60 * 60 * 1000;

export function isBackupFailing(
  row: { ok: boolean; lastOkAt: Date | null },
  now: Date,
  maxAgeHours: number,
): boolean {
  if (!row.ok || row.lastOkAt === null) return true;
  return now.getTime() - row.lastOkAt.getTime() > maxAgeHours * HOUR_MS;
}
