import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

/**
 * A4 (Phase 9): brand assets of the service-proposal PDF, embedded as data URLs (Gotenberg has no internet): the Vijor
 * logo (`assets/vijor-logo.png`, from the owner's logo pack) and the Poppins (titles) and Inter (text) fonts from the
 * @fontsource packages (SIL Open Font License). Read once, lazily; a missing file degrades to the system fonts.
 */
const require = createRequire(import.meta.url);

let cache: { logo: string | null; css: string } | null = null;

function dataUrl(path: string, mime: string): string | null {
  try {
    return `data:${mime};base64,${readFileSync(path).toString("base64")}`;
  } catch {
    return null;
  }
}

function font(pkg: string, file: string): string | null {
  try {
    return dataUrl(require.resolve(`${pkg}/files/${file}`), "font/woff2");
  } catch {
    return null;
  }
}

export function brandAssets(): { logo: string | null; css: string } {
  if (cache) return cache;
  const faces: [string, string, number, string | null][] = [
    ["Poppins", "@fontsource/poppins", 600, font("@fontsource/poppins", "poppins-latin-600-normal.woff2")],
    ["Poppins", "@fontsource/poppins", 700, font("@fontsource/poppins", "poppins-latin-700-normal.woff2")],
    ["Inter", "@fontsource/inter", 400, font("@fontsource/inter", "inter-latin-400-normal.woff2")],
    ["Inter", "@fontsource/inter", 600, font("@fontsource/inter", "inter-latin-600-normal.woff2")],
  ];
  const css = faces
    .filter(([, , , url]) => url !== null)
    .map(([family, , weight, url]) => `@font-face { font-family: "${family}"; font-weight: ${weight}; font-style: normal; src: url(${url}) format("woff2"); }`)
    .join("\n");
  const logo = dataUrl(new URL("../../../assets/vijor-logo.png", import.meta.url).pathname, "image/png");
  cache = { logo, css };
  return cache;
}
