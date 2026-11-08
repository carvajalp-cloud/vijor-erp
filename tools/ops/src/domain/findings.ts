// Shared result type of every ops check (CONTRACT §13.1). A message never contains a secret value.

export interface Finding {
  code: string;
  path: string;
  message: string;
  severity: "error" | "warning";
}

export function finding(code: string, path: string, message: string, severity: Finding["severity"] = "error"): Finding {
  return { code, path, message, severity };
}

/** True when at least one finding is an error (warnings never fail a check). */
export function hasErrors(findings: readonly Finding[]): boolean {
  return findings.some((f) => f.severity === "error");
}

/** Plain JSON object (not null, not an array). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** String value of `obj[key]`, or undefined when absent or not a string. */
export function str(obj: unknown, key: string): string | undefined {
  if (!isRecord(obj)) return undefined;
  const v = obj[key];
  return typeof v === "string" ? v : undefined;
}
