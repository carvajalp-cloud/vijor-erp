import { d, Decimal, money } from "./money.js";

/**
 * Gateway fees and ITBMS withholdings (CONTRACT P21, §5.10, §17 M15): recorded for Phase 6, never charged to the
 * customer. Percentages are written as in the .env ("3.50" = 3.5 %); shares as fractions ("0.50" = 50 %).
 */
export interface FeeConfig {
  cardPercent: string;
  cardFixed: string;
  cardItbmsWithholding: string;
  yappyPercent: string;
  yappyMin: string;
  yappyCap: string;
  achFixed: string;
  itbmsRate: string;
}

export type FeeChannel = "tarjeta" | "ach" | "yappy" | "manual";

/** tarjeta = amount × % + fixed; yappy = clamp(amount × % × (1 + itbmsRate), min, cap); ach = fixed; manual = 0. */
export function estimatedFee(channel: FeeChannel, amount: string, cfg: FeeConfig): string {
  const a = d(amount);
  switch (channel) {
    case "tarjeta":
      return money(a.mul(cfg.cardPercent).div(100).add(cfg.cardFixed));
    case "yappy": {
      const raw = d(money(a.mul(cfg.yappyPercent).div(100).mul(d(1).add(cfg.itbmsRate))));
      return money(Decimal.min(Decimal.max(raw, cfg.yappyMin), cfg.yappyCap));
    }
    case "ach":
      return money(d(cfg.achFixed));
    default:
      return "0.00";
  }
}

/** The card acquirer withholds `share` of the invoice ITBMS; tarjeta only. */
export function itbmsWithheld(channel: FeeChannel, invoiceItbms: string, share: string): string {
  return channel === "tarjeta" ? money(d(invoiceItbms).mul(share)) : "0.00";
}

export const MAX_WITHHOLDING_SHARE = "0.50";

/** §17 M15: ITBMS a withholding agent may keep = money(invoiceItbms × 0.50) minus what was already withheld (≥ 0). */
export function maxWithholding(invoiceItbms: string, alreadyWithheld: string): string {
  return money(Decimal.max(0, d(money(d(invoiceItbms).mul(MAX_WITHHOLDING_SHARE))).sub(alreadyWithheld)));
}
