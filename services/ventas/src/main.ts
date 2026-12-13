import "reflect-metadata";
import { bootstrapService, loadEnv, startTelemetry } from "@vijor/service-kit";

const env = loadEnv();
startTelemetry(env);
const { AppModule, VENTAS_TRUST_PROXY } = await import("./app.module.js");
await bootstrapService({
  module: AppModule,
  env,
  openapi: { title: "Vijor — ventas", description: "Leads, pipeline, quoter, contracts and the free pre-sale visit. Phase 1: leads + visit booking." },
  // A1 (D35): the client IP behind the internal hops (Caddy, apps/web, the docker network)
  trustProxy: VENTAS_TRUST_PROXY,
  // O3: the self-diagnosis carries the bill photo (≤ 1.5 MB, base64)
  jsonLimit: "2mb",
});
