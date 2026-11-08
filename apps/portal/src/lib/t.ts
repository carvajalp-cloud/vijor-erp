import messages from "../../messages/es-PA.json";

/**
 * Every text a customer reads lives in messages/es-PA.json (CONTRACT §12.1, Spanish of Panamá with "tú").
 * Code reads it through `t("section.key", { var })`; placeholders are `{{name}}`.
 */
export type Messages = typeof messages;

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

export type MessageKey = Leaves<Messages>;

/** Fills `{{name}}` placeholders; an unknown placeholder stays as written. */
export function fill(template: string, vars: Readonly<Record<string, string | number>> = {}): string {
  return template.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => {
    const value = vars[key];
    return value === undefined ? whole : String(value);
  });
}

/** The text at a dotted path ("" for a path that is not a string, e.g. a typo in a dynamic key). */
export function lookup(path: string): string {
  let node: unknown = messages;
  for (const part of path.split(".")) {
    if (!node || typeof node !== "object") return "";
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : "";
}

export function t(key: MessageKey, vars?: Readonly<Record<string, string | number>>): string {
  return fill(lookup(key), vars);
}

/** Like `t` for keys built at run time (status codes, error codes); `fallback` when the key does not exist. */
export function tOr(key: string, fallback: string, vars?: Readonly<Record<string, string | number>>): string {
  const text = lookup(key);
  return text ? fill(text, vars) : fallback;
}

/** Spanish text of an M365 error code (§12.1); the generic Microsoft line for an unknown code. */
export function m365ErrorText(code: string | null | undefined): string {
  return tOr(`m365.errors.${code ?? ""}`, t("m365.errors.m365_error"));
}
