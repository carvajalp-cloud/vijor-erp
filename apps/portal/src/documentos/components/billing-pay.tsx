"use client";

import { Button } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { PayGateway } from "@/documentos/lib/facturacion";
import { t } from "@/documentos/lib/t";

type Session = { sessionId: string; mode: "simulated" } | { sessionId: string; mode: "real"; redirectUrl: string };
type Problem = { errors?: { path: string; message: string }[] };

/**
 * "Pagar ahora" on the invoice page (F10.2): Yappy or card, started by the customer. Real gateway → the provider's
 * hosted page; simulated → the test buttons, which complete the session through the site's route handler.
 */
export function BillingPay({ id, token, gateways, simulated }: { id: string; token: string; gateways: PayGateway[]; simulated: boolean }) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [phase, setPhase] = useState<"idle" | "paid" | "rejected">("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const b = t.billing.invoice;
  const s = t.billing.simulated;
  const base = `/api/facturas/${id}?token=${token}`;

  async function failure(res: Response | null): Promise<string> {
    const problem: Problem = res ? ((await res.json().catch(() => ({}))) as Problem) : {};
    const first = problem.errors?.find((e) => e.message);
    return first && res && (res.status === 400 || res.status === 409) ? first.message : t.common.errorGeneric;
  }

  async function pay(gateway: PayGateway) {
    setBusy(true);
    setError(null);
    const res = await fetch(`${base}&accion=pagar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ gateway }) }).catch(() => null);
    if (res?.ok) {
      const next = (await res.json()) as Session;
      if (next.mode === "real") {
        window.location.assign(next.redirectUrl);
        return;
      }
      setPhase("idle");
      setSession(next);
    } else {
      setError(await failure(res));
    }
    setBusy(false);
  }

  async function simulate(outcome: "aprobado" | "rechazado") {
    if (!session) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`${base}&accion=simular`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: session.sessionId, outcome }) }).catch(() => null);
    if (res?.ok) {
      setSession(null);
      if (outcome === "aprobado") {
        setPhase("paid");
        // the server page now shows the thanks (or waits for the confirmation) and the new status
        router.replace(`/factura/${id}?token=${token}&estado=pagado`);
      } else {
        setPhase("rejected");
      }
    } else {
      setError(await failure(res));
    }
    setBusy(false);
  }

  if (phase === "paid") {
    return (
      <p className="text-lg font-semibold text-ink" role="status" data-testid="invoice-paid">
        {b.paid}
      </p>
    );
  }

  return (
    <div className="space-y-5" data-testid="invoice-pay">
      <h2 className="text-2xl font-bold text-ink">{b.payTitle}</h2>
      {simulated ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="simulated-banner">
          {s.banner}
        </p>
      ) : null}
      {phase === "rejected" ? (
        <p className="text-sm text-red-600" role="alert" data-testid="invoice-rejected">
          {b.rejected}
        </p>
      ) : null}
      {session ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button size="lg" disabled={busy} onClick={() => void simulate("aprobado")} data-testid="sim-approve">
            {s.approve}
          </Button>
          <Button size="lg" variant="secondary" disabled={busy} onClick={() => void simulate("rechazado")} data-testid="sim-reject">
            {s.reject}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row">
          {gateways.map((g) => (
            <Button key={g} size="lg" variant={g === "yappy" ? "primary" : "secondary"} disabled={busy} onClick={() => void pay(g)} data-testid={`pay-${g}`}>
              {g === "yappy" ? b.payYappy : b.payCard}
            </Button>
          ))}
        </div>
      )}
      {error ? (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
