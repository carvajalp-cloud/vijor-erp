import { ConflictException, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";

import { PORTAL_COMMAND_OPS, type PortalCommandOp } from "../domain/portal.js";
import type { ClientCommandOp } from "../domain/visit.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { fail } from "./support.js";

/** What a controller answers: the fresh body, or the stored status and body of a replay (`Idempotent-Replayed: true`). */
export type CommandOutcome<T> = { replayed: false; body: T } | { replayed: true; statusCode: number; body: unknown };

export interface ClaimInput {
  clientEventId: string;
  op: ClientCommandOp | PortalCommandOp;
  /** The visit, ticket, account (equipment_create, portal_ticket, portal_message) or equipment (equipment_update) the command acts on. */
  targetId: string;
  actorSub?: string | undefined;
  technicianId?: string | null | undefined;
  deviceAt?: Date | undefined;
  receivedAt: Date;
  /**
   * Phase 5 (§5.2): an extra check of a replay's stored body (e.g. a portal reply stored for another ticket of the
   * same account); false → 409 `conflicto_idempotencia`, never the stored answer.
   */
  verifyReplay?: ((storedBody: unknown) => Promise<boolean>) | undefined;
}

const CONFLICTO_IDEMPOTENCIA = "Ese identificador ya se usó para otra solicitud. Vuelve a intentarlo desde el portal.";

/** 409 `conflicto_idempotencia` (portal, D6): a clientRequestId replayed from another account, op or ticket. */
export function conflictoIdempotencia(): ConflictException {
  return new ConflictException({
    message: CONFLICTO_IDEMPOTENCIA,
    errors: [{ path: "clientRequestId", code: "conflicto_idempotencia", message: CONFLICTO_IDEMPOTENCIA }],
  });
}

const isPortalOp = (op: string): boolean => (PORTAL_COMMAND_OPS as readonly string[]).includes(op);

/**
 * The `client_commands` ledger (N3): claim first (PK `client_event_id`), run, store the status
 * and body; a replay returns the stored response; the same id with another op or target is 409
 * `idempotency_key_reused` (`conflicto_idempotencia` when either side is a portal op: the PK is
 * global, so the account check is what stops a cross-account replay, D6). The claim lives in the
 * caller's transaction, so a failing command rolls it back and the client may retry.
 */
@Injectable()
export class ClientCommandsService {
  async claim(tx: MesaTx, c: ClaimInput): Promise<{ claimed: true } | { claimed: false; statusCode: number; body: unknown }> {
    const rows = await tx
      .insert(schema.clientCommands)
      .values({
        clientEventId: c.clientEventId,
        op: c.op,
        targetId: c.targetId,
        technicianId: c.technicianId ?? null,
        actorSub: c.actorSub ?? null,
        deviceAt: c.deviceAt ?? null,
        receivedAt: c.receivedAt,
      })
      .onConflictDoNothing()
      .returning({ id: schema.clientCommands.clientEventId });
    if (rows.length > 0) return { claimed: true };
    const [stored] = await tx.select().from(schema.clientCommands).where(eq(schema.clientCommands.clientEventId, c.clientEventId));
    if (!stored || stored.op !== c.op || stored.targetId !== c.targetId) {
      if (isPortalOp(c.op) || (stored && isPortalOp(stored.op))) throw conflictoIdempotencia();
      throw fail.conflict("idempotency_key_reused");
    }
    if (stored.statusCode === 0) throw fail.conflict("dependency_pending", "La operación anterior aún se está procesando");
    if (c.verifyReplay && !(await c.verifyReplay(stored.response))) throw conflictoIdempotencia();
    return { claimed: false, statusCode: stored.statusCode, body: stored.response };
  }

  async complete(tx: MesaTx, clientEventId: string, statusCode: number, body: unknown, technicianId?: string | null): Promise<void> {
    await tx
      .update(schema.clientCommands)
      .set({ statusCode, response: body, updatedAt: new Date(), ...(technicianId ? { technicianId } : {}) })
      .where(eq(schema.clientCommands.clientEventId, clientEventId));
  }

  /** Runs `work` once per clientEventId (when given); `statusCode` is what the route answers on success. */
  async run<T>(
    tx: MesaTx,
    claim: ClaimInput | null,
    statusCode: number,
    work: () => Promise<{ body: T; technicianId?: string | null | undefined }>,
  ): Promise<CommandOutcome<T>> {
    if (!claim) return { replayed: false, body: (await work()).body };
    const c = await this.claim(tx, claim);
    if (!c.claimed) return { replayed: true, statusCode: c.statusCode, body: c.body };
    const r = await work();
    await this.complete(tx, claim.clientEventId, statusCode, r.body, r.technicianId);
    return { replayed: false, body: r.body };
  }
}
