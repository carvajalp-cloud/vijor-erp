import { Button, Card } from "@vijor/ui";

import { signOut } from "@/auth";
import { t } from "@/lib/t";

export const dynamic = "force-dynamic";

/** A signed-in user that is not a portal customer (staff, or no account): says why and offers another sign-in. */
export default function NoAccessPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-md text-center" data-testid="no-access">
        <h1 className="text-xl font-extrabold text-ink">{t("noAccess.title")}</h1>
        <p className="mt-3 text-sm text-muted">{t("common.noAccess")}</p>
        <form
          className="mt-6"
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login?otro=1" });
          }}
        >
          <Button type="submit" variant="secondary" className="w-full">
            {t("noAccess.other")}
          </Button>
        </form>
      </Card>
    </main>
  );
}
