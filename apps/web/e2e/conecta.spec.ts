import { expect, test } from "@playwright/test";

/**
 * A1 correction 2: Conecta is the management of the customer's own link, never internet sold by Vijor
 * (no speeds, no ISP role, no technology menu, no failover); correction 1: prices from the catalogue, "más ITBMS".
 */
const CATALOGO = process.env["CATALOGO_URL"] ?? "http://localhost:3010";

test("/internet presents Conecta as a managed link, with its catalogue price and no hand-written promise", async ({ page, request }) => {
  await page.goto("/internet");
  const body = page.locator("body");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Conecta");
  const text = await body.innerText();
  for (const banned of ["Vendemos el enlace", "4G", "Mbps", "satelital"]) expect(text, `"${banned}" must not appear on /internet`).not.toContain(banned);

  const flags = (await (await request.get(`${CATALOGO}/api/v1/flags`)).json()) as { key: string; implemented: boolean }[];
  if (flags.some((f) => f.key === "precios_planes" && f.implemented)) {
    const card = page.getByTestId("plan-conecta");
    await expect(card).toContainText("$79");
    await expect(card).toContainText("más ITBMS");
    await expect(card).not.toContainText("desde");
  } else {
    await expect(page.getByTestId("plan-conecta")).toHaveCount(0);
  }
});

test("/soporte-ti prints the extra-user price from the catalogue and hides the extra-visit price while its flag is OFF", async ({ page, request }) => {
  const flags = (await (await request.get(`${CATALOGO}/api/v1/flags`)).json()) as { key: string; implemented: boolean }[];
  const on = (k: string) => flags.some((f) => f.key === k && f.implemented);
  await page.goto("/soporte-ti");
  if (!on("precios_planes")) {
    await expect(page.getByTestId("extra-user-price")).toHaveCount(0);
    return;
  }
  await expect(page.getByText("Usuario adicional: $20/mes")).toBeVisible();
  if (on("visita_adicional_cotizada")) await expect(page.getByTestId("extra-visit-price")).toContainText("Visita adicional en sitio: $40");
  else await expect(page.getByTestId("extra-visit-price")).toHaveCount(0);
});
