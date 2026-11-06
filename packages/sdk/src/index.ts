import createClient, { type ClientOptions } from "openapi-fetch";

import type { paths as CatalogoPaths } from "./generated/catalogo";
import type { paths as MesaPaths } from "./generated/mesa";
import type { paths as VentasPaths } from "./generated/ventas";

export type { CatalogoPaths, MesaPaths, VentasPaths };

export interface SdkOptions extends ClientOptions {
  /** Bearer token (Keycloak access token) for the internal endpoints. */
  token?: string | undefined;
}

function withAuth(opts: SdkOptions = {}): ClientOptions {
  const { token, ...rest } = opts;
  return token ? { ...rest, headers: { ...(rest.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` } } : rest;
}

/** Typed clients, one per module. `baseUrl` is the service root (e.g. https://erp.vijornetworks.com/api/catalogo or http://localhost:3010). */
export const catalogoClient = (opts: SdkOptions = {}) => createClient<CatalogoPaths>(withAuth(opts));
export const ventasClient = (opts: SdkOptions = {}) => createClient<VentasPaths>(withAuth(opts));
export const mesaClient = (opts: SdkOptions = {}) => createClient<MesaPaths>(withAuth(opts));
