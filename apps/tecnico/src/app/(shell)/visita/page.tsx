import type { Metadata } from "next";
import { Suspense } from "react";

import { Loading } from "@/components/ui";
import { VisitDetail } from "@/components/visit-detail";
import { t } from "@/lib/t";

/**
 * `/visita?id=` — static shell (CONTRACT N26). The detail reads `useSearchParams` on the client, so it sits in a
 * Suspense boundary and the prerendered HTML is the same for every visit (the service worker stores it as `/visita`).
 */
export const dynamic = "force-static";

export const metadata: Metadata = { title: t.visit.title };

export default function VisitPage() {
  return (
    <Suspense fallback={<Loading />}>
      <VisitDetail />
    </Suspense>
  );
}
