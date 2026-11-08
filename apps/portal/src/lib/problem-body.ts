/** Readers of the problem bodies the browser receives from the portal's route handlers (client-safe: no next/server). */

/** The first `code` of a problem body. */
export function problemCode(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const errors = (body as { errors?: unknown }).errors;
  if (!Array.isArray(errors)) return undefined;
  for (const e of errors) {
    if (e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string") return (e as { code: string }).code;
  }
  return undefined;
}

/** The Spanish `detail` of a problem body, if any. */
export function problemDetail(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const d = (body as { detail?: unknown }).detail;
  return typeof d === "string" && d ? d : undefined;
}

/** Status, parsed JSON body and first code of a fetch answer. */
export async function readAnswer(res: Response): Promise<{ status: number; ok: boolean; body: unknown; code: string | undefined }> {
  const body: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, body, code: problemCode(body) };
}
