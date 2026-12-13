import { Button, Card } from "@vijor/ui";
import { redirect } from "next/navigation";

import { auth, signIn } from "@/auth";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; error?: string }> }) {
  const { callbackUrl, error } = await searchParams;
  const session = await auth();
  const target = callbackUrl && callbackUrl.startsWith("/") ? callbackUrl : "/";
  if (session?.roles.length && !session.error) redirect(target);
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-sm text-center">
        <p className="text-2xl font-extrabold">
          <span className="text-brand">Vijor</span> <span className="text-brand-dark">Networks</span>
        </p>
        <p className="mt-1 text-sm text-muted">ERP interno</p>
        {error ? <p className="mt-4 text-sm text-red-600">No pudimos iniciar sesión. Intenta de nuevo.</p> : null}
        <form
          className="mt-8"
          action={async () => {
            "use server";
            await signIn("keycloak", { redirectTo: target });
          }}
        >
          <Button type="submit" size="lg" className="w-full" data-testid="login">
            Entrar con mi cuenta
          </Button>
        </form>
        <p className="mt-4 text-xs text-muted">Inicio de sesión único (Keycloak). Usuarios y roles los administra el administrador.</p>
      </Card>
    </main>
  );
}
