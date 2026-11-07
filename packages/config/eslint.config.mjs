// Shared flat config. Each package re-exports it: `export { default } from "@vijor/config/eslint";`
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import importPlugin from "eslint-plugin-import";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/.next/**", "**/coverage/**", "**/node_modules/**", "**/drizzle/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  // Plain JS (config files, tools) is linted without type information, as Node scripts.
  {
    files: ["**/*.js", "**/*.mjs", "**/*.cjs"],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: { process: "readonly", console: "readonly", fetch: "readonly", URL: "readonly", URLSearchParams: "readonly", setTimeout: "readonly", clearTimeout: "readonly", AbortSignal: "readonly" },
    },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: { parserOptions: { projectService: true } },
    plugins: { import: importPlugin },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "import/order": ["error", { "newlines-between": "always", alphabetize: { order: "asc" } }],
      // THE ARCHITECTURE RULE (ADR-0001/0003): a service or app never imports another service or app.
      // Only packages/* are shared. Infra is reached over the network, modules over NATS.
      "import/no-restricted-paths": [
        "error",
        {
          zones: [
            { target: "./services", from: "./services", except: ["./"], message: "services must not import each other — use events (ADR-0003)" },
            { target: "./services", from: "./apps", message: "services never import apps" },
            { target: "./apps", from: "./services", message: "apps talk to services over HTTP through @vijor/sdk, never by import" },
          ],
        },
      ],
    },
  },
  // Tests drive HTTP with Supertest, whose responses are `any` by design.
  {
    files: ["**/*.test.ts", "**/test/**/*.ts", "**/*.spec.ts", "**/e2e/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
    },
  },
  prettier,
);
