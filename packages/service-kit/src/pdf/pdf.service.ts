import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import type { BaseEnv } from "../env.js";
import type { Logger } from "../logger.js";
import { ENV, LOGGER } from "../tokens.js";

export const pdfEnvSchema = { GOTENBERG_URL: z.string().url().default("http://localhost:3005") };
export type PdfEnv = BaseEnv & { GOTENBERG_URL: string };

/** HTML → PDF through Gotenberg (brief §3). Templates are plain HTML strings built by each service. */
@Injectable()
export class PdfService {
  constructor(
    @Inject(ENV) private readonly env: PdfEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async fromHtml(html: string, opts: { marginMm?: number; landscape?: boolean } = {}): Promise<Buffer> {
    const form = new FormData();
    form.append("files", new Blob([html], { type: "text/html" }), "index.html");
    const margin = String((opts.marginMm ?? 15) / 25.4);
    for (const side of ["marginTop", "marginBottom", "marginLeft", "marginRight"]) form.append(side, margin);
    form.append("paperWidth", "8.5");
    form.append("paperHeight", "11");
    if (opts.landscape) form.append("landscape", "true");
    form.append("printBackground", "true");
    const res = await fetch(`${this.env.GOTENBERG_URL}/forms/chromium/convert/html`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      this.log.error({ status: res.status, text: text.slice(0, 300) }, "gotenberg conversion failed");
      throw new Error(`gotenberg ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  /** Concatenates PDFs in the given order (Gotenberg merges by file name, alphanumerically). */
  async merge(pdfs: Buffer[]): Promise<Buffer> {
    const form = new FormData();
    pdfs.forEach((b, i) => form.append("files", new Blob([b], { type: "application/pdf" }), `${String(i + 1).padStart(3, "0")}.pdf`));
    const res = await fetch(`${this.env.GOTENBERG_URL}/forms/pdfengines/merge`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      this.log.error({ status: res.status, text: text.slice(0, 300) }, "gotenberg merge failed");
      throw new Error(`gotenberg merge ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.env.GOTENBERG_URL}/health`, { signal: AbortSignal.timeout(3000) });
      return res.ok;
    } catch {
      return false;
    }
  }
}
