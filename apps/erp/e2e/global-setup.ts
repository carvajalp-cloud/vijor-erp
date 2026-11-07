/**
 * N30 guard of the ERP e2e: the suites send real-looking messages (tickets.spec.ts answers a customer on the synthetic
 * mobile 6112-0000, a valid Panamá number; erp.spec.ts sends a quote to its lead), so the whole run aborts unless
 * notificaciones runs WHATSAPP_MODE=simulated and EMAIL_MODE=simulated. Same check as apps/tecnico/e2e/tecnico.spec.ts
 * and the demo. The dev services run with AUTH_DISABLED=true, so GET /status needs no token.
 */
const NOTIF = process.env["NOTIFICACIONES_URL"] ?? "http://localhost:3015";

export default async function globalSetup(): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${NOTIF}/api/v1/status`, { signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw new Error(`N30: ${NOTIF}/api/v1/status is unreachable (${err instanceof Error ? err.message : String(err)}): the ERP e2e needs notificaciones in simulated mode`);
  }
  if (!res.ok) throw new Error(`N30: GET ${NOTIF}/api/v1/status answered ${res.status}`);
  const modes = (await res.json()) as { whatsappMode?: string; emailMode?: string };
  if (modes.whatsappMode !== "simulated" || modes.emailMode !== "simulated") {
    throw new Error(
      `N30: notificaciones must run WHATSAPP_MODE=simulated and EMAIL_MODE=simulated (whatsappMode=${String(modes.whatsappMode)}, emailMode=${String(modes.emailMode)}): aborting the ERP e2e`,
    );
  }
}
