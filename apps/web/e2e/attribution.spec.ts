import { type Page, expect, test } from "@playwright/test";

/**
 * Phase 6 (CONTRACT D28, §17.3): first-party first/last-touch capture. The visit's origin is stored in the
 * browser and travels with the form to ventas; nothing visible changes (copy is proven by the gate's static checks).
 */

async function submitContact(page: Page, name: string) {
  const form = page.getByTestId("lead-form-contacto");
  await form.getByLabel("Nombre").fill(name);
  await form.getByLabel("Empresa").fill("TEST E2E Empresa atribución");
  await form.getByLabel("WhatsApp o teléfono").fill("6112-4242");
  await form.getByLabel("Mensaje").fill("Mensaje de prueba automática (atribución).");
  await form.getByLabel(/Acepto que Vijor Networks/).check();
  // Turnstile test key auto-passes; give the widget a moment to hand over the token
  await page.waitForTimeout(1500);
  const request = page.waitForRequest((r) => r.url().endsWith("/api/leads") && r.method() === "POST");
  await form.getByRole("button", { name: "Enviar" }).click();
  const body = (await request).postDataJSON() as { attribution?: Record<string, unknown> & { firstTouch?: Record<string, unknown> } };
  await expect(page.getByTestId("lead-success")).toBeVisible();
  return body;
}

test.describe("attribution (first-party)", () => {
  test("a first visit with utm travels as firstTouch with the contact form", async ({ page }) => {
    await page.goto("/?utm_source=google&utm_medium=cpc&utm_campaign=e2e6");
    // the capture runs after hydration
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("vijor_atr_v1"))).not.toBeNull();
    const stored = await page.evaluate(() => window.localStorage.getItem("vijor_atr_v1"));
    expect(storedV1(stored)).toBe(true);
    // first-party storage only: no cookie carries the attribution
    expect((await page.context().cookies()).some((c) => c.value.includes("google"))).toBe(false);

    await page.goto("/contacto");
    const body = await submitContact(page, "TEST E2E Atribución primer contacto");
    expect(body.attribution?.firstTouch?.["source"]).toBe("google");
    expect(body.attribution?.firstTouch?.["medium"]).toBe("cpc");
    expect(body.attribution?.firstTouch?.["campaign"]).toBe("e2e6");
    expect(body.attribution?.firstTouch?.["landingPath"]).toBe("/");
    // the direct visit to /contacto did not replace the last non-direct touch
    expect(body.attribution?.["source"]).toBe("google");
    expect(typeof body.attribution?.["at"]).toBe("string");
  });

  test("with localStorage throwing (private mode) the form still submits with the current URL's fields", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
    });
    await page.goto("/contacto?utm_source=whatsapp&utm_medium=mensaje");
    const body = await submitContact(page, "TEST E2E Atribución sin almacenamiento");
    expect(body.attribution?.["source"]).toBe("whatsapp");
    expect(body.attribution?.["medium"]).toBe("mensaje");
    expect(body.attribution?.["landingPath"]).toBe("/contacto");
    expect(body.attribution?.firstTouch).toBeUndefined();
  });
});

/** The stored value is the v1 shape `{ v: 1, first, last }` with the landing page of the first visit. */
function storedV1(stored: string | null): boolean {
  if (!stored) return false;
  const s = JSON.parse(stored) as { v: number; first: { landingPath: string } };
  return s.v === 1 && s.first.landingPath === "/";
}
