import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { MicrosoftUsuarioCambiado } from "@vijor/events";
import { DB, type Database, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, asc, count, desc, eq, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import {
  aliasValid,
  canDisable,
  countUsers,
  displayNameOf,
  graphErrorCode,
  licenceAvailable,
  skuName,
  upnNorm,
  upnOf,
} from "../domain/m365.js";
import * as schema from "../infrastructure/db/index.js";
import {
  type GraphDirectory,
  GraphError,
  type GraphSku,
  GraphUnavailableError,
  type GraphUser,
  generateM365Password,
  graphAvailable,
  graphStatusMode,
} from "../infrastructure/graph/index.js";

type Db = Database<typeof schema>;
type TenantRow = typeof schema.m365Tenants.$inferSelect;
type UserRow = typeof schema.m365Users.$inferSelect;
type ChangeRow = typeof schema.m365Changes.$inferSelect;

/** Nest token of the Graph adapter (`buildGraph` in app.module.ts). */
export const GRAPH_DIRECTORY = Symbol("vijor.clientes.graphDirectory");

/** The env keys this service reads (merged in app.module.ts). */
export interface M365Env {
  ENV_NAME: "dev" | "test" | "staging" | "prod";
  TENANT_ID: string;
  GRAPH_MODE: "real" | "simulated";
}

export type GraphModeView = "real" | "simulated" | "no_disponible";

/** Who asked for a change (`requestedBy` of the event). `email` drives the self rule of the portal only. */
export interface Requester {
  kind: "cliente" | "staff";
  sub: string;
  name?: string | undefined;
  email?: string | undefined;
  app: "portal" | "erp";
}

export interface M365UserView {
  id: string;
  userPrincipalName: string;
  displayName: string;
  enabled: boolean;
  licensed: boolean;
  protected: boolean;
  source: "portal" | "erp" | "sync";
  createdAt: string;
}

export interface M365ChangeView {
  id: string;
  action: "alta" | "baja";
  status: "pendiente" | "aplicado" | "fallido";
  userPrincipalName: string;
  displayName: string;
  requestedByName: string | null;
  app: "portal" | "erp";
  errorCode: string | null;
  at: string;
}

/** CONTRACT §5.1 `M365View`; the staff variant adds the directory id, sync state and the staff settings. */
export interface M365View {
  available: boolean;
  linked: boolean;
  domain: string | null;
  sku: { skuId: string; name: string } | null;
  licensedUsers: number;
  enabledUsers: number;
  licences: { total: number; consumed: number } | null;
  users: M365UserView[];
  changes: M365ChangeView[];
  graphMode: GraphModeView;
  tenantId?: string | null;
  lastSyncAt?: string | null;
  lastSyncError?: string | null;
  portalChangesEnabled?: boolean;
  protectedUpns?: string[];
}

export interface M365ChangeResult {
  change: M365ChangeView;
  user: M365UserView | null;
  /** Only on a fresh `aplicado` alta, only in this answer (D11). */
  temporaryPassword?: string;
  replayed: boolean;
}

export interface AltaInput {
  clientRequestId: string;
  firstName: string;
  lastName: string;
  alias: string;
}

export interface LinkInput {
  msTenantId: string;
  domain: string;
  defaultSkuId: string;
  portalChangesEnabled: boolean;
}

export interface SkuView {
  skuId: string;
  skuPartNumber: string;
  name: string;
  total: number;
  consumed: number;
}

/** What Graph did to one change (both flows and the sweep end here). */
interface Outcome {
  status: "aplicado" | "fallido";
  errorCode?: string | undefined;
  errorDetail?: string | undefined;
  /** The directory user as it is now (absent when Graph never created it). */
  graphUser?: GraphUser | undefined;
}

const LEASE_MS = 120_000;
const CHANGES_SHOWN = 30;
const RECOVERY_ATTEMPTS = 2;

const problem = (Ex: new (body: object) => HttpException, code: string, message: string, path = ""): HttpException =>
  new Ex({ message, errors: [{ path, code, message }] });

const clip = (s: string, n = 300): string => (s.length > n ? s.slice(0, n) : s);

const MESSAGES = {
  noDisponible: "Microsoft 365 no está disponible en este momento. Inténtalo más tarde.",
  noHabilitado: "Los cambios de Microsoft 365 desde el portal no están habilitados para tu cuenta.",
  noVinculado: "Esta cuenta no tiene Microsoft 365 vinculado.",
  existe: "Ya existe un usuario con ese correo.",
  sinLicencias: "No quedan licencias disponibles. Escríbenos por WhatsApp para agregar más.",
  enProceso: "Estamos aplicando el cambio. Revisa la lista en unos segundos.",
  noEncontrado: "No encontramos ese usuario.",
  self: "No puedes darte de baja a ti mismo.",
  yaBloqueado: "Ese usuario ya está dado de baja.",
  protegido: "Ese usuario lo administra nuestro equipo. Escríbenos por WhatsApp.",
  alias: "Ese nombre de usuario no es válido.",
  conflicto: "Esa solicitud ya se usó para otro cambio.",
  error: "No pudimos registrar el cambio. Inténtalo de nuevo.",
  skuDesconocido: "Esa licencia no existe en el directorio de Microsoft 365.",
  tenantEnUso: "Ese directorio de Microsoft 365 ya está vinculado a otra cuenta.",
  cuenta: "No encontramos esa cuenta.",
} as const;

const isUniqueViolation = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === "23505";

/**
 * Microsoft 365 of a customer account (Phase 5, CONTRACT F4, D9–D13): link, mirror and counts, alta/baja through the
 * Graph adapter. Every change: a `m365_changes` row (transaction A, lease), Graph outside any transaction, then the
 * outcome, the mirror, the counts and `clientes.microsoft.usuario_cambiado` in transaction B. The temporary password
 * exists only in memory and in the alta answer; request/response bodies are never logged.
 */
@Injectable()
export class M365Service {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: M365Env,
    @Inject(GRAPH_DIRECTORY) private readonly graph: GraphDirectory,
  ) {}

  /** `real`, `simulated` (dev/test) or `no_disponible` (simulated configured outside dev/test: the stub, §19 minor 13). */
  get graphMode(): GraphModeView {
    // the stub reports mode "simulated": only the graph lane's instanceof check tells it apart (D9, §19 minor 13)
    return graphStatusMode(this.graph);
  }

  get simulated(): boolean {
    return this.graphMode === "simulated";
  }

  // ── reads ───────────────────────────────────────────────────────────────────

  async view(accountId: string, scope: "portal" | "staff"): Promise<M365View> {
    const graphMode = this.graphMode;
    const t = await this.tenantOf(accountId);
    const staff = scope === "staff";
    if (!t) {
      return {
        available: false,
        linked: false,
        domain: null,
        sku: null,
        licensedUsers: 0,
        enabledUsers: 0,
        licences: null,
        users: [],
        changes: [],
        graphMode,
        ...(staff ? { tenantId: null, lastSyncAt: null, lastSyncError: null, portalChangesEnabled: false, protectedUpns: [] } : {}),
      };
    }
    const users = await this.db
      .select()
      .from(schema.m365Users)
      .where(and(eq(schema.m365Users.accountId, accountId), eq(schema.m365Users.tenantId, this.env.TENANT_ID)))
      .orderBy(asc(schema.m365Users.displayName), asc(schema.m365Users.upnNorm));
    const changes = await this.db
      .select()
      .from(schema.m365Changes)
      .where(and(eq(schema.m365Changes.accountId, accountId), eq(schema.m365Changes.tenantId, this.env.TENANT_ID)))
      .orderBy(desc(schema.m365Changes.createdAt))
      .limit(CHANGES_SHOWN);
    const available = graphMode !== "no_disponible" && (staff || t.portalChangesEnabled);
    return {
      available,
      linked: true,
      domain: t.domain,
      sku: { skuId: t.defaultSkuId, name: t.defaultSkuName },
      licensedUsers: t.licensedUsers,
      enabledUsers: t.enabledUsers,
      licences: t.licencesTotal === null ? null : { total: t.licencesTotal, consumed: t.licencesConsumed ?? 0 },
      users: users.map((u) => this.userView(u, t)),
      changes: changes.map((c) => this.changeView(c)),
      graphMode,
      ...(staff
        ? {
            tenantId: t.msTenantId,
            lastSyncAt: t.lastSyncAt ? t.lastSyncAt.toISOString() : null,
            lastSyncError: t.lastSyncError,
            portalChangesEnabled: t.portalChangesEnabled,
            protectedUpns: [...t.protectedUpns],
          }
        : {}),
    };
  }

  /** `GET /accounts/:id/m365/skus?msTenantId=` (the ERP link form). */
  async skus(accountId: string, msTenantId: string): Promise<SkuView[]> {
    await this.accountOrThrow(accountId);
    this.requireGraph();
    try {
      const skus = await this.graph.listSubscribedSkus(msTenantId);
      return skus.map((s) => ({ skuId: s.skuId, skuPartNumber: s.skuPartNumber, name: skuName(s.skuPartNumber), total: s.total, consumed: s.consumed }));
    } catch (err) {
      throw this.graphHttpError(err);
    }
  }

  /** `/status` counters. */
  async counters(): Promise<{ m365Tenants: number; m365Pending: number }> {
    const [t] = await this.db.select({ n: count() }).from(schema.m365Tenants).where(eq(schema.m365Tenants.tenantId, this.env.TENANT_ID));
    const [p] = await this.db
      .select({ n: count() })
      .from(schema.m365Changes)
      .where(and(eq(schema.m365Changes.status, "pendiente"), eq(schema.m365Changes.tenantId, this.env.TENANT_ID)));
    return { m365Tenants: t?.n ?? 0, m365Pending: p?.n ?? 0 };
  }

  // ── staff settings ─────────────────────────────────────────────────────────

  /** `PUT /accounts/:id/m365` (F4.1): verify the SKU with the adapter, store the link, first sync. */
  async link(accountId: string, input: LinkInput, actorSub: string, now = new Date()): Promise<M365View> {
    await this.accountOrThrow(accountId);
    this.requireGraph();
    const msTenantId = input.msTenantId.toLowerCase();
    const defaultSkuId = input.defaultSkuId.toLowerCase();
    const [other] = await this.db
      .select({ accountId: schema.m365Tenants.accountId })
      .from(schema.m365Tenants)
      .where(and(eq(schema.m365Tenants.msTenantId, msTenantId), ne(schema.m365Tenants.accountId, accountId)));
    if (other) throw problem(ConflictException, "m365_tenant_en_uso", MESSAGES.tenantEnUso, "msTenantId");
    let skus: GraphSku[];
    try {
      skus = await this.graph.listSubscribedSkus(msTenantId);
    } catch (err) {
      throw this.graphHttpError(err);
    }
    const sku = skus.find((s) => s.skuId.toLowerCase() === defaultSkuId);
    if (!sku) throw problem(ConflictException, "m365_sku_desconocido", MESSAGES.skuDesconocido, "defaultSkuId");
    const previous = await this.tenantOf(accountId);
    try {
      await this.db.transaction(async (tx) => {
        await tx
          .insert(schema.m365Tenants)
          .values({
            accountId,
            msTenantId,
            domain: input.domain.toLowerCase(),
            defaultSkuId,
            defaultSkuName: skuName(sku.skuPartNumber),
            portalChangesEnabled: input.portalChangesEnabled,
            licencesTotal: sku.total,
            licencesConsumed: sku.consumed,
            tenantId: this.env.TENANT_ID,
            createdBy: actorSub,
            updatedBy: actorSub,
          })
          .onConflictDoUpdate({
            target: schema.m365Tenants.accountId,
            set: {
              msTenantId,
              domain: input.domain.toLowerCase(),
              defaultSkuId,
              defaultSkuName: skuName(sku.skuPartNumber),
              portalChangesEnabled: input.portalChangesEnabled,
              licencesTotal: sku.total,
              licencesConsumed: sku.consumed,
              updatedAt: now,
              updatedBy: actorSub,
            },
          });
        // another directory: the old mirror describes users that are not in it
        if (previous && previous.msTenantId !== msTenantId) await tx.delete(schema.m365Users).where(eq(schema.m365Users.accountId, accountId));
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw problem(ConflictException, "m365_tenant_en_uso", MESSAGES.tenantEnUso, "msTenantId");
      throw err;
    }
    this.log.info({ accountId, msTenantId, portalChangesEnabled: input.portalChangesEnabled }, "m365 tenant linked");
    await this.sync(accountId, now);
    return this.view(accountId, "staff");
  }

  /** `PUT /accounts/:id/m365/protected` (§19 M8): the staff list of UPNs the portal never disables. */
  async setProtected(accountId: string, upns: string[], actorSub: string, now = new Date()): Promise<M365View> {
    const t = await this.tenantOf(accountId);
    if (!t) throw problem(NotFoundException, "no_encontrado", MESSAGES.noVinculado);
    const list = [...new Set(upns.map(upnNorm))].sort();
    await this.db.update(schema.m365Tenants).set({ protectedUpns: list, updatedAt: now, updatedBy: actorSub }).where(eq(schema.m365Tenants.accountId, accountId));
    return this.view(accountId, "staff");
  }

  /**
   * Reconciliation (F4.6): `listUsers` + `listSubscribedSkus` (+ directory roles) → mirror (`source sync` for unknown
   * users) and counts. Errors go to `last_sync_error`, never to an event. Returns false when the sync failed.
   */
  async sync(accountId: string, now = new Date()): Promise<boolean> {
    const t = await this.tenantOf(accountId);
    if (!t) throw problem(NotFoundException, "no_encontrado", MESSAGES.noVinculado);
    const startedAt = new Date();
    let users: GraphUser[];
    let skus: GraphSku[];
    const privileged = new Map<string, boolean>();
    try {
      [skus, users] = await Promise.all([this.graph.listSubscribedSkus(t.msTenantId), this.graph.listUsers(t.msTenantId)]);
      for (const u of users) {
        // one user whose roles cannot be read (e.g. the simulated `falla-` alias) never fails the whole reconciliation:
        // its mirror row keeps the flag it had, and the baja re-reads the roles anyway
        try {
          privileged.set(u.id, (await this.graph.directoryRoles(t.msTenantId, u.id)).length > 0);
        } catch (err) {
          if (err instanceof GraphUnavailableError) throw err;
          this.log.warn({ accountId, graphUserId: u.id, code: this.errorOf(err).code }, "m365 directory roles not read during sync; the mirror flag is kept");
        }
      }
    } catch (err) {
      const { code, detail } = this.errorOf(err);
      await this.db
        .update(schema.m365Tenants)
        .set({ lastSyncError: clip(`${code}: ${detail}`), updatedAt: now })
        .where(eq(schema.m365Tenants.accountId, accountId));
      this.log.warn({ accountId, code }, "m365 sync failed");
      return false;
    }
    const sku = skus.find((s) => s.skuId.toLowerCase() === t.defaultSkuId);
    await this.db.transaction(async (tx) => {
      const mirror = await tx.select().from(schema.m365Users).where(eq(schema.m365Users.accountId, accountId)).for("update");
      const seen = new Set(users.map((u) => u.id));
      const seenUpn = new Map(users.map((u) => [upnNorm(u.userPrincipalName), u.id]));
      // rows of users gone from the directory (or whose UPN now belongs to another object); rows written after the
      // listing started (a concurrent alta) are kept
      const stale = mirror.filter(
        (m) => m.updatedAt < startedAt && (!seen.has(m.graphUserId) || (seenUpn.has(m.upnNorm) && seenUpn.get(m.upnNorm) !== m.graphUserId)),
      );
      if (stale.length > 0) await tx.delete(schema.m365Users).where(inArray(schema.m365Users.id, stale.map((m) => m.id)));
      const kept = mirror.filter((m) => !stale.includes(m));
      for (const u of users) {
        const row = kept.find((m) => m.graphUserId === u.id);
        const fields = {
          userPrincipalName: u.userPrincipalName,
          upnNorm: upnNorm(u.userPrincipalName),
          displayName: clip(u.displayName || u.userPrincipalName, 120),
          enabled: u.accountEnabled,
          licensed: u.skuIds.length > 0,
          skuIds: [...u.skuIds],
          privileged: privileged.get(u.id) ?? row?.privileged ?? false,
        };
        if (row) {
          if (row.updatedAt >= startedAt) continue; // written by a concurrent change: newer than this listing
          await tx.update(schema.m365Users).set({ ...fields, updatedAt: now, updatedBy: "sync" }).where(eq(schema.m365Users.id, row.id));
        } else {
          await tx
            .insert(schema.m365Users)
            .values({ id: uuidv7(), accountId, graphUserId: u.id, ...fields, source: "sync", tenantId: this.env.TENANT_ID, createdBy: "sync", updatedBy: "sync" })
            .onConflictDoNothing();
        }
      }
      const counts = countUsers(users);
      await tx
        .update(schema.m365Tenants)
        .set({
          licensedUsers: counts.licensedUsers,
          enabledUsers: counts.enabledUsers,
          licencesTotal: sku ? sku.total : null,
          licencesConsumed: sku ? sku.consumed : null,
          lastSyncAt: now,
          lastSyncError: null,
          updatedAt: now,
        })
        .where(eq(schema.m365Tenants.accountId, accountId));
    });
    this.log.info({ accountId, users: users.length }, "m365 synced");
    return true;
  }

  /** Accounts whose reconciliation is due (sweep). */
  async tenantsDue(syncMs: number, now = new Date(), limit = 5): Promise<string[]> {
    const rows = await this.db
      .select({ accountId: schema.m365Tenants.accountId })
      .from(schema.m365Tenants)
      .where(
        and(
          eq(schema.m365Tenants.tenantId, this.env.TENANT_ID),
          or(isNull(schema.m365Tenants.lastSyncAt), lt(schema.m365Tenants.lastSyncAt, new Date(now.getTime() - syncMs))),
        ),
      )
      .orderBy(asc(schema.m365Tenants.lastSyncAt))
      .limit(limit);
    return rows.map((r) => r.accountId);
  }

  // ── alta / baja (F4.3, F4.4, F4.4b) ─────────────────────────────────────────

  async alta(accountId: string, input: AltaInput, by: Requester, now = new Date()): Promise<M365ChangeResult> {
    const t = await this.changeTenant(accountId, by);
    const replay = await this.replay(accountId, input.clientRequestId, "alta");
    if (replay) return replay;
    this.requireGraph();
    const alias = input.alias.trim().toLowerCase();
    if (!aliasValid(alias)) throw problem(BadRequestException, "alias_invalido", MESSAGES.alias, "alias");
    const upn = upnOf(alias, t.domain);
    const displayName = displayNameOf(input.firstName, input.lastName);
    const [exists] = await this.db
      .select({ id: schema.m365Users.id })
      .from(schema.m365Users)
      .where(and(eq(schema.m365Users.accountId, accountId), eq(schema.m365Users.upnNorm, upn)));
    if (exists) throw problem(ConflictException, "m365_usuario_existe", MESSAGES.existe, "alias");
    if (!licenceAvailable({ total: t.licencesTotal, consumed: t.licencesConsumed })) throw problem(ConflictException, "m365_sin_licencias", MESSAGES.sinLicencias);

    const claim = await this.claim(accountId, input.clientRequestId, "alta", upn, displayName, null, null, by, now);
    if ("result" in claim) return claim.result;
    const change = claim.change;

    // outside any transaction: Graph (D10). The password lives only in this scope and in the answer.
    const password = generateM365Password();
    let created: GraphUser | undefined;
    let outcome: Outcome;
    try {
      created = await this.graph.createUser(t.msTenantId, {
        displayName,
        givenName: input.firstName.trim(),
        surname: input.lastName.trim(),
        mailNickname: alias,
        userPrincipalName: upn,
        password,
      });
      await this.graph.assignLicense(t.msTenantId, created.id, [t.defaultSkuId], []);
      outcome = { status: "aplicado", graphUser: { ...created, skuIds: [...new Set([...created.skuIds, t.defaultSkuId])] } };
    } catch (err) {
      // partial success (user created, licence refused): the change fails and the mirror keeps the unlicensed user
      outcome = { status: "fallido", ...this.errorFields(err), graphUser: created };
    }
    const done = await this.finalize(change, t, outcome, now);
    const result: M365ChangeResult = { change: this.changeView(done.change), user: done.user ? this.userView(done.user, t) : null, replayed: false };
    if (done.finalized && done.change.status === "aplicado") result.temporaryPassword = password;
    return result;
  }

  async baja(accountId: string, m365UserId: string, clientRequestId: string, by: Requester, now = new Date()): Promise<M365ChangeResult> {
    const t = await this.changeTenant(accountId, by);
    const replay = await this.replay(accountId, clientRequestId, "baja");
    if (replay) return replay;
    const [user] = await this.db
      .select()
      .from(schema.m365Users)
      .where(and(eq(schema.m365Users.id, m365UserId), eq(schema.m365Users.accountId, accountId), eq(schema.m365Users.tenantId, this.env.TENANT_ID)));
    if (!user) throw problem(NotFoundException, "no_encontrado", MESSAGES.noEncontrado);
    this.requireGraph();
    let privileged = user.privileged;
    if (user.enabled) {
      try {
        privileged = (await this.graph.directoryRoles(t.msTenantId, user.graphUserId)).length > 0;
        if (privileged !== user.privileged) await this.db.update(schema.m365Users).set({ privileged }).where(eq(schema.m365Users.id, user.id));
      } catch (err) {
        this.log.warn({ accountId, m365UserId, code: this.errorOf(err).code }, "m365 directory roles not read; the mirror flag decides");
      }
    }
    const decision = canDisable({
      user: { upn: user.upnNorm, enabled: user.enabled, privileged },
      requesterEmail: by.kind === "cliente" ? (by.email ?? "") : null,
      protectedUpns: t.protectedUpns,
    });
    if (decision === "already") throw problem(ConflictException, "m365_ya_bloqueado", MESSAGES.yaBloqueado);
    if (decision === "protected") throw problem(ConflictException, "m365_usuario_protegido", MESSAGES.protegido);
    if (decision === "self") throw problem(ConflictException, "m365_no_puedes_darte_de_baja", MESSAGES.self);

    const claim = await this.claim(accountId, clientRequestId, "baja", user.userPrincipalName, user.displayName, user.id, user.graphUserId, by, now);
    if ("result" in claim) return claim.result;
    const outcome = await this.disableInGraph(t, { id: user.graphUserId, userPrincipalName: user.userPrincipalName, displayName: user.displayName, accountEnabled: user.enabled, skuIds: [...user.skuIds] });
    const done = await this.finalize(claim.change, t, outcome, now);
    return { change: this.changeView(done.change), user: done.user ? this.userView(done.user, t) : null, replayed: false };
  }

  /**
   * Sweep (F4.3.5): pending changes whose lease expired (the process died between Graph and transaction B). alta: the
   * UPN is looked up — present → `aplicado` (no password: the portal says it was lost), absent → looked up once more on
   * the next pass, then `fallido`. baja: the idempotent disable sequence runs again.
   */
  async recoverPending(now = new Date(), max = 20): Promise<number> {
    let done = 0;
    for (let i = 0; i < max; i += 1) {
      const row = await this.db.transaction(async (tx) => {
        const [r] = await tx
          .select()
          .from(schema.m365Changes)
          .where(
            and(
              eq(schema.m365Changes.status, "pendiente"),
              eq(schema.m365Changes.tenantId, this.env.TENANT_ID),
              or(isNull(schema.m365Changes.leaseUntil), lt(schema.m365Changes.leaseUntil, now)),
            ),
          )
          .orderBy(asc(schema.m365Changes.createdAt))
          .limit(1)
          .for("update", { skipLocked: true });
        if (!r) return null;
        const attempts = r.attempts + 1;
        await tx
          .update(schema.m365Changes)
          .set({ attempts, leaseUntil: new Date(now.getTime() + LEASE_MS), updatedAt: now })
          .where(eq(schema.m365Changes.id, r.id));
        return { ...r, attempts };
      });
      if (!row) break;
      const t = await this.tenantOf(row.accountId);
      if (!t) {
        await this.finalizeOrphan(row, now);
        done += 1;
        continue;
      }
      let outcome: Outcome | null;
      try {
        outcome = row.action === "alta" ? await this.recoverAlta(t, row) : await this.recoverBaja(t, row);
      } catch (err) {
        outcome = row.attempts > RECOVERY_ATTEMPTS ? { status: "fallido", ...this.errorFields(err) } : null;
      }
      if (outcome === null) continue; // looked up again on a later pass (the lease set above expires first)
      await this.finalize(row, t, outcome, now);
      this.log.info({ changeId: row.id, accountId: row.accountId, action: row.action, status: outcome.status }, "m365 pending change recovered");
      done += 1;
    }
    return done;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private async recoverAlta(t: TenantRow, row: ChangeRow): Promise<Outcome | null> {
    const found = await this.graph.findUser(t.msTenantId, row.userPrincipalName);
    if (!found) {
      if (row.attempts > RECOVERY_ATTEMPTS) return { status: "fallido", errorCode: "m365_error", errorDetail: "user not found after an interrupted alta" };
      return null;
    }
    if (found.skuIds.length > 0) return { status: "aplicado", graphUser: found };
    try {
      await this.graph.assignLicense(t.msTenantId, found.id, [t.defaultSkuId], []);
      return { status: "aplicado", graphUser: { ...found, skuIds: [t.defaultSkuId] } };
    } catch (err) {
      return { status: "fallido", ...this.errorFields(err), graphUser: found };
    }
  }

  private async recoverBaja(t: TenantRow, row: ChangeRow): Promise<Outcome | null> {
    const found = row.graphUserId
      ? (await this.graph.listUsers(t.msTenantId)).find((u) => u.id === row.graphUserId) ?? null
      : await this.graph.findUser(t.msTenantId, row.userPrincipalName);
    if (!found) return { status: "fallido", errorCode: "m365_no_encontrado", errorDetail: "user not found" };
    return this.disableInGraph(t, found);
  }

  /** disable → revoke sessions → remove licences (D10); partial progress is kept in the outcome's user. */
  private async disableInGraph(t: TenantRow, user: GraphUser): Promise<Outcome> {
    const current: GraphUser = { ...user, skuIds: [...user.skuIds] };
    try {
      await this.graph.disableUser(t.msTenantId, user.id);
      current.accountEnabled = false;
      await this.graph.revokeSessions(t.msTenantId, user.id);
      if (current.skuIds.length > 0) {
        await this.graph.assignLicense(t.msTenantId, user.id, [], current.skuIds);
        current.skuIds = [];
      }
      return { status: "aplicado", graphUser: current };
    } catch (err) {
      return { status: "fallido", ...this.errorFields(err), graphUser: current };
    }
  }

  /** The tenant a change may run on: linked, and (portal) enabled for the account; staff skip `portalChangesEnabled`. */
  private async changeTenant(accountId: string, by: Requester): Promise<TenantRow> {
    const t = await this.tenantOf(accountId);
    if (!t) {
      if (by.app === "portal") throw problem(ConflictException, "m365_no_habilitado", MESSAGES.noHabilitado);
      await this.accountOrThrow(accountId);
      throw problem(ConflictException, "m365_no_vinculado", MESSAGES.noVinculado);
    }
    if (by.app === "portal" && !t.portalChangesEnabled) throw problem(ConflictException, "m365_no_habilitado", MESSAGES.noHabilitado);
    return t;
  }

  /** A known `clientRequestId`: final → the stored change without password; pending → 409 m365_en_proceso. */
  private async replay(accountId: string, clientRequestId: string, action: "alta" | "baja"): Promise<M365ChangeResult | null> {
    const [c] = await this.db
      .select()
      .from(schema.m365Changes)
      .where(and(eq(schema.m365Changes.accountId, accountId), eq(schema.m365Changes.clientRequestId, clientRequestId)));
    if (!c) return null;
    return this.replayOf(c, action);
  }

  private async replayOf(c: ChangeRow, action: "alta" | "baja"): Promise<M365ChangeResult> {
    if (c.action !== action) throw problem(ConflictException, "conflicto_idempotencia", MESSAGES.conflicto, "clientRequestId");
    if (c.status === "pendiente") throw problem(ConflictException, "m365_en_proceso", MESSAGES.enProceso);
    const t = await this.tenantOf(c.accountId);
    const user = c.m365UserId ? await this.userRow(c.m365UserId) : null;
    return { change: this.changeView(c), user: user && t ? this.userView(user, t) : null, replayed: true };
  }

  /** Transaction A: the `pendiente` row with its ticket id and a 2-minute lease. A lost race is answered as a replay. */
  private async claim(
    accountId: string,
    clientRequestId: string,
    action: "alta" | "baja",
    upn: string,
    displayName: string,
    m365UserId: string | null,
    graphUserId: string | null,
    by: Requester,
    now: Date,
  ): Promise<{ change: ChangeRow } | { result: M365ChangeResult }> {
    let inserted: ChangeRow | undefined;
    try {
      [inserted] = await this.db
        .insert(schema.m365Changes)
        .values({
          id: uuidv7(),
          accountId,
          clientRequestId,
          action,
          status: "pendiente",
          userPrincipalName: upn,
          displayName,
          m365UserId,
          graphUserId,
          requestedByKind: by.kind,
          requestedBySub: clip(by.sub, 120),
          requestedByName: by.name ? clip(by.name, 120) : null,
          app: by.app,
          ticketId: uuidv7(),
          attempts: 1,
          leaseUntil: new Date(now.getTime() + LEASE_MS),
          simulated: this.graph.mode === "simulated",
          tenantId: this.env.TENANT_ID,
          createdBy: clip(by.sub, 120),
          updatedBy: clip(by.sub, 120),
        })
        .onConflictDoNothing({ target: [schema.m365Changes.accountId, schema.m365Changes.clientRequestId] })
        .returning();
    } catch (err) {
      this.log.error({ err, accountId, action }, "m365 change row not written");
      throw problem(BadGatewayException, "m365_error", MESSAGES.error);
    }
    if (inserted) return { change: inserted };
    const [existing] = await this.db
      .select()
      .from(schema.m365Changes)
      .where(and(eq(schema.m365Changes.accountId, accountId), eq(schema.m365Changes.clientRequestId, clientRequestId)));
    if (!existing) throw problem(BadGatewayException, "m365_error", MESSAGES.error);
    return { result: await this.replayOf(existing, action) };
  }

  /**
   * Transaction B: outcome, mirror, counts and the event (once: a change already final is returned as it is).
   * mesa opens ticket `ticketId` from the event (D12); reportes logs it as `m365:<changeId>`.
   */
  private async finalize(change: ChangeRow, t: TenantRow, outcome: Outcome, now: Date): Promise<{ change: ChangeRow; user: UserRow | null; finalized: boolean }> {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(schema.m365Changes).where(eq(schema.m365Changes.id, change.id)).for("update");
      if (!cur || cur.status !== "pendiente") {
        const user = cur?.m365UserId ? ((await tx.select().from(schema.m365Users).where(eq(schema.m365Users.id, cur.m365UserId)))[0] ?? null) : null;
        return { change: cur ?? change, user, finalized: false };
      }
      const [tenant] = await tx.select().from(schema.m365Tenants).where(eq(schema.m365Tenants.accountId, change.accountId)).for("update");
      let user: UserRow | null = null;
      let licensedBefore = false;
      if (outcome.graphUser) {
        const g = outcome.graphUser;
        const norm = upnNorm(g.userPrincipalName);
        const [prev] = await tx
          .select()
          .from(schema.m365Users)
          .where(and(eq(schema.m365Users.accountId, change.accountId), or(eq(schema.m365Users.graphUserId, g.id), eq(schema.m365Users.upnNorm, norm))));
        licensedBefore = prev?.licensed ?? false;
        const fields = {
          graphUserId: g.id,
          userPrincipalName: g.userPrincipalName,
          upnNorm: norm,
          displayName: clip(g.displayName || cur.displayName, 120),
          enabled: g.accountEnabled,
          licensed: g.skuIds.length > 0,
          skuIds: [...g.skuIds],
        };
        if (prev) {
          const [row] = await tx.update(schema.m365Users).set({ ...fields, updatedAt: now, updatedBy: cur.requestedBySub }).where(eq(schema.m365Users.id, prev.id)).returning();
          user = row ?? null;
        } else {
          const [row] = await tx
            .insert(schema.m365Users)
            .values({
              id: uuidv7(),
              accountId: change.accountId,
              ...fields,
              source: cur.app === "portal" ? "portal" : "erp",
              tenantId: this.env.TENANT_ID,
              createdBy: cur.requestedBySub,
              updatedBy: cur.requestedBySub,
            })
            .returning();
          user = row ?? null;
        }
      } else if (cur.m365UserId) {
        const [row] = await tx.select().from(schema.m365Users).where(eq(schema.m365Users.id, cur.m365UserId));
        user = row ?? null;
      }
      const mirror = await tx.select({ enabled: schema.m365Users.enabled, skuIds: schema.m365Users.skuIds }).from(schema.m365Users).where(eq(schema.m365Users.accountId, change.accountId));
      const counts = countUsers(mirror.map((m) => ({ accountEnabled: m.enabled, skuIds: m.skuIds })));
      const delta = (user?.licensed ? 1 : 0) - (licensedBefore ? 1 : 0);
      const consumed = tenant?.licencesConsumed ?? t.licencesConsumed;
      await tx
        .update(schema.m365Tenants)
        .set({
          licensedUsers: counts.licensedUsers,
          enabledUsers: counts.enabledUsers,
          ...(consumed === null ? {} : { licencesConsumed: Math.max(0, consumed + delta) }),
          updatedAt: now,
        })
        .where(eq(schema.m365Tenants.accountId, change.accountId));
      const [saved] = await tx
        .update(schema.m365Changes)
        .set({
          status: outcome.status,
          errorCode: outcome.status === "fallido" ? (outcome.errorCode ?? "m365_error") : null,
          errorDetail: outcome.status === "fallido" && outcome.errorDetail ? clip(outcome.errorDetail) : null,
          graphUserId: user?.graphUserId ?? cur.graphUserId,
          m365UserId: user?.id ?? cur.m365UserId,
          appliedAt: outcome.status === "aplicado" ? now : null,
          leaseUntil: null,
          updatedAt: now,
        })
        .where(eq(schema.m365Changes.id, cur.id))
        .returning();
      const [account] = await tx.select({ company: schema.accounts.company }).from(schema.accounts).where(eq(schema.accounts.id, change.accountId));
      await this.outbox.enqueue(
        tx,
        MicrosoftUsuarioCambiado,
        {
          changeId: cur.id,
          ticketId: cur.ticketId,
          accountId: cur.accountId,
          ...(account?.company ? { company: account.company } : {}),
          action: cur.action,
          status: outcome.status,
          userPrincipalName: cur.userPrincipalName,
          displayName: cur.displayName,
          ...(outcome.status === "fallido" ? { errorCode: clip(outcome.errorCode ?? "m365_error", 60) } : {}),
          requestedBy: {
            kind: cur.requestedByKind,
            sub: cur.requestedBySub,
            ...(cur.requestedByName ? { name: cur.requestedByName } : {}),
            app: cur.app,
          },
          licensedUsers: counts.licensedUsers,
          enabledUsers: counts.enabledUsers,
          at: now.toISOString(),
          simulated: cur.simulated,
        },
        { actor: { kind: "user", id: cur.requestedBySub } },
      );
      this.log.info({ changeId: cur.id, accountId: cur.accountId, action: cur.action, status: outcome.status, errorCode: outcome.errorCode }, "m365 change finished");
      return { change: saved ?? cur, user, finalized: true };
    });
  }

  /** A pending change of an account that lost its link: failed, no Graph call. */
  private async finalizeOrphan(row: ChangeRow, now: Date): Promise<void> {
    await this.db
      .update(schema.m365Changes)
      .set({ status: "fallido", errorCode: "m365_no_encontrado", errorDetail: "tenant unlinked", leaseUntil: null, updatedAt: now })
      .where(and(eq(schema.m365Changes.id, row.id), eq(schema.m365Changes.status, "pendiente")));
  }

  private async tenantOf(accountId: string): Promise<TenantRow | undefined> {
    const [t] = await this.db
      .select()
      .from(schema.m365Tenants)
      .where(and(eq(schema.m365Tenants.accountId, accountId), eq(schema.m365Tenants.tenantId, this.env.TENANT_ID)));
    return t;
  }

  private async userRow(id: string): Promise<UserRow | null> {
    const [u] = await this.db.select().from(schema.m365Users).where(eq(schema.m365Users.id, id));
    return u ?? null;
  }

  private async accountOrThrow(accountId: string): Promise<void> {
    const [a] = await this.db
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(and(eq(schema.accounts.id, accountId), eq(schema.accounts.tenantId, this.env.TENANT_ID)));
    if (!a) throw problem(NotFoundException, "no_encontrado", MESSAGES.cuenta);
  }

  private requireGraph(): void {
    if (!graphAvailable(this.graph)) throw problem(ServiceUnavailableException, "m365_no_disponible", MESSAGES.noDisponible);
  }

  private errorOf(err: unknown): { code: string; detail: string } {
    if (err instanceof GraphUnavailableError) return { code: "m365_no_disponible", detail: err.code };
    if (err instanceof GraphError) return { code: graphErrorCode(err.status, err.code, err.message), detail: clip(`${err.code} ${err.message}`.trim()) };
    const name = (err as { name?: unknown } | null)?.name;
    if (name === "TimeoutError" || name === "AbortError") return { code: graphErrorCode(0, "timeout", ""), detail: "timeout" };
    if (isUniqueViolation(err)) return { code: "m365_usuario_existe", detail: "already exists" };
    const message = err instanceof Error ? err.message : typeof err === "string" ? err : "error";
    return { code: "m365_error", detail: clip(message) };
  }

  private errorFields(err: unknown): { errorCode: string; errorDetail: string } {
    const { code, detail } = this.errorOf(err);
    return { errorCode: code, errorDetail: detail };
  }

  private graphHttpError(err: unknown): HttpException {
    const { code } = this.errorOf(err);
    if (code === "m365_no_disponible") return problem(ServiceUnavailableException, "m365_no_disponible", MESSAGES.noDisponible);
    return problem(BadGatewayException, code, "Microsoft 365 no respondió como esperábamos. Inténtalo más tarde.");
  }

  private userView(u: UserRow, t: TenantRow): M365UserView {
    return {
      id: u.id,
      userPrincipalName: u.userPrincipalName,
      displayName: u.displayName,
      enabled: u.enabled,
      licensed: u.licensed,
      protected: u.privileged || t.protectedUpns.some((p) => upnNorm(p) === u.upnNorm),
      source: u.source,
      createdAt: u.createdAt.toISOString(),
    };
  }

  private changeView(c: ChangeRow): M365ChangeView {
    return {
      id: c.id,
      action: c.action,
      status: c.status,
      userPrincipalName: c.userPrincipalName,
      displayName: c.displayName,
      requestedByName: c.requestedByName,
      app: c.app,
      errorCode: c.errorCode,
      at: c.createdAt.toISOString(),
    };
  }
}
