#!/usr/bin/env node
// pnpm --filter @vijor/sdk generate — fetches each running service's OpenAPI document and
// writes src/generated/<module>.d.ts (openapi-typescript) + openapi/<module>.json (committed).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import openapiTS, { astToString } from "openapi-typescript";

const here = dirname(fileURLToPath(import.meta.url));
const services = {
  catalogo: process.env.CATALOGO_URL ?? "http://localhost:3010",
  ventas: process.env.VENTAS_URL ?? "http://localhost:3011",
  mesa: process.env.MESA_URL ?? "http://localhost:3013",
  // Phase 4: billing (invoices, credit notes, payment methods, termination preview) for the ERP and Phase-5 portal
  facturacion: process.env.FACTURACION_URL ?? "http://localhost:3016",
  // Phase 5: monthly reports and the access log (ERP Reportes/Bitácora tabs; ADR-0013)
  reportes: process.env.REPORTES_URL ?? "http://localhost:3019",
  // Phase 6: accounting (entries, periods, reports, CSV exports) and marketing (campaigns, sequences, consent,
  // attribution) for the ERP Contabilidad and Mercadeo sections (ADR-0014)
  contabilidad: process.env.CONTABILIDAD_URL ?? "http://localhost:3017",
  mercadeo: process.env.MERCADEO_URL ?? "http://localhost:3018",
  // Phase 8: the Vijor NetOps integration (status, controls, deliveries, customer sync; ADR-0016). The webhook is
  // public and HMAC-signed; the ERP reads only the staff endpoints.
  integraciones: process.env.INTEGRACIONES_URL ?? "http://localhost:3014",
};
mkdirSync(join(here, "src", "generated"), { recursive: true });
mkdirSync(join(here, "openapi"), { recursive: true });

for (const [name, url] of Object.entries(services)) {
  const res = await fetch(`${url}/api/v1/openapi.json`);
  if (!res.ok) {
    console.error(`${name}: ${url} answered ${res.status} — is the service running?`);
    process.exitCode = 1;
    continue;
  }
  const doc = await res.json();
  writeFileSync(join(here, "openapi", `${name}.json`), JSON.stringify(doc, null, 2) + "\n");
  const ast = await openapiTS(doc, { exportType: true });
  writeFileSync(join(here, "src", "generated", `${name}.d.ts`), astToString(ast));
  console.log(`${name}: ${Object.keys(doc.paths ?? {}).length} paths → src/generated/${name}.d.ts`);
}
