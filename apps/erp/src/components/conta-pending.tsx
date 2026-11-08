import { Field, Textarea } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { DISMISS_NOTE, PENDING_REASON, SOURCE_KIND, Tag } from "@/components/conta-ui";
import { Panel, ResultRows } from "@/components/ui";
import { dismissSourceAction, retrySourceAction } from "@/lib/actions";
import { apiResult, tryApi } from "@/lib/api";
import { date, dateTime } from "@/lib/format";
import type { RoleMapping, SourceDocumentView } from "@/lib/types";

const LIMIT = 200;

/**
 * "Pendientes": documents without an entry (unmapped concept, inconsistent amounts, unknown invoice…) with "Reintentar"
 * and "Descartar con motivo" (B6), and the "Descartados" list with who, when and why.
 */
export async function PendingTab() {
  const [pending, ignored, roles] = await Promise.all([
    apiResult<SourceDocumentView[]>("contabilidad", `/source-documents?status=pendiente&limit=${LIMIT}`),
    apiResult<SourceDocumentView[]>("contabilidad", `/source-documents?status=ignorado&limit=${LIMIT}`),
    tryApi<RoleMapping[]>("contabilidad", "/roles", []),
  ]);
  const label = new Map(roles.map((r) => [r.role, r.label]));
  const dismissed: typeof ignored = ignored.ok ? { ok: true, data: ignored.data.filter((d) => d.dismissedAt) } : ignored;
  return (
    <section data-testid="tab-pendientes" className="space-y-6">
      <ResultRows result={pending} what="Contabilidad" empty="No hay documentos pendientes: todo tiene su asiento." limit={LIMIT}>
        {(rows) => (
          <ul className="space-y-3" data-testid="pending-list">
            {rows.map((d) => (
              <li key={d.id} className="rounded-xl border border-line bg-white p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{SOURCE_KIND[d.kind] ?? d.kind} {d.documentNumber}</p>
                  <span className="text-sm text-muted">{date(`${d.documentDate}T12:00:00Z`)}{d.customerName ? ` · ${d.customerName}` : ""}</span>
                  {d.simulated ? <Tag>Prueba</Tag> : null}
                </div>
                <p className="mt-1 text-sm">Motivo: {PENDING_REASON[d.errorCode ?? ""] ?? d.errorCode ?? "—"}</p>
                {d.missingRoles.length > 0 ? (
                  <p className="mt-1 text-sm">Conceptos sin cuenta: {d.missingRoles.map((r) => label.get(r) ?? r).join(", ")}</p>
                ) : null}
                {d.detail ? <p className="mt-1 text-xs text-muted">{d.detail}</p> : null}
                <div className="mt-2 flex flex-wrap items-start gap-4">
                  <ActionForm action={retrySourceAction} submitLabel="Reintentar" variant="secondary">
                    <input type="hidden" name="id" value={d.id} />
                  </ActionForm>
                  <details className="min-w-64 flex-1">
                    <summary className="cursor-pointer text-sm font-medium text-brand">Descartar con motivo</summary>
                    <ActionForm action={dismissSourceAction} submitLabel="Descartar con motivo" variant="secondary" className="mt-2 space-y-2">
                      <input type="hidden" name="id" value={d.id} />
                      <p className="text-sm text-muted">{DISMISS_NOTE}</p>
                      <Field label="Motivo" htmlFor={`dis-${d.id}`}>
                        <Textarea id={`dis-${d.id}`} name="reason" required minLength={10} maxLength={500} className="min-h-20" />
                      </Field>
                    </ActionForm>
                  </details>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ResultRows>
      <Panel title="Descartados" testId="dismissed-list">
        <ResultRows result={dismissed} what="Contabilidad" empty="Ningún documento descartado.">
          {(rows) => (
            <div className="mt-2 overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th>Documento</th>
                    <th>Fecha</th>
                    <th>Motivo original</th>
                    <th>Descartado por</th>
                    <th>Cuándo</th>
                    <th>Por qué</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((d) => (
                    <tr key={d.id}>
                      <td>{SOURCE_KIND[d.kind] ?? d.kind} {d.documentNumber}</td>
                      <td>{date(`${d.documentDate}T12:00:00Z`)}</td>
                      <td>{PENDING_REASON[d.errorCode ?? ""] ?? d.errorCode ?? "—"}</td>
                      <td>{d.dismissedBy ?? "—"}</td>
                      <td>{dateTime(d.dismissedAt)}</td>
                      <td className="whitespace-pre-wrap">{d.dismissReason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ResultRows>
      </Panel>
    </section>
  );
}
