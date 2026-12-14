"use client";

import { buttonClasses } from "@vijor/ui";
import { useState } from "react";

/** wa.me wants the full international number: 8-digit Panamá numbers get 507 in front. */
export function waNumber(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D+/g, "");
  if (d.length === 7 || d.length === 8) return `507${d}`;
  return d.length >= 10 ? d : null;
}

/**
 * Share a sent quote from Pablo's own phone: WhatsApp with the text ready (works while the ERP's WhatsApp is still
 * simulated), copy the link, open it.
 */
export function QuoteShare({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2 rounded-xl border border-line bg-white p-5" data-testid="quote-share">
      <p className="font-semibold">Compartir</p>
      <p className="text-xs text-muted">«Enviar al cliente» ya la manda por el WhatsApp de Vijor y por correo.</p>
      <button
        type="button"
        className={`${buttonClasses("secondary", "md")} w-full justify-center`}
        onClick={() => {
          void navigator.clipboard?.writeText(link).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          });
        }}
      >
        {copied ? "¡Enlace copiado!" : "Copiar enlace"}
      </button>
      <a href={link} target="_blank" rel="noopener" className={`${buttonClasses("ghost", "md")} w-full justify-center`}>Ver como la ve el cliente</a>
    </div>
  );
}
