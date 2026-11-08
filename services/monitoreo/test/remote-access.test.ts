import type { Logger } from "@vijor/service-kit";
import { describe, expect, it, vi } from "vitest";

import { devSessionBody, deviceCountBody, remoteAccessQuery } from "../src/http/dto.js";
import {
  ONLINE_WINDOW_MS,
  agentOnline,
  portalAgentView,
  portalLinkView,
  remoteAccessView,
} from "../src/http/views.js";
import { SimulatedRmmClient } from "../src/infrastructure/simulated-rmm.client.js";
import {
  AUDIT_PAGE_SIZE,
  type FetchLike,
  TacticalRmmClient,
  mapAuditEntry,
} from "../src/infrastructure/tactical-rmm.client.js";

/** Phase 5 unit tests (no database): TRMM audit mapping ("verify in staging"), portal view mappers, DTOs. */
const BASE = "https://api.rmm.test";
const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } as unknown as Logger;

function auditRow(id: number, action: string, at: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    username: "tecnico1",
    agent: "PC-RECEPCION",
    agent_id: "AGENT-1",
    entry_time: at,
    action,
    object_type: "agent",
    message: "tecnico1 used remote session",
    ...extra,
  };
}

function scripted(pages: unknown[]) {
  const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const fetchFn: FetchLike = (url, init) => {
    calls.push({
      method: init.method ?? "GET",
      path: url.slice(BASE.length),
      body: JSON.parse(typeof init.body === "string" ? init.body : "{}") as Record<string, unknown>,
    });
    const page = pages[calls.length - 1] ?? { audit_logs: [], total: 0 };
    return Promise.resolve(new Response(JSON.stringify(page), { status: 200 }));
  };
  return { calls, client: new TacticalRmmClient({ baseUrl: BASE, apiKey: "k", log, fetch: fetchFn }) };
}

describe("TRMM audit mapping (verify in staging)", () => {
  it("maps remote_session / execute_command / execute_script and drops everything else", () => {
    expect(mapAuditEntry(auditRow(7, "remote_session", "2026-11-06 18:21:07.123456+00:00"))).toEqual({
      rmmSessionId: "7",
      rmmAgentId: "AGENT-1",
      technicianId: "tecnico1",
      action: "sesion_remota",
      at: new Date("2026-11-06T18:21:07.123Z"),
    });
    expect(mapAuditEntry(auditRow(8, "execute_command", "2026-11-06T18:00:00Z"))?.action).toBe("comando");
    expect(mapAuditEntry(auditRow(9, "execute_script", "2026-11-06T18:00:00Z"))?.action).toBe("script");
    expect(mapAuditEntry(auditRow(10, "login", "2026-11-06T18:00:00Z"))).toBeNull();
    expect(mapAuditEntry(auditRow(11, "remote_session", "2026-11-06T18:00:00Z", { agent_id: null }))).toBeNull();
    expect(mapAuditEntry(auditRow(12, "remote_session", "no date"))).toBeNull();
    expect(mapAuditEntry(auditRow(13, "remote_session", "2026-11-06T18:00:00Z", { username: "None" }))).toBeNull();
    expect(
      mapAuditEntry(auditRow(14, "remote_session", "2026-11-06T18:00:00Z", { agent_id: "x".repeat(121) })),
    ).toBeNull();
  });

  it("PATCH /logs/audit/ ascending by entry_time, pages of 100 until the total, entries before `since` dropped", async () => {
    const since = new Date("2026-11-05T00:00:00Z");
    const now = new Date("2026-11-07T12:00:00Z");
    const full = Array.from({ length: AUDIT_PAGE_SIZE }, (_, i) =>
      auditRow(100 + i, i % 2 === 0 ? "remote_session" : "login", "2026-11-06T10:00:00Z"),
    );
    const { calls, client } = scripted([
      { audit_logs: [auditRow(1, "remote_session", "2026-11-04T23:59:59Z"), ...full.slice(1)], total: 102 },
      { audit_logs: [auditRow(300, "execute_script", "2026-11-07T11:00:00Z"), auditRow(301, "remote_session", "2026-11-05T08:00:00Z")], total: 102 },
    ]);
    const out = await client.listAuditLogs({ since }, now);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      method: "PATCH",
      path: "/logs/audit/",
      body: {
        pagination: { sortBy: "entry_time", descending: false, page: 1, rowsPerPage: 100 },
        timeFilter: 4,
      },
    });
    expect((calls[1]?.body["pagination"] as { page: number }).page).toBe(2);
    expect(out.map((e) => e.rmmSessionId)).not.toContain("1"); // before since
    expect(out.every((e) => e.at.getTime() >= since.getTime())).toBe(true);
    // 49 remote sessions on page 1 (even indexes 2..98) + 2 on page 2, sorted by time
    expect(out).toHaveLength(49 + 2);
    expect(out.at(0)?.rmmSessionId).toBe("301");
    expect(out.at(-1)).toMatchObject({ rmmSessionId: "300", action: "script" });
  });

  it("a short page or a bare array ends the pull", async () => {
    const { calls, client } = scripted([[auditRow(5, "remote_session", "2026-11-07T10:00:00Z")]]);
    const out = await client.listAuditLogs({ since: new Date("2026-11-07T09:00:00Z") }, new Date("2026-11-07T12:00:00Z"));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body["timeFilter"]).toBe(2);
    expect(out).toHaveLength(1);
  });

  it("the simulated client has no audit log", async () => {
    expect(await new SimulatedRmmClient().listAuditLogs({ since: new Date() })).toEqual([]);
  });
});

describe("portal view mappers", () => {
  const now = new Date("2026-11-07T12:00:00Z");
  const agent = {
    id: "0190f3c2-7b1e-7c3a-9a55-3f1d2e4b5a61",
    rmmAgentId: "AG-1",
    accountId: null,
    hostname: "PC-1",
    os: null,
    monitoringType: null,
    serial: null,
    clientRmmId: null,
    siteName: null,
    lastSeenAt: new Date(now.getTime() - 60_000),
    countedForBilling: true,
    simulated: true,
    retiredAt: null,
    tenantId: "vijor",
    createdAt: now,
    updatedAt: now,
    createdBy: null,
    updatedBy: null,
  };

  it("online within the window, offline after it or never seen", () => {
    expect(agentOnline(new Date(now.getTime() - ONLINE_WINDOW_MS), now)).toBe(true);
    expect(agentOnline(new Date(now.getTime() - ONLINE_WINDOW_MS - 1), now)).toBe(false);
    expect(agentOnline(null, now)).toBe(false);
  });

  it("backup ok only when not failing; no backup row → null", () => {
    const backup = {
      id: "b",
      agentId: agent.id,
      accountId: null,
      ok: true,
      lastOkAt: new Date(now.getTime() - 3_600_000),
      lastCheckAt: now,
      detail: null,
      consecutiveFailures: 0,
      failureTicketRef: null,
      simulated: true,
      tenantId: "vijor",
      createdAt: now,
      updatedAt: now,
      createdBy: null,
      updatedBy: null,
    };
    expect(portalAgentView(agent, backup, now, 36)).toEqual({
      rmmAgentId: "AG-1",
      hostname: "PC-1",
      online: true,
      lastSeenAt: agent.lastSeenAt.toISOString(),
      backup: { ok: true, lastOkAt: backup.lastOkAt.toISOString() },
    });
    expect(portalAgentView(agent, { ...backup, ok: false }, now, 36).backup?.ok).toBe(false);
    expect(portalAgentView(agent, { ...backup, lastOkAt: new Date(now.getTime() - 40 * 3_600_000) }, now, 36).backup?.ok).toBe(false);
    expect(portalAgentView(agent, null, now, 36).backup).toBeNull();
  });

  it("link states arriba / caido / sin_datos", () => {
    const m = { siteName: "Sede", status: "up", lastChangeAt: now } as Parameters<typeof portalLinkView>[0];
    expect(portalLinkView(m)).toEqual({ siteName: "Sede", state: "arriba", since: now.toISOString() });
    expect(portalLinkView({ ...m, status: "down" }).state).toBe("caido");
    expect(portalLinkView({ ...m, status: "unknown" })).toEqual({ siteName: "Sede", state: "sin_datos", since: null });
  });

  it("remote access view falls back to the technician id", () => {
    const r = { at: now, hostname: "PC-1", technicianName: null, technicianId: "tecnico1", action: "comando" } as Parameters<
      typeof remoteAccessView
    >[0];
    expect(remoteAccessView(r)).toEqual({ at: now.toISOString(), hostname: "PC-1", technicianName: "tecnico1", action: "comando" });
  });
});

describe("Phase 5 DTOs", () => {
  it("device-count keeps today's body and accepts accountIds", () => {
    expect(deviceCountBody.parse({})).toEqual({});
    expect(deviceCountBody.parse({ period: "2026-10" })).toEqual({ period: "2026-10" });
    const id = "0190f3c2-7b1e-7c3a-9a55-3f1d2e4b5a61";
    expect(deviceCountBody.parse({ accountIds: [id] })).toEqual({ accountIds: [id] });
    expect(deviceCountBody.safeParse({ accountIds: [] }).success).toBe(false);
    expect(deviceCountBody.safeParse({ accountIds: ["x"] }).success).toBe(false);
  });

  it("dev session body defaults to sesion_remota and is strict", () => {
    expect(devSessionBody.parse({ rmmAgentId: "AG", technicianId: "t" })).toEqual({
      rmmAgentId: "AG",
      technicianId: "t",
      action: "sesion_remota",
    });
    expect(devSessionBody.safeParse({ rmmAgentId: "AG", technicianId: "t", action: "borrar" }).success).toBe(false);
    expect(devSessionBody.safeParse({ rmmAgentId: "AG", technicianId: "t", extra: 1 }).success).toBe(false);
    expect(devSessionBody.safeParse({ rmmAgentId: "AG", technicianId: "" }).success).toBe(false);
    expect(remoteAccessQuery.parse({})).toEqual({ limit: 50 });
    expect(remoteAccessQuery.safeParse({ limit: "201" }).success).toBe(false);
  });
});
