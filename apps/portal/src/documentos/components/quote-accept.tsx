"use client";

import { Button, Checkbox, Field, Input } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { Turnstile } from "@/documentos/components/turnstile";
import { t } from "@/documentos/lib/t";

type Errors = Partial<Record<"company" | "ruc" | "dv" | "legalRepresentative" | "billingEmail" | "whatsapp" | "securityContactEmail" | "sites" | "consent" | "captcha" | "form", string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Legal data + acceptance → the contract is generated and the customer is sent to sign it. */
export function QuoteAccept({ id, token, defaultCompany, siteKey }: { id: string; token: string; defaultCompany: string; siteKey: string }) {
  const router = useRouter();
  const [sites, setSites] = useState([{ name: "Sede principal", address: "" }]);
  const [status, setStatus] = useState<"idle" | "sending">("idle");
  const [errors, setErrors] = useState<Errors>({});
  const [turnstile, setTurnstile] = useState<string | null>(null);
  const q = t.quote;
  const f = t.forms;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const field = (k: string) => {
      const v = data.get(k);
      return typeof v === "string" ? v.trim() : "";
    };
    const next: Errors = {};
    if (field("company").length < 2) next.company = t.common.required;
    if (field("ruc").length < 3) next.ruc = t.common.required;
    if (field("dv").length < 1) next.dv = t.common.required;
    if (field("legalRepresentative").length < 2) next.legalRepresentative = t.common.required;
    if (!EMAIL.test(field("billingEmail"))) next.billingEmail = f.emailInvalid;
    if (field("whatsapp").length < 6) next.whatsapp = f.phoneInvalid;
    const securityContactEmail = field("securityContactEmail");
    if (securityContactEmail && !EMAIL.test(securityContactEmail)) next.securityContactEmail = f.emailInvalid;
    if (sites.some((s) => s.name.trim().length < 1 || s.address.trim().length < 6)) next.sites = t.common.required;
    if (!data.get("consent")) next.consent = f.consentRequired;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setStatus("sending");
    const res = await fetch(`/api/cotizaciones/${id}?token=${token}&accion=aceptar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        company: field("company"),
        ruc: field("ruc"),
        dv: field("dv"),
        legalRepresentative: field("legalRepresentative"),
        billingEmail: field("billingEmail"),
        whatsapp: field("whatsapp"),
        // A1 (D29): optional; sent only when filled
        ...(securityContactEmail ? { securityContactEmail } : {}),
        sites: sites.map((s) => ({ name: s.name.trim(), address: s.address.trim() })),
        consent: true,
        website: field("website"),
        turnstileToken: turnstile ?? undefined,
      }),
    });
    if (res.ok) {
      const out = (await res.json()) as { contractId: string; contractToken: string };
      router.push(`/firma/${out.contractId}?token=${out.contractToken}`);
      return;
    }
    const problem = (await res.json().catch(() => ({}))) as { errors?: { path: string; message: string }[] };
    const mapped: Errors = {};
    for (const err of problem.errors ?? []) {
      if (err.path === "turnstileToken") mapped.captcha = f.captcha;
      else if (err.path in ({ company: 1, ruc: 1, dv: 1, legalRepresentative: 1, billingEmail: 1, whatsapp: 1, securityContactEmail: 1, sites: 1 } as Record<string, number>)) mapped[err.path as keyof Errors] = err.message;
      else if (err.path === "quote") mapped.form = err.message;
    }
    if (Object.keys(mapped).length === 0) mapped.form = t.common.errorGeneric;
    setErrors(mapped);
    setStatus("idle");
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-5" data-testid="quote-accept-form">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label={q.company} htmlFor="company" required error={errors.company}>
            <Input id="company" name="company" defaultValue={defaultCompany} autoComplete="organization" required />
          </Field>
        </div>
        <Field label={q.ruc} htmlFor="ruc" required error={errors.ruc}>
          <Input id="ruc" name="ruc" placeholder="155586305-2-2014" required />
        </Field>
        <Field label={q.dv} htmlFor="dv" required error={errors.dv}>
          <Input id="dv" name="dv" placeholder="26" required />
        </Field>
        <Field label={q.legalRepresentative} htmlFor="legalRepresentative" required error={errors.legalRepresentative}>
          <Input id="legalRepresentative" name="legalRepresentative" autoComplete="name" required />
        </Field>
        <Field label={q.whatsapp} htmlFor="whatsapp" required error={errors.whatsapp}>
          <Input id="whatsapp" name="whatsapp" type="tel" inputMode="tel" placeholder={f.phonePlaceholder} required />
        </Field>
        <div className="sm:col-span-2">
          <Field label={q.billingEmail} htmlFor="billingEmail" required error={errors.billingEmail}>
            <Input id="billingEmail" name="billingEmail" type="email" autoComplete="email" required />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label={q.securityEmail} htmlFor="securityContactEmail" hint={q.securityEmailHint} error={errors.securityContactEmail}>
            <Input id="securityContactEmail" name="securityContactEmail" type="email" autoComplete="email" />
          </Field>
        </div>
      </div>
      <fieldset className="space-y-3">
        {sites.map((s, i) => (
          <div key={i} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto]">
            <Field label={q.siteName} htmlFor={`site-name-${i}`} required>
              <Input id={`site-name-${i}`} value={s.name} onChange={(e) => setSites(sites.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            </Field>
            <Field label={q.siteAddress} htmlFor={`site-address-${i}`} required>
              <Input id={`site-address-${i}`} value={s.address} onChange={(e) => setSites(sites.map((x, j) => (j === i ? { ...x, address: e.target.value } : x)))} autoComplete="street-address" />
            </Field>
            {sites.length > 1 ? (
              <Button variant="ghost" size="sm" className="self-end" onClick={() => setSites(sites.filter((_, j) => j !== i))}>
                {q.removeSite}
              </Button>
            ) : (
              <span />
            )}
          </div>
        ))}
        {errors.sites ? <p className="text-sm text-red-600" role="alert">{errors.sites}</p> : null}
        <Button variant="secondary" size="sm" onClick={() => setSites([...sites, { name: `Sede ${sites.length + 1}`, address: "" }])}>
          {q.addSite}
        </Button>
      </fieldset>
      <div className="hidden" aria-hidden="true">
        <label htmlFor="website">Sitio web</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <div className="flex items-start gap-3">
        <Checkbox id="consent" name="consent" />
        <label htmlFor="consent" className="text-sm text-muted">
          {f.consent}
        </label>
      </div>
      {errors.consent ? <p className="text-sm text-red-600" role="alert">{errors.consent}</p> : null}
      <Turnstile siteKey={siteKey} onToken={setTurnstile} />
      {errors.captcha ? <p className="text-sm text-red-600" role="alert">{errors.captcha}</p> : null}
      {errors.form ? <p className="text-sm text-red-600" role="alert">{errors.form}</p> : null}
      <Button type="submit" size="lg" disabled={status === "sending"}>
        {status === "sending" ? t.common.sending : q.accept}
      </Button>
    </form>
  );
}
