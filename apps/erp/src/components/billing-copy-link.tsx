"use client";

import { Button } from "@vijor/ui";
import { useState } from "react";

/** "Copiar enlace del cliente": the tokenized public invoice page on the site (§7.1 `publicUrl`). */
export function CopyCustomerLink({ url }: { url: string }) {
  const [done, setDone] = useState<"ok" | "fail" | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => {
          navigator.clipboard.writeText(url).then(
            () => setDone("ok"),
            () => setDone("fail"),
          );
        }}
      >
        Copiar enlace del cliente
      </Button>
      {done === "ok" ? <span className="text-sm text-green-700">Enlace copiado</span> : null}
      {done === "fail" ? <span className="break-all text-xs text-muted">{url}</span> : null}
    </div>
  );
}
