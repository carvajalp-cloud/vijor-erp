import type { Metadata } from "next";

import { TodayView } from "@/components/today-view";
import { t } from "@/lib/t";

/** `/` — static shell (CONTRACT N26): identical HTML for every user; the visits come from IndexedDB on the client. */
export const dynamic = "force-static";

export const metadata: Metadata = { title: t.nav.today };

export default function TodayPage() {
  return <TodayView />;
}
