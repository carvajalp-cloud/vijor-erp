import { auth } from "@/auth";
import { AttributionTab } from "@/components/merc-attribution";
import { CampaignsTab } from "@/components/merc-campaigns";
import { ContactsTab } from "@/components/merc-contacts";
import { SequencesTab } from "@/components/merc-sequences";
import { MERC_TABS, MercBanners, MercTabs, type MercTab } from "@/components/merc-ui";
import { PageHeader, ServiceProblem } from "@/components/ui";
import { apiResult, tryApi } from "@/lib/api";
import { type SearchParams, one } from "@/lib/params";
import { MERC, hasRole } from "@/lib/roles";
import type { MercadeoStatus, NotificacionesStatus } from "@/lib/types";

/**
 * Phase 6 (CONTRACT §13.3, §5.2): campaigns, follow-up sequences, attribution and contacts for admin and ventas
 * (approval, sequence edits and activation: admin). Messages go out only through notificaciones (simulated outside prod).
 */
export default async function MercadeoPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const session = await auth();
  const roles = session?.roles ?? [];
  const tab: MercTab = MERC_TABS.find((t) => t.key === one(sp["tab"]))?.key ?? "campanas";
  if (!hasRole(roles, MERC)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Mercadeo" />
        <ServiceProblem what="Mercadeo" status={403} />
      </div>
    );
  }
  const [status, notif] = await Promise.all([
    apiResult<MercadeoStatus>("mercadeo", "/status"),
    tryApi<NotificacionesStatus | null>("notificaciones", "/status", null),
  ]);
  const isAdmin = roles.includes("admin");
  return (
    <div className="space-y-6">
      <PageHeader title="Mercadeo" subtitle="Campañas con autorización, seguimiento automático de solicitudes y el origen de cada cliente." />
      {!status.ok ? (
        <ServiceProblem what="Mercadeo" status={status.status} />
      ) : (
        <>
          <MercBanners notif={notif} merc={status.data} />
          <MercTabs active={tab} />
          {tab === "campanas" ? (
            <CampaignsTab />
          ) : tab === "secuencias" ? (
            <SequencesTab isAdmin={isAdmin} />
          ) : tab === "atribucion" ? (
            <AttributionTab sp={sp} />
          ) : (
            <ContactsTab sp={sp} />
          )}
        </>
      )}
    </div>
  );
}
