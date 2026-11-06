import "reflect-metadata";

import { fileURLToPath } from "node:url";

import { createDatabase, createLogger, loadEnv, runMigrations } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import * as schema from "./infrastructure/db/index.js";

/**
 * The real catalogue of the brief (§2). Idempotent: upserts by code, never
 * rewrites price history (adds a version only when the price differs).
 *   pnpm --filter @vijor/catalogo db:seed
 */
const env = loadEnv();
const log = createLogger("catalogo-seed", env.LOG_LEVEL);
const handle = createDatabase(env.DATABASE_URL, schema, { max: 2 });
await runMigrations(handle, fileURLToPath(new URL("../drizzle", import.meta.url)), log);
const db = handle.db;
const now = new Date();

const PLANS = [
  { code: "basico", type: "soporte", name: "Básico", price: "150.00", maxUsers: 5, visitsIncluded: 1, recommended: false },
  { code: "negocio", type: "soporte", name: "Negocio", price: "300.00", maxUsers: 15, visitsIncluded: 2, recommended: true },
  { code: "empresa", type: "soporte", name: "Empresa", price: "450.00", maxUsers: 25, visitsIncluded: 2, recommended: false },
  { code: "conecta", type: "internet", name: "Conecta — internet gestionado (por sede, enlace aparte)", price: "79.00", maxUsers: 0, visitsIncluded: 0, recommended: false },
] as const;

for (const p of PLANS) {
  const existing = await db.query.plans.findFirst({ where: eq(schema.plans.code, p.code), with: { prices: true } });
  let planId = existing?.id;
  if (!planId) {
    const [row] = await db
      .insert(schema.plans)
      .values({ code: p.code, type: p.type, name: p.name, maxUsers: p.maxUsers, visitsIncluded: p.visitsIncluded, recommended: p.recommended, createdBy: "seed", updatedBy: "seed" })
      .returning({ id: schema.plans.id });
    planId = row!.id;
  }
  const current = existing?.prices.find((v) => v.effectiveTo === null);
  if (!current || Number(current.price).toFixed(2) !== p.price) {
    if (current) await db.update(schema.planPrices).set({ effectiveTo: now }).where(eq(schema.planPrices.id, current.id));
    await db.insert(schema.planPrices).values({ planId, price: p.price, effectiveFrom: now, createdBy: "seed" });
  }
}

await db
  .insert(schema.addons)
  .values({ code: "usuario_adicional", name: "Usuario adicional", price: "15.00", createdBy: "seed", updatedBy: "seed" })
  .onConflictDoNothing();

await db
  .insert(schema.promotions)
  .values({ code: "instalacion_gratis", kind: "instalacion_gratis", cap: 10, used: 0, startsAt: now, fallbackPrice: "200.00", createdBy: "seed", updatedBy: "seed" })
  .onConflictDoNothing();

await db
  .insert(schema.discountRules)
  .values([
    { code: "combo_internet", kind: "combo_internet", percent: "10.00", conditions: { requires: "internet_contract_active" }, createdBy: "seed", updatedBy: "seed" },
    { code: "sla_credit", kind: "sla_credit", percent: "10.00", capPercent: "100.00", conditions: { per: "breached_ticket", basis: "monthly_support_fee" }, createdBy: "seed", updatedBy: "seed" },
  ])
  .onConflictDoNothing();

// Brief §7 — one flag per promise. All false until the control that measures it ships.
const FLAGS: [string, string][] = [
  ["visita_gratis_2h", "ventas"],
  ["precios_planes", "catalogo"],
  ["instalacion_gratis", "catalogo"],
  ["combo_10", "facturacion"],
  ["respuesta_remota_2h", "mesa"],
  ["en_sitio_siguiente_dia", "mesa"],
  ["visitas_incluidas", "mesa"],
  ["soporte_whatsapp_ilimitado", "notificaciones"],
  ["monitoreo_antivirus", "monitoreo"],
  ["respaldo_nube", "monitoreo"],
  ["m365_administrado", "portal"],
  ["internet_lo_resolvemos", "monitoreo"],
  ["reporte_mensual", "reportes"],
  ["contrato_12_meses", "ventas"],
  ["garantia_primer_mes", "facturacion"],
  ["cobro_automatico", "facturacion"],
  ["confidencialidad", "ventas"],
  ["un_solo_responsable", "mesa"],
];
await db
  .insert(schema.contentFlags)
  .values(FLAGS.map(([key, module]) => ({ key, module, implemented: false, createdBy: "seed", updatedBy: "seed" })))
  .onConflictDoNothing();

log.info({ plans: PLANS.length, flags: FLAGS.length }, "catalogue seeded");
await handle.pool.end();
