import "reflect-metadata";

import { fileURLToPath } from "node:url";

import { OutboxWriter, createDatabase, createLogger, loadEnv, runMigrations } from "@vijor/service-kit";
import { and, eq, inArray, isNull } from "drizzle-orm";

import { republishAll } from "./application/republish.js";
import { ADDONS, PLANS, planUpgrade } from "./domain/catalog-data.js";
import { SERVICES_2027 } from "./domain/services-data.js";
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

// Amendment A1 (2026-11-07): prices v2 as new versions from the moment this seed runs (D1). Amendment A2 (2026-11-21):
// Conecta = internet gestionado por sede, with the customer's own link or a link resold under concession ASEP No. 500
// (`enlace_reventa`, quoted per site). Data and rules in src/domain/catalog-data.ts.

for (const p of PLANS) {
  const existing = await db.query.plans.findFirst({ where: eq(schema.plans.code, p.code), with: { prices: true } });
  let planId = existing?.id;
  if (!planId) {
    const [row] = await db
      .insert(schema.plans)
      .values({
        code: p.code,
        type: p.type,
        name: p.name,
        description: p.description ?? null,
        maxUsers: p.maxUsers,
        visitsIncluded: p.visitsIncluded,
        recommended: p.recommended,
        createdBy: "seed",
        updatedBy: "seed",
      })
      .returning({ id: schema.plans.id });
    planId = row!.id;
  } else if (existing) {
    // A1/A2: one-time upgrade guarded by the legacy names, so a later owner edit is never overwritten (price untouched)
    const upgrade = planUpgrade(p, existing.name);
    if (upgrade) await db.update(schema.plans).set({ ...upgrade, updatedAt: now, updatedBy: "seed" }).where(eq(schema.plans.id, planId));
  }
  const current = existing?.prices.find((v) => v.effectiveTo === null);
  if (!current || Number(current.price).toFixed(2) !== p.price) {
    if (current) await db.update(schema.planPrices).set({ effectiveTo: now }).where(eq(schema.planPrices.id, current.id));
    await db.insert(schema.planPrices).values({ planId, price: p.price, effectiveFrom: now, createdBy: "seed" });
  }
}

// A1 (D4, D5): add-ons with price history and billing. An add-on without any version gets one back-filled from its
// stored price and creation time; then a different seed price closes it at "now" and opens a new version.
for (const a of ADDONS) {
  await db
    .insert(schema.addons)
    .values({ code: a.code, name: a.name, price: a.price, billing: a.billing, pricing: a.pricing, createdBy: "seed", updatedBy: "seed" })
    .onConflictDoNothing();
  const row = await db.query.addons.findFirst({ where: eq(schema.addons.code, a.code), with: { prices: true } });
  if (!row) continue;
  let open = row.prices.find((v) => v.effectiveTo === null);
  if (row.prices.length === 0) {
    const [first] = await db
      .insert(schema.addonPrices)
      .values({ addonId: row.id, price: row.price, effectiveFrom: row.createdAt, createdBy: "seed" })
      .returning();
    open = first;
  }
  if (!open || Number(open.price).toFixed(2) !== a.price) {
    await db
      .update(schema.addonPrices)
      .set({ effectiveTo: now })
      .where(and(eq(schema.addonPrices.addonId, row.id), isNull(schema.addonPrices.effectiveTo)));
    await db.insert(schema.addonPrices).values({ addonId: row.id, price: a.price, effectiveFrom: now, createdBy: "seed" });
    await db.update(schema.addons).set({ price: a.price, updatedAt: now, updatedBy: "seed" }).where(eq(schema.addons.id, row.id));
  }
  // billing of an existing row changes only from the column default to the seed's "unico", never otherwise
  if (row.billing === "mensual" && a.billing === "unico") {
    await db.update(schema.addons).set({ billing: "unico", updatedAt: now, updatedBy: "seed" }).where(eq(schema.addons.id, row.id));
  }
}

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
  // Phase 8 (ADR-0016): the controls of these promises are Vijor NetOps', read through services/integraciones
  ["monitoreo_antivirus", "integraciones"],
  ["respaldo_nube", "integraciones"],
  ["m365_administrado", "portal"],
  ["internet_lo_resolvemos", "integraciones"],
  ["reporte_mensual", "reportes"],
  ["contrato_12_meses", "ventas"],
  ["garantia_primer_mes", "facturacion"],
  ["cobro_automatico", "facturacion"],
  ["confidencialidad_nda", "ventas"],
  ["confidencialidad_bitacora", "integraciones"],
  ["un_solo_responsable", "mesa"],
  // Amendment A1 (2026-11-07): new promises, OFF until their controls exist (CONTRACT A1 §0.4)
  ["precio_congelado_12m", "facturacion"],
  ["salida_por_sla", "facturacion"],
  ["respaldo_probado_mensual", "integraciones"],
  ["aviso_incidentes_seguridad", "mesa"],
  ["visita_adicional_cotizada", "ventas"],
  ["mfa_cuentas", "portal"],
];
// Phase 2 split the confidentiality promise in two controls (NDA now, access log in Phase 5).
await db.delete(schema.contentFlags).where(eq(schema.contentFlags.key, "confidencialidad"));
await db
  .insert(schema.contentFlags)
  .values(FLAGS.map(([key, module]) => ({ key, module, implemented: false, createdBy: "seed", updatedBy: "seed" })))
  .onConflictDoNothing();

// Phase 1 — a flag per promise that later phases implement; keep the list in sync with docs/phase-1-plan.md §3.
await db
  .insert(schema.contentFlags)
  .values([{ key: "usuario_adicional_automatico", module: "integraciones", implemented: false, createdBy: "seed", updatedBy: "seed" }])
  .onConflictDoNothing();

// Phase 8 (ADR-0016, CONTRACT §5.4): the 6 flags whose control is now Vijor NetOps' move to the integraciones module in
// existing databases. Only `module`, `updated_by` and `updated_at` change — never `implemented` (no flag is switched
// by Phase 8); idempotent (the module filter makes a second run a no-op); republishAll below re-emits the flags. `reporte_mensual` stays reportes.
const NETOPS_FLAGS = ["monitoreo_antivirus", "respaldo_nube", "respaldo_probado_mensual", "internet_lo_resolvemos", "confidencialidad_bitacora", "usuario_adicional_automatico"];
const moved = await db
  .update(schema.contentFlags)
  .set({ module: "integraciones", updatedBy: "seed", updatedAt: new Date() })
  .where(and(inArray(schema.contentFlags.key, NETOPS_FLAGS), inArray(schema.contentFlags.module, ["monitoreo", "facturacion"])))
  .returning({ key: schema.contentFlags.key });
if (moved.length > 0) log.info({ flags: moved.map((m) => m.key) }, "Phase 8: NetOps-controlled flags moved to module integraciones");

// Equipment catalogue (brief §2: visible for SEO, no public prices). Generic item types, no brands or figures;
// the owner completes them from the ERP. Idempotent: existing slugs are left untouched.
const PRODUCTS: { slug: string; category: (typeof schema.PRODUCT_CATEGORIES)[number]; name: string; summary: string; sortOrder: number }[] = [
  { slug: "computadora-de-escritorio-oficina", category: "computadoras", name: "Computadora de escritorio para oficina", summary: "Equipo de trabajo para tareas administrativas, correo y sistemas en la nube.", sortOrder: 1 },
  { slug: "laptop-empresarial", category: "computadoras", name: "Laptop empresarial", summary: "Portátil para trabajo en oficina y remoto, con cifrado y administración incluida.", sortOrder: 2 },
  { slug: "monitor-oficina", category: "computadoras", name: "Monitor para oficina", summary: "Pantalla adicional para trabajar con dos ventanas a la vez.", sortOrder: 3 },
  { slug: "router-empresarial-respaldo-4g", category: "redes", name: "Router empresarial con respaldo 4G/5G", summary: "Conexión principal y respaldo móvil con cambio automático cuando falla el enlace.", sortOrder: 1 },
  { slug: "switch-administrable-24-puertos", category: "redes", name: "Switch administrable de 24 puertos", summary: "Para conectar computadoras, teléfonos y cámaras de forma ordenada y segura.", sortOrder: 2 },
  { slug: "punto-de-acceso-wifi", category: "redes", name: "Punto de acceso wifi para oficina", summary: "Wifi estable para todo el local, con red separada para visitantes.", sortOrder: 3 },
  { slug: "camara-ip-interior", category: "camaras", name: "Cámara IP para interior", summary: "Vigilancia de oficinas, recepción y bodegas con acceso desde el celular.", sortOrder: 1 },
  { slug: "camara-ip-exterior", category: "camaras", name: "Cámara IP para exterior", summary: "Resistente a lluvia y sol, para entradas y estacionamientos.", sortOrder: 2 },
  { slug: "grabador-nvr", category: "camaras", name: "Grabador de video en red (NVR)", summary: "Guarda las grabaciones de las cámaras y permite revisarlas por fecha.", sortOrder: 3 },
  { slug: "impresora-multifuncional-laser", category: "impresion", name: "Impresora multifuncional láser", summary: "Imprime, copia y escanea para equipos de trabajo pequeños y medianos.", sortOrder: 1 },
  { slug: "ups-respaldo-energia", category: "accesorios", name: "UPS (respaldo de energía)", summary: "Mantiene encendidos router, switch y servidor durante cortes breves de luz.", sortOrder: 1 },
  { slug: "telefono-ip-escritorio", category: "accesorios", name: "Teléfono IP de escritorio", summary: "Telefonía por internet para la oficina, integrada con la central virtual.", sortOrder: 2 },
];
await db
  .insert(schema.products)
  .values(PRODUCTS.map((p) => ({ ...p, createdBy: "seed", updatedBy: "seed" })))
  .onConflictDoNothing();

// A4 (Phase 9, ADR-0018): the 2027 services. A missing service is created with its first version; an existing one
// gets a new version only when price, internal cost or a parameter differs from the seed — so an owner edit made in
// the ERP after the seed is never silently reverted unless the seed itself changes. Carriers are typed by the admin.
for (const s of SERVICES_2027) {
  await db
    .insert(schema.services)
    .values({ code: s.code, name: s.name, summary: s.summary, unit: s.unit, chargeType: s.chargeType, pricing: s.pricing, minQty: s.minQty, sortOrder: s.sortOrder, createdBy: "seed", updatedBy: "seed" })
    .onConflictDoNothing();
  const row = await db.query.services.findFirst({ where: eq(schema.services.code, s.code), with: { prices: true } });
  if (!row || row.prices.length > 0) continue;
  await db.insert(schema.servicePrices).values({ serviceId: row.id, price: s.price, internalCost: s.internalCost, params: s.params, effectiveFrom: now, createdBy: "seed" });
}
// A4: promises of the 2027 services that need a real control; OFF (golden rule)
await db
  .insert(schema.contentFlags)
  .values([
    { key: "asistente_whatsapp_24_7", module: "ventas", implemented: false, createdBy: "seed", updatedBy: "seed" },
    { key: "reporte_mensual_automatico", module: "ventas", implemented: false, createdBy: "seed", updatedBy: "seed" },
    // Phase 10 (home page 2027): launch bonus (the site also hides it after 31/01/2027 23:59 Panamá), 30-day guarantee
    // and the installation in 3 installments — OFF until the owner confirms the contract carries them
    { key: "bono_primer_mes_2027", module: "ventas", implemented: false, createdBy: "seed", updatedBy: "seed" },
    { key: "garantia_30_dias", module: "ventas", implemented: false, createdBy: "seed", updatedBy: "seed" },
    { key: "instalacion_3_cuotas", module: "facturacion", implemented: false, createdBy: "seed", updatedBy: "seed" },
    // Phase 11 (2026-12-10): free installation for the first 10 businesses with an annual contract — OFF until the
    // owner switches it on with PUT /flags/instalacion_gratis_fundadores
    { key: "instalacion_gratis_fundadores", module: "ventas", implemented: false, createdBy: "seed", updatedBy: "seed" },
    // Phase 14 (2026-12-17): server datasheet promises (a person 24/7 in Crítico, the response-time table, the
    // 48-hour scan report) — OFF until the owner confirms who answers at night
    { key: "servidores_tiempos", module: "mesa", implemented: false, createdBy: "seed", updatedBy: "seed" },
  ])
  .onConflictDoNothing();

// Phase 2: every entity leaves as an event so read models (ventas, web) can be built from the stream.
const counts = await db.transaction((tx) => republishAll(tx, new OutboxWriter(env)));
log.info({ plans: PLANS.length, addons: ADDONS.length, flags: FLAGS.length + 1, products: PRODUCTS.length, republished: counts }, "catalogue seeded");
await handle.pool.end();
