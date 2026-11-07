import { Button, Card } from "@vijor/ui";
import { redirect } from "next/navigation";

import { auth, hasAppRole, signIn } from "@/auth";
import { safeCallbackUrl } from "@/lib/auth-guards";
import { t } from "@/lib/t";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; error?: string }> }) {
  const { callbackUrl, error } = await searchParams;
  const session = await auth();
  // only a path of this app: "/\host" or "//host" would make the redirect below leave it (open redirect)
  const target = safeCallbackUrl(callbackUrl);
  // A failed refresh or a user without a technician role must see the button (else the middleware loops back here).
  const active = !!session && !session.error && session.roles.length > 0;
  if (active && hasAppRole(session.roles)) redirect(target);
  const noRole = active && !hasAppRole(session.roles);
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-sm text-center">
        <p className="text-2xl font-extrabold text-brand">{t.app.name}</p>
        <p className="mt-1 text-sm text-muted">{t.login.subtitle}</p>
        {error ? <p className="mt-4 text-sm text-red-600">{t.login.error}</p> : null}
        {session?.error ? <p className="mt-4 text-sm text-amber-700">{t.login.expired}</p> : null}
        {noRole ? <p className="mt-4 text-sm text-red-600">{t.login.noRole}</p> : null}
        <form
          className="mt-8"
          action={async () => {
            "use server";
            await signIn("keycloak", { redirectTo: target });
          }}
        >
          <Button type="submit" size="lg" className="w-full" data-testid="login">
            {t.login.button}
          </Button>
        </form>
        <p className="mt-4 text-xs text-muted">{t.login.hint}</p>
      </Card>
    </main>
  );
}
