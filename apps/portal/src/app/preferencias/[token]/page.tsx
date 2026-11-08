import { buttonClasses, Card } from "@vijor/ui";
import { headers } from "next/headers";

import { clientIp, failedLookups } from "@/lib/failed-lookups";
import { isPreferenceToken, lookupPreference } from "@/lib/mercadeo";
import { t } from "@/lib/t";

export const dynamic = "force-dynamic";
export const metadata = { title: t("preferencias.title"), robots: { index: false, follow: false } };

type View = { kind: "form"; address: string; failed: boolean } | { kind: "done"; address: string } | { kind: "already"; address: string } | { kind: "invalid" } | { kind: "error" };

/**
 * The e-mail opt-out page (CONTRACT D25, F7, §5.5, §13.2): public, outside the middleware matcher, no session read or
 * set. Reads mercadeo `GET /public/preferences/:token` server-side and shows the masked address with a "Confirmar"
 * form (POST — a link scanner fetching this page never unsubscribes anyone). Failed lookups count against the client
 * IP; an IP over the limit sees the invalid text and mercadeo is not called.
 */
async function viewOf(token: string, listo: boolean, failed: boolean): Promise<View> {
  const limiter = failedLookups();
  const ip = clientIp(await headers());
  if (limiter.isBlocked(ip)) return { kind: "invalid" };
  if (!isPreferenceToken(token)) {
    limiter.recordFailure(ip);
    return { kind: "invalid" };
  }
  const result = await lookupPreference(token);
  if (result.kind === "not_found") {
    limiter.recordFailure(ip);
    return { kind: "invalid" };
  }
  if (result.kind === "error") return { kind: "error" };
  const address = result.preference.masked;
  if (result.preference.status === "baja") return listo ? { kind: "done", address } : { kind: "already", address };
  return { kind: "form", address, failed };
}

export default async function PreferencesPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ listo?: string; error?: string }> }) {
  const { token } = await params;
  const { listo, error } = await searchParams;
  const view = await viewOf(token, listo === "1", error === "1");
  const showLegal = process.env["ENV_NAME"] !== "prod";
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-md text-center" data-testid="preferences">
        <p className="text-lg font-extrabold">
          <span className="text-brand">Vijor</span> <span className="text-brand-dark">Networks</span>
        </p>
        <h1 className="mt-4 text-2xl font-extrabold text-ink">{t("preferencias.title")}</h1>
        {view.kind === "form" && (
          <>
            <p className="mt-3 text-sm text-muted" data-testid="preferences-intro">
              {t("preferencias.intro", { address: view.address })}
            </p>
            {view.failed && (
              <p className="mt-3 text-sm text-red-700" role="alert" data-testid="preferences-error">
                {t("preferencias.error")}
              </p>
            )}
            <form method="post" action={`/api/preferencias/${token}`} className="mt-6">
              <button type="submit" name="confirmar" value="1" className={buttonClasses("primary", "lg", "w-full")} data-testid="preferences-confirm">
                {t("preferencias.confirm")}
              </button>
            </form>
          </>
        )}
        {view.kind === "done" && (
          <p className="mt-4 text-sm text-ink" role="status" data-testid="preferences-done">
            {t("preferencias.done", { address: view.address })}
          </p>
        )}
        {view.kind === "already" && (
          <p className="mt-4 text-sm text-ink" data-testid="preferences-already">
            {t("preferencias.already", { address: view.address })}
          </p>
        )}
        {view.kind === "invalid" && (
          <p className="mt-4 text-sm text-red-700" data-testid="preferences-invalid">
            {t("preferencias.invalid")}
          </p>
        )}
        {view.kind === "error" && (
          <p className="mt-4 text-sm text-red-700" role="alert" data-testid="preferences-error">
            {t("preferencias.error")}
          </p>
        )}
        {showLegal && (
          <p className="mt-6 text-xs text-muted" data-testid="preferences-legal">
            {t("preferencias.legal")}
          </p>
        )}
      </Card>
    </main>
  );
}
