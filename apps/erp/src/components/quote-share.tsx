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
export function QuoteShare({ link, phone, name, number, total, monthly }: { link: string; phone: string | null; name: string; number: string; total: string; monthly: string }) {
  const [copied, setCopied] = useState(false);
  const first = name.split(" ")[0] ?? name;
  const amounts = Number(monthly) > 0 ? `mensualidad $${monthly}, primer pago $${total}` : `total $${total}`;
  const text = `Hola ${first}, te comparto la cotización ${number} de Vijor Networks (${amounts}, ITBMS incluido). La puedes ver y aceptar aquí: ${link}`;
  const wa = waNumber(phone);
  const waHref = `https://wa.me/${wa ?? ""}?text=${encodeURIComponent(text)}`;
  return (
    <div className="space-y-2 rounded-xl border border-line bg-white p-5" data-testid="quote-share">
      <p className="font-semibold">Compartir</p>
      <a href={waHref} target="_blank" rel="noopener" className={`${buttonClasses("primary", "md")} w-full justify-center`} data-testid="quote-share-wa">
        {wa ? "Mandar por WhatsApp" : "Mandar por WhatsApp (elige el chat)"}
      </a>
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
