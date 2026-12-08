import { auth } from "@/auth";
import { NewLeadForm } from "@/components/new-lead-form";
import type { ServicesOptions } from "@/components/services-wizard";
import { PageHeader } from "@/components/ui";
import { tryApi } from "@/lib/api";
import type { Preset } from "@/lib/quote-items";

/** «Nuevo lead»: the person and, on the same page, the 2027 services proposal (combos or individual services). */
export default async function NewLeadPage() {
  const [session, presets, services] = await Promise.all([
    auth(),
    tryApi<Preset[]>("ventas", "/item-presets", []),
    tryApi<ServicesOptions>("ventas", "/service-proposals/presets", { services: [], carriers: [], presets: [] }),
  ]);
  const isAdmin = (session?.roles ?? []).includes("admin");
  return (
    <div className="max-w-3xl">
      <PageHeader title="Nuevo lead" subtitle="Llegó por teléfono, correo o en persona" />
      <NewLeadForm presets={presets} services={services} isAdmin={isAdmin} />
    </div>
  );
}
