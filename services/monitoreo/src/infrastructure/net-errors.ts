/**
 * Reasons of failed network calls (link probes, Tactical RMM API). Staff read them word for word: a probe error
 * becomes `link_monitors.last_error` (ERP monitor table) and an RMM error becomes `/status.rmmSyncError` and the 502
 * detail of `POST /jobs/rmm-sync`. So they are Spanish of Panamá (repo CLAUDE.md "Language"); the socket code or the
 * library detail stays in parentheses for whoever reads the logs. Log lines stay English.
 */

/** Socket and undici error codes → what a coordinator reads. Unknown codes read "conexión fallida". */
const SOCKET_REASONS: Readonly<Record<string, string>> = {
  ECONNREFUSED: "conexión rechazada",
  ECONNRESET: "conexión interrumpida",
  ECONNABORTED: "conexión interrumpida",
  EPIPE: "conexión interrumpida",
  ENOTFOUND: "no se encontró el nombre del destino",
  EAI_AGAIN: "no se pudo resolver el nombre del destino",
  EHOSTUNREACH: "destino inalcanzable",
  EHOSTDOWN: "destino inalcanzable",
  ENETUNREACH: "red inalcanzable",
  ENETDOWN: "red inalcanzable",
  ETIMEDOUT: "sin respuesta",
  UND_ERR_CONNECT_TIMEOUT: "sin respuesta al conectar",
  UND_ERR_HEADERS_TIMEOUT: "sin respuesta del servidor",
  UND_ERR_SOCKET: "la conexión se cerró",
};

/** Library failures that carry no code, by message. */
const MESSAGE_REASONS: Readonly<Record<string, string>> = {
  // undici refuses the WHATWG "bad ports" before connecting (the prober falls back to a TCP handshake)
  "bad port": "puerto no permitido para http",
};

/** Same bound as the probe errors stored in `link_monitors.last_error` before (300 characters). */
export const MAX_REASON = 300;

export function codeOf(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "code" in e && typeof e.code === "string"
    ? e.code
    : undefined;
}

/** `AbortSignal.timeout()` rejects with a `TimeoutError`; an explicit abort is an `AbortError`. */
export function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

/** `sin respuesta en 5000 ms`. */
export function timeoutReason(timeoutMs: number): string {
  return `sin respuesta en ${timeoutMs} ms`;
}

/** `conexión rechazada (ECONNREFUSED)`; a code without a known meaning → `conexión fallida (<code>)`. */
export function socketReason(code: string): string {
  return `${SOCKET_REASONS[code] ?? "conexión fallida"} (${code})`;
}

/**
 * Why a `fetch` or socket call failed: a timeout, a socket code (on the error or on its `cause`, as undici reports
 * it), else the library message as a technical detail in parentheses; clipped to {@link MAX_REASON} characters.
 */
export function networkReason(err: unknown, timeoutMs: number): string {
  if (isTimeout(err)) return timeoutReason(timeoutMs);
  const cause = err instanceof Error ? err.cause : undefined;
  const code = codeOf(cause) ?? codeOf(err);
  if (code !== undefined) return socketReason(code).slice(0, MAX_REASON);
  const detail = (cause instanceof Error ? cause.message : err instanceof Error ? err.message : "").trim();
  if (detail === "") return "error desconocido";
  return `${MESSAGE_REASONS[detail] ?? "conexión fallida"} (${detail})`.slice(0, MAX_REASON);
}
