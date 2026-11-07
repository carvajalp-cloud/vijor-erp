import { z } from "zod";

import {
  type ChargeInput,
  type ChargeOutcome,
  type GatewayName,
  type GatewayNotification,
  GatewayUnsupportedError,
  type PaymentGateway,
  type RefundInput,
  type RefundOutcome,
  type SessionStart,
  type StartPaymentInput,
  type StartSetupInput,
  WebhookPayloadError,
  WebhookSignatureError,
  type WebhookRequest,
} from "./types.js";
import { sha256Hex, signHeaderHmac, verifyHeaderHmac, verifyYappyQuery, yappyQueryHash } from "./webhook-signature.js";

/**
 * Simulated gateways (PAYMENTS_MODE=simulated, refused in prod; CONTRACT §6.1). Stateless: every answer follows
 * from the token's behaviour, the attempt number and the idempotency key, so a service restart changes nothing.
 *
 * - token `sim:<gateway>:<behaviour>:<id>`; behaviour aprobar | rechazar_1 | rechazar | colgar;
 * - gatewayRef `SIM-` + 16 hex: 15 hex of sha256(idempotency key) + one hex digit carrying the behaviour
 *   (`f` = none), so `getStatus` and `refund` answer from the reference alone.
 */

export type SimBehaviour = "aprobar" | "rechazar_1" | "rechazar" | "colgar";
export const SIM_BEHAVIOURS: readonly SimBehaviour[] = ["aprobar", "rechazar_1", "rechazar", "colgar"];

export const SIM_LABELS: Record<GatewayName, string> = {
  tarjeta: "Tarjeta de prueba •••• 4242",
  ach: "Cuenta ACH de prueba •••• 0001",
  yappy: "Yappy de prueba 6000-0000",
};

export const SIM_REJECTION_CODE = "SIM-RECHAZO";
export const SIM_REJECTION_MESSAGE = "Pago de prueba rechazado";
export const SIM_REFUND_REJECTION_MESSAGE = "Reembolso de prueba rechazado";
/** Attempt from which `rechazar` reports the method as invalid (the 4th and last automatic attempt, P15). */
export const SIM_INVALID_FROM_ATTEMPT = 4;

/** Dev-only signing secret of the simulated webhooks (never used in prod: simulated mode is refused there). */
export const SIM_WEBHOOK_SECRET = "vijor-simulated-webhook";
export const SIM_SIGNATURE_HEADER = "x-vijor-sim-signature";
export const SIM_YAPPY_DOMAIN = "simulado.vijornetworks.com";

const BEHAVIOUR_CODE: Record<SimBehaviour, string> = { aprobar: "a", rechazar_1: "b", rechazar: "c", colgar: "d" };
const NO_BEHAVIOUR_CODE = "f";

export function isSimBehaviour(x: string): x is SimBehaviour {
  return (SIM_BEHAVIOURS as readonly string[]).includes(x);
}

export function simToken(gateway: GatewayName, behaviour: SimBehaviour, id: string): string {
  return `sim:${gateway}:${behaviour}:${id}`;
}

export function parseSimToken(token: string): { gateway: GatewayName; behaviour: SimBehaviour; id: string } | null {
  const [prefix, gateway, behaviour, ...rest] = token.split(":");
  const id = rest.join(":");
  if (prefix !== "sim" || !gateway || !behaviour || !id) return null;
  if (gateway !== "tarjeta" && gateway !== "ach" && gateway !== "yappy") return null;
  if (!isSimBehaviour(behaviour)) return null;
  return { gateway, behaviour, id };
}

/** `SIM-` + 16 hex, deterministic per idempotency key; the last digit carries the behaviour. */
export function simGatewayRef(idempotencyKey: string, behaviour: SimBehaviour | null): string {
  return `SIM-${sha256Hex(idempotencyKey).slice(0, 15)}${behaviour ? BEHAVIOUR_CODE[behaviour] : NO_BEHAVIOUR_CODE}`;
}

export function behaviourOfRef(gatewayRef: string): SimBehaviour | null {
  if (!/^SIM-[0-9a-f]{16}$/.test(gatewayRef)) return null;
  const code = gatewayRef.slice(-1);
  return SIM_BEHAVIOURS.find((b) => BEHAVIOUR_CODE[b] === code) ?? null;
}

/** `charge:<invoiceId>:<attempt>` → attempt; any other key (page or manual payment) counts as attempt 1. */
export function attemptOfKey(idempotencyKey: string): number {
  const m = /^charge:.+:(\d+)$/.exec(idempotencyKey);
  return m?.[1] ? Number(m[1]) : 1;
}

/** The outcome of one automatic attempt for a behaviour (pure; shared by `charge` and `getStatus`). */
export function simOutcome(behaviour: SimBehaviour, attempt: number, gatewayRef: string): ChargeOutcome {
  switch (behaviour) {
    case "aprobar":
      return { status: "aprobado", gatewayRef };
    case "rechazar_1":
      return attempt <= 1 ? rejected(gatewayRef, false) : { status: "aprobado", gatewayRef };
    case "rechazar":
      return rejected(gatewayRef, attempt >= SIM_INVALID_FROM_ATTEMPT);
    case "colgar":
      return { status: "pendiente", gatewayRef };
  }
}

function rejected(gatewayRef: string, methodInvalid: boolean): ChargeOutcome {
  return { status: "rechazado", gatewayRef, code: SIM_REJECTION_CODE, message: SIM_REJECTION_MESSAGE, methodInvalid };
}

export type SimSession = { kind: "setup" | "payment"; gateway: GatewayName; id: string };

export function simSessionRef(kind: "setup" | "payment", gateway: GatewayName, id: string): string {
  return `${kind === "setup" ? "sim-set" : "sim-pay"}:${gateway}:${id}`;
}

export function parseSimSessionRef(ref: string): SimSession | null {
  const [prefix, gateway, ...rest] = ref.split(":");
  const id = rest.join(":");
  if ((prefix !== "sim-set" && prefix !== "sim-pay") || !id) return null;
  if (gateway !== "tarjeta" && gateway !== "ach" && gateway !== "yappy") return null;
  return { kind: prefix === "sim-set" ? "setup" : "payment", gateway, id };
}

const notificationSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("pago"),
      externalId: z.string().min(1).max(200),
      sessionRef: z.string().min(1).max(200).optional(),
      gatewayRef: z.string().min(1).max(200),
      status: z.enum(["aprobado", "rechazado"]),
      code: z.string().min(1).max(80).optional(),
      message: z.string().min(1).max(300).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("medio"),
      externalId: z.string().min(1).max(200),
      sessionRef: z.string().min(1).max(200),
      status: z.enum(["aprobado", "rechazado"]),
      tokenRef: z.string().min(1).max(200).optional(),
      label: z.string().min(1).max(80).optional(),
    })
    .strict(),
  z
    .object({ kind: z.literal("reembolso"), externalId: z.string().min(1).max(200), gatewayRef: z.string().min(1).max(200), status: z.enum(["aprobado", "rechazado"]) })
    .strict(),
]);

export class SimulatedGateway implements PaymentGateway {
  readonly simulated = true;
  readonly mode: "pull" | "page";

  constructor(readonly name: GatewayName) {
    this.mode = name === "yappy" ? "page" : "pull";
  }

  get label(): string {
    return SIM_LABELS[this.name];
  }

  startSetup(x: StartSetupInput): Promise<SessionStart> {
    if (this.mode === "page") return Promise.reject(new GatewayUnsupportedError(`${this.name}: no se registra como medio de pago automático`));
    return Promise.resolve({ sessionRef: simSessionRef("setup", this.name, x.setupId) });
  }

  charge(x: ChargeInput): Promise<ChargeOutcome> {
    if (this.mode === "page") return Promise.reject(new GatewayUnsupportedError(`${this.name}: pago iniciado por el cliente; no admite cobro automático`));
    const token = parseSimToken(x.tokenRef);
    if (!token || token.gateway !== this.name) {
      return Promise.resolve({ status: "rechazado", code: "token_invalido", message: SIM_REJECTION_MESSAGE, methodInvalid: true });
    }
    const gatewayRef = simGatewayRef(x.idempotencyKey, token.behaviour);
    // ACH settles later: the sweep asks getStatus 24 h after the run's `now` (§6.1).
    if (this.name === "ach") return Promise.resolve({ status: "pendiente", gatewayRef });
    return Promise.resolve(simOutcome(token.behaviour, x.attempt, gatewayRef));
  }

  startPayment(x: StartPaymentInput): Promise<SessionStart> {
    return Promise.resolve({ sessionRef: simSessionRef("payment", this.name, x.paymentId) });
  }

  refund(x: RefundInput): Promise<RefundOutcome> {
    const gatewayRef = simGatewayRef(`refund:${x.idempotencyKey}`, null);
    if (behaviourOfRef(x.gatewayRef) === "rechazar") return Promise.resolve({ status: "rechazado", gatewayRef, message: SIM_REFUND_REJECTION_MESSAGE });
    return Promise.resolve({ status: "aprobado", gatewayRef });
  }

  getStatus(x: { gatewayRef: string; idempotencyKey: string }): Promise<ChargeOutcome> {
    const behaviour = behaviourOfRef(x.gatewayRef);
    // A page session nobody completed, or behaviour `colgar`: still no answer.
    if (!behaviour) return Promise.resolve({ status: "pendiente", gatewayRef: x.gatewayRef });
    return Promise.resolve(simOutcome(behaviour, attemptOfKey(x.idempotencyKey), x.gatewayRef));
  }

  /**
   * What the simulated provider reports when a session is completed (the dev endpoint
   * `POST /dev/pagos/sessions/:id/complete` and the site's test buttons). Setup → `medio` with a token carrying the
   * behaviour; payment → `pago` whose gatewayRef carries the behaviour (so a later refund honours `rechazar`).
   */
  completeSession(x: { sessionRef: string; outcome: "aprobado" | "rechazado"; behaviour?: SimBehaviour | undefined }): GatewayNotification {
    const session = parseSimSessionRef(x.sessionRef);
    if (!session || session.gateway !== this.name) throw new WebhookPayloadError("sesión simulada desconocida");
    if (session.kind === "setup") {
      if (x.outcome === "rechazado") return { kind: "medio", externalId: `${x.sessionRef}:rechazado`, sessionRef: x.sessionRef, status: "rechazado" };
      return {
        kind: "medio",
        externalId: `${x.sessionRef}:aprobado`,
        sessionRef: x.sessionRef,
        status: "aprobado",
        tokenRef: simToken(this.name, x.behaviour ?? "aprobar", session.id),
        label: this.label,
      };
    }
    const gatewayRef = simGatewayRef(`pay:${session.id}`, x.behaviour ?? null);
    if (x.outcome === "rechazado") {
      return { kind: "pago", externalId: `${x.sessionRef}:rechazado`, sessionRef: x.sessionRef, gatewayRef, status: "rechazado", code: SIM_REJECTION_CODE, message: SIM_REJECTION_MESSAGE };
    }
    return { kind: "pago", externalId: `${x.sessionRef}:aprobado`, sessionRef: x.sessionRef, gatewayRef, status: "aprobado" };
  }

  /**
   * POST: body = the notification JSON, header `x-vijor-sim-signature: sha256=<HMAC>`.
   * GET (yappy only, the Botón de Pago shape of §17 M14): `orderId` (= sessionRef), `status` E|R|C|X, `domain`, `hash`.
   */
  parseWebhook(req: WebhookRequest): GatewayNotification {
    if (req.method === "GET") {
      if (this.name !== "yappy") throw new WebhookSignatureError("este medio no notifica por GET");
      const q = verifyYappyQuery(SIM_WEBHOOK_SECRET, req.query);
      const status = q.status === "E" ? "aprobado" : "rechazado";
      return { kind: "pago", externalId: `${q.orderId}:${q.status}`, sessionRef: q.orderId, gatewayRef: simGatewayRef(`yappy:${q.orderId}`, null), status };
    }
    verifyHeaderHmac({ secret: SIM_WEBHOOK_SECRET, rawBody: req.rawBody, headers: req.headers, header: SIM_SIGNATURE_HEADER });
    let json: unknown;
    try {
      json = JSON.parse(req.rawBody.toString("utf8"));
    } catch {
      throw new WebhookPayloadError();
    }
    const parsed = notificationSchema.safeParse(json);
    if (!parsed.success) throw new WebhookPayloadError();
    return parsed.data;
  }
}

/** A signed simulated webhook request for a notification (tests, dev tools). */
export function simulatedWebhook(n: GatewayNotification): { method: "POST"; headers: Record<string, string>; query: Record<string, string>; rawBody: Buffer } {
  const rawBody = Buffer.from(JSON.stringify(n), "utf8");
  return { method: "POST", headers: { "content-type": "application/json", [SIM_SIGNATURE_HEADER]: signHeaderHmac(SIM_WEBHOOK_SECRET, rawBody) }, query: {}, rawBody };
}

/** A signed simulated Yappy GET notification. */
export function simulatedYappyQuery(orderId: string, status: "E" | "R" | "C" | "X"): Record<string, string> {
  const domain = SIM_YAPPY_DOMAIN;
  return { orderId, status, domain, hash: yappyQueryHash(SIM_WEBHOOK_SECRET, { orderId, status, domain }) };
}
