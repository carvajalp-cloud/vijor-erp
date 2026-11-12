import { Inject, Injectable } from "@nestjs/common";
import type { CustomerDataAccess, IntegracionAccesoRegistrado, MicrosoftUsuarioCambiado, PayloadOf } from "@vijor/events";
import { type AuthUser, DB, ENV, accessActorOf } from "@vijor/service-kit";
import { type SQL, and, desc, eq, gte, lt, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { panamaDay } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import { SETTING_LAST_PURGE_DAY, SettingsService } from "./settings.service.js";
import { DAY, type RepDb, type RepEnv, type RepTx, panamaMidnight } from "./support.js";

export type AccessRow = typeof schema.accessLog.$inferInsert;
/** Producers of new rows (Phase 8: `integraciones` replaces `monitoreo`; old `monitoreo` rows stay in the table). */
export type AccessProducer = "clientes" | "mesa" | "facturacion" | "integraciones" | "notificaciones" | "reportes";

/** Who the download link acts as (§5.5, §19 M5): the customer's own link, recorded as `sistema`. */
export const LINK_ACTOR = { kind: "sistema", sub: "enlace", name: "Enlace de descarga", app: "api" } as const;

/** Same window as the kit recorder (D15). */
export const PORTAL_LOGIN_THROTTLE_MS = 600_000;

/** A `consulta.registrada` payload (or a direct access of reportes) as an `access_log` row. Pure. */
export function accessRowOf(access: CustomerDataAccess, producer: AccessProducer, tenantId: string, source: "consulta" | "portal_login" = "consulta"): AccessRow {
  return {
    id: access.accessId,
    tenantId,
    accountId: access.accountId,
    at: new Date(access.at),
    source,
    producer,
    actorKind: access.actor.kind,
    actorSub: access.actor.sub,
    actorName: access.actor.name ?? null,
    actorEmail: access.actor.email ?? null,
    app: access.actor.app,
    resource: access.resource,
    resourceId: access.resourceId ?? null,
    resourceLabel: access.resourceLabel ?? null,
    action: access.action,
    detail: {},
  };
}

/**
 * Remote access audited by Vijor NetOps (`integraciones.acceso.registrado`, Phase 8 D10): id = `accessId`
 * (`netops:<id>` | `netops-delivery:<id>`), actor = the technician, producer `integraciones`. `details.hostname` =
 * `device` — the key the portal sentence reads (same shape as the Phase-3 rows).
 */
export function remoteSessionRow(p: PayloadOf<typeof IntegracionAccesoRegistrado>, tenantId: string): AccessRow {
  const action = p.action; // sesion_remota | comando | script | otro
  return {
    id: p.accessId,
    tenantId,
    accountId: p.accountId,
    at: new Date(p.at),
    source: "sesion_remota",
    producer: "integraciones",
    actorKind: "staff",
    actorSub: p.technicianId,
    actorName: p.technicianName ?? null,
    actorEmail: null,
    app: "api",
    resource: "equipos",
    resourceId: null,
    resourceLabel: p.device,
    action: action === "sesion_remota" ? "consulta" : "cambio",
    detail: { hostname: p.device, action },
  };
}

/** An M365 change (clientes.microsoft.usuario_cambiado): `m365:<changeId>`; never a password (the event has none). */
export function m365Row(p: PayloadOf<typeof MicrosoftUsuarioCambiado>, tenantId: string): AccessRow {
  return {
    id: `m365:${p.changeId}`,
    tenantId,
    accountId: p.accountId,
    at: new Date(p.at),
    source: "m365",
    producer: "clientes",
    actorKind: p.requestedBy.kind,
    actorSub: p.requestedBy.sub,
    actorName: p.requestedBy.name ?? null,
    actorEmail: null,
    app: p.requestedBy.app,
    resource: "microsoft_365",
    resourceId: p.changeId,
    resourceLabel: p.userPrincipalName.slice(0, 120),
    action: "cambio",
    detail: { action: p.action, status: p.status, upn: p.userPrincipalName, ...(p.errorCode ? { errorCode: p.errorCode } : {}) },
  };
}

export type Quien = "vijor" | "equipo" | "todos";
export interface AccessQuery {
  quien: Quien;
  desde?: string | undefined;
  hasta?: string | undefined;
  limit: number;
  cursor?: string | undefined;
}

export interface AccessItem {
  id: string;
  at: string;
  source: (typeof schema.ACCESS_SOURCES)[number];
  actor: { kind: "staff" | "cliente" | "sistema"; name: string | null; app: "erp" | "portal" | "tecnico" | "api" };
  resource: string;
  resourceLabel: string | null;
  action: "consulta" | "descarga" | "cambio";
  detail: Record<string, unknown>;
}

function encodeCursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify([at.toISOString(), id]), "utf8").toString("base64url");
}

function decodeCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (!Array.isArray(v) || typeof v[0] !== "string" || typeof v[1] !== "string") return null;
    const at = new Date(v[0]);
    return Number.isNaN(at.getTime()) ? null : { at, id: v[1] };
  } catch {
    return null;
  }
}

export function accessItemOf(r: typeof schema.accessLog.$inferSelect): AccessItem {
  const name = r.actorName ?? r.actorEmail ?? (r.source === "sesion_remota" ? r.actorSub : null);
  return {
    id: r.id,
    at: r.at.toISOString(),
    source: r.source,
    actor: { kind: r.actorKind, name, app: r.app },
    resource: r.resource,
    resourceLabel: r.resourceLabel,
    action: r.action,
    detail: r.detail,
  };
}

/**
 * The access log (D14–D17, F5): rows from the five `consulta.registrada` producers, remote sessions (NetOps through
 * integraciones since Phase 8), M365 changes,
 * portal sign-ins and reportes' own accesses; idempotent by id (`onConflictDoNothing`), always `tenant_id`-scoped.
 */
@Injectable()
export class AccessLogService {
  private readonly logins = new Map<string, number>();

  constructor(
    @Inject(DB) private readonly db: RepDb,
    @Inject(ENV) private readonly env: RepEnv,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  async insert(db: RepDb | RepTx, row: AccessRow): Promise<boolean> {
    const res = await db.insert(schema.accessLog).values(row).onConflictDoNothing().returning({ id: schema.accessLog.id });
    return res.length > 0;
  }

  /** Consumers of `<module>.consulta.registrada`. */
  async onConsulta(tx: RepTx, access: CustomerDataAccess, producer: AccessProducer): Promise<void> {
    await this.insert(tx, accessRowOf(access, producer, this.env.TENANT_ID));
  }

  async onRemoteSession(tx: RepTx, p: PayloadOf<typeof IntegracionAccesoRegistrado>): Promise<void> {
    await this.insert(tx, remoteSessionRow(p, this.env.TENANT_ID));
  }

  async onM365Change(tx: RepTx, p: PayloadOf<typeof MicrosoftUsuarioCambiado>): Promise<void> {
    await this.insert(tx, m365Row(p, this.env.TENANT_ID));
  }

  private throttled(key: string, now: number): boolean {
    const last = this.logins.get(key);
    if (last !== undefined && now - last < PORTAL_LOGIN_THROTTLE_MS) return true;
    this.logins.delete(key);
    this.logins.set(key, now);
    while (this.logins.size > 10_000) {
      const oldest = this.logins.keys().next();
      if (oldest.done) break;
      this.logins.delete(oldest.value);
    }
    return false;
  }

  /** `POST /portal/sessions` (F1.3): one `portal_login` row per user and account per 10 minutes (no `@CustomerData`). */
  async recordPortalLogin(user: AuthUser | undefined, accountId: string, now = new Date()): Promise<boolean> {
    const actor = accessActorOf(user);
    if (!actor) return false;
    if (this.throttled(`login|${actor.sub}|${accountId}`, now.getTime())) return false;
    return this.insert(
      this.db,
      accessRowOf({ accessId: uuidv7(), accountId, actor, resource: "cuenta", action: "consulta", at: now.toISOString() }, "reportes", this.env.TENANT_ID, "portal_login"),
    );
  }

  /** The tokenized download (`/public/reports/:id/pdf`), actor `sistema` "Enlace de descarga" (§19 M5). */
  async recordLinkDownload(accountId: string, reportId: string, label: string, now = new Date()): Promise<boolean> {
    if (this.throttled(`link|${accountId}|${reportId}`, now.getTime())) return false;
    return this.insert(
      this.db,
      accessRowOf(
        { accessId: uuidv7(), accountId, actor: { ...LINK_ACTOR }, resource: "reporte", resourceId: reportId, resourceLabel: label.slice(0, 120), action: "descarga", at: now.toISOString() },
        "reportes",
        this.env.TENANT_ID,
      ),
    );
  }

  /** Portal and staff view: newest first, keyset cursor on (at, id). */
  async list(accountId: string, q: AccessQuery): Promise<{ items: AccessItem[]; nextCursor: string | null }> {
    const t = schema.accessLog;
    const where: (SQL | undefined)[] = [eq(t.tenantId, this.env.TENANT_ID), eq(t.accountId, accountId)];
    if (q.quien === "vijor") where.push(or(eq(t.actorKind, "staff"), eq(t.source, "sesion_remota")));
    if (q.quien === "equipo") where.push(eq(t.actorKind, "cliente"));
    if (q.desde) where.push(gte(t.at, panamaMidnight(q.desde)));
    if (q.hasta) where.push(lt(t.at, new Date(panamaMidnight(q.hasta).getTime() + DAY)));
    const c = decodeCursor(q.cursor);
    if (c) where.push(or(lt(t.at, c.at), and(eq(t.at, c.at), lt(t.id, c.id))));
    const rows = await this.db
      .select()
      .from(t)
      .where(and(...where))
      .orderBy(desc(t.at), desc(t.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return { items: page.map(accessItemOf), nextCursor: rows.length > q.limit && last ? encodeCursor(last.at, last.id) : null };
  }

  /**
   * D17: once per Panamá day, rows older than ACCESS_LOG_RETENTION_DAYS are deleted, in one transaction under
   * `pg_advisory_xact_lock(hashtext('reportes-purge'))` that re-checks `settings.last_purge_day` (no session lock, B6).
   * Returns the deleted count, or null when today's purge already ran.
   */
  async purgeOnce(now: Date): Promise<number | null> {
    const today = panamaDay(now);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('reportes-purge'))`);
      if ((await this.settings.get(tx, SETTING_LAST_PURGE_DAY)) === today) return null;
      const cutoff = new Date(now.getTime() - this.env.ACCESS_LOG_RETENTION_DAYS * DAY);
      const deleted = await tx
        .delete(schema.accessLog)
        .where(and(eq(schema.accessLog.tenantId, this.env.TENANT_ID), lt(schema.accessLog.at, cutoff)))
        .returning({ id: schema.accessLog.id });
      await this.settings.set(tx, SETTING_LAST_PURGE_DAY, today);
      return deleted.length;
    });
  }
}
