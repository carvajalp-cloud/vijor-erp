import { expect, test } from "@playwright/test";

/** Brief §5 (Phase 1 done criteria): the public form end to end — site → ventas → lead stored. A1: the new main message. */
test.describe("public forms", () => {
  test("home renders the hero, the sourced security figure, the plans link and the WhatsApp button", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Seguridad y continuidad");
    await expect(page.getByTestId("security-stat")).toBeVisible();
    await expect(page.getByTestId("security-source")).toBeVisible();
    await expect(page.getByTestId("security-source")).toContainText("Mastercard");
    await expect(page.getByRole("link", { name: "Ver planes de soporte" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Escríbenos por WhatsApp" })).toBeVisible();
  });

  test("the plans page shows the catalogue prices plus ITBMS", async ({ page }) => {
    await page.goto("/soporte-ti");
    await expect(page.getByTestId("plan-negocio")).toContainText("$375");
    await expect(page.getByTestId("plan-negocio")).toContainText("Recomendado");
    await expect(page.getByTestId("plan-basico")).toContainText("Hasta 5 usuarios");
    await expect(page.getByTestId("prices-note")).toContainText("más ITBMS (7 %)");
  });

  test("the contact form creates a lead", async ({ page }) => {
    await page.goto("/contacto");
    const form = page.getByTestId("lead-form-contacto");
    await form.getByLabel("Nombre").fill("E2E Prueba Playwright");
    await form.getByLabel("Empresa").fill("Empresa de prueba");
    await form.getByLabel("WhatsApp o teléfono").fill("6112-4242");
    await form.getByLabel("Mensaje").fill("Mensaje de prueba automática.");
    await form.getByLabel(/Acepto que Vijor Networks/).check();
    // Turnstile test key auto-passes; give the widget a moment to hand over the token
    await page.waitForTimeout(1500);
    await form.getByRole("button", { name: "Enviar" }).click();
    await expect(page.getByTestId("lead-success")).toBeVisible();
  });

  test("the contact form refuses a submission without a contact channel", async ({ page }) => {
    await page.goto("/contacto");
    const form = page.getByTestId("lead-form-contacto");
    await form.getByLabel("Nombre").fill("E2E Sin contacto");
    await form.getByLabel(/Acepto que Vijor Networks/).check();
    await form.getByRole("button", { name: "Enviar" }).click();
    await expect(form.getByRole("alert").first()).toContainText("Indica un WhatsApp");
  });
});
