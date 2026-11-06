"use client";

import { Button, Checkbox, Field, Input, Select, Textarea, cn } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";

import { Turnstile } from "@/components/turnstile";
import { formatRange, formatTime, groupByDay } from "@/lib/format";
import { t } from "@/lib/t";
import type { Availability } from "@/lib/ventas";

type Errors = Partial<Record<"name" | "phone" | "address" | "consent" | "slot" | "captcha" | "form", string>>;

/** The free 2-hour visit: real slots from mesa (through ventas), a short form, then the status page follows the saga. */
export function Booking() {
  const router = useRouter();
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "sending">("idle");
  const [errors, setErrors] = useState<Errors>({});
  const [token, setToken] = useState<string | null>(null);
  const b = t.booking;
  const f = t.forms;

  async function load() {
    try {
      const res = await fetch("/api/disponibilidad", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as Availability;
      setAvailability(data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const days = availability ? groupByDay(availability.slots) : [];
  const selectedDay = days.find((d) => d.day === day) ?? days[0];
  const durationMin = availability?.durationMin ?? 120;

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
    const address = field("address");
    if (name.length < 2) next.name = f.contactRequired;
    if (phone.length < 6) next.phone = f.phoneInvalid;
    if (address.length < 6) next.address = t.common.required;
    if (!slot) next.slot = b.pickTime;
    if (!data.get("consent")) next.consent = f.consentRequired;
    setErrors(next);
    if (Object.keys(next).length > 0 || !slot) return;

    setStatus("sending");
    const users = Number(field("users"));
    const q = new URLSearchParams(window.location.search);
    const body = {
      name,
      company: field("company") || undefined,
      phone,
      email: field("email") || undefined,
      address,
      startAt: slot,
      need: field("need") || undefined,
      message: field("message") || undefined,
      users: Number.isInteger(users) && users > 0 ? users : undefined,
      attribution: { source: q.get("utm_source") ?? undefined, medium: q.get("utm_medium") ?? undefined, campaign: q.get("utm_campaign") ?? undefined, referrer: document.referrer || undefined, landingPath: "/agenda" },
      consent: true,
      website: field("website"),
      turnstileToken: token ?? undefined,
    };
    const res = await fetch("/api/visitas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) {
      const out = (await res.json()) as { visitRequestId: string; token: string };
      router.push(`/agenda/${out.visitRequestId}?token=${out.token}`);
      return;
    }
    const problem = (await res.json().catch(() => ({}))) as { errors?: { path: string; message: string }[] };
    const mapped: Errors = {};
    for (const err of problem.errors ?? []) {
      if (err.path === "startAt") mapped.slot = b.slotTaken;
      else if (err.path === "phone") mapped.phone = f.phoneInvalid;
      else if (err.path === "turnstileToken") mapped.captcha = f.captcha;
    }
    if (mapped.slot) {
      setSlot(null);
      void load();
    }
    if (Object.keys(mapped).length === 0) mapped.form = t.common.errorGeneric;
    setErrors(mapped);
    setStatus("idle");
  }

  if (loadError) return <p className="rounded-xl border border-line bg-slate-50 p-5 text-muted">{b.noSlots}</p>;
  if (!availability) return <p className="text-muted" aria-live="polite">{b.loading}</p>;
  if (days.length === 0) return <p className="rounded-xl border border-line bg-slate-50 p-5 text-muted">{b.noSlots}</p>;

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-8" data-testid="booking-form">
      <fieldset>
        <legend className="text-lg font-semibold text-ink">{b.pickDay}</legend>
        <div className="mt-3 flex flex-wrap gap-2">
          {days.map((d) => (
            <button
              key={d.day}
              type="button"
              onClick={() => {
                setDay(d.day);
                setSlot(null);
              }}
              aria-pressed={selectedDay?.day === d.day}
              className={cn(
                "rounded-full border px-4 py-2 text-sm font-medium",
                selectedDay?.day === d.day ? "border-brand bg-brand text-white" : "border-line bg-white text-ink hover:border-brand",
              )}
            >
              {d.label}
            </button>
          ))}
        </div>
      </fieldset>
      {selectedDay ? (
        <fieldset>
          <legend className="text-lg font-semibold text-ink">{b.pickTime}</legend>
          <div className="mt-3 flex flex-wrap gap-2" data-testid="slots">
            {selectedDay.slots.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSlot(s)}
                aria-pressed={slot === s}
                className={cn("rounded-lg border px-4 py-2 text-sm font-medium", slot === s ? "border-brand bg-brand text-white" : "border-line bg-white text-ink hover:border-brand")}
              >
                {formatTime(s)}
              </button>
            ))}
          </div>
          {slot ? (
            <p className="mt-3 text-sm text-brand-dark" data-testid="selected-slot">
              {b.selected.replace("{day}", selectedDay.label).replace("{range}", formatRange(slot, durationMin))}
            </p>
          ) : null}
          {errors.slot ? <p className="mt-2 text-sm text-red-600" role="alert">{errors.slot}</p> : null}
        </fieldset>
      ) : null}

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={f.name} htmlFor="name" required error={errors.name}>
          <Input id="name" name="name" autoComplete="name" required />
        </Field>
        <Field label={f.company} htmlFor="company">
          <Input id="company" name="company" autoComplete="organization" />
        </Field>
        <Field label={f.phone} htmlFor="phone" required error={errors.phone}>
          <Input id="phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder={f.phonePlaceholder} required />
        </Field>
        <Field label={f.email} htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" />
        </Field>
        <div className="sm:col-span-2">
          <Field label={b.address} htmlFor="address" required error={errors.address}>
            <Input id="address" name="address" placeholder={b.addressPlaceholder} autoComplete="street-address" required />
          </Field>
        </div>
        <Field label={f.need} htmlFor="need">
          <Select id="need" name="need" defaultValue="combo">
            {Object.entries(f.needOptions).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={b.users} htmlFor="users">
          <Input id="users" name="users" type="number" inputMode="numeric" min={1} max={500} />
        </Field>
      </div>
      <Field label={b.notes} htmlFor="message">
        <Textarea id="message" name="message" maxLength={2000} />
      </Field>
      <div className="hidden" aria-hidden="true">
        <label htmlFor="website">Sitio web</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <div className="flex items-start gap-3">
        <Checkbox id="consent" name="consent" />
        <label htmlFor="consent" className="text-sm text-muted">
          {f.consent}{" "}
          <a href="/privacidad" className="text-brand underline">
            ({f.privacyLink})
          </a>
        </label>
      </div>
      {errors.consent ? <p className="text-sm text-red-600" role="alert">{errors.consent}</p> : null}
      <Turnstile onToken={setToken} />
      {errors.captcha ? <p className="text-sm text-red-600" role="alert">{errors.captcha}</p> : null}
      {errors.form ? <p className="text-sm text-red-600" role="alert">{errors.form}</p> : null}
      <Button type="submit" size="lg" disabled={status === "sending"}>
        {status === "sending" ? t.common.sending : b.submit}
      </Button>
    </form>
  );
}
