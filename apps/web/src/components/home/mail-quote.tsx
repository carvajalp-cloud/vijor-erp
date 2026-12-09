import Link from "next/link";

import { t } from "@/lib/t";

/** "o pídela por correo" link next to a WhatsApp button: opens the quote form with the item preselected. */
export function MailQuote({ plan, dark = false }: { plan: string; dark?: boolean }) {
  return (
    <Link
      href={`/cotizar?plan=${encodeURIComponent(plan)}`}
      className={`inline-flex min-h-11 items-center justify-center text-[15px] font-semibold underline ${
        dark ? "text-[#DCE3FF] hover:text-white" : "text-[#2E5BFF] hover:text-[#30098B]"
      }`}
    >
      {t.home2027.pages.mailQuote}
    </Link>
  );
}
