/**
 * Deterministic classification of a customer message (decision 30): regex groups over the
 * normalized text, no model. The service appends "+sin_contrato" to `rule` when the account
 * has no active contract (N12); staff override it from the ERP (rule "manual").
 */

export interface ClassificationResult {
  kind: "incidente" | "solicitud" | "mantenimiento";
  priority: "baja" | "media" | "alta" | "critica";
  rule: string;
}

/** NFD, strip U+0300–U+036F, lowercase, every char outside [a-z0-9\s] → space, collapse whitespace, trim. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const INTERNET_DOWN = /\b(sin|no hay|no tenemos|no tengo|se fue el|se cayo el) (internet|conexion|red|wifi)\b/;
export const INCIDENT_RULES: readonly (readonly [string, RegExp])[] = [
  ["internet_caido", INTERNET_DOWN],
  [
    "no_funciona",
    /\bno (funciona|funcionan|sirve|sirven|enciende|encienden|prende|prenden|abre|abren|carga|cargan|conecta|conectan|imprime|responde|responden|llega|llegan)\b/,
  ],
  ["caido", /\b(caid[oa]s?|se cayo|se cayeron|se cae|se caen)\b/],
  ["no_puedo", /\bno (puedo|podemos|puede|pueden)\b/],
  ["error", /\b(error|errores|falla|fallas|fallo|virus|hackearon|hackeo|bloquead[oa]s?|pantalla azul)\b/],
  ["lento", /\b(lent[oa]s?|se apago|se apagaron|se reinici\w*|se congela\w*)\b/],
];
export const MAINTENANCE_RULE = /\b(respaldo|respaldos|backup|actuali[zc]\w*|mantenimiento|revisar|revision|limpieza|preventiv[oa])\b/;
export const REQUEST_RULE =
  /\b(necesito|necesitamos|quiero|queremos|crear|instalar|nuevo usuario|usuario nuevo|correo nuevo|cotiza\w*|comprar|configurar|agregar|cambiar|acceso)\b/;
export const CRITICAL_RULE = /\b(nadie|todos|todas|toda la oficina|toda la empresa|ningun[oa]?|servidor|nada funciona|urgente)\b/;
export const LOW_RULE = /\b(cuando puedan|no es urgente|sin apuro|sin prisa|cuando tengan tiempo)\b/;

/**
 * Kind: first matching incident rule → incidente; else MAINTENANCE_RULE → mantenimiento; else
 * REQUEST_RULE → solicitud; else solicitud (rule "default"); no text with a media type →
 * solicitud/media (rule "media"). Priority: LOW_RULE → baja; incidente and (CRITICAL_RULE or
 * INTERNET_DOWN) → critica; incidente → alta; else media.
 */
export function classify(input: { text?: string | undefined; mediaType?: string | undefined }): ClassificationResult {
  const n = normalize(input.text ?? "");
  if (!n && input.mediaType) return { kind: "solicitud", priority: "media", rule: "solicitud:media|prioridad:media" };
  const incident = INCIDENT_RULES.find(([, re]) => re.test(n));
  let kind: ClassificationResult["kind"] = "solicitud";
  let ruleName = "default";
  if (incident) {
    kind = "incidente";
    ruleName = incident[0];
  } else if (MAINTENANCE_RULE.test(n)) {
    kind = "mantenimiento";
    ruleName = "mantenimiento";
  } else if (REQUEST_RULE.test(n)) {
    ruleName = "pedido";
  }
  let priority: ClassificationResult["priority"];
  if (LOW_RULE.test(n)) priority = "baja";
  else if (kind === "incidente") priority = CRITICAL_RULE.test(n) || INTERNET_DOWN.test(n) ? "critica" : "alta";
  else priority = "media";
  return { kind, priority, rule: `${kind}:${ruleName}|prioridad:${priority}` };
}

/** A1 (D28): strong signals of a security incident in a normalized customer message. Internal triage only: never changes kind or priority. */
export const SECURITY_HINT = new RegExp(
  "\\b(" +
    [
      "nos hackearon",
      "hackearon",
      "hackeo",
      "hackead[oa]s?",
      "ransomware",
      "piden (?:un )?rescate",
      "secuestr\\w* (?:los |nuestros |mis )?(?:archivos|datos|equipos|servidor)",
      "cifraron",
      "encriptaron",
      "archivos? (?:\\w+ )?(?:cifrad|encriptad)\\w*",
      "robaron (?:la |las |mi |mis |nuestra |nuestras )?(?:clave|claves|contrasena|contrasenas|informacion|datos|cuenta|cuentas)",
      "filtracion de (?:datos|informacion)",
      "se filtr\\w* (?:los |la |nuestros |nuestra )?(?:datos|informacion)",
      "acceso no autorizado",
      "entraron a (?:la |mi |nuestra )?cuentas?",
      "suplant\\w+",
      "cai(?:mos)? en (?:un |el )?(?:phishing|enlace|link|correo)",
    ].join("|") +
    ")\\b",
);
const SECURITY_HINT_MAX = 60;

/** The matched phrase of the normalized text (the same normalize() classify() uses), ≤ 60 chars; null when nothing matches. */
export function securityHint(text: string | undefined): string | null {
  const m = SECURITY_HINT.exec(normalize(text ?? ""));
  if (!m) return null;
  return m[1]!.slice(0, SECURITY_HINT_MAX).trim();
}

const MEDIA_SUBJECT: Readonly<Record<string, string>> = {
  image: "[imagen]",
  audio: "[audio]",
  voice: "[audio]",
  video: "[video]",
  document: "[documento]",
  location: "[ubicación]",
  sticker: "[sticker]",
};
const SUBJECT_MAX = 80;

/** First non-empty line, whitespace collapsed, ≤ 80 chars (79 + "…"); media-only → "[imagen]" | "[audio]" | "[video]" | "[documento]" | "[ubicación]" | "[sticker]" | "[adjunto]"; nothing → "(sin texto)". */
export function subjectFrom(input: { text?: string | undefined; mediaType?: string | undefined }): string {
  const line = (input.text ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .find((l) => l.length > 0);
  if (line) {
    const chars = Array.from(line); // code points: never split an emoji
    return chars.length > SUBJECT_MAX ? `${chars.slice(0, SUBJECT_MAX - 1).join("")}…` : line;
  }
  if (input.mediaType) return MEDIA_SUBJECT[input.mediaType] ?? "[adjunto]";
  return "(sin texto)";
}
