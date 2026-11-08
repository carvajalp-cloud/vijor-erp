"use client";

import { Button } from "@vijor/ui";
import { useState } from "react";

import { problemDetail } from "@/lib/problem-body";
import { t } from "@/lib/t";

/**
 * "Registrar o cambiar mi medio de pago" (D7, F3): POST /api/medio-de-pago → facturacion reuses or creates the setup
 * and answers its tokenized page on the public site; the browser goes there (same tab).
 */
export function PaymentSetupButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/medio-de-pago", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const body: unknown = await res.json().catch(() => null);
      const url = body && typeof body === "object" ? (body as { url?: unknown }).url : undefined;
      if (res.ok && typeof url === "string" && /^https?:\/\//.test(url)) {
        window.location.assign(url);
        return;
      }
      setError(problemDetail(body) ?? t("common.error"));
    } catch {
      setError(t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Button type="button" variant="secondary" onClick={() => void go()} disabled={busy} data-testid="payment-setup">
        {busy ? t("invoices.opening") : t("invoices.setup")}
      </Button>
      {error ? (
        <p className="mt-2 text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
