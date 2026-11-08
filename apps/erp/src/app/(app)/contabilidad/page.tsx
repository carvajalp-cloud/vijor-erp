import { auth } from "@/auth";
import { ChartTab } from "@/components/conta-chart";
import { EntriesTab } from "@/components/conta-entries";
import { ExportTab } from "@/components/conta-export";
import { PendingTab } from "@/components/conta-pending";
import { PeriodsTab, ReceivablesTab } from "@/components/conta-periods";
import { CONTA_TABS, ContaTabs, type ContaTab } from "@/components/conta-ui";
import { Banner, PageHeader, ServiceProblem } from "@/components/ui";
import { apiResult } from "@/lib/api";
import { type SearchParams, one } from "@/lib/params";
import { CONTA, hasRole } from "@/lib/roles";
import type { ContabilidadStatus } from "@/lib/types";

/**
 * Phase 6 (CONTRACT §13.3, §5.1): the accounting section for admin and contador. Every entry comes from contabilidad
 * (fed only by facturacion events); the ERP lists, filters, downloads and sends the few corrections the service allows
 * (reversal, retry, dismissal, close/reopen, chart and concept mapping).
 */
export default async function ContabilidadPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const session = await auth();
  const roles = session?.roles ?? [];
  const tab: ContaTab = CONTA_TABS.find((t) => t.key === one(sp["tab"]))?.key ?? "asientos";
  if (!hasRole(roles, CONTA)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Contabilidad" />
        <ServiceProblem what="Contabilidad" status={403} />
      </div>
    );
  }
  const status = await apiResult<ContabilidadStatus>("contabilidad", "/status");
  const isAdmin = roles.includes("admin");
  return (
    <div className="space-y-6">
      <PageHeader title="Contabilidad" subtitle="Asientos automáticos desde facturación, cierre mensual y archivos para tu contador. Las correcciones se hacen solo con asientos de reverso." />
      {!status.ok ? (
        <ServiceProblem what="Contabilidad" status={status.status} />
      ) : (
        <>
          {status.data.unmappedRoles.length > 0 ? (
            <Banner tone="warning" testId="conta-unmapped">
              Hay {status.data.unmappedRoles.length} concepto(s) sin cuenta: los documentos que los usan quedan pendientes. Asígnales una cuenta en «Plan de cuentas».
            </Banner>
          ) : null}
          {status.data.pendingDocuments > 0 ? (
            <Banner tone="warning" testId="conta-pending-banner">
              {status.data.pendingDocuments} documento(s) sin asiento. Revísalos en «Pendientes».
            </Banner>
          ) : null}
          <ContaTabs active={tab} />
          {tab === "asientos" ? (
            <EntriesTab sp={sp} />
          ) : tab === "pendientes" ? (
            <PendingTab />
          ) : tab === "cxc" ? (
            <ReceivablesTab sp={sp} />
          ) : tab === "periodos" ? (
            <PeriodsTab isAdmin={isAdmin} />
          ) : tab === "plan" ? (
            <ChartTab />
          ) : (
            <ExportTab sp={sp} />
          )}
        </>
      )}
    </div>
  );
}
