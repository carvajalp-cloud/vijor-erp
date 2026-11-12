import { describe, expect, it } from "vitest";

import { checkCompose, parseByteSize, ROOT_USER_EXCEPTIONS } from "./compose-policy.js";
import { PG_PASS_VARS } from "./env-template.js";
import type { Finding } from "./findings.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- free-form compose JSON in fixtures
type Svc = Record<string, any>;
const APEX = "staging.vijornetworks.com";
const DIGEST = `@sha256:${"a".repeat(64)}`;
const hard = (): Svc => ({
  cap_drop: ["ALL"],
  security_opt: ["no-new-privileges:true"],
  restart: "unless-stopped",
  read_only: true,
  logging: { driver: "json-file", options: { "max-size": "10m", "max-file": "3", labels: "com.docker.compose.service" } },
  deploy: { resources: { limits: { memory: "268435456", cpus: 0.25 } } },
});
const oneShot = (image: string, env: Record<string, string> = {}): Svc => {
  const s = hard();
  delete s["deploy"];
  return { ...s, image, restart: "no", environment: env, networks: { data: null } };
};

/** T-CP0: edge + one service + postgres + nats + nats-init + one-shot, staging T1, compliant. */
function fixture(): { name: string; networks: Svc; services: Record<string, Svc> } {
  const pgEnv: Record<string, string> = { POSTGRES_USER: "vijor_admin" };
  for (const v of PG_PASS_VARS) pgEnv[v] = "CHANGE_ME";
  return {
    name: "vijor-staging",
    networks: { data: { name: "vijor-staging_data", internal: true }, edge: { name: "vijor-staging_edge" }, backend: { name: "vijor-staging_backend" } },
    services: {
      edge: {
        ...hard(),
        image: "vijor/edge:p7",
        user: "10001:10001",
        environment: { APEX, CADDY_MODE: "tls" },
        ports: [
          { mode: "ingress", target: 80, published: "80", protocol: "tcp" },
          { mode: "ingress", target: 443, published: "443", protocol: "tcp" },
        ],
        networks: { edge: { aliases: [APEX, `erp.${APEX}`, `portal.${APEX}`, `tecnico.${APEX}`, `id.${APEX}`, `api.${APEX}`] }, backend: null },
      },
      catalogo: { ...hard(), image: "vijor/catalogo:p7", environment: { ENV_NAME: "staging", DATABASE_URL: "postgres://catalogo:x@postgres:5432/vijor_catalogo" }, networks: { data: null, backend: null } },
      postgres: { ...hard(), image: `postgres:17.6-alpine${DIGEST}`, read_only: false, cap_drop: undefined, healthcheck: { test: ["CMD", "pg_isready"] }, environment: pgEnv, networks: { data: null } },
      nats: { ...hard(), image: `nats:2.11.9-alpine${DIGEST}`, healthcheck: { test: ["CMD", "wget", "-q", "http://localhost:8222/healthz"] }, environment: { NATS_MAX_FILE_STORE: "4GB" }, networks: { data: null } },
      "nats-init": oneShot(`natsio/nats-box:0.17.0${DIGEST}`, { STREAM_MAX_BYTES: "256MB" }),
      "garage-init": { ...oneShot("vijor/ops:p7"), restart: undefined },
    },
  };
}
const codes = (f: Finding[]): string[] => [...new Set(f.map((x) => x.code))];
const run = (c: unknown, env: "staging" | "prod" = "staging", topology: "T1" | "T2" = "T1"): string[] => codes(checkCompose(c, { env, topology }));

describe("checkCompose R1–R18 (CONTRACT §7.5)", () => {
  it("T-CP0 compliant fixture", () => {
    expect(checkCompose(fixture(), { env: "staging", topology: "T1" })).toEqual([]);
  });
  it("T-CP1 healthcheck", () => {
    const c = fixture();
    delete c.services["postgres"]!["healthcheck"];
    expect(run(c)).toEqual(["R1_healthcheck"]);
    const d = fixture();
    d.services["catalogo"]!["healthcheck"] = { disable: true };
    expect(run(d)).toEqual(["R1_healthcheck"]);
  });
  it("T-CP2 memory limit", () => {
    const c = fixture();
    delete c.services["catalogo"]!["deploy"];
    expect(run(c)).toEqual(["R2_memory"]);
    const d = fixture();
    d.services["catalogo"]!["deploy"] = { resources: { limits: { memory: "lots" } } };
    expect(run(d)).toEqual(["R2_memory"]);
    const e = fixture();
    delete e.services["catalogo"]!["deploy"];
    e.services["catalogo"]!["mem_limit"] = "256m";
    expect(run(e)).toEqual([]);
  });
  it("T-CP3 read-only root filesystem", () => {
    const c = fixture();
    c.services["catalogo"]!["read_only"] = false;
    expect(run(c)).toEqual(["R3_read_only"]);
  });
  it("T-CP4 cap_drop ALL", () => {
    const c = fixture();
    c.services["catalogo"]!["cap_drop"] = ["NET_RAW"];
    expect(run(c)).toEqual(["R4_cap_drop"]);
  });
  it("T-CP5 no-new-privileges", () => {
    const c = fixture();
    c.services["catalogo"]!["security_opt"] = [];
    expect(run(c)).toEqual(["R5_no_new_privileges"]);
  });
  it("T-CP6 non-root user", () => {
    const c = fixture();
    c.services["catalogo"]!["user"] = "root";
    expect(run(c)).toEqual(["R6_user"]);
    const d = fixture();
    d.services["catalogo"]!["image"] = `redis:7.4${DIGEST}`;
    d.services["catalogo"]!["healthcheck"] = { test: ["CMD", "true"] };
    expect(run(d)).toEqual(["R6_user"]);
    expect(Object.keys(ROOT_USER_EXCEPTIONS)).toEqual(expect.arrayContaining(["postgres", "redis", "otel-collector", "nats", "garage", "nats-init", "uptime-kuma"]));
  });
  it("T-CP7 only the edge publishes ports", () => {
    const c = fixture();
    c.services["catalogo"]!["ports"] = [{ target: 3000, published: "3010", host_ip: "127.0.0.1" }];
    expect(run(c)).toEqual(["R7_ports"]);
    const d = fixture();
    d.services["edge"]!["ports"] = ["80:80"];
    expect(run(d)).toEqual(["R7_ports"]);
  });
  it("T-CP8 image pins", () => {
    const c = fixture();
    c.services["catalogo"]!["image"] = "vijor/catalogo:latest";
    expect(run(c)).toEqual(["R8_image"]);
    const d = fixture();
    d.services["nats"]!["image"] = "nats:2.11.9-alpine";
    expect(run(d)).toEqual(["R8_image"]);
    const e = fixture();
    e.services["catalogo"]!["image"] = "vijor/catalogo";
    expect(run(e)).toEqual(["R8_image"]);
  });
  it("T-CP9 restart policy", () => {
    const c = fixture();
    c.services["catalogo"]!["restart"] = "always";
    expect(run(c)).toEqual(["R9_restart"]);
    const d = fixture();
    d.services["nats-init"]!["restart"] = "unless-stopped";
    expect(run(d)).toEqual(["R9_restart"]);
  });
  it("T-CP10 logging", () => {
    const c = fixture();
    c.services["catalogo"]!["logging"] = { driver: "json-file", options: { "max-size": "10m" } };
    expect(run(c)).toEqual(["R10_logging"]);
    const d = fixture();
    delete d.services["catalogo"]!["logging"];
    expect(run(d)).toEqual(["R10_logging"]);
  });
  it("T-CP11 internal data network", () => {
    const c = fixture();
    c.services["web"] = { ...hard(), image: "vijor/web:p7", read_only: false, networks: { data: null, backend: null } };
    expect(run(c)).toEqual(["R11_data_network"]);
    const d = fixture();
    d.networks["data"] = { name: "x" };
    expect(run(d)).toEqual(["R11_data_network"]);
    const e = fixture();
    e.services["nats-exporter"] = { ...hard(), image: `natsio/prometheus-nats-exporter:0.17.3${DIGEST}`, user: "65534", healthcheck: { test: ["CMD", "true"] }, networks: ["data"] };
    expect(run(e)).toEqual([]);
  });
  it("T-CP12 privileged and the Docker socket", () => {
    const c = fixture();
    c.services["catalogo"]!["privileged"] = true;
    expect(run(c)).toEqual(["R12_privileged"]);
    const d = fixture();
    d.services["catalogo"]!["volumes"] = [{ type: "bind", source: "/var/run/docker.sock", target: "/var/run/docker.sock" }];
    expect(run(d)).toEqual(["R12_privileged"]);
    const e = fixture();
    e.services["catalogo"]!["volumes"] = ["/var/run/docker.sock:/s"];
    expect(run(e)).toEqual(["R12_privileged"]);
  });
  it("T-CP13 no secret-looking value", () => {
    const c = fixture();
    c.services["catalogo"]!["environment"]["AZ"] = "DefaultEndpointsProtocol=https;AccountName=a;" + "AccountKey=" + "Z".repeat(43) + "=";
    expect(run(c)).toEqual(["R13_secret"]);
  });
  it("T-CP14 project name and container_name", () => {
    const c = fixture();
    c.name = "vijor";
    expect(run(c)).toEqual(["R14_project"]);
    const d = fixture();
    d.services["catalogo"]!["container_name"] = "catalogo";
    expect(run(d)).toEqual(["R14_project"]);
    expect(run(fixture(), "prod")).toEqual(["R14_project"]);
  });
  it("T-CP15 T2 publishing 0.0.0.0:8088", () => {
    const c = fixture();
    c.services["edge"]!["networks"] = { edge: null };
    c.services["edge"]!["ports"] = [{ target: 8088, published: "8088", host_ip: "0.0.0.0" }];
    expect(run(c, "staging", "T2")).toEqual(["R7_ports"]);
    c.services["edge"]!["ports"] = [{ target: 8088, published: "8088", host_ip: "127.0.0.1" }];
    expect(run(c, "staging", "T2")).toEqual([]);
  });
  it("T-CP16 NATS reservation", () => {
    const c = fixture();
    c.services["nats"]!["environment"] = { NATS_MAX_FILE_STORE: "8GB" };
    c.services["nats-init"]!["environment"] = { STREAM_MAX_BYTES: "2GB" };
    expect(run(c)).toEqual(["R15_nats_reservation"]);
    c.services["nats-init"]!["environment"] = { STREAM_MAX_BYTES: "512MB" };
    expect(run(c)).toEqual([]);
    c.services["nats-init"]!["environment"] = {};
    expect(run(c)).toEqual(["R15_nats_reservation"]); // init.sh default 2GB
    c.services["nats"]!["environment"] = {};
    expect(run(c)).toEqual(["R15_nats_reservation"]);
  });
  it("T-CP17 postgres role passwords", () => {
    const c = fixture();
    delete c.services["postgres"]!["environment"]["PG_PASS_MESA"];
    expect(run(c)).toEqual(["R16_pg_passwords"]);
    const d = fixture();
    d.services["postgres"]!["environment"]["PG_PASS_KEYCLOAK"] = "keycloak_dev_password";
    expect(run(d)).toEqual(["R16_pg_passwords"]);
  });
  it("T-CP18 production boot policy", () => {
    const c = fixture();
    c.name = "vijor-prod";
    c.services["notificaciones"] = { ...hard(), image: "vijor/notificaciones:p7", environment: { ENV_NAME: "prod", WHATSAPP_MODE: "simulated", EMAIL_MODE: "real" }, networks: { data: null } };
    expect(run(c, "prod")).toEqual(["R17_boot_policy"]);
    c.services["notificaciones"]["environment"] = ["ENV_NAME=prod", "WHATSAPP_MODE=real", "EMAIL_MODE=real", "EMPTY"];
    expect(run(c, "prod")).toEqual([]);
    c.services["integraciones"] = { ...hard(), image: "vijor/integraciones:p8", environment: { NETOPS_MODE: "simulated", N: null }, networks: { data: null } };
    expect(run(c, "prod")).toEqual([]); // netops_simulated is a warning only (Phase 8, D15)
  });
  it("T-CP19 T2 with edge aliases", () => {
    const c = fixture();
    c.services["edge"]!["ports"] = [{ target: 8088, published: "8088", host_ip: "127.0.0.1" }];
    expect(run(c, "staging", "T2")).toEqual(["R18_topology"]);
  });
  it("R18 details: T1 aliases and extra_hosts, T2 host-gateway", () => {
    const c = fixture();
    c.services["edge"]!["networks"] = { edge: { aliases: [APEX] } };
    expect(run(c)).toEqual(["R18_topology"]);
    const d = fixture();
    d.services["catalogo"]!["extra_hosts"] = ["x=1.2.3.4"];
    expect(run(d)).toEqual(["R18_topology"]);
    const t2 = fixture();
    t2.services["edge"]!["networks"] = { edge: null };
    t2.services["edge"]!["ports"] = [{ target: 8088, published: "8088", host_ip: "127.0.0.1" }];
    t2.services["clientes"] = { ...hard(), image: "vijor/clientes:p7", networks: { data: null } };
    expect(run(t2, "staging", "T2")).toEqual(["R18_topology"]);
    t2.services["clientes"]["extra_hosts"] = [`id.${APEX}=host-gateway`, `${APEX}:host-gateway`];
    expect(run(t2, "staging", "T2")).toEqual([]);
    t2.services["clientes"]["extra_hosts"] = { [`id.${APEX}`]: ["host-gateway"] };
    expect(run(t2, "staging", "T2")).toEqual([]);
    delete t2.services["edge"]!["environment"];
    t2.services["clientes"]["extra_hosts"] = { "id.other.example": "host-gateway" };
    expect(run(t2, "staging", "T2")).toEqual([]);
  });
  it("rejects a document that is not compose config", () => {
    expect(run(null)).toEqual(["R0_config"]);
    expect(run({ services: [] })).toEqual(["R0_config"]);
  });
  it("T-CP20 parseByteSize", () => {
    expect(parseByteSize("512MB")).toBe(536870912);
    expect(parseByteSize("8GB")).toBe(8 * 1024 ** 3);
    expect(parseByteSize("1024")).toBe(1024);
    expect(parseByteSize("256m")).toBe(268435456);
    expect(parseByteSize(" 1.5 GiB ")).toBe(1610612736);
    expect(parseByteSize(42)).toBe(42);
    expect(() => parseByteSize("x")).toThrow("invalid byte size");
    expect(() => parseByteSize("12XB")).toThrow("invalid byte size");
    expect(() => parseByteSize(-1)).toThrow("invalid byte size");
  });
});
