import { d, Decimal } from "./money.js";
import { roleOrder } from "./roles.js";
import type { DraftLine, EntryDraft, Role } from "./roles.js";

/**
 * Role → account resolution and the balance guard (CONTRACT §8.1.3, D3–D5). A role with no account or an
 * inactive one is missing: the document stays `pendiente rol_sin_cuenta`, never a guess.
 */
export interface MappedAccount {
  accountId: string;
  code: string;
  active: boolean;
}

export interface ResolvedLine extends DraftLine {
  accountId: string;
  accountCode: string;
}

export type ResolveResult = { ok: true; lines: ResolvedLine[] } | { ok: false; missing: Role[] };

export function resolveRoles(draft: EntryDraft, mapping: ReadonlyMap<Role, MappedAccount | null>): ResolveResult {
  const missing = new Set<Role>();
  const lines: ResolvedLine[] = [];
  for (const line of draft.lines) {
    const account = mapping.get(line.role);
    if (!account || !account.active) {
      missing.add(line.role);
      continue;
    }
    lines.push({ ...line, accountId: account.accountId, accountCode: account.code });
  }
  if (missing.size > 0) return { ok: false, missing: [...missing].sort((a, b) => roleOrder(a) - roleOrder(b)) };
  return { ok: true, lines };
}

export type UnbalancedReason = "sin_lineas" | "formato" | "negativo" | "decimales" | "ambos_lados" | "sin_importe" | "descuadre";

export class UnbalancedError extends Error {
  constructor(
    readonly reason: UnbalancedReason,
    detail: string,
  ) {
    super(`asiento descuadrado (${reason}): ${detail}`);
    this.name = "UnbalancedError";
  }
}

/**
 * D5: Σ debit = Σ credit; every line exactly one side > 0; no negatives; at most 2 decimals.
 * Throws `UnbalancedError` (a defect: the application stores the document `pendiente descuadre`).
 */
export function assertBalanced(lines: readonly { debit: string; credit: string }[]): void {
  if (lines.length === 0) throw new UnbalancedError("sin_lineas", "el asiento no tiene líneas");
  let debit = d(0);
  let credit = d(0);
  lines.forEach((l, i) => {
    const n = i + 1;
    for (const v of [l.debit, l.credit]) {
      if (!/^-?\d+(\.\d+)?$/.test(v)) throw new UnbalancedError("formato", `línea ${n}: "${v}" no es un importe`);
      if (d(v).lt(0)) throw new UnbalancedError("negativo", `línea ${n}: ${v} es negativo`);
      if (d(v).decimalPlaces() > 2) throw new UnbalancedError("decimales", `línea ${n}: ${v} tiene más de 2 decimales`);
    }
    const dr = new Decimal(l.debit);
    const cr = new Decimal(l.credit);
    if (dr.gt(0) && cr.gt(0)) throw new UnbalancedError("ambos_lados", `línea ${n} tiene débito y crédito`);
    if (dr.isZero() && cr.isZero()) throw new UnbalancedError("sin_importe", `línea ${n} es 0.00 en ambos lados`);
    debit = debit.add(dr);
    credit = credit.add(cr);
  });
  if (!debit.eq(credit)) throw new UnbalancedError("descuadre", `débitos ${debit.toFixed(2)} ≠ créditos ${credit.toFixed(2)}`);
}
