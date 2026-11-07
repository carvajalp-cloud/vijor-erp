import { Banner } from "@/components/ui";
import type { ApiResult } from "@/lib/api";
import type { FacturacionStatus } from "@/lib/types";

/**
 * The page-level notices of the billing pages (§10.1, §17 M11): "Facturación no disponible" when `/status` fails,
 * the simulated-mode banner and the "facturación automática desactivada" banner.
 */
export function BillingBanners({ status }: { status: ApiResult<FacturacionStatus> }) {
  if (!status.ok) {
    return (
      <div data-testid="billing-unavailable" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold">Facturación no disponible</p>
        <p className="mt-1">El servicio de facturación no responde en este momento. Intenta de nuevo en unos minutos.</p>
      </div>
    );
  }
  const s = status.data;
  const simulated = s.paymentsMode !== "real" || s.pacMode !== "real";
  return (
    <div className="space-y-3">
      {simulated ? (
        <Banner tone="warning" testId="billing-simulated">
          Modo simulado: los cobros y las facturas son de prueba, sin validez fiscal.
        </Banner>
      ) : null}
      {!s.billingEnabled ? (
        <Banner tone="danger" testId="billing-disabled">
          Facturación automática desactivada en este ambiente.
        </Banner>
      ) : null}
    </div>
  );
}
