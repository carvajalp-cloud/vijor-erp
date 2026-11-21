import { Card, Container, Section } from "@vijor/ui";
import type { Metadata } from "next";

import { LeadForm } from "@/components/lead-form";
import { PageIntro } from "@/components/page-intro";
import { publicEnv } from "@/lib/env";
import { whatsappLink } from "@/lib/format";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/contacto", t.contact.metaTitle, t.contact.metaDescription);

export default function ContactPage() {
  const c = t.contact;
  const co = t.company;
  return (
    <>
      <PageIntro title={c.title} text={c.intro} crumbs={[{ name: c.title, path: "/contacto" }]} />
      <Section>
        <Container className="grid gap-10 md:grid-cols-5">
          <div className="space-y-4 md:col-span-2">
            <Card>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{c.whatsapp}</h2>
              <a href={whatsappLink(publicEnv.whatsapp, co.whatsappText)} className="mt-1 block text-xl font-bold text-brand hover:underline">
                {co.phoneDisplay}
              </a>
            </Card>
            <Card>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{c.email}</h2>
              <a href={`mailto:${co.email}`} className="mt-1 block text-lg font-bold text-brand hover:underline">
                {co.email}
              </a>
            </Card>
            <Card>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{c.address}</h2>
              <p className="mt-1 text-ink">{co.address}</p>
              <h2 className="mt-4 text-sm font-semibold uppercase tracking-wide text-muted">{c.hours}</h2>
              <p className="mt-1 text-ink">{c.hoursText}</p>
            </Card>
          </div>
          <div className="md:col-span-3">
            <h2 className="text-2xl font-bold text-ink">{c.form.title}</h2>
            <div className="mt-6">
              <LeadForm kind="contacto" showNeed showMessage successText={c.form.success} />
            </div>
          </div>
        </Container>
      </Section>
    </>
  );
}
