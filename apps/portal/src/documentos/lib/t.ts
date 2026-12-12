import messages from "../../../messages/documentos.es-PA.json";

/**
 * Texts of the public document pages (quote, contract signature, invoice, payment method, visit status), moved with
 * them from apps/web in phase 13. Same shape as the site's `t` object, so the moved components read `t.quote.…`.
 */
export const t = messages;
export type DocMessages = typeof messages;