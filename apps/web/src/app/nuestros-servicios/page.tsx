import type { Metadata } from "next";

import { FichasIndex } from "@/components/fichas-index";
import { Services } from "@/components/home/home-services";
import { HomeShell, PageHead, homeCtx } from "@/components/home/home-shell";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

const s = t.home2027.pages.servicios;

export const metadata: Metadata = pageMetadata("/nuestros-servicios", s.metaTitle, s.metaDescription);

export default async function ServiciosPage() {
  const ctx = await homeCtx();
  return (
    <HomeShell ctx={ctx}>
      <PageHead title={s.title} text={s.text} />
      <Services ctx={ctx} />
      <FichasIndex />
    </HomeShell>
  );
}
