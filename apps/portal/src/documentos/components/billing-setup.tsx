"use client";

import { Button, Checkbox, Select } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import type { SetupGateway, SimBehaviour } from "@/documentos/lib/facturacion";
import { t } from "@/documentos/lib/t";

type Session = { sessionId: string; mode: "simulated" } | { sessionId: string; mode: "real"; redirectUrl: string };
type Problem = { errors?: { path: string; message: string }[] };

const BEHAVIOURS: SimBehaviour[] = ["aprobar", "rechazar_1", "rechazar"];

/**
 * The payment-method registration (F10.1): only card and ACH (`/status.pullGateways`), never Yappy (§17 B4).
 * The authorization box is required; the card or account data go to the provider's page (real) — in dev/test the
 * test form registers a simulated method with the chosen behaviour.
 */
export function BillingSetup({ id, token, gateways, consentText }: { id: string; token: string; gateways: SetupGateway[]; consentText: string }) {
  const router = useRouter();
  const [gateway, setGateway] = useState<SetupGateway | null>(gateways[0] ?? null);
  const [session, setSession] = useState<Session | null>(null);
  const [behaviour, setBehaviour] = useState<SimBehaviour>("aprobar");
  const [state, setState] = useState<"form" | "done" | "expired">("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = t.billing.setup;
  const sim = t.billing.simulated;
  const base = `/api/cobro-automatico/${id}?token=${token}`;

  async function failure(res: Response | null): Promise<string> {
    if (res?.status === 410) {
      setState("expired");
      return "";
    }
    const problem: Problem = res ? ((await res.json().catch(() => ({}))) as Problem) : {};
    const first = problem.errors?.find((e) => e.message);
    if (problem.errors?.some((e) => e.path === "consent")) return t.forms.consentRequired;
    return first && res && (res.status === 400 || res.status === 409) ? first.message : t.common.errorGeneric;
  }

  async function onStart(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    if (!data.get("consent")) {
      setError(t.forms.consentRequired);
      return;
    }
    if (!gateway) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`${base}&accion=iniciar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ gateway, consent: true }) }).catch(() => null);
    if (res?.ok) {
      const next = (await res.json()) as Session;
      if (next.mode === "real") {
        window.location.assign(next.redirectUrl);
        return;
      }
      setSession(next);
    } else {
      setError((await failure(res)) || null);
    }
    setBusy(false);
  }

  async function register() {
    if (!session) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`${base}&accion=simular`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: session.sessionId, outcome: "aprobado", behaviour }),
    }).catch(() => null);
    if (res?.ok) {
      setState("done");
      router.refresh();
    } else {
      setError((await failure(res)) || null);
    }
    setBusy(false);
  }

  if (state === "done") {
    return (
      <p className="text-lg font-semibold text-ink" role="status" data-testid="setup-done">
        {s.done}
      </p>
    );
  }
  if (state === "expired") {
    return (
      <p className="text-muted" data-testid="setup-expired">
        {s.expired}
      </p>
    );
  }

  if (session) {
    return (
      <div className="space-y-5" data-testid="setup-simulated">
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="simulated-banner">
          {sim.banner}
        </p>
        <div>
          <label htmlFor="behaviour" className="block text-sm font-semibold text-ink">
            {sim.behaviour}
          </label>
          <Select id="behaviour" name="behaviour" value={behaviour} onChange={(e) => setBehaviour(e.target.value as SimBehaviour)} className="mt-2">
            {BEHAVIOURS.map((x) => (
              <option key={x} value={x}>
                {sim.behaviours[x]}
              </option>
            ))}
          </Select>
        </div>
        <Button size="lg" disabled={busy} onClick={() => void register()} data-testid="sim-register">
          {sim.register}
        </Button>
        {error ? (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void onStart(e)} noValidate className="space-y-6" data-testid="setup-form">
      <fieldset>
        <div className="space-y-3" role="radiogroup">
          {gateways.map((g) => (
            <label key={g} className="flex cursor-pointer items-center gap-3 rounded-lg border border-line p-4 text-ink">
              <input type="radio" name="gateway" value={g} checked={gateway === g} onChange={() => setGateway(g)} className="h-4 w-4 accent-brand-dark" />
              <span>{s.methods[g]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="text-sm text-muted" data-testid="yappy-note">
        {s.yappyNote}
      </p>
      <div className="flex items-start gap-3">
        <Checkbox id="consent" name="consent" />
        <div>
          <label htmlFor="consent" className="text-sm text-ink">
            {consentText || s.consent}
          </label>
          <p className="mt-1 text-xs text-muted">{s.consentReview}</p>
        </div>
      </div>
      <p className="text-xs text-muted">{s.secure}</p>
      {error ? (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="lg" disabled={busy || !gateway} data-testid="setup-continue">
        {busy ? t.common.sending : s.continue}
      </Button>
    </form>
  );
}
