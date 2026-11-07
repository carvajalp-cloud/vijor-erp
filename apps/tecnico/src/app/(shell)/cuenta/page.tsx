import type { Metadata } from "next";

import { AccountView } from "@/components/account-view";
import { t } from "@/lib/t";

/** `/cuenta` — static shell (CONTRACT N26): the name and e-mail come from `/api/session` on the client. */
export const dynamic = "force-static";

export const metadata: Metadata = { title: t.account.title };

export default function AccountPage() {
  return <AccountView />;
}
