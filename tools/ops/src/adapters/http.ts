/**
 * Plain HTTP(S) GET without following redirects, with curl-like `--resolve host:port:ip` and `--insecure`
 * (parity and redirect checks before the DNS switch, CONTRACT §18.7). node:http/https only.
 */
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";

export interface Resolve {
  host: string;
  port: number;
  ip: string;
}

export interface GetOptions {
  resolve?: Resolve | null | undefined;
  insecure?: boolean | undefined;
  timeoutMs?: number | undefined;
  maxBytes?: number | undefined;
}

export interface GetResult {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/** `host:port:ip` (curl syntax). */
export function parseResolve(value: string): Resolve {
  const m = /^([^:]+):(\d+):(.+)$/.exec(value);
  if (!m || !m[1] || !m[2] || !m[3]) throw new Error("--resolve must be host:port:ip");
  return { host: m[1].toLowerCase(), port: Number(m[2]), ip: m[3].replace(/^\[|\]$/g, "") };
}

export function httpGet(url: string, opts: GetOptions = {}): Promise<GetResult> {
  const u = new URL(url);
  const isHttps = u.protocol === "https:";
  const port = u.port ? Number(u.port) : isHttps ? 443 : 80;
  const r = opts.resolve;
  const lookup: LookupFunction | undefined =
    r && r.host === u.hostname.toLowerCase() && r.port === port
      ? (_host, options, cb) => {
          const family = r.ip.includes(":") ? 6 : 4;
          if (typeof options === "object" && options !== null && (options as { all?: boolean }).all) {
            (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: r.ip, family }]);
          } else cb(null, r.ip, family);
        }
      : undefined;
  const max = opts.maxBytes ?? 5 * 1024 * 1024;
  return new Promise<GetResult>((resolve, reject) => {
    const req = (isHttps ? httpsRequest : httpRequest)(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port,
        path: `${u.pathname}${u.search}`,
        method: "GET",
        headers: { "user-agent": "vijor-ops-check/1", accept: "text/html,application/xml;q=0.9,*/*;q=0.8" },
        ...(lookup ? { lookup } : {}),
        ...(isHttps ? { rejectUnauthorized: !opts.insecure, servername: u.hostname } : {}),
        timeout: opts.timeoutMs ?? 20_000,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (d: string) => {
          if (body.length < max) body += d;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timeout: ${url}`)));
    req.on("error", reject);
    req.end();
  });
}
