import base from "@vijor/config/eslint";

// public/sw.js runs in a ServiceWorkerGlobalScope, not in Node: the shared config only knows Node globals (trap #50).
const serviceWorkerGlobals = {
  self: "readonly",
  caches: "readonly",
  clients: "readonly",
  fetch: "readonly",
  Response: "readonly",
  Request: "readonly",
  URL: "readonly",
  setTimeout: "readonly",
  clearTimeout: "readonly",
  Promise: "readonly",
};

export default [
  { ignores: [".next/**", "next-env.d.ts", "playwright-report/**", "test-results/**"] },
  ...base,
  { files: ["public/sw.js"], languageOptions: { globals: serviceWorkerGlobals } },
];
