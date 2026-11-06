import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/infrastructure/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env["DATABASE_URL"] ?? "postgresql://__NAME__:__NAME___dev_password@localhost:5432/vijor___NAME__" },
  strict: true,
});
