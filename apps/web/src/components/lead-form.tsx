"use client";

import { Button, Checkbox, Field, Input, Select, Textarea } from "@vijor/ui";
import { type FormEvent, useEffect, useState } from "react";

import { Turnstile } from "@/components/turnstile";
import { currentAttribution } from "@/lib/attribution";
import { publicEnv } from "@/lib/env";
import { whatsappLink } from "@/lib/format";
import { t } from "@/lib/t";

export type LeadKind = "cobertura" | "planes" | "cotizacion" | "contacto";

export interface LeadFormProps {
  kind: LeadKind;
  /** Pre-filled hidden context: plan code, product slug, zone… */
  context?: { planCode?: string; productSlug?: string } | undefined;
  showNeed?: boolean | undefined;
  showUsers?: boolean | undefined;
  showZone?: boolean | undefined;
  showMessage?: boolean | undefined;
  successText: string;
  submitLabel?: string | undefined;
  planOptions?: { code: string; name: string }[] | undefined;
  /** Plan C: package codes the customer can quote alone (list-priced services) → ventas sends the quote by e-mail. */
  selfQuote?: Readonly<Record<string, readonly string[]>> | undefined;
  selfQuoteText?: { sites: string; users: string; secondLink: string; hint: string; success: string } | undefined;
  /** planCode that asks for the server inventory (count, system, internet-facing), sent inside the message. */
  serverInventory?: string | undefined;
}

type Errors = Partial<Record<"name" | "phone" | "email" | "consent" | "captcha" | "form", string>>;

/** Phase 6 (D28): stored first/last touch (`attributionFor(readState(), touchFromLocation(…))`), else the current URL's fields. */
function attribution() {
  return currentAttribution();
}

/** One form for the four public enquiries; posts to the site's own /api/leads, which talks to ventas server-side. */
const sf = t.fichas.serverForm;
const MAX_SERVERS = 30;

/** Phase 14: the server inventory typed in the form; ventas stores it on the lead (details.servers). */
const str = (v: FormDataEntryValue | null): string => (typeof v === "string" ? v : "");

function serversOf(data: FormData): { name?: string; os: string; role?: string; internet: boolean }[] | undefined {
  const rows: { name?: string; os: string; role?: string; internet: boolean }[] = [];
  for (let n = 0; n < MAX_SERVERS; n++) {
    const os = data.get(`srvOs${n}`);
    if (typeof os !== "string") break;
    const name = str(data.get(`srvName${n}`)).trim().slice(0, 80);
    const role = str(data.get(`srvRole${n}`));
    rows.push({ ...(name ? { name } : {}), os, ...(role ? { role } : {}), internet: data.get(`srvNet${n}`) === "on" });
  }
  return rows.length > 0 ? rows : undefined;
}

export function LeadForm(props: LeadFormProps) {
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "whatsapp">("idle");
  const [waText, setWaText] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [token, setToken] = useState<string | null>(null);
  const [planCode, setPlanCode] = useState(props.context?.planCode ?? props.planOptions?.[0]?.code ?? "");
  const [selfSent, setSelfSent] = useState(false);
  const [serverCount, setServerCount] = useState(1);
  const askServers = !!props.serverInventory && planCode === props.serverInventory;
  const f = t.forms;
  const selfServices = props.selfQuote?.[planCode];
  const sq = props.selfQuoteText;

  // "?plan=negocio" from a plan card preselects the plan without making the page dynamic
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("plan");
    if (wanted && props.planOptions?.some((p) => p.code === wanted)) setPlanCode(wanted);
  }, [props.planOptions]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const field = (k: string) => {
      const v = data.get(k);
      return typeof v === "string" ? v.trim() : "";
    };
    const next: Errors = {};
    const name = field("name");
    const phone = field("phone");
    const email = field("email");
    if (name.length < 2) next.name = f.contactRequired;
    if (!phone && !email) next.phone = f.contactRequired;
    if (!data.get("consent")) next.consent = f.consentRequired;
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setStatus("sending");
    const users = Number(field("users"));
    const body = {
      kind: props.kind,
      name,
      company: field("company") || undefined,
      phone: phone || undefined,
      email: email || undefined,
      message: field("message") || undefined,
      servers: askServers ? serversOf(data) : undefined,
      need: field("need") || undefined,
      users: Number.isInteger(users) && users > 0 ? users : undefined,
      zone: field("zone") || undefined,
      planCode: planCode || props.context?.planCode || undefined,
      productSlug: props.context?.productSlug,
      attribution: attribution(),
      consent: true,
      website: field("website"),
      turnstileToken: token ?? undefined,
      selfQuote: undefined as { services: readonly string[]; sites: number; users: number; hasSecondLink: boolean } | undefined,
    };
    if (selfServices && email) {
      const sites = Number(field("sites"));
      body.selfQuote = {
        services: selfServices,
        sites: Number.isInteger(sites) && sites >= 1 && sites <= 10 ? sites : 1,
        users: Number.isInteger(users) && users >= 0 && users <= 500 ? users : 0,
        hasSecondLink: data.get("secondLink") === "on",
      };
    }
    const res = await fetch("/api/leads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) {
      setSelfSent(!!body.selfQuote && (!body.selfQuote.services.includes("respaldo") || body.selfQuote.hasSecondLink));
      setStatus("done");
      return;
    }
    const problem = (await res.json().catch(() => ({}))) as { errors?: { path: string; message: string }[]; detail?: string; fallback?: string };
    // phase 13: the ERP did not answer — nothing was stored; offer WhatsApp with what the visitor typed
    if (res.status === 503 || problem.fallback === "whatsapp") {
      setWaText(f.erpDownMessage.replace("{name}", name).replace("{company}", field("company") || "-").replace("{contact}", phone || email).replace("{message}", field("message") || "-"));
      setStatus("whatsapp");
      return;
    }
    const mapped: Errors = {};
    for (const err of problem.errors ?? []) {
      if (err.path === "phone") mapped.phone = f.phoneInvalid;
      else if (err.path === "email") mapped.email = f.emailInvalid;
      else if (err.path === "turnstileToken") mapped.captcha = f.captcha;
    }
    if (Object.keys(mapped).length === 0) mapped.form = t.common.errorGeneric;
    setErrors(mapped);
    setStatus("idle");
  }

  if (status === "whatsapp") {
    return (
      <div role="status" className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950" data-testid="lead-whatsapp-fallback">
        <p>{f.erpDown}</p>
        <a href={whatsappLink(publicEnv.whatsapp, waText)} className="inline-flex rounded-lg bg-green-600 px-5 py-3 font-semibold text-white hover:bg-green-700" data-testid="lead-whatsapp-link">
          {f.erpDownCta}
        </a>
      </div>
    );
  }

  if (status === "done") {
    return (
      <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-5 text-green-900" data-testid="lead-success">
        {selfSent && sq ? sq.success : props.successText}
      </p>
    );
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-5" data-testid={`lead-form-${props.kind}`}>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={f.name} htmlFor="name" required error={errors.name}>
          <Input id="name" name="name" autoComplete="name" required aria-invalid={!!errors.name} />
        </Field>
        <Field label={f.company} htmlFor="company">
          <Input id="company" name="company" autoComplete="organization" />
        </Field>
        <Field label={f.phone} htmlFor="phone" required error={errors.phone}>
          <Input id="phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder={f.phonePlaceholder} aria-invalid={!!errors.phone} />
        </Field>
        <Field label={f.email} htmlFor="email" error={errors.email}>
          <Input id="email" name="email" type="email" autoComplete="email" aria-invalid={!!errors.email} />
        </Field>
        {props.showNeed ? (
          <Field label={f.need} htmlFor="need">
            <Select id="need" name="need" defaultValue="">
              <option value="">—</option>
              {Object.entries(f.needOptions).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {props.planOptions && props.planOptions.length > 0 ? (
          <Field label={t.support.interest.plan} htmlFor="planCode">
            <Select id="planCode" name="planCode" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
              {props.planOptions.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {props.showUsers ? (
          <Field label={t.support.interest.users} htmlFor="users">
            <Input id="users" name="users" type="number" inputMode="numeric" min={1} max={500} />
          </Field>
        ) : null}
        {selfServices && sq ? (
          <>
            <Field label={sq.sites} htmlFor="sites">
              <Input id="sites" name="sites" type="number" inputMode="numeric" min={1} max={10} defaultValue={1} />
            </Field>
            <Field label={sq.users} htmlFor="users">
              <Input id="users" name="users" type="number" inputMode="numeric" min={0} max={500} defaultValue={1} />
            </Field>
            {selfServices.includes("respaldo") ? (
              <div className="flex items-center gap-3 sm:col-span-2">
                <Checkbox id="secondLink" name="secondLink" />
                <label htmlFor="secondLink" className="text-sm">
                  {sq.secondLink}
                </label>
              </div>
            ) : null}
            <p className="text-xs text-muted sm:col-span-2">{sq.hint}</p>
          </>
        ) : null}
        {askServers ? (
          <>
            <Field label={sf.count} htmlFor="serverCount">
              <Input id="serverCount" type="number" inputMode="numeric" min={1} max={MAX_SERVERS} value={serverCount}
                onChange={(e) => setServerCount(Math.min(MAX_SERVERS, Math.max(1, Number(e.target.value) || 1)))} />
            </Field>
            {Array.from({ length: serverCount }, (_, n) => (
              <div key={n} className="grid gap-2 rounded-xl border border-border p-3 sm:col-span-2">
                <p className="m-0 text-sm font-semibold">{sf.server.replace("{n}", String(n + 1))}</p>
                <Field label={sf.name} htmlFor={`srvName${n}`}>
                  <Input id={`srvName${n}`} name={`srvName${n}`} maxLength={80} placeholder={sf.namePlaceholder} />
                </Field>
                <Field label={sf.os} htmlFor={`srvOs${n}`}>
                  <Select id={`srvOs${n}`} name={`srvOs${n}`} defaultValue={sf.osOptions[0]}>
                    {sf.osOptions.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={sf.role} htmlFor={`srvRole${n}`}>
                  <Select id={`srvRole${n}`} name={`srvRole${n}`} defaultValue="otro">
                    {sf.roleOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="flex min-h-11 items-center gap-3">
                  <Checkbox id={`srvNet${n}`} name={`srvNet${n}`} />
                  <label htmlFor={`srvNet${n}`} className="text-sm">
                    {sf.internet}
                  </label>
                </div>
              </div>
            ))}
            <p className="text-xs text-muted sm:col-span-2">{sf.hint}</p>
          </>
        ) : null}
        {props.showZone ? (
          <Field label={t.internet.coverage.zone} htmlFor="zone">
            <Input id="zone" name="zone" placeholder={t.internet.coverage.zonePlaceholder} autoComplete="street-address" />
          </Field>
        ) : null}
      </div>
      {props.showMessage ? (
        <Field label={f.message} htmlFor="message">
          <Textarea id="message" name="message" maxLength={2000} />
        </Field>
      ) : null}
      {/* honeypot: hidden from people, filled by bots */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="website">Sitio web</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <div className="flex items-start gap-3">
        <Checkbox id="consent" name="consent" aria-invalid={!!errors.consent} />
        <label htmlFor="consent" className="text-sm text-muted">
          {f.consent}{" "}
          <a href="/privacidad" className="text-brand underline">
            {f.privacyLink}
          </a>
          .
        </label>
      </div>
      {errors.consent ? <p className="text-sm text-red-600" role="alert">{errors.consent}</p> : null}
      <Turnstile onToken={setToken} />
      {errors.captcha ? <p className="text-sm text-red-600" role="alert">{errors.captcha}</p> : null}
      {errors.form ? <p className="text-sm text-red-600" role="alert">{errors.form}</p> : null}
      <Button type="submit" size="lg" disabled={status === "sending"}>
        {status === "sending" ? t.common.sending : (props.submitLabel ?? t.common.send)}
      </Button>
    </form>
  );
}
