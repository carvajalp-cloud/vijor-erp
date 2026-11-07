import type { Metadata } from "next";
import { Suspense } from "react";

import { TicketDetail } from "@/components/ticket-detail";
import { Loading } from "@/components/ui";
import { t } from "@/lib/t";

/** `/ticket?id=` — static shell (CONTRACT N26); the detail reads `useSearchParams`, hence the Suspense boundary. */
export const dynamic = "force-static";

export const metadata: Metadata = { title: t.visit.ticket };

export default function TicketPage() {
  return (
    <Suspense fallback={<Loading />}>
      <TicketDetail />
    </Suspense>
  );
}
