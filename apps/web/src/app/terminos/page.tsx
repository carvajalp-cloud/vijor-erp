import type { Metadata } from "next";

import { LegalPage } from "@/components/legal-page";
import { pageMetadata } from "@/lib/seo";
import { t } from "@/lib/t";

export const metadata: Metadata = pageMetadata("/terminos", t.legal.terms.metaTitle, t.legal.terms.sections[0]?.p ?? "");

export default function TermsPage() {
  return <LegalPage doc={t.legal.terms} path="/terminos" />;
}
