import { fileURLToPath } from "node:url";

import { Module } from "@nestjs/common";
import { ServiceExtrasModule, ServiceKitModule, type StorageEnv, loadEnv, optionalString, pdfEnvSchema, storageEnvSchema } from "@vijor/service-kit";
import { z } from "zod";

import { AgendaService } from "./application/agenda.service.js";
import { CalendarService } from "./application/calendar.service.js";
import { ClaimsService } from "./application/claims.service.js";
import { ClientCommandsService } from "./application/client-commands.service.js";
import { EquipmentService } from "./application/equipment.service.js";
import { KpiService } from "./application/kpi.service.js";
import { MaintenanceService } from "./application/maintenance.service.js";
import { PortalService } from "./application/portal.service.js";
import { PreventiveService } from "./application/preventive.service.js";
import { QuotaService } from "./application/quota.service.js";
import { ReadModelService } from "./application/read-model.service.js";
import { SecurityService } from "./application/security.service.js";
import { SettingsService } from "./application/settings.service.js";
import { SlaService } from "./application/sla.service.js";
import { TechniciansService } from "./application/technicians.service.js";
import { TicketsService } from "./application/tickets.service.js";
import { VisitFormService } from "./application/visit-form.service.js";
import { VisitsService } from "./application/visits.service.js";
import { ClientesConsumer } from "./events/clientes.consumer.js";
import { IntegracionesConsumer } from "./events/integraciones.consumer.js";
import { MesaJobs } from "./events/mesa.jobs.js";
import { NotificacionesConsumer } from "./events/notificaciones.consumer.js";
import { VentasConsumer } from "./events/ventas.consumer.js";
import { AdminController } from "./http/admin.controller.js";
import { AgendaController } from "./http/agenda.controller.js";
import { ClaimsController } from "./http/claims.controller.js";
import { DevController } from "./http/dev.controller.js";
import { EquipmentController } from "./http/equipment.controller.js";
import { MeController } from "./http/me.controller.js";
import { PortalController } from "./http/portal.controller.js";
import { StatsController } from "./http/stats.controller.js";
import { TicketsController } from "./http/tickets.controller.js";
import { VisitsController } from "./http/visits.controller.js";
import * as schema from "./infrastructure/db/index.js";
import { MesaMetrics } from "./infrastructure/metrics.js";

/** CONTRACT §4.6. Jobs: Redis DB /4 (`REDIS_URL`); photos: Garage bucket `fotos` (`S3_*`). */
export const envSchema = {
  MESA_DEFAULT_TECHNICIAN: z.string().min(1).default("Técnico Vijor"),
  MESA_DEFAULT_TECHNICIAN_EMAIL: optionalString(),
  MESA_CHECKIN_GRACE_MIN: z.coerce.number().int().positive().default(15),
  MESA_PHOTO_MAX_BYTES: z.coerce.number().int().positive().default(5_242_880),
  ...storageEnvSchema,
  ...pdfEnvSchema,
};
export const env = loadEnv(envSchema);
export type MesaEnv = StorageEnv & {
  MESA_DEFAULT_TECHNICIAN: string;
  MESA_DEFAULT_TECHNICIAN_EMAIL?: string | undefined;
  MESA_CHECKIN_GRACE_MIN: number;
  MESA_PHOTO_MAX_BYTES: number;
  GOTENBERG_URL: string;
};

@Module({
  imports: [
    ServiceKitModule.forRoot({ env, schema, migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) }),
    ServiceExtrasModule.with({ jobs: true, storage: true, pdf: true }),
  ],
  controllers: [AgendaController, TicketsController, VisitsController, MeController, EquipmentController, AdminController, DevController, StatsController, PortalController, ClaimsController],
  providers: [
    AgendaService,
    SettingsService,
    ReadModelService,
    ClientCommandsService,
    TechniciansService,
    SlaService,
    QuotaService,
    CalendarService,
    TicketsService,
    VisitsService,
    VisitFormService,
    SecurityService,
    ClaimsService,
    KpiService,
    EquipmentService,
    PreventiveService,
    MaintenanceService,
    PortalService,
    VentasConsumer,
    ClientesConsumer,
    NotificacionesConsumer,
    IntegracionesConsumer,
    MesaJobs,
    MesaMetrics,
  ],
})
export class AppModule {}
