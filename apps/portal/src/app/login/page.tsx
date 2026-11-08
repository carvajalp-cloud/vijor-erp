import { Button, Card } from "@vijor/ui";
import { redirect } from "next/navigation";

import { auth, signIn } from "@/auth";
import { safeCallbackUrl } from "@/lib/auth-guards";
import { isPortalCustomer } from "@/lib/route-decision";
import { t } from "@/lib/t";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; error?: string; otro?: string }> }) {
  const { callbackUrl, error, otro } = await searchParams;
  const session = await auth();
  // only a path of this app: "/\host" or "//host" would make the redirect below leave it (open redirect)
  const target = safeCallbackUrl(callbackUrl);
  const active = !!session?.accessToken && !session.error;
  if (active && isPortalCustomer(session)) redirect(target);
  if (active) redirect("/sin-acceso");
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-sm text-center">
        <p className="text-2xl font-extrabold">
          <span className="text-brand">Vijor</span> <span className="text-brand-dark">Networks</span>
        </p>
        <p className="mt-1 text-sm font-semibold text-ink">{t("app.name")}</p>
        <p className="mt-1 text-sm text-muted">{t("login.subtitle")}</p>
        {error ? <p className="mt-4 text-sm text-red-600">{t("login.error")}</p> : null}
        {session?.error ? <p className="mt-4 text-sm text-amber-700">{t("login.expired")}</p> : null}
        <form
          className="mt-8"
          action={async () => {
            "use server";
            // "Entrar con otro usuario" (from /sin-acceso) asks Keycloak for the credentials again instead of reusing its SSO session
            await signIn("keycloak", { redirectTo: target }, otro ? { prompt: "login" } : undefined);
          }}
        >
          <Button type="submit" size="lg" className="w-full" data-testid="login">
            {t("login.button")}
          </Button>
        </form>
        <p className="mt-4 text-xs text-muted">{t("login.hint")}</p>
      </Card>
    </main>
  );
}
