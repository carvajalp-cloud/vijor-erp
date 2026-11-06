import { Container, Section } from "@vijor/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PageIntro } from "@/components/page-intro";
import { VisitStatus } from "@/components/visit-status";
import { t } from "@/lib/t";

export const metadata: Metadata = { title: t.booking.status.title, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function VisitStatusPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ token?: string }> }) {
  const { id } = await params;
  const { token } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id) || !token || !/^[0-9a-f]{48}$/.test(token)) notFound();
  return (
    <>
      <PageIntro title={t.booking.status.title} />
      <Section>
        <Container className="max-w-3xl">
          <VisitStatus id={id} token={token} />
        </Container>
      </Section>
    </>
  );
}
