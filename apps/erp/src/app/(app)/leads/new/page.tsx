import { NewLeadForm, type QuoteCatalog } from "@/components/new-lead-form";
import { PageHeader } from "@/components/ui";
import { tryApi } from "@/lib/api";
import type { Preset } from "@/lib/quote-items";

/** «Nuevo lead»: the person, and (optional) the quote with «Mis productos» on the same page. */
export default async function NewLeadPage() {
  const [catalog, presets] = await Promise.all([
    tryApi<Omit<QuoteCatalog, "addons"> & { addons?: QuoteCatalog["addons"] | undefined }>("ventas", "/catalog", { plans: [], addons: [], installationPromo: null, comboRule: null }),
    tryApi<Preset[]>("ventas", "/item-presets", []),
  ]);
  return (
    <div className="max-w-2xl">
      <PageHeader title="Nuevo lead" subtitle="Llegó por teléfono, correo o en persona" />
      <NewLeadForm catalog={{ ...catalog, addons: catalog.addons ?? [] }} presets={presets} />
    </div>
  );
}
