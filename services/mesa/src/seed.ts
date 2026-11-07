import "reflect-metadata";

import { fileURLToPath } from "node:url";

import { createDatabase, createLogger, loadEnv, runMigrations } from "@vijor/service-kit";
import { and, asc, eq, isNull } from "drizzle-orm";

import { DEFAULT_CALENDAR, HOLIDAYS_SEEDED_UNTIL_KEY, holidaysToSeed } from "./domain/agenda.js";
import { PANAMA_HOLIDAYS } from "./domain/holidays-pa.js";
import * as schema from "./infrastructure/db/index.js";

/**
 * Calendar of the brief, Panamá holidays and the Phase-1 technician (with the default e-mail, N42).
 * Idempotent. Holidays follow the boot rule (decision 26): each static entry is seeded once, so a
 * holiday the admin deleted is not brought back.
 */
const env = loadEnv();
const log = createLogger("mesa-seed", env.LOG_LEVEL);
const handle = createDatabase(env.DATABASE_URL, schema, { max: 2 });
await runMigrations(handle, fileURLToPath(new URL("../drizzle", import.meta.url)), log);
const db = handle.db;

if (!(await db.query.businessCalendar.findFirst())) {
  await db.insert(schema.businessCalendar).values({ weekly: DEFAULT_CALENDAR, createdBy: "seed", updatedBy: "seed" });
}
const [mark] = await db.select().from(schema.mesaSettings).where(eq(schema.mesaSettings.key, HOLIDAYS_SEEDED_UNTIL_KEY));
const markValue = mark?.value;
const seededUntil = typeof markValue === "string" ? markValue : null;
const holidayPlan = holidaysToSeed(PANAMA_HOLIDAYS, seededUntil);
if (holidayPlan.rows.length > 0) {
  await db
    .insert(schema.holidays)
    .values(holidayPlan.rows.map((h) => ({ day: h.day, name: h.name })))
    .onConflictDoNothing();
}
if (holidayPlan.seededUntil !== null && holidayPlan.seededUntil !== seededUntil) {
  await db
    .insert(schema.mesaSettings)
    .values({ key: HOLIDAYS_SEEDED_UNTIL_KEY, value: holidayPlan.seededUntil })
    .onConflictDoUpdate({ target: schema.mesaSettings.key, set: { value: holidayPlan.seededUntil, updatedAt: new Date() } });
}
const name = process.env["MESA_DEFAULT_TECHNICIAN"] ?? "Técnico Vijor";
const email = process.env["MESA_DEFAULT_TECHNICIAN_EMAIL"]?.trim().toLowerCase();
if (!(await db.query.technicians.findFirst({ where: eq(schema.technicians.active, true) }))) {
  await db.insert(schema.technicians).values({ name, createdBy: "seed", updatedBy: "seed" });
}
if (email) {
  const first = await db.query.technicians.findFirst({ where: eq(schema.technicians.active, true), orderBy: [asc(schema.technicians.createdAt)] });
  const holder = await db.query.technicians.findFirst({ where: eq(schema.technicians.email, email) });
  if (first && first.email === null && !holder) {
    await db
      .update(schema.technicians)
      .set({ email, updatedAt: new Date(), updatedBy: "seed" })
      .where(and(eq(schema.technicians.id, first.id), isNull(schema.technicians.email)));
  }
}
log.info({ holidaysSeeded: holidayPlan.rows.length, holidaysSeededUntil: holidayPlan.seededUntil, technician: name, defaultEmailSet: Boolean(email) }, "mesa seeded");
await handle.pool.end();
