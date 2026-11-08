import { fill, t, tOr } from "./t";

/**
 * One sentence per access-log row (CONTRACT §12.1 "bitácora sentences"), pure and unit-tested. The row is reportes'
 * `GET /portal/access-log` item. Example: "Ana Pérez (Vijor Networks) consultó el ticket TK-2026-0012 desde el sistema interno."
 */
export type AccessSource = "consulta" | "sesion_remota" | "m365" | "portal_login";
export type ActorKind = "staff" | "cliente" | "sistema";
export type AccessApp = "erp" | "portal" | "tecnico" | "api";
export type AccessAction = "consulta" | "descarga" | "cambio";

export interface AccessRow {
  source: AccessSource;
  actor: { kind: ActorKind; name: string | null; app: AccessApp };
  resource: string;
  resourceLabel: string | null;
  action: AccessAction;
  detail: Record<string, unknown>;
}

/** Resources whose phrase names the item ("el ticket {{label}}"); without a label they read "un ticket". */
const LABELLED = new Set(["ticket", "factura", "nota_credito", "reporte", "visita"]);

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

export function actorText(actor: AccessRow["actor"]): string {
  const name = text(actor.name);
  if (actor.kind === "sistema") return t("sentences.actor.sistema");
  if (actor.kind === "staff") return name ? t("sentences.actor.staff", { name }) : t("sentences.actor.staffUnknown");
  return name ? t("sentences.actor.cliente", { name }) : t("sentences.actor.clienteUnknown");
}

export function appSuffix(app: AccessApp): string {
  return tOr(`sentences.app.${app}`, "");
}

export function resourceText(resource: string, label: string | null): string {
  const l = text(label);
  if (LABELLED.has(resource)) {
    return l ? tOr(`sentences.resource.${resource}`, t("sentences.resource.other"), { label: l }) : tOr(`sentences.resource.${resource}Unknown`, t("sentences.resource.other"));
  }
  return tOr(`sentences.resource.${resource}`, t("sentences.resource.other"));
}

function remoteSentence(row: AccessRow): string {
  const kind = text(row.detail["action"]) ?? "sesion_remota";
  const verb = tOr(`sentences.remote.${kind}`, t("sentences.remote.sesion_remota"));
  const host = text(row.detail["hostname"]) ?? text(row.resourceLabel) ?? t("sentences.unknownDevice");
  return `${actorText(row.actor)} ${verb} ${host}.`;
}

function m365Sentence(row: AccessRow): string {
  const action = text(row.detail["action"]) === "baja" ? "baja" : "alta";
  const upn = text(row.detail["upn"]) ?? text(row.resourceLabel) ?? "";
  const base = fill(t(action === "baja" ? "sentences.m365.baja" : "sentences.m365.alta"), { actor: actorText(row.actor), upn });
  const failed = text(row.detail["status"]) === "fallido" ? t("sentences.m365.failed") : "";
  return `${base}${failed}.`;
}

export function sentence(row: AccessRow): string {
  switch (row.source) {
    case "sesion_remota":
      return remoteSentence(row);
    case "m365":
      return m365Sentence(row);
    case "portal_login":
      return `${t("sentences.login", { actor: actorText(row.actor) })}.`;
    case "consulta":
    default: {
      // the tokenized report link (actor sistema "Enlace de descarga", §19 M5)
      if (row.actor.kind === "sistema" && row.resource === "reporte" && row.action === "descarga") {
        return t("sentences.link", { label: text(row.resourceLabel) ?? "" }).replace("reporte de  con", "reporte con");
      }
      const verb = tOr(`sentences.verb.${row.action}`, t("sentences.verb.consulta"));
      return `${actorText(row.actor)} ${verb} ${resourceText(row.resource, row.resourceLabel)}${appSuffix(row.actor.app)}.`;
    }
  }
}
