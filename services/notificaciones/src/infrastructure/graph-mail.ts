import { Inject, Injectable } from "@nestjs/common";
import { ENV, LOGGER, type Logger } from "@vijor/service-kit";

import type { NotificacionesEnv } from "./adapters.js";

const GRAPH_SCOPE = "https://graph.microsoft.com/.default";
const GRAPH_API = "https://graph.microsoft.com/v1.0";
const AUTHORITY = "https://login.microsoftonline.com";
/** A token is renewed this long before it expires. */
const TOKEN_MARGIN_MS = 60_000;
const TIMEOUT_MS = 15_000;

/** One message of the mailbox inbox, as the inbound loop needs it. */
export interface InboxMessage {
  id: string;
  internetMessageId: string | undefined;
  receivedAt: string;
  fromAddress: string;
  fromName: string | undefined;
  subject: string | undefined;
  text: string;
  headers: Record<string, string>;
}

interface GraphMessage {
  id: string;
  internetMessageId?: string;
  receivedDateTime: string;
  subject?: string | null;
  from?: { emailAddress?: { address?: string; name?: string } };
  body?: { content?: string };
  internetMessageHeaders?: { name: string; value: string }[];
}

/**
 * Microsoft Graph mail of ONE mailbox (`MAIL_GRAPH_MAILBOX`, e.g. info@vijornetworks.com) with app-only client
 * credentials: `Mail.Send` to send from it and `Mail.Read` to read its inbox. Exchange restricts the app to that
 * mailbox (application access policy). Logs never carry the secret, a token or a message body.
 */
@Injectable()
export class GraphMail {
  private token: { value: string; expiresAt: number } | undefined;

  constructor(
    @Inject(ENV) private readonly env: NotificacionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  get configured(): boolean {
    return !!(this.env.MAIL_GRAPH_TENANT_ID && this.env.MAIL_GRAPH_CLIENT_ID && this.env.MAIL_GRAPH_CLIENT_SECRET && this.env.MAIL_GRAPH_MAILBOX);
  }

  get mailbox(): string {
    return (this.env.MAIL_GRAPH_MAILBOX ?? "").toLowerCase();
  }

  /** Plain-text e-mail from the mailbox. Graph only takes custom `x-` headers; `Reply-To` goes in `replyTo`. */
  async send(m: {
    to: string;
    subject: string;
    text: string;
    replyTo?: string | undefined;
    headers?: Record<string, string> | undefined;
    attachments?: { filename: string; contentType: string; content: Buffer }[] | undefined;
  }): Promise<void> {
    const xHeaders = Object.entries(m.headers ?? {})
      .filter(([name]) => /^x-/i.test(name))
      .map(([name, value]) => ({ name, value }));
    const message = {
      subject: m.subject,
      body: { contentType: "Text", content: m.text },
      toRecipients: [{ emailAddress: { address: m.to } }],
      ...(m.replyTo ? { replyTo: [{ emailAddress: { address: m.replyTo } }] } : {}),
      ...(xHeaders.length > 0 ? { internetMessageHeaders: xHeaders } : {}),
      // O4: Graph takes file attachments below 3 MB inline (mesa keeps the service form under 2.8 MB)
      ...(m.attachments?.length
        ? { attachments: m.attachments.map((a) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: a.filename, contentType: a.contentType, contentBytes: a.content.toString("base64") })) }
        : {}),
    };
    const res = await this.call("POST", `/users/${encodeURIComponent(this.mailbox)}/sendMail`, { message, saveToSentItems: true });
    if (res.status !== 202) throw new Error(`graph sendMail ${res.status} ${await errorCode(res)}`);
  }

  /** Inbox messages received at or after `since` (ISO), oldest first, as plain text. */
  async inboxSince(since: string, top = 25): Promise<InboxMessage[]> {
    const query = new URLSearchParams({
      $filter: `receivedDateTime ge ${since}`,
      $orderby: "receivedDateTime asc",
      $top: String(top),
      $select: "id,internetMessageId,receivedDateTime,from,subject,body,internetMessageHeaders",
    });
    const res = await this.call("GET", `/users/${encodeURIComponent(this.mailbox)}/mailFolders/inbox/messages?${query.toString()}`, undefined, {
      Prefer: 'outlook.body-content-type="text"',
    });
    if (!res.ok) throw new Error(`graph inbox ${res.status} ${await errorCode(res)}`);
    const json = (await res.json()) as { value?: GraphMessage[] };
    return (json.value ?? []).map((g) => ({
      id: g.id,
      internetMessageId: g.internetMessageId,
      receivedAt: g.receivedDateTime,
      fromAddress: (g.from?.emailAddress?.address ?? "").toLowerCase(),
      fromName: g.from?.emailAddress?.name?.trim() || undefined,
      subject: g.subject?.trim() || undefined,
      text: g.body?.content ?? "",
      headers: Object.fromEntries((g.internetMessageHeaders ?? []).map((h) => [h.name.toLowerCase(), h.value])),
    }));
  }

  private async call(method: string, path: string, body?: unknown, extra?: Record<string, string>): Promise<Response> {
    const token = await this.accessToken();
    return fetch(`${GRAPH_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(extra ?? {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value;
    if (!this.configured) throw new Error("MAIL_GRAPH_* are not configured");
    const res = await fetch(`${AUTHORITY}/${encodeURIComponent(this.env.MAIL_GRAPH_TENANT_ID!)}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.env.MAIL_GRAPH_CLIENT_ID!,
        client_secret: this.env.MAIL_GRAPH_CLIENT_SECRET!,
        scope: GRAPH_SCOPE,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const code = await errorCode(res);
      this.log.warn({ status: res.status, code }, "graph mail token refused");
      throw new Error(`graph token ${res.status} ${code}`);
    }
    const json = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 - TOKEN_MARGIN_MS };
    return json.access_token;
  }
}

async function errorCode(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { error?: string | { code?: string } };
    return typeof json.error === "string" ? json.error : (json.error?.code ?? "error");
  } catch {
    return "error";
  }
}
