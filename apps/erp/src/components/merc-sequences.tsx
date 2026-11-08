import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { CHANNEL, TRIGGER } from "@/components/merc-ui";
import { Pill, ResultRows } from "@/components/ui";
import { setSequenceActiveAction } from "@/lib/actions";
import { apiResult } from "@/lib/api";
import type { SequenceView } from "@/lib/types";

/**
 * "Secuencias": the two seeded follow-ups (D19), inactive until an admin activates them. Steps and enrolments are on
 * the sequence page; "Activar"/"Desactivar" only for admin.
 */
export async function SequencesTab({ isAdmin }: { isAdmin: boolean }) {
  const result = await apiResult<SequenceView[]>("mercadeo", "/sequences");
  return (
    <section data-testid="tab-secuencias" className="space-y-4">
      <p className="text-sm text-muted">
        Las secuencias solo escriben a quien nos contactó por el sitio o por WhatsApp, en horario de envío, y se detienen solas cuando la persona responde, pide la visita, avanza o pide no recibir mensajes.
      </p>
      <ResultRows result={result} what="Mercadeo" empty="No hay secuencias.">
        {(rows) => (
          <div className="overflow-x-auto rounded-xl border border-line bg-white">
            <table className="data" data-testid="sequences-table">
              <thead>
                <tr>
                  <th>Secuencia</th>
                  <th>Se inicia con</th>
                  <th>Pasos</th>
                  <th>Estado</th>
                  <th className="text-right">Activas</th>
                  <th className="text-right">Completadas</th>
                  <th className="text-right">Detenidas</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <Link href={`/mercadeo/secuencias/${s.id}`} className="text-brand hover:underline">{s.name}</Link>
                      <span className="block text-xs text-muted">Hasta {s.maxDays} días</span>
                    </td>
                    <td>{TRIGGER[s.trigger] ?? s.trigger}</td>
                    <td className="text-xs">{s.steps.map((st) => `+${st.delayHours} h ${CHANNEL[st.channel] ?? st.channel}`).join(" · ")}</td>
                    <td><Pill value={s.active ? "activo" : "pausado"} label={s.active ? "Activa" : "Inactiva"} /></td>
                    <td className="text-right">{s.counts.activa}</td>
                    <td className="text-right">{s.counts.completada}</td>
                    <td className="text-right">{s.counts.detenida}</td>
                    <td>
                      {isAdmin ? (
                        <ActionForm
                          action={setSequenceActiveAction}
                          submitLabel={s.active ? "Desactivar" : "Activar"}
                          variant="secondary"
                          {...(s.active ? { confirm: "Al desactivarla se detienen todos sus seguimientos en curso." } : {})}
                        >
                          <input type="hidden" name="id" value={s.id} />
                          <input type="hidden" name="active" value={s.active ? "false" : "true"} />
                        </ActionForm>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ResultRows>
    </section>
  );
}
