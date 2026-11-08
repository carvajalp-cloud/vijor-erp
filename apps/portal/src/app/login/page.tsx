import { Button, Card } from "@vijor/ui";
import { redirect } from "next/navigation";

import { auth, signIn } from "@/auth";
import { safeCallbackUrl } from "@/lib/auth-guards";
import { PORTAL_MFA_ACR, isPortalCustomer, mfaEnforced, mfaSatisfied } from "@/lib/route-decision";
import { t } from "@/lib/t";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; error?: string; otro?: string; mfa?: string }> }) {
  const { callbackUrl, error, otro, mfa } = await searchParams;
  const session = await auth();
  // Phase 7 (F6, §16): PORTAL_MFA_ENFORCED read at run time; false → the page is the Phase-6 one, byte for byte
  const enforced = mfaEnforced();
  // only a path of this app: "/\host" or "//host" would make the redirect below leave it (open redirect)
  const target = safeCallbackUrl(callbackUrl);
  const active = !!session?.accessToken && !session.error;
  // a customer signed in without the second factor stays here and steps up (no redirect loop with /login?mfa=1)
  if (active && isPortalCustomer(session) && mfaSatisfied(session, enforced)) redirect(target);
  if (active && !isPortalCustomer(session)) redirect("/sin-acceso");
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-sm text-center">
        <p className="text-2xl font-extrabold">
          <span className="text-brand">Vijor</span> <span className="text-brand-dark">Networks</span>
        </p>
        <p className="mt-1 text-sm font-semibold text-ink">{t("app.name")}</p>
        <p className="mt-1 text-sm text-muted">{t("login.subtitle")}</p>
        {enforced && mfa ? (
          <p className="mt-4 text-sm text-amber-700" data-testid="mfa-requerida">
            {t("login.mfaRequerida")}
          </p>
        ) : null}
        {error ? <p className="mt-4 text-sm text-red-600">{t("login.error")}</p> : null}
        {session?.error ? <p className="mt-4 text-sm text-amber-700">{t("login.expired")}</p> : null}
        <form
          className="mt-8"
          action={async () => {
            "use server";
            // "Entrar con otro usuario" (from /sin-acceso) asks Keycloak for the credentials again instead of reusing its SSO session;
            // with PORTAL_MFA_ENFORCED=true every sign-in asks for the second factor (acr_values=mfa, flow "portal browser")
            const params = { ...(otro ? { prompt: "login" } : {}), ...(mfaEnforced() ? { acr_values: PORTAL_MFA_ACR } : {}) };
            await signIn("keycloak", { redirectTo: target }, Object.keys(params).length > 0 ? params : undefined);
          }}
        >
          <Button type="submit" size="lg" className="w-full" data-testid="login">
            {t("login.button")}
          </Button>
        </form>
        {enforced ? (
          <div className="mt-4 space-y-2 text-left text-xs text-muted" data-testid="mfa-aviso">
            <p>{t("login.mfaAviso")}</p>
            <p>{t("login.mfaPrimeraVez")}</p>
            <p>{t("login.mfaAyuda")}</p>
          </div>
        ) : null}
        <p className="mt-4 text-xs text-muted">{t("login.hint")}</p>
      </Card>
    </main>
  );
}
