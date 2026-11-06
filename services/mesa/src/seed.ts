import "reflect-metadata";

import { fileURLToPath } from "node:url";

import { createDatabase, createLogger, loadEnv, runMigrations } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import { DEFAULT_CALENDAR } from "./domain/agenda.js";
import { PANAMA_HOLIDAYS } from "./domain/holidays-pa.js";
import * as schema from "./infrastructure/db/index.js";

/** Calendar of the brief, Panamá holidays and the Phase-1 technician. Idempotent. */
const env = loadEnv();
const log = createLogger("mesa-seed", env.LOG_LEVEL);
const handle = createDatabase(env.DATABASE_URL, schema, { max: 2 });
await runMigrations(handle, fileURLToPath(new URL("../drizzle", import.meta.url)), log);
const db = handle.db;

if (!(await db.query.businessCalendar.findFirst())) {
  await db.insert(schema.businessCalendar).values({ weekly: DEFAULT_CALENDAR, createdBy: "seed", updatedBy: "seed" });
}
await db
  .insert(schema.holidays)
  .values(PANAMA_HOLIDAYS.map((h) => ({ day: h.day, name: h.name })))
  .onConflictDoNothing();
const name = process.env["MESA_DEFAULT_TECHNICIAN"] ?? "Técnico Vijor";
if (!(await db.query.technicians.findFirst({ where: eq(schema.technicians.active, true) }))) {
  await db.insert(schema.technicians).values({ name, createdBy: "seed", updatedBy: "seed" });
}
log.info({ holidays: PANAMA_HOLIDAYS.length, technician: name }, "mesa seeded");
await handle.pool.end();
