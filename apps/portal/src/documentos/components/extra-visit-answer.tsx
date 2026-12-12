"use client";

import { Button, Checkbox } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { Turnstile } from "@/documentos/components/turnstile";
import { t } from "@/documentos/lib/t";

/**
 * A1 (D10): the customer accepts or rejects the quote of an extra on-site visit. No legal data: a consent box,
 * the honeypot and Turnstile, as every public form. ventas answers 200 (also when already answered) or a 409
 * with its Spanish message (answered otherwise, voided or past the deadline), which is shown as is.
 */
export function ExtraVisitAnswer({ id, token, siteKey }: { id: string; token: string; siteKey: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnstile, setTurnstile] = useState<string | null>(null);
  const x = t.quote.extraVisit;

  async function answer(action: "aceptar_visita" | "rechazar_visita", website: string) {
    setBusy(true);
    setError(null);
    const body = action === "aceptar_visita" ? { consent: true, website, turnstileToken: turnstile ?? undefined } : { website, turnstileToken: turnstile ?? undefined };
    const res = await fetch(`/api/cotizaciones/${id}?token=${token}&accion=${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (res?.ok) {
      router.refresh();
      return;
    }
    const problem: { errors?: { path: string; message: string }[] } = res ? ((await res.json().catch(() => ({}))) as object) : {};
    const first = problem.errors?.[0];
    if (res?.status === 409 && first) setError(first.message);
    else if (problem.errors?.some((e) => e.path === "turnstileToken")) setError(t.forms.captcha);
    else setError(t.common.errorGeneric);
    setBusy(false);
  }

  function onAccept(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    if (!data.get("consent")) {
      setError(t.forms.consentRequired);
      return;
    }
    const website = data.get("website");
    void answer("aceptar_visita", typeof website === "string" ? website : "");
  }

  function onReject(form: HTMLFormElement | null) {
    if (!window.confirm(x.rejectConfirm)) return;
    const raw = form ? new FormData(form).get("website") : null;
    const website = typeof raw === "string" ? raw : "";
    void answer("rechazar_visita", website);
  }

  return (
    <form onSubmit={onAccept} noValidate className="space-y-5" data-testid="extra-visit-answer">
      <div className="hidden" aria-hidden="true">
        <label htmlFor="website">Sitio web</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <div className="flex items-start gap-3">
        <Checkbox id="consent" name="consent" />
        <label htmlFor="consent" className="text-sm text-muted">
          {x.consent}
        </label>
      </div>
      <Turnstile siteKey={siteKey} onToken={setTurnstile} />
      {error ? (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button type="submit" size="lg" disabled={busy} data-testid="extra-visit-accept">
          {busy ? t.common.sending : x.accept}
        </Button>
        <Button type="button" variant="secondary" size="lg" disabled={busy} data-testid="extra-visit-reject" onClick={(e) => onReject(e.currentTarget.form)}>
          {x.reject}
        </Button>
      </div>
    </form>
  );
}
