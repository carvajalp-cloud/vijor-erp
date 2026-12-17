import { randomUUID } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import { type BaseEnv, ENV, LOGGER, type Logger, type StorageEnv, optionalString, pdfEnvSchema, storageEnvSchema } from "@vijor/service-kit";
import nodemailer, { type Transporter } from "nodemailer";
import { z } from "zod";

import { type TemplateButtonParams, sanitizeTemplateParam } from "../domain/whatsapp.js";

import { GraphMail } from "./graph-mail.js";

export const notificacionesEnvSchema = {
  /** O4: the service-form PDFs are read from bucket `reportes` to attach them. */
  ...storageEnvSchema,
  /** Plan B: the termination notice (PDF). */
  ...pdfEnvSchema,
  WHATSAPP_MODE: z.enum(["real", "simulated"]).default("simulated"),
  WHATSAPP_TOKEN: optionalString(),
  WHATSAPP_PHONE_NUMBER_ID: optionalString(),
  WHATSAPP_VERIFY_TOKEN: z.string().min(1).default("change-me-verify"),
  WHATSAPP_APP_SECRET: optionalString(),
  WHATSAPP_API_VERSION: z.string().default("v21.0"),
  EMAIL_MODE: z.enum(["real", "simulated"]).default("simulated"),
  SMTP_URL: optionalString(),
  /** `graph`: e-mail leaves through Microsoft Graph from MAIL_GRAPH_MAILBOX (app-only, Mail.Send) instead of SMTP. */
  EMAIL_TRANSPORT: z.enum(["smtp", "graph"]).default("smtp"),
  /** Microsoft 365 mailbox of the company (e.g. info@vijornetworks.com) and the Entra app that may use it. */
  MAIL_GRAPH_TENANT_ID: optionalString(),
  MAIL_GRAPH_CLIENT_ID: optionalString(),
  MAIL_GRAPH_CLIENT_SECRET: optionalString(),
  MAIL_GRAPH_MAILBOX: optionalString(),
  /** Read the mailbox inbox (Mail.Read) and publish notificaciones.correo.recibido. */
  MAIL_INBOX_ENABLED: z
    .string()
    .default("false")
    .transform((v) => v.trim().toLowerCase() === "true"),
  MAIL_INBOX_POLL_MS: z.coerce.number().int().min(15_000).default(60_000),
  /** Sender domains never turned into contacts (comma list): our own staff. */
  MAIL_INBOX_IGNORE_DOMAINS: z.string().default("vijornetworks.com"),
  EMAIL_FROM: z.string().min(1).default("Vijor Networks <ventas@vijornetworks.com>"),
  PORTAL_URL: z.string().url().default("http://localhost:3102"),
  /** Staff WhatsApp for internal help-desk alerts (digits; dev 50769990000). Never the public business number. Unset → skipped with a warn. */
  NOTIF_INTERNAL_WHATSAPP: optionalString(),
  /** Staff mailbox for internal alerts and carrier claims without a carrier e-mail (dev soporte@vijor.test). Unset → skipped with a warn. */
  NOTIF_INTERNAL_EMAIL: optionalString(),
  /** Base URL of the ERP for links in internal messages (`<ERP_URL>/tickets/<id>`). */
  ERP_URL: z.string().url().default("http://localhost:3101"),
  /** Phase 6 (O8): the external accountant's mailbox (period closed/reopened, entry pending). Unset → that copy is skipped with a warn. */
  NOTIF_ACCOUNTANT_EMAIL: optionalString(),
  /** Phase 6 (D19, M5): `Reply-To` of every mercadeo e-mail (the sales mailbox). Empty → NOTIF_INTERNAL_EMAIL; both empty → no header. */
  NOTIF_MARKETING_REPLY_TO: optionalString(),
  /** Phase 7 (CONTRACT §5.2): Bearer secret of the Alertmanager webhook `POST /ops/alerts` (≥ 32 chars). Unset or shorter → 503. */
  OPS_ALERT_WEBHOOK_SECRET: optionalString(),
  /** A2: the owner's WhatsApp (digits) and mailbox for the overdue customer-claim alert. Unset → only the team gets it (warn). */
  NOTIF_OWNER_WHATSAPP: optionalString(),
  NOTIF_OWNER_EMAIL: optionalString(),
  /** Phase O3.5: the WhatsApp AI agent. `off` (default) never calls the model; `on` answers inbound text. */
  AGENT_MODE: z.enum(["off", "on"]).default("off"),
  ANTHROPIC_API_KEY: optionalString(),
  AGENT_MODEL: z.string().default("claude-haiku-5-5"),
  /** Monthly spend cap of the agent in USD; at the cap every conversation goes to a person. */
  AGENT_MONTHLY_CAP_USD: z.coerce.number().min(0).default(10),
  /** Words the agent must never write (comma list: carrier names). Kept in the vault, never in the repo. */
  AGENT_BLOCKED_TERMS: z.string().default(""),
  /** Same secret as ventas: the agent signs the lead's self-diagnosis link itself. Unset → the plain page link. */
  DIAG_LINK_SECRET: optionalString(),
  DIAGNOSTIC_URL: z.string().url().default("https://vijornetworks.com/autodiagnostico"),
};
export type NotificacionesEnv = BaseEnv &
  Omit<StorageEnv, keyof BaseEnv> & {
  GOTENBERG_URL: string;
  WHATSAPP_MODE: "real" | "simulated";
  WHATSAPP_TOKEN?: string | undefined;
  WHATSAPP_PHONE_NUMBER_ID?: string | undefined;
  WHATSAPP_VERIFY_TOKEN: string;
  WHATSAPP_APP_SECRET?: string | undefined;
  WHATSAPP_API_VERSION: string;
  EMAIL_MODE: "real" | "simulated";
  SMTP_URL?: string | undefined;
  EMAIL_TRANSPORT: "smtp" | "graph";
  MAIL_GRAPH_TENANT_ID?: string | undefined;
  MAIL_GRAPH_CLIENT_ID?: string | undefined;
  MAIL_GRAPH_CLIENT_SECRET?: string | undefined;
  MAIL_GRAPH_MAILBOX?: string | undefined;
  MAIL_INBOX_ENABLED: boolean;
  MAIL_INBOX_POLL_MS: number;
  MAIL_INBOX_IGNORE_DOMAINS: string;
  EMAIL_FROM: string;
  PORTAL_URL: string;
  NOTIF_INTERNAL_WHATSAPP?: string | undefined;
  NOTIF_INTERNAL_EMAIL?: string | undefined;
  ERP_URL: string;
  NOTIF_ACCOUNTANT_EMAIL?: string | undefined;
  NOTIF_MARKETING_REPLY_TO?: string | undefined;
  OPS_ALERT_WEBHOOK_SECRET?: string | undefined;
  NOTIF_OWNER_WHATSAPP?: string | undefined;
  NOTIF_OWNER_EMAIL?: string | undefined;
  AGENT_MODE: "off" | "on";
  ANTHROPIC_API_KEY?: string | undefined;
  AGENT_MODEL: string;
  AGENT_MONTHLY_CAP_USD: number;
  AGENT_BLOCKED_TERMS: string;
  DIAG_LINK_SECRET?: string | undefined;
  DIAGNOSTIC_URL: string;
};

export interface SendResult {
  providerId: string;
  simulated: boolean;
}

/** WhatsApp Cloud API (Meta Graph). `simulated` records the message as sent without leaving the server (dev/test, or until credentials arrive). */
@Injectable()
export class WhatsappAdapter {
  constructor(
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  get simulated(): boolean {
    return this.env.WHATSAPP_MODE === "simulated";
  }

  async sendText(to: string, body: string): Promise<SendResult> {
    if (this.simulated) return { providerId: `sim-wa-${randomUUID()}`, simulated: true };
    return this.post({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: true, body } });
  }

  /**
   * Phase 6 (CONTRACT §6, D26): a Meta-approved template message (proactive WhatsApp outside the 24-hour window).
   * Body parameters in order, sanitized for Meta (one line, never empty, ≤ 1024 characters); `buttons` carries the
   * button components (the AUTHENTICATION "copy code" button of `firma_otp`: `sub_type url`, `index "0"`, the code).
   * The parameters are never logged.
   */
  async sendTemplate(to: string, name: string, language: string, params: string[], buttons: TemplateButtonParams[] = []): Promise<SendResult> {
    if (this.simulated) return { providerId: `sim-wa-${randomUUID()}`, simulated: true };
    const components: Record<string, unknown>[] = [];
    if (params.length) components.push({ type: "body", parameters: params.map((text) => ({ type: "text", text: sanitizeTemplateParam(text) })) });
    for (const b of buttons) {
      components.push({ type: "button", sub_type: b.subType, index: String(b.index), parameters: b.params.map((text) => ({ type: "text", text: sanitizeTemplateParam(text) })) });
    }
    return this.post({ messaging_product: "whatsapp", to, type: "template", template: { name, language: { code: language }, components } });
  }

  private async post(payload: Record<string, unknown>): Promise<SendResult> {
    if (!this.env.WHATSAPP_TOKEN || !this.env.WHATSAPP_PHONE_NUMBER_ID) throw new Error("WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID are required in real mode");
    const res = await fetch(`https://graph.facebook.com/${this.env.WHATSAPP_API_VERSION}/${this.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.env.WHATSAPP_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!res.ok || !json.messages?.[0]?.id) {
      this.log.warn({ status: res.status, error: json.error?.message, type: payload["type"] }, "whatsapp send failed");
      throw new Error(json.error?.message ?? `whatsapp ${res.status}`);
    }
    return { providerId: json.messages[0].id, simulated: false };
  }
}

/** O4: a file attached to an e-mail (the service form PDF). */
export interface MailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

/** Transactional email over SMTP (nodemailer) or Microsoft Graph (EMAIL_TRANSPORT=graph). `simulated` logs only. */
@Injectable()
export class EmailAdapter {
  private transporter: Transporter | undefined;

  constructor(
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(GraphMail) private readonly graph?: GraphMail,
  ) {}

  get simulated(): boolean {
    return this.env.EMAIL_MODE === "simulated";
  }

  /**
   * `headers` (Phase 6, CONTRACT §6): extra e-mail headers (List-Unsubscribe, List-Unsubscribe-Post, Reply-To) passed to
   * nodemailer; simulated ignores them (the message row keeps them in `variables.headers`).
   */
  async send(to: string, subject: string, text: string, headers?: Record<string, string>, attachments?: MailAttachment[]): Promise<SendResult> {
    if (this.simulated) return { providerId: `sim-mail-${randomUUID()}`, simulated: true };
    if (this.env.EMAIL_TRANSPORT === "graph") {
      if (!this.graph?.configured) throw new Error("MAIL_GRAPH_* are required with EMAIL_TRANSPORT=graph");
      // Graph takes no List-Unsubscribe header (only x- ones); Reply-To becomes the message replyTo
      const replyTo = Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === "reply-to")?.[1];
      await this.graph.send({ to, subject, text, replyTo, headers, attachments });
      const providerId = `graph-${randomUUID()}`;
      this.log.debug({ to, providerId }, "email sent (graph)");
      return { providerId, simulated: false };
    }
    if (!this.env.SMTP_URL) throw new Error("SMTP_URL is required in real mode");
    this.transporter ??= nodemailer.createTransport(this.env.SMTP_URL);
    const info = (await this.transporter.sendMail({
      from: this.env.EMAIL_FROM,
      to,
      subject,
      text,
      ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
      ...(attachments?.length ? { attachments: attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })) } : {}),
    })) as {
      messageId: string;
    };
    this.log.debug({ to, messageId: info.messageId }, "email sent");
    return { providerId: info.messageId, simulated: false };
  }
}
