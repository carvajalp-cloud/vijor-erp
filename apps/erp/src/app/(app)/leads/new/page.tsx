import { NewLeadForm } from "@/components/new-lead-form";
import { PageHeader } from "@/components/ui";
import { tryApi } from "@/lib/api";
import type { Preset } from "@/lib/quote-items";

/** «Nuevo lead»: the person, then the 2027 services proposal (or a quick quote with «Mis productos»). */
export default async function NewLeadPage() {
  const presets = await tryApi<Preset[]>("ventas", "/item-presets", []);
  return (
    <div className="max-w-2xl">
      <PageHeader title="Nuevo lead" subtitle="Llegó por teléfono, correo o en persona" />
      <NewLeadForm presets={presets} />
    </div>
  );
}
