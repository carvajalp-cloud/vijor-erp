import { Container, Section } from "@vijor/ui";
import type { Metadata } from "next";

import { Booking } from "@/components/booking";
import { PageIntro } from "@/components/page-intro";
import { flagOn } from "@/components/promise";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/agenda", t.booking.metaTitle, t.booking.metaDescription);
export const revalidate = 300;

export default async function BookingPage() {
  const b = t.booking;
  const enabled = await flagOn("visita_gratis_2h");
  return (
    <>
      <PageIntro title={b.title} text={b.intro} crumbs={[{ name: b.title, path: "/agenda" }]}>
        <p className="mt-3 text-sm text-muted">{b.scope}</p>
      </PageIntro>
      <Section>
        <Container className="max-w-3xl">{enabled ? <Booking /> : <p className="rounded-xl border border-line bg-slate-50 p-5 text-muted">{b.disabled}</p>}</Container>
      </Section>
    </>
  );
}
