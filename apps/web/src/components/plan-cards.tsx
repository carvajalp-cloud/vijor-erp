import { Badge, buttonClasses, Card } from "@vijor/ui";
import Link from "next/link";

import { type Plan, getFlags } from "@/lib/catalogo";
import { money } from "@/lib/format";
import { t } from "@/lib/t";

/** Prices come from catalogo only (flag precios_planes); promise lines (visits, SLA…) appear as their phases ship. */
export async function PlanCards({ plans, extraUserPrice }: { plans: Plan[]; extraUserPrice: string | null }) {
  const flags = await getFlags();
  if (!flags.has("precios_planes") || plans.length === 0) return null;
  return (
    <div>
      <div className="grid gap-6 md:grid-cols-3">
        {plans.map((p) => (
          <Card key={p.code} className={p.recommended ? "relative border-brand ring-2 ring-brand/20" : ""} data-testid={`plan-${p.code}`}>
            {p.recommended ? <Badge className="absolute -top-3 left-6">{t.common.recommended}</Badge> : null}
            <h3 className="text-xl font-bold text-ink">{p.name}</h3>
            <p className="mt-4 flex items-baseline gap-1">
              <span className="text-4xl font-extrabold text-brand-dark">{money(p.price)}</span>
              <span className="text-muted">{t.common.perMonth}</span>
            </p>
            <ul className="mt-5 space-y-2 text-sm text-muted">
              <li>{t.common.upTo.replace("{n}", String(p.maxUsers))}</li>
              {flags.has("visitas_incluidas") && p.visitsIncluded > 0 ? <li>{t.support.visitsIncluded.replace("{n}", String(p.visitsIncluded))}</li> : null}
              {flags.has("respuesta_remota_2h") ? <li>{t.promises.respuesta_remota_2h}</li> : null}
              {flags.has("soporte_whatsapp_ilimitado") ? <li>{t.promises.soporte_whatsapp_ilimitado}</li> : null}
            </ul>
            <Link href={`/soporte-ti?plan=${p.code}#interes`} className={buttonClasses(p.recommended ? "primary" : "secondary", "md", "mt-6 w-full")}>
              {t.support.chooseCta}
            </Link>
          </Card>
        ))}
      </div>
      {extraUserPrice ? <p className="mt-4 text-sm text-muted">{t.support.extraUser.replace("{price}", money(extraUserPrice))}</p> : null}
    </div>
  );
}
