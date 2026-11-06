import { expect, test } from "@playwright/test";

/** Brief §5: the free-visit booking end to end — real slots (mesa) → ventas → saga → confirmation on screen → cancel. */
test("a visitor books the free 2-hour visit and sees it confirmed by mesa", async ({ page }) => {
  await page.goto("/agenda");
  const form = page.getByTestId("booking-form");
  await expect(form).toBeVisible();

  // pick the last day and its last slot: least likely to collide with real bookings
  const days = page.getByRole("button", { pressed: false }).filter({ hasText: /de \w+$/ });
  const dayCount = await days.count();
  if (dayCount > 0) await days.nth(dayCount - 1).click();
  const slots = page.getByTestId("slots").getByRole("button");
  const slotCount = await slots.count();
  expect(slotCount).toBeGreaterThan(0);
  await slots.nth(slotCount - 1).click();
  await expect(page.getByTestId("selected-slot")).toContainText("Visita el");

  await form.getByLabel("Nombre").fill("E2E Agenda Playwright");
  await form.getByLabel("WhatsApp o teléfono").fill("6112-4242");
  await form.getByLabel("Dirección de la oficina").fill("Calle 50, San Francisco, oficina 3");
  await form.getByLabel(/Acepto que Vijor Networks/).check();
  await page.waitForTimeout(1500);
  await form.getByRole("button", { name: "Confirmar visita" }).click();

  await page.waitForURL(/\/agenda\/[0-9a-f-]{36}\?token=/);
  const status = page.getByTestId("visit-status");
  await expect(status).toHaveAttribute("data-status", "confirmada", { timeout: 20_000 });
  await expect(status).toContainText("Tu visita quedó agendada");

  page.once("dialog", (d) => void d.accept());
  await status.getByRole("button", { name: "Cancelar la visita" }).click();
  await expect(status).toHaveAttribute("data-status", "cancelada");
});
