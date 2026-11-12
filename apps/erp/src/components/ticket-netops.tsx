import type { ReactNode } from "react";

import { Panel, Pill } from "@/components/ui";
import { NETOPS_KIND, NETOPS_SEVERITY, NETOPS_SEVERITY_TONE, dateTime } from "@/lib/format";
import { isTechnicalTicket, netopsOrigin } from "@/lib/netops";
import type { TicketDetail } from "@/lib/types";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

/**
 * Phase 8 (CONTRACT §9.1): "Origen: Vijor NetOps" on a ticket NetOps asked for; tickets of the monitoring retired in
 * Phase 8 (channel `rmm`, or `monitor` without NetOps data) say so. Nothing for the other tickets.
 */
export function NetopsPanel({ t }: { t: TicketDetail }) {
  if (!isTechnicalTicket(t)) return null;
  const o = netopsOrigin(t);
  if (!o) {
    return (
      <Panel title="Origen" testId="ticket-netops">
        <p className="mt-2 text-sm text-muted" data-testid="ticket-legacy-monitoring">Ticket del monitoreo anterior (retirado en la Fase 8).</p>
      </Panel>
    );
  }
  const kind = (o.kind ? NETOPS_KIND[o.kind] : undefined) ?? o.kindRaw ?? o.kind ?? "Aviso técnico";
  return (
    <Panel title="Origen: Vijor NetOps" testId="ticket-netops">
      <dl className="mt-3 space-y-2 text-sm">
        <Row label="Aviso">{kind}{o.kind === "other" && o.kindRaw ? ` (${o.kindRaw})` : ""}</Row>
        {o.severity ? (
          <Row label="Severidad">
            <Pill value={NETOPS_SEVERITY_TONE[o.severity] ?? o.severity} label={NETOPS_SEVERITY[o.severity] ?? o.severity} />
          </Row>
        ) : null}
        <Row label="Desde">{dateTime(o.startedAt)}</Row>
        {o.siteName ? <Row label="Sede">{o.siteName}</Row> : null}
        <Row label="Referencia en NetOps"><span className="font-mono text-xs">{o.externalId}</span></Row>
      </dl>
      {o.links.length > 0 ? (
        <ul className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
          {o.links.map((l) => (
            <li key={l.url}>
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{l.label}</a>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-xs text-muted">Vijor NetOps envía las notas y la resolución de este aviso; la mesa de ayuda lo atiende como cualquier ticket.</p>
    </Panel>
  );
}
