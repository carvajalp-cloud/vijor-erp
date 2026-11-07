import type { Logger } from "@vijor/service-kit";
import { describe, expect, it, vi } from "vitest";

import { RmmApiError } from "./rmm.client.js";
import { type FetchLike, TacticalRmmClient, backupOkValue } from "./tactical-rmm.client.js";

const BASE = "https://api.rmm.test";
const KEY = "Y57BXCFAA9WBCXH0XTEL6R5KAK69CNCZ";
const ACCOUNT = "0190f3c2-7b1e-7c3a-9a55-3f1d2e4b5a61";
const AGENT_ACCOUNT = "0190F3C2-7B1E-7C3A-9A55-3F1D2E4B5A62";

type Route = { status?: number; body?: unknown; raw?: string };
interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeRmm(routes: Record<string, Route>) {
  const calls: Call[] = [];
  const fetchFn: FetchLike = (url, init) => {
    const path = url.slice(BASE.length);
    const method = init.method ?? "GET";
    calls.push({
      method,
      path,
      headers: init.headers as Record<string, string>,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const route = routes[`${method} ${path}`];
    if (!route) return Promise.resolve(new Response('{"detail": "Not found."}', { status: 404 }));
    return Promise.resolve(
      new Response(route.raw ?? JSON.stringify(route.body), {
        status: route.status ?? 200,
        headers: { "content-type": "application/json" },
      }),
    );
  };
  return { fetchFn, calls };
}

function fakeLog() {
  const error = vi.fn();
  return { log: { error, warn: vi.fn(), info: vi.fn(), debug: vi.fn() } as unknown as Logger, error };
}

const FIELD_ROUTES: Record<string, Route> = {
  "GET /core/customfields/?model=client": {
    body: [{ id: 5, model: "client", name: "CuentaERP", type: "text" }],
  },
  "GET /core/customfields/?model=agent": {
    body: [
      { id: 2, model: "agent", name: "CuentaERP", type: "text" },
      { id: 7, model: "agent", name: "BackupOk", type: "checkbox" },
      { id: 8, model: "agent", name: "BackupLastOk", type: "datetime" },
      { id: 9, model: "agent", name: "Otro", type: "text" },
    ],
  },
  "GET /clients/": {
    body: [
      {
        id: 3,
        name: "Cliente Demo SA",
        custom_fields: [{ id: 9, field: 5, client: 3, value: ACCOUNT }],
        sites: [],
      },
      { id: 4, name: "Sin Cuenta SA", custom_fields: [{ id: 10, field: 5, client: 4, value: "ACC-00123" }] },
      { id: 6, name: "None" },
    ],
  },
};

const AGENTS = [
  {
    agent_id: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk",
    hostname: "SRV-FILES01",
    client_name: "Cliente Demo SA",
    site_name: "Oficina Central",
    monitoring_type: "server",
    status: "overdue",
    last_seen: "2026-11-06T18:21:07.123456Z",
    operating_system: "Windows Server 2022 Standard, 64 bit (build 20348.2700)",
    serial_number: "ABC1234",
    custom_fields: [
      { id: 12, field: 7, agent: 15, value: true },
      { id: 13, field: 8, agent: 15, value: "2026-11-06T03:00:00Z" },
    ],
  },
  {
    agent_id: "pcAgentpcAgentpcAgent01",
    hostname: "PC-01",
    client_name: "Cliente Demo SA",
    monitoring_type: "workstation",
    status: "online",
    last_seen: null,
    serial_number: "",
    custom_fields: [{ id: 14, field: 2, agent: 16, value: AGENT_ACCOUNT }],
  },
  {
    agent_id: "pcAgentpcAgentpcAgent02",
    hostname: "PC-02",
    client_name: "Sin Cuenta SA",
    status: "offline",
    custom_fields: [{ id: 15, field: 7, agent: 17, value: "False" }],
  },
  { hostname: "NO-ID" },
];

describe("TacticalRmmClient.listAgents", () => {
  it("maps agents, clients and custom fields with X-API-KEY and trailing slashes", async () => {
    const { fetchFn, calls } = fakeRmm({ ...FIELD_ROUTES, "GET /agents/?detail=true": { body: AGENTS } });
    const { log } = fakeLog();
    const rmm = new TacticalRmmClient({ baseUrl: `${BASE}/`, apiKey: KEY, log, fetch: fetchFn });
    expect(rmm.mode).toBe("real");
    const agents = await rmm.listAgents();
    expect(agents).toEqual([
      {
        rmmAgentId: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk",
        hostname: "SRV-FILES01",
        status: "offline",
        os: "Windows Server 2022 Standard, 64 bit (build 20348.2700)",
        siteName: "Oficina Central",
        clientId: "3",
        accountId: ACCOUNT,
        monitoringType: "server",
        serial: "ABC1234",
        lastSeenAt: new Date("2026-11-06T18:21:07.123Z"),
        backup: { ok: true, lastOkAt: new Date("2026-11-06T03:00:00.000Z") },
      },
      {
        rmmAgentId: "pcAgentpcAgentpcAgent01",
        hostname: "PC-01",
        status: "online",
        clientId: "3",
        accountId: AGENT_ACCOUNT.toLowerCase(),
        monitoringType: "workstation",
      },
      {
        rmmAgentId: "pcAgentpcAgentpcAgent02",
        hostname: "PC-02",
        status: "offline",
        clientId: "4",
        backup: { ok: false },
      },
    ]);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /core/customfields/?model=client",
      "GET /core/customfields/?model=agent",
      "GET /clients/",
      "GET /agents/?detail=true",
    ]);
    for (const c of calls) {
      expect(c.headers["X-API-KEY"]).toBe(KEY);
      expect(c.headers["Content-Type"]).toBe("application/json");
      expect(c.path.split("?")[0]?.endsWith("/")).toBe(true);
    }
  });

  it("works without custom field definitions (nothing mapped, no backup)", async () => {
    const { fetchFn } = fakeRmm({
      "GET /core/customfields/?model=client": { body: [] },
      "GET /core/customfields/?model=agent": { body: [] },
      "GET /clients/": { body: FIELD_ROUTES["GET /clients/"]?.body },
      "GET /agents/?detail=true": { body: AGENTS.slice(0, 1) },
    });
    const [agent] = await new TacticalRmmClient({
      baseUrl: BASE,
      apiKey: KEY,
      log: fakeLog().log,
      fetch: fetchFn,
    }).listAgents();
    expect(agent?.accountId).toBeUndefined();
    expect(agent?.backup).toBeUndefined();
    expect(agent?.clientId).toBe("3");
  });
});

describe("TacticalRmmClient alerts", () => {
  const ALERTS = [
    {
      id: 8812,
      agent_id: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk",
      alert_type: "check",
      severity: "error",
      message: "SRV-FILES01 has a ping check: Ping Check: Gateway ISP that failed.",
      alert_time: "2026-11-06T18:21:07.123456Z",
      hidden: false,
      resolved: false,
    },
    {
      id: 8813,
      agent_id: "x",
      alert_type: "check",
      severity: "error",
      message: "oculta",
      alert_time: "2026-11-06T18:22:00Z",
      hidden: true,
    },
    {
      id: 8814,
      agent_id: null,
      alert_type: "custom",
      severity: "warning",
      message: "sin agente",
      alert_time: null,
    },
    { id: 8815, severity: "info", resolved: "True" },
  ];

  it("lists open alerts with PATCH /alerts/ and the unresolved/unsnoozed filter", async () => {
    const { fetchFn, calls } = fakeRmm({ "PATCH /alerts/": { body: ALERTS } });
    const alerts = await new TacticalRmmClient({
      baseUrl: BASE,
      apiKey: KEY,
      log: fakeLog().log,
      fetch: fetchFn,
    }).listOpenAlerts();
    expect(alerts).toEqual([
      {
        id: "8812",
        rmmAgentId: "IcAhWvOHlADwjuYmndAkjbJuhSdWvWjtvYcYjCZk",
        severity: "critical",
        type: "check",
        message: "SRV-FILES01 has a ping check: Ping Check: Gateway ISP that failed.",
        time: new Date("2026-11-06T18:21:07.123Z"),
      },
      {
        id: "8814",
        rmmAgentId: null,
        severity: "warning",
        type: "custom",
        message: "sin agente",
        time: null,
      },
    ]);
    expect(calls[0]).toMatchObject({
      method: "PATCH",
      path: "/alerts/",
      body: { resolvedFilter: false, snoozedFilter: false },
    });
  });

  it("also accepts the {alerts_count, alerts} shape", async () => {
    const { fetchFn } = fakeRmm({
      "PATCH /alerts/": { body: { alerts_count: 1, alerts: ALERTS.slice(0, 1) } },
    });
    const alerts = await new TacticalRmmClient({
      baseUrl: BASE,
      apiKey: KEY,
      log: fakeLog().log,
      fetch: fetchFn,
    }).listOpenAlerts();
    expect(alerts.map((a) => a.id)).toEqual(["8812"]);
  });

  it("reads one alert with GET /alerts/<id>/ and answers null on 404", async () => {
    const { fetchFn, calls } = fakeRmm({
      "GET /alerts/8812/": { body: { id: 8812, resolved: true, resolved_on: "2026-11-06T19:00:00Z" } },
    });
    const rmm = new TacticalRmmClient({ baseUrl: BASE, apiKey: KEY, log: fakeLog().log, fetch: fetchFn });
    expect(await rmm.getAlert("8812")).toEqual({
      id: "8812",
      resolved: true,
      resolvedOn: new Date("2026-11-06T19:00:00.000Z"),
    });
    expect(await rmm.getAlert("9999")).toBeNull();
    expect(calls.map((c) => c.path)).toEqual(["/alerts/8812/", "/alerts/9999/"]);
  });
});

describe("TacticalRmmClient errors", () => {
  it("401/403 → RmmApiError with auth and a Spanish message, logged at error level without the key", async () => {
    const messages: Record<number, string> = {
      401: "Tactical RMM rechazó la clave de API (HTTP 401 en PATCH /alerts/); revisa RMM_API_KEY",
      403: "Tactical RMM negó el permiso a la clave de API (HTTP 403 en PATCH /alerts/); revisa los permisos de su usuario",
    };
    for (const status of [401, 403]) {
      const { fetchFn } = fakeRmm({ "PATCH /alerts/": { status, body: { detail: "Invalid token." } } });
      const { log, error } = fakeLog();
      const err = await new TacticalRmmClient({ baseUrl: BASE, apiKey: KEY, log, fetch: fetchFn })
        .listOpenAlerts()
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RmmApiError);
      expect(err).toMatchObject({ status, path: "/alerts/", auth: true, message: messages[status] });
      expect(String((err as Error).message)).not.toContain(KEY);
      expect(error).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(error.mock.calls)).not.toContain(KEY);
    }
  });

  it("other HTTP errors throw without an error log", async () => {
    const { fetchFn } = fakeRmm({ "GET /alerts/1/": { status: 500, body: "boom" } });
    const { log, error } = fakeLog();
    const err = await new TacticalRmmClient({ baseUrl: BASE, apiKey: KEY, log, fetch: fetchFn })
      .getAlert("1")
      .catch((e: unknown) => e);
    expect(err).toMatchObject({
      status: 500,
      auth: false,
      message: "Tactical RMM respondió con error HTTP 500 (GET /alerts/1/)",
    });
    expect(error).not.toHaveBeenCalled();
  });

  it("network errors, timeouts and invalid JSON become RmmApiError", async () => {
    const refused: FetchLike = () =>
      Promise.reject(
        new TypeError("fetch failed", {
          cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
        }),
      );
    const timeout: FetchLike = () =>
      Promise.reject(
        Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }),
      );
    const broken = fakeRmm({ "PATCH /alerts/": { raw: "<html>proxy</html>" } }).fetchFn;
    const odd: FetchLike = () => Promise.reject(new Error("socket hang up"));
    const run = (f: FetchLike) =>
      new TacticalRmmClient({ baseUrl: BASE, apiKey: KEY, log: fakeLog().log, fetch: f, timeoutMs: 1500 })
        .listOpenAlerts()
        .catch((e: unknown) => e as RmmApiError);
    expect(await run(refused)).toMatchObject({
      status: 0,
      message: "Tactical RMM no está accesible (PATCH /alerts/): conexión rechazada (ECONNREFUSED)",
    });
    expect(await run(timeout)).toMatchObject({
      status: 0,
      message: "Tactical RMM no respondió en 1500 ms (PATCH /alerts/)",
    });
    expect(await run(broken)).toMatchObject({
      status: 200,
      message: "Tactical RMM devolvió una respuesta que no es JSON (PATCH /alerts/)",
    });
    expect(await run(odd)).toMatchObject({
      status: 0,
      message: "Tactical RMM no está accesible (PATCH /alerts/): conexión fallida (socket hang up)",
    });
  });
});

describe("backupOkValue", () => {
  it("reads checkbox, number and text values", () => {
    expect(backupOkValue(true)).toBe(true);
    expect(backupOkValue(false)).toBe(false);
    expect(backupOkValue(1)).toBe(true);
    expect(backupOkValue(0)).toBe(false);
    expect(backupOkValue(2)).toBeNull();
    expect(backupOkValue("True")).toBe(true);
    expect(backupOkValue(" OK ")).toBe(true);
    expect(backupOkValue("Sí")).toBe(true);
    expect(backupOkValue("failed")).toBe(false);
    expect(backupOkValue("False")).toBe(false);
    expect(backupOkValue("None")).toBeNull();
    expect(backupOkValue("tal vez")).toBeNull();
    expect(backupOkValue(undefined)).toBeNull();
  });
});
