import Link from "next/link";

import { t } from "@/lib/t";

/** Unknown paths and ids of another account (a service 404, D3) look the same: nothing to enumerate. */
export default function NotFound() {
  return (
    <main className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="max-w-md text-center" data-testid="not-found">
        <p className="text-xl font-extrabold text-ink">{t("common.notFound")}</p>
        <Link href="/" className="mt-4 inline-block text-sm font-semibold text-brand hover:underline">
          {t("common.home")}
        </Link>
      </div>
    </main>
  );
}
