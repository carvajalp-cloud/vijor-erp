import type { Metadata } from "next";

import { TicketList } from "@/components/ticket-list";
import { t } from "@/lib/t";

/** `/tickets` — static shell (CONTRACT N26): the open tickets come from IndexedDB on the client. */
export const dynamic = "force-static";

export const metadata: Metadata = { title: t.tickets.title };

export default function TicketsPage() {
  return <TicketList />;
}
