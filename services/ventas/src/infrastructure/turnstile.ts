import { Inject, Injectable } from "@nestjs/common";
import { type BaseEnv, ENV, LOGGER, type Logger } from "@vijor/service-kit";

export type VentasEnv = BaseEnv & { TURNSTILE_SECRET?: string | undefined; THROTTLE_LIMIT: number };

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Cloudflare Turnstile, verified server-side (brief §3). Without a secret, only dev/test may skip it (loadEnv enforces that). */
@Injectable()
export class TurnstileService {
  private warned = false;

  constructor(
    @Inject(ENV) private readonly env: VentasEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async verify(token: string | undefined, ip: string | undefined): Promise<boolean> {
    if (!this.env.TURNSTILE_SECRET) {
      if (!this.warned) {
        this.warned = true;
        this.log.warn("TURNSTILE_SECRET unset — captcha verification skipped (dev/test only)");
      }
      return true;
    }
    if (!token) return false;
    try {
      const body = new URLSearchParams({ secret: this.env.TURNSTILE_SECRET, response: token, ...(ip ? { remoteip: ip } : {}) });
      const res = await fetch(SITEVERIFY, { method: "POST", body, signal: AbortSignal.timeout(5000) });
      const json = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
      if (!json.success) this.log.info({ codes: json["error-codes"] }, "turnstile rejected");
      return json.success === true;
    } catch (err) {
      this.log.error({ err }, "turnstile verification failed");
      return false;
    }
  }
}
