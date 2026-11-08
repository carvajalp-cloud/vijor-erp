import { Field, Input, Textarea, buttonClasses } from "@vijor/ui";
import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { CHANNEL, CONSENT_SOURCE, CONTACT_STATUS } from "@/components/merc-ui";
import { Pill, ResultRows } from "@/components/ui";
import { consentAction } from "@/lib/actions";
import { apiResult } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { type SearchParams, one, qs } from "@/lib/params";
import type { ContactPointView } from "@/lib/types";

const LIMIT = 50;
const STATUS_TONE: Record<string, string> = { sin_respuesta: "nuevo", aceptado: "aceptada", baja: "baja" };

/**
 * "Contactos": each WhatsApp number and e-mail (D17: consent is per address) with its status and history.
 * "Registrar autorización" needs written evidence; "Registrar baja" always works.
 */
export async function ContactsTab({ sp }: { sp: SearchParams }) {
  const q = one(sp["q"]).slice(0, 200);
  const result = await apiResult<ContactPointView[]>("mercadeo", `/contact-points${qs({ q, limit: LIMIT })}`);
  return (
    <section data-testid="tab-contactos" className="space-y-4">
      <form method="get" action="/mercadeo" className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-white p-4">
        <input type="hidden" name="tab" value="contactos" />
        <div className="min-w-64 flex-1">
          <Field label="Buscar" htmlFor="cp-q" hint="Teléfono, correo o empresa.">
            <Input id="cp-q" name="q" defaultValue={q} maxLength={200} />
          </Field>
        </div>
        <button type="submit" className={buttonClasses("primary", "sm")}>Buscar</button>
      </form>
      <ResultRows result={result} what="Mercadeo" empty={q ? "Ningún contacto coincide." : "Todavía no hay contactos."} limit={LIMIT}>
        {(rows) => (
          <ul className="space-y-3" data-testid="contacts-list">
            {rows.map((cp) => (
              <li key={cp.id} className="rounded-xl border border-line bg-white p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{cp.address}</p>
                  <span className="text-sm text-muted">{CHANNEL[cp.channel] ?? cp.channel}</span>
                  <Pill value={STATUS_TONE[cp.status] ?? cp.status} label={CONTACT_STATUS[cp.status] ?? cp.status} />
                  <span className="text-sm text-muted">
                    {[cp.name, cp.company].filter(Boolean).join(" · ")}
                    {cp.leadId ? (
                      <>
                        {" · "}
                        <Link href={`/leads/${cp.leadId}`} className="text-brand hover:underline">Ver lead</Link>
                      </>
                    ) : null}
                  </span>
                </div>
                {cp.history.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-xs text-muted">
                    {cp.history.map((h, i) => (
                      <li key={`${cp.id}-${i}`}>
                        {dateTime(h.at)} · {h.status === "aceptado" ? "Aceptó" : "Baja"} · {CONSENT_SOURCE[h.source] ?? h.source}
                        {h.actorName ? ` · ${h.actorName}` : ""}
                        {h.evidence ? ` · «${h.evidence}»` : ""}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-6">
                  {cp.status !== "aceptado" ? (
                    <details className="min-w-64 flex-1">
                      <summary className="cursor-pointer text-sm font-medium text-brand">Registrar autorización</summary>
                      <ActionForm action={consentAction} submitLabel="Registrar autorización" variant="secondary" className="mt-2">
                        <input type="hidden" name="id" value={cp.id} />
                        <input type="hidden" name="op" value="opt-in" />
                        <Field label="Cómo y cuándo aceptó" htmlFor={`in-${cp.id}`} hint="Por ejemplo: «Lo pidió por WhatsApp el 7-11-2026».">
                          <Textarea id={`in-${cp.id}`} name="evidence" required minLength={10} maxLength={500} className="min-h-20" />
                        </Field>
                      </ActionForm>
                    </details>
                  ) : null}
                  {cp.status !== "baja" ? (
                    <details className="min-w-64 flex-1">
                      <summary className="cursor-pointer text-sm font-medium text-brand">Registrar baja</summary>
                      <ActionForm action={consentAction} submitLabel="Registrar baja" variant="secondary" className="mt-2">
                        <input type="hidden" name="id" value={cp.id} />
                        <input type="hidden" name="op" value="opt-out" />
                        <Field label="Nota (opcional)" htmlFor={`out-${cp.id}`}>
                          <Textarea id={`out-${cp.id}`} name="evidence" maxLength={500} className="min-h-20" />
                        </Field>
                      </ActionForm>
                    </details>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </ResultRows>
    </section>
  );
}
