import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type AuthUser, DB, type Database, StorageService } from "@vijor/service-kit";
import { and, desc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { stepAfterScan } from "../domain/prospecting.js";
import { isPdf, scanReportKey } from "../domain/servers.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;
const OPEN_STAGES: readonly string[] = ["nuevo", "visita", "cotizado", "contrato"];
const SCAN_EVENT = "escaneo";

export interface ScanReport {
  id: string;
  size: number;
  at: string;
  byName: string | null;
}

/**
 * Phase 14 — the free scan of a server lead («escaneo gratis», datasheet entry offer). The report (PDF, from the
 * scanner outside the ERP) is attached to the lead: stored in the contratos bucket under `escaneos/<lead>/`, recorded
 * as a lead event, and an open lead moves to the funnel step «escaneo_gratis» (never backwards).
 */
@Injectable()
export class ServerScansService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  async attach(leadId: string, bytes: Buffer, actor: AuthUser | undefined): Promise<{ id: string; funnelStep: string | null }> {
    if (!isPdf(bytes)) throw new BadRequestException({ message: "El informe debe ser un PDF.", errors: [{ path: "file", message: "El informe debe ser un PDF." }] });
    const lead = await this.db.query.leads.findFirst({ where: eq(schema.leads.id, leadId), columns: { id: true, stage: true, funnelStep: true } });
    if (!lead) throw new NotFoundException({ message: "No encontramos ese lead." });
    const id = uuidv7();
    const key = scanReportKey(leadId, id);
    await this.storage.put("contratos", key, bytes, "application/pdf");
    const by = actor?.sub ?? "system";
    const step = OPEN_STAGES.includes(lead.stage) ? stepAfterScan(lead.funnelStep) : lead.funnelStep;
    await this.db.transaction(async (tx) => {
      await tx.insert(schema.leadEvents).values({ id, leadId, kind: SCAN_EVENT, data: { key, size: bytes.length, by, byName: actor?.name ?? null } });
      if (step !== lead.funnelStep) {
        await tx.update(schema.leads).set({ funnelStep: step, updatedAt: new Date(), updatedBy: by }).where(eq(schema.leads.id, leadId));
        await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId, kind: "embudo", data: { from: lead.funnelStep, to: step, by } });
      }
    });
    return { id, funnelStep: step };
  }

  async list(leadId: string): Promise<ScanReport[]> {
    const rows = await this.db
      .select({ id: schema.leadEvents.id, data: schema.leadEvents.data, at: schema.leadEvents.at })
      .from(schema.leadEvents)
      .where(and(eq(schema.leadEvents.leadId, leadId), eq(schema.leadEvents.kind, SCAN_EVENT)))
      .orderBy(desc(schema.leadEvents.at));
    return rows.map((r) => {
      const d = (r.data ?? {}) as { size?: number; byName?: string | null };
      return { id: r.id, size: d.size ?? 0, at: r.at.toISOString(), byName: d.byName ?? null };
    });
  }

  async file(leadId: string, id: string): Promise<Buffer> {
    const row = await this.db.query.leadEvents.findFirst({ where: and(eq(schema.leadEvents.id, id), eq(schema.leadEvents.leadId, leadId), eq(schema.leadEvents.kind, SCAN_EVENT)) });
    const key = (row?.data as { key?: string } | null)?.key;
    if (!key) throw new NotFoundException({ message: "No encontramos ese informe." });
    return this.storage.get("contratos", key);
  }
}
