import { randomUUID } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import { type BaseEnv, ENV, LOGGER, type Logger, optionalString } from "@vijor/service-kit";
import nodemailer, { type Transporter } from "nodemailer";
import { z } from "zod";

export const notificacionesEnvSchema = {
  WHATSAPP_MODE: z.enum(["real", "simulated"]).default("simulated"),
  WHATSAPP_TOKEN: optionalString(),
  WHATSAPP_PHONE_NUMBER_ID: optionalString(),
  WHATSAPP_VERIFY_TOKEN: z.string().min(1).default("change-me-verify"),
  WHATSAPP_APP_SECRET: optionalString(),
  WHATSAPP_API_VERSION: z.string().default("v21.0"),
  EMAIL_MODE: z.enum(["real", "simulated"]).default("simulated"),
  SMTP_URL: optionalString(),
  EMAIL_FROM: z.string().min(1).default("Vijor Networks <ventas@vijornetworks.com>"),
  PORTAL_URL: z.string().url().default("http://localhost:3102"),
  /** Staff WhatsApp for internal help-desk alerts (digits; dev 50769990000). Never the public business number. Unset → skipped with a warn. */
  NOTIF_INTERNAL_WHATSAPP: optionalString(),
  /** Staff mailbox for internal alerts and carrier claims without a carrier e-mail (dev soporte@vijor.test). Unset → skipped with a warn. */
  NOTIF_INTERNAL_EMAIL: optionalString(),
  /** Base URL of the ERP for links in internal messages (`<ERP_URL>/tickets/<id>`). */
  ERP_URL: z.string().url().default("http://localhost:3101"),
};
export type NotificacionesEnv = BaseEnv & {
  WHATSAPP_MODE: "real" | "simulated";
  WHATSAPP_TOKEN?: string | undefined;
  WHATSAPP_PHONE_NUMBER_ID?: string | undefined;
  WHATSAPP_VERIFY_TOKEN: string;
  WHATSAPP_APP_SECRET?: string | undefined;
  WHATSAPP_API_VERSION: string;
  EMAIL_MODE: "real" | "simulated";
  SMTP_URL?: string | undefined;
  EMAIL_FROM: string;
  PORTAL_URL: string;
  NOTIF_INTERNAL_WHATSAPP?: string | undefined;
  NOTIF_INTERNAL_EMAIL?: string | undefined;
  ERP_URL: string;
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
    if (!this.env.WHATSAPP_TOKEN || !this.env.WHATSAPP_PHONE_NUMBER_ID) throw new Error("WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID are required in real mode");
    const res = await fetch(`https://graph.facebook.com/${this.env.WHATSAPP_API_VERSION}/${this.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.env.WHATSAPP_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: true, body } }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!res.ok || !json.messages?.[0]?.id) {
      this.log.warn({ status: res.status, error: json.error?.message }, "whatsapp send failed");
      throw new Error(json.error?.message ?? `whatsapp ${res.status}`);
    }
    return { providerId: json.messages[0].id, simulated: false };
  }
}

/** Transactional email over SMTP (nodemailer). `simulated` logs only. */
@Injectable()
export class EmailAdapter {
  private transporter: Transporter | undefined;

  constructor(
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  get simulated(): boolean {
    return this.env.EMAIL_MODE === "simulated";
  }

  async send(to: string, subject: string, text: string): Promise<SendResult> {
    if (this.simulated) return { providerId: `sim-mail-${randomUUID()}`, simulated: true };
    if (!this.env.SMTP_URL) throw new Error("SMTP_URL is required in real mode");
    this.transporter ??= nodemailer.createTransport(this.env.SMTP_URL);
    const info = (await this.transporter.sendMail({ from: this.env.EMAIL_FROM, to, subject, text })) as { messageId: string };
    this.log.debug({ to, messageId: info.messageId }, "email sent");
    return { providerId: info.messageId, simulated: false };
  }
}
