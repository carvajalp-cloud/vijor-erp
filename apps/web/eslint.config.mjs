import base from "@vijor/config/eslint";

export default [{ ignores: [".next/**", ".open-next/**", ".wrangler/**", "worker.ts", "next-env.d.ts", "playwright-report/**", "test-results/**"] }, ...base];
