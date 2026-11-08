import { Banner, Panel, Pill, ResultRows } from "@/components/ui";
import { apiResult } from "@/lib/api";
import { date, dateTime, panamaPeriodStart, periodLabel } from "@/lib/format";
import type { ReportesStatus, StaffReportView } from "@/lib/types";

const REPORT_STATUS: Record<string, string> = { pendiente: "Pendiente", reintento: "Reintentando", generado: "Generado", fallido: "Falló" };
const REPORT_TONE: Record<string, string> = { pendiente: "pendiente", reintento: "esperando_cliente", generado: "aceptada", fallido: "rechazada" };
const SIN_DESTINATARIO = "sin_destinatario";

/** Delivery of one channel (§12.2): "Enviado", "Falló: …", "Sin destinatario", or nothing yet. */
export function deliveryLabel(r: Pick<StaffReportView, "status" | "deliveryErrors">, deliveredAt: string | null, channel: "whatsapp" | "email"): string {
  if (deliveredAt) return `Enviado · ${dateTime(deliveredAt)}`;
  const err = r.deliveryErrors[channel];
  if (err === SIN_DESTINATARIO) return "Sin destinatario";
  if (err) return `Falló: ${err}`;
  return r.status === "generado" ? "En camino" : "—";
}

/**
 * §19 M1: JetStream keeps 30 days, so after a late first boot the oldest periods miss data. When a producer's oldest
 * event is later than the start of the oldest listed period, the tab says from when the data is complete.
 */
export function missingDataSince(rows: Pick<StaffReportView, "period">[], oldestEventAt: Record<string, string | null> | undefined): string | null {
  if (rows.length === 0 || !oldestEventAt) return null;
  const oldestPeriod = rows.map((r) => r.period).sort()[0];
  if (!oldestPeriod) return null;
  const start = panamaPeriodStart(oldestPeriod).getTime();
  const later = Object.values(oldestEventAt)
    .filter((v): v is string => typeof v === "string" && new Date(v).getTime() > start)
    .sort();
  return later.at(-1) ?? null;
}

/** The "Reportes" tab of /clientes/[id] (§12.2, §5.5): monthly reports with status, delivery per channel and download. */
export async function AccountReportsTab({ accountId }: { accountId: string }) {
  const [reports, status] = await Promise.all([
    apiResult<StaffReportView[]>("reportes", `/accounts/${accountId}/reports`),
    apiResult<ReportesStatus>("reportes", "/status"),
  ]);
  const s = status.ok ? status.data : null;
  const since = reports.ok ? missingDataSince(reports.data, s?.oldestEventAt) : null;
  return (
    <div className="space-y-6" data-testid="tab-reportes">
      {s && !s.reportsEnabled ? (
        <Banner tone="warning" testId="reports-disabled">Los reportes mensuales están apagados en este ambiente: no se genera ni se envía ninguno.</Banner>
      ) : null}
      {s && !(s.storageOk && s.gotenbergOk) ? (
        <Banner tone="danger" testId="reports-storage">El almacenamiento o el generador de PDF no responden: los reportes se reintentarán solos.</Banner>
      ) : null}
      {since ? (
        <Banner tone="warning" testId="reports-missing-data">Los datos anteriores a {date(since)} no están en los reportes.</Banner>
      ) : null}
      <Panel title="Reportes mensuales" testId="account-reports">
        <p className="mt-1 text-sm text-muted">
          Cada día 1 a las {s ? `${s.sendHour}:00` : "8:00"} (hora de Panamá) se genera el reporte del mes anterior y se envía por WhatsApp y correo.
          {s?.nextDue ? ` Próximo: ${periodLabel(s.nextDue.period)}, el ${dateTime(s.nextDue.dueAt)}.` : ""}
        </p>
        <ResultRows result={reports} what="Reportes" empty="Esta cuenta todavía no tiene reportes mensuales.">
          {(rows) => (
            <div className="mt-3 overflow-x-auto">
              <table className="data" data-testid="account-reports-table">
                <thead>
                  <tr><th>Mes</th><th>Estado</th><th>Generado</th><th>WhatsApp</th><th>Correo</th><th>PDF</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} data-testid="report-row">
                      <td className="whitespace-nowrap">{r.periodLabel ?? periodLabel(r.period)}</td>
                      <td>
                        <span className="flex flex-wrap gap-1">
                          <Pill value={REPORT_TONE[r.status] ?? r.status} label={REPORT_STATUS[r.status] ?? r.status} />
                          {r.late ? <Pill value="por_vencer" label="Con retraso" /> : null}
                        </span>
                        {r.attempts > 0 && r.status !== "generado" ? <span className="block text-xs text-muted">{r.attempts} intento(s)</span> : null}
                        {r.error && r.status !== "generado" ? <span className="block text-xs text-red-700">{r.error}</span> : null}
                      </td>
                      <td>{dateTime(r.generatedAt)}</td>
                      <td data-testid="report-whatsapp">{deliveryLabel(r, r.deliveredWhatsappAt, "whatsapp")}</td>
                      <td data-testid="report-email">{deliveryLabel(r, r.deliveredEmailAt, "email")}</td>
                      <td>
                        {r.status === "generado" ? (
                          // a plain link to the route handler that streams reportes' PDF with the user's token
                          <a href={`/clientes/${accountId}/reportes/${r.id}/pdf`} className="font-medium text-brand hover:underline" target="_blank" rel="noreferrer">
                            Descargar PDF
                          </a>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ResultRows>
      </Panel>
    </div>
  );
}
