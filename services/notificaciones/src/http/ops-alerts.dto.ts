/**
 * Phase 7 (CONTRACT §5.2): DTO of `POST /api/v1/ops/alerts` — the Alertmanager webhook (version 4, 1–100 alerts,
 * extra top-level keys pass through). The schema lives in the domain so the fixture tests (T-OA11) parse with it.
 */
export { type AlertmanagerWebhook, alertmanagerWebhook } from "../domain/ops-alerts.js";

/** Error bodies (same shape as the kit's other refusals). */
export const ALERTAS_NO_CONFIGURADAS = "Las alertas de operación no están configuradas.";
export const NO_AUTORIZADO = "No autorizado.";
