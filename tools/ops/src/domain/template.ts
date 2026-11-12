// Text templates for the observability files (CONTRACT §13.1.4): `${NAME}` placeholders, Prometheus rules with the
// runbook base URL and the A7 absent-consumer matcher, and the file_sd targets of the deployed services.

/** The ten NestJS services, in the consumer-first order of infra/deploy/order.txt. */
export const VIJOR_SERVICES = [
  "catalogo",
  "clientes",
  "notificaciones",
  "mesa",
  "ventas",
  "facturacion",
  "reportes",
  "integraciones",
  "contabilidad",
  "mercadeo",
] as const;

/** Replaces `${NAME}` ([A-Z0-9_]+); `$${NAME}` stays as the literal `${NAME}`; unset or empty names are listed once. */
export function renderTemplate(text: string, vars: Readonly<Record<string, string | undefined>>): { text: string; missing: string[] } {
  const missing: string[] = [];
  const out = text.replace(/\$\$\{([A-Z0-9_]+)\}|\$\{([A-Z0-9_]+)\}/g, (whole: string, escaped: string | undefined, name: string | undefined) => {
    if (escaped !== undefined) return `\${${escaped}}`;
    const key = name ?? "";
    const value = Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : undefined;
    if (value === undefined || value === "") {
      if (!missing.includes(key)) missing.push(key);
      return whole;
    }
    return value;
  });
  return { text: out, missing };
}

/** PromQL label matcher excluding the durables of absent consumers (`<consumer>-on-<producer>`), or "" when none. */
export function absentConsumerMatcher(absent: readonly string[]): string {
  const names = [...new Set(absent.map((a) => a.trim()).filter(Boolean))].sort();
  return names.length === 0 ? "" : `consumer_name!~"(${names.join("|")})-on-.+"`;
}

/**
 * Renders the committed rules file: every `RUNBOOK_BASE_URL` literal → `runbookBase` (no trailing slash);
 * `metric{ABSENT_CONSUMER_MATCHER}` → `metric{consumer_name!~"(a|b)-on-.+"}` or plain `metric` when nothing is absent.
 */
export function renderObsRules(rulesText: string, opts: { runbookBase: string; absent: readonly string[] }): string {
  const base = opts.runbookBase.replace(/\/+$/, "");
  const matcher = absentConsumerMatcher(opts.absent);
  return rulesText
    .split("RUNBOOK_BASE_URL")
    .join(base)
    .replace(/\{\s*ABSENT_CONSUMER_MATCHER\s*\}/g, matcher === "" ? "" : `{${matcher}}`)
    .replace(/,\s*ABSENT_CONSUMER_MATCHER\s*(?=\})/g, matcher === "" ? "" : `, ${matcher}`)
    .replace(/ABSENT_CONSUMER_MATCHER\s*,\s*/g, matcher === "" ? "" : `${matcher}, `)
    .replace(/ABSENT_CONSUMER_MATCHER/g, matcher);
}

/** Prometheus file_sd JSON for job `vijor-services` (every service listens on 3000 inside the stack). */
export function vijorServiceTargets(all: readonly string[], absent: readonly string[]): object[] {
  const skip = new Set(absent.map((a) => a.trim()));
  return all.filter((s) => !skip.has(s)).map((s) => ({ targets: [`${s}:3000`], labels: { service: s } }));
}
