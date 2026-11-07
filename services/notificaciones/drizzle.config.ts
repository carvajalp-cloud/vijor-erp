import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/infrastructure/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env["DATABASE_URL"] ?? "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones" },
  strict: true,
});
