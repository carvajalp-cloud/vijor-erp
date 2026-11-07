import { Inject, Injectable } from "@nestjs/common";
import { type AuthUser, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, asc, eq, ne, sql } from "drizzle-orm";

import type { MesaEnv } from "../app.module.js";
import type { TechnicianBody, TechnicianPutBody } from "../http/dto.js";
import type { MeResponse, TechnicianView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import { AgendaService, type MesaTx } from "./agenda.service.js";
import { fail, isDesk, isUniqueViolation } from "./support.js";

export type TechnicianRow = typeof schema.technicians.$inferSelect;

export function technicianView(t: TechnicianRow): TechnicianView {
  return { id: t.id, name: t.name, email: t.email, active: t.active };
}

/**
 * Technician identity (CONTRACT §4.3, decisions 24–25, N42). The e-mail is the anchor of the
 * Keycloak user: a matching e-mail stores (or overwrites) `keycloak_user_id`. In dev|test the
 * `?technicianId=` parameter is honoured and the dev user of `AUTH_DISABLED` resolves to the
 * default technician (`MESA_DEFAULT_TECHNICIAN_EMAIL`, else the first active one).
 */
@Injectable()
export class TechniciansService {
  constructor(
    @Inject(AgendaService) private readonly agenda: AgendaService,
    @Inject(ENV) private readonly env: MesaEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  private get devTools(): boolean {
    return this.env.ENV_NAME === "dev" || this.env.ENV_NAME === "test";
  }

  async resolve(tx: MesaTx, user: AuthUser | undefined, devTechnicianId?: string): Promise<TechnicianRow | null> {
    if (!user) return null;
    const bySub = await tx.query.technicians.findFirst({
      where: and(eq(schema.technicians.keycloakUserId, user.sub), eq(schema.technicians.active, true)),
    });
    if (bySub) return bySub;
    const email = user.email?.trim().toLowerCase();
    if (email) {
      const byEmail = await this.byEmail(tx, email, true);
      if (byEmail) {
        if (byEmail.keycloakUserId !== null) {
          this.log.warn({ technicianId: byEmail.id }, "technician e-mail matched another Keycloak user: keycloak_user_id overwritten (N42)");
        }
        // keycloak_user_id is unique: an inactive row may still hold this sub.
        await tx
          .update(schema.technicians)
          .set({ keycloakUserId: null, updatedAt: new Date(), updatedBy: "system" })
          .where(and(eq(schema.technicians.keycloakUserId, user.sub), ne(schema.technicians.id, byEmail.id)));
        const [linked] = await tx
          .update(schema.technicians)
          .set({ keycloakUserId: user.sub, updatedAt: new Date(), updatedBy: "system" })
          .where(eq(schema.technicians.id, byEmail.id))
          .returning();
        return linked ?? byEmail;
      }
    }
    if (this.devTools) {
      if (devTechnicianId) {
        const chosen = await tx.query.technicians.findFirst({ where: eq(schema.technicians.id, devTechnicianId) });
        return chosen ?? null;
      }
      if (user.sub === "dev") return this.defaultTechnician(tx);
    }
    return null;
  }

  /** The row with `MESA_DEFAULT_TECHNICIAN_EMAIL`, else the first active technician (single capacity, decision 25). */
  async defaultTechnician(tx: MesaTx): Promise<TechnicianRow | null> {
    const email = this.env.MESA_DEFAULT_TECHNICIAN_EMAIL?.trim().toLowerCase();
    if (email) {
      const row = await this.byEmail(tx, email, true);
      if (row) return row;
    }
    try {
      return await this.agenda.technician(tx);
    } catch {
      return null;
    }
  }

  async byEmail(tx: MesaTx, email: string, activeOnly = false): Promise<TechnicianRow | null> {
    const row = await tx.query.technicians.findFirst({
      where: and(
        sql`lower(${schema.technicians.email}) = ${email.trim().toLowerCase()}`,
        activeOnly ? eq(schema.technicians.active, true) : undefined,
      ),
    });
    return row ?? null;
  }

  async byId(tx: MesaTx, id: string): Promise<TechnicianRow | null> {
    return (await tx.query.technicians.findFirst({ where: eq(schema.technicians.id, id) })) ?? null;
  }

  /**
   * Ownership of a visit command (F5.2.2): admin/coordinador act on any visit; anyone else must
   * resolve to the visit's technician (403 `not_your_visit`), and resolving to nobody is 403 `not_technician`.
   */
  async assertVisitAccess(tx: MesaTx, user: AuthUser | undefined, visitTechnicianId: string | null): Promise<TechnicianRow | null> {
    const tech = await this.resolve(tx, user);
    if (isDesk(user)) return tech;
    if (!tech) throw fail.forbidden("not_technician");
    if (tech.id !== visitTechnicianId) throw fail.forbidden("not_your_visit");
    return tech;
  }

  async me(tx: MesaTx, user: AuthUser | undefined, devTechnicianId?: string): Promise<MeResponse> {
    const tech = await this.resolve(tx, user, devTechnicianId);
    return { technician: tech ? { id: tech.id, name: tech.name, email: tech.email } : null, roles: user?.roles ?? [] };
  }

  async list(tx: MesaTx): Promise<TechnicianView[]> {
    const rows = await tx.select().from(schema.technicians).orderBy(asc(schema.technicians.createdAt));
    return rows.map(technicianView);
  }

  async create(tx: MesaTx, body: TechnicianBody, user: AuthUser | undefined, now = new Date()): Promise<TechnicianView> {
    if (body.email && (await this.byEmail(tx, body.email))) throw fail.conflict("email_taken");
    try {
      const [row] = await tx
        .insert(schema.technicians)
        .values({
          name: body.name,
          email: body.email ?? null,
          createdBy: user?.sub ?? "system",
          updatedBy: user?.sub ?? "system",
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return technicianView(row!);
    } catch (err) {
      if (isUniqueViolation(err)) throw fail.conflict("email_taken");
      throw err;
    }
  }

  async update(tx: MesaTx, id: string, body: TechnicianPutBody, user: AuthUser | undefined, now = new Date()): Promise<TechnicianView> {
    const [row] = await tx.select().from(schema.technicians).where(eq(schema.technicians.id, id)).for("update");
    if (!row) throw fail.notFound("technician_unknown");
    if (body.email) {
      const holder = await this.byEmail(tx, body.email);
      if (holder && holder.id !== id) throw fail.conflict("email_taken");
    }
    if (body.active === false && row.active) {
      const others = await tx
        .select({ id: schema.technicians.id })
        .from(schema.technicians)
        .where(and(eq(schema.technicians.active, true), ne(schema.technicians.id, id)))
        .limit(1);
      if (others.length === 0) throw fail.conflict("invalid_transition", "Debe quedar al menos un técnico activo");
    }
    try {
      const [updated] = await tx
        .update(schema.technicians)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.email !== undefined ? { email: body.email } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
          updatedAt: now,
          updatedBy: user?.sub ?? "system",
        })
        .where(eq(schema.technicians.id, id))
        .returning();
      return technicianView(updated!);
    } catch (err) {
      if (isUniqueViolation(err)) throw fail.conflict("email_taken");
      throw err;
    }
  }
}
