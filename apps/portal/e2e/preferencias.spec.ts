import { type APIRequestContext, expect, test } from "@playwright/test";

/**
 * Public e-mail preferences page and one-click handler (CONTRACT D25, F7, §5.5, §13.2, §17.3; 3 tests). No sign-in:
 * the contact point comes from mercadeo's dev fixture (`POST /dev/fixtures/contact-point`, dev gate). One fixed
 * `test-e2e-` address per test: every fixture call resets that contact point to `sin_respuesta` (dev only, no event),
 * so reruns reuse the same rows instead of piling up new ones.
 */
const MERCADEO = process.env["MERCADEO_URL"] ?? "http://localhost:3018";

interface Fixture {
  token: string;
  masked: string;
}

async function contactPoint(api: APIRequestContext, label: string): Promise<Fixture> {
  const address = `test-e2e-pref-${label}@vijor.test`;
  const res = await api.post(`${MERCADEO}/api/v1/dev/fixtures/contact-point`, { data: { channel: "email", address } });
  expect(res.ok(), `fixture answered ${res.status()}: ${(await res.text()).slice(0, 300)}`).toBe(true);
  const { token } = (await res.json()) as { token: string };
  expect(token).toMatch(/^[0-9a-f]{48}$/);
  const pref = await api.get(`${MERCADEO}/api/v1/public/preferences/${token}`);
  expect(pref.status()).toBe(200);
  const { masked, status } = (await pref.json()) as { masked: string; status: string };
  expect(status).toBe("sin_respuesta");
  return { token, masked };
}

test("the page shows the masked address, Confirmar opts out, no session cookie is set", async ({ page, playwright, context }) => {
  const api = await playwright.request.newContext();
  const fx = await contactPoint(api, "page");

  const first = await page.goto(`/preferencias/${fx.token}`);
  expect(first?.status()).toBe(200);
  expect(await first?.headerValue("set-cookie")).toBeNull();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tus preferencias de mensajes");
  await expect(page.getByTestId("preferences-intro")).toContainText(fx.masked);
  await page.getByTestId("preferences-confirm").click();

  await expect(page).toHaveURL(new RegExp(`/preferencias/${fx.token}\\?listo=1$`));
  await expect(page.getByTestId("preferences-done")).toHaveText(
    `Listo. Ya no te enviaremos mensajes promocionales ni de seguimiento a ${fx.masked}. Si eres cliente, seguirás recibiendo los avisos de tus servicios, como facturas y tickets.`,
  );
  const after = await api.get(`${MERCADEO}/api/v1/public/preferences/${fx.token}`);
  expect(((await after.json()) as { status: string }).status).toBe("baja");

  await page.goto(`/preferencias/${fx.token}`);
  await expect(page.getByTestId("preferences-already")).toContainText(fx.masked);
  expect(await context.cookies()).toEqual([]);
  await api.dispose();
});

test("an invalid token shows the invalid text and never redirects to /login", async ({ page, context }) => {
  for (const token of ["zzzz", "0".repeat(48)]) {
    const res = await page.goto(`/preferencias/${token}`);
    expect(res?.status()).toBe(200);
    await expect(page).toHaveURL(new RegExp(`/preferencias/${token}$`));
    await expect(page.getByTestId("preferences-invalid")).toHaveText(
      "Este enlace no es válido o ya venció. Si quieres dejar de recibir mensajes por WhatsApp, respóndenos BAJA.",
    );
    await expect(page.getByTestId("preferences-confirm")).toHaveCount(0);
  }
  const post = await page.request.post("/api/preferencias/zzzz", { form: { "List-Unsubscribe": "One-Click" }, maxRedirects: 0 });
  expect(post.status()).toBe(404);
  expect(post.headers()["location"]).toBeUndefined();
  expect(await context.cookies()).toEqual([]);
});

test("RFC 8058 one-click bursts with a valid token always get 200 (40 IPs, then 40 times one IP)", async ({ playwright, baseURL }) => {
  test.setTimeout(120_000);
  const api = await playwright.request.newContext();
  const fx = await contactPoint(api, "oneclick");
  const anon = await playwright.request.newContext({ baseURL: baseURL ?? "http://localhost:3102" });
  const send = (ip: string) =>
    anon.post(`/api/preferencias/${fx.token}`, { form: { "List-Unsubscribe": "One-Click" }, headers: { "x-forwarded-for": ip }, maxRedirects: 0 });

  for (let i = 1; i <= 40; i++) {
    const res = await send(`203.0.113.${i}`);
    expect(res.status(), `ip 203.0.113.${i}`).toBe(200);
    expect(await res.text()).toBe("Listo.");
    expect(res.headers()["set-cookie"]).toBeUndefined();
  }
  for (let i = 1; i <= 40; i++) {
    const res = await send("198.51.100.25");
    expect(res.status(), `repeat ${i}`).toBe(200);
  }
  const after = await api.get(`${MERCADEO}/api/v1/public/preferences/${fx.token}`);
  expect(((await after.json()) as { status: string }).status).toBe("baja");
  await anon.dispose();
  await api.dispose();
});
