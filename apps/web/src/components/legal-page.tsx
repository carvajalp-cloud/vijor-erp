import { Container } from "@vijor/ui";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { t } from "@/lib/t";

export function LegalPage({ doc, path }: { doc: { title: string; updated: string; sections: { h: string; p: string }[] }; path: string }) {
  return (
    <Container className="max-w-3xl py-12">
      <Breadcrumbs items={[{ name: doc.title, path }]} />
      <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">{doc.title}</h1>
      <p className="mt-2 text-sm text-muted">{doc.updated}</p>
      {doc.sections.map((s) => (
        <section key={s.h} className="mt-8">
          <h2 className="text-xl font-bold text-ink">{s.h}</h2>
          <p className="mt-2 leading-8 text-muted">{s.p}</p>
        </section>
      ))}
      {/* brief §6: legal texts are drafts until the lawyer's review — internal marker, not shown to visitors */}
      <p className="sr-only" data-internal="legal-review">
        {t.common.legalNote}
      </p>
    </Container>
  );
}
