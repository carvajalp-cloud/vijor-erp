import type { Metadata } from "next";

import { shownServices } from "@/components/home/home-services";
import { HomeShell, PageHead, homeCtx } from "@/components/home/home-shell";
import { WRAP } from "@/components/home/home-ui";
import { LeadForm } from "@/components/lead-form";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

const s = t.home2027.pages.cotizar;

export const metadata: Metadata = pageMetadata("/cotizar", s.metaTitle, s.metaDescription);
export const revalidate = 300;

/**
 * Quote by form: the "Lo quiero / Cotizar" buttons offer it next to WhatsApp. Posts to /api/leads → ventas, so the
 * request lands in the ERP's leads (kind "cotizacion", the chosen item in details.planCode). "?plan=" preselects it.
 */
export default async function CotizarPage() {
  const ctx = await homeCtx();
  const p = t.home2027.pricing;
  const planOptions = [
    { code: "diagnostico", name: s.diagnostico },
    { code: "vigilado", name: p.vigilado.title },
    { code: "negocio-seguro", name: p.seguro.title },
    { code: "siempre-abierto", name: p.siempre.title },
    ...shownServices(ctx).map((i) => ({ code: i.id, name: i.title })),
    { code: "otro", name: s.other },
  ];
  return (
    <HomeShell ctx={ctx} final={false}>
      <PageHead title={s.title} text={s.text} />
      <section className="py-14">
        <div className={`${WRAP} max-w-[720px]`}>
          <LeadForm kind="cotizacion" planOptions={planOptions} showMessage successText={s.success} submitLabel={s.submit} />
        </div>
      </section>
    </HomeShell>
  );
}
