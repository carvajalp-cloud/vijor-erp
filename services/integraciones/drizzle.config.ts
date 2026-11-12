import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/infrastructure/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env["DATABASE_URL"] ?? "postgresql://integraciones:integraciones_dev_password@127.0.0.1:5433/vijor_integraciones" },
  strict: true,
});
