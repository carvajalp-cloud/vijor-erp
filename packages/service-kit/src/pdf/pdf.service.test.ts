import { afterEach, describe, expect, it, vi } from "vitest";

import type { Logger } from "../logger.js";

import { type PdfEnv, PdfService } from "./pdf.service.js";

const env = { GOTENBERG_URL: "http://gotenberg.test" } as PdfEnv;
const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } as unknown as Logger;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("PdfService.merge", () => {
  it("posts the parts in name order to /forms/pdfengines/merge and returns the merged bytes", async () => {
    const calls: { url: string; names: string[]; sizes: number[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: { body: FormData }) => {
        const files = init.body.getAll("files") as File[];
        calls.push({ url, names: files.map((f) => f.name), sizes: files.map((f) => f.size) });
        return Promise.resolve(new Response(Buffer.from("%PDF-merged"), { status: 200 }));
      }),
    );
    const svc = new PdfService(env, log);
    const out = await svc.merge([Buffer.from("%PDF-first"), Buffer.from("%PDF-2")]);
    expect(out.toString()).toBe("%PDF-merged");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://gotenberg.test/forms/pdfengines/merge");
    expect(calls[0]!.names).toEqual(["001.pdf", "002.pdf"]);
    expect(calls[0]!.sizes).toEqual([10, 6]);
    expect([...calls[0]!.names].sort()).toEqual(calls[0]!.names);
  });

  it("throws on a non-2xx answer, like fromHtml", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("boom", { status: 500 }))));
    const svc = new PdfService(env, log);
    await expect(svc.merge([Buffer.from("%PDF-a")])).rejects.toThrow("gotenberg merge 500");
    expect(log.error).toHaveBeenCalled();
  });

  it("fromHtml still throws on a non-2xx answer", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("bad", { status: 503 }))));
    const svc = new PdfService(env, log);
    await expect(svc.fromHtml("<p>x</p>")).rejects.toThrow("gotenberg 503");
  });
});
