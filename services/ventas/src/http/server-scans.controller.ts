import { BadRequestException, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles } from "@vijor/service-kit";

import { ServerScansService } from "../application/server-scans.service.js";
import { SCAN_REPORT_MAX_BYTES } from "../domain/servers.js";

interface RawRequest extends AsyncIterable<Buffer | string> {
  headers: Record<string, string | string[] | undefined>;
}
interface RawResponse {
  setHeader(name: string, value: string | number): unknown;
  end(body: Buffer): unknown;
}
const header = (req: RawRequest, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};
const TOO_BIG = "El informe es demasiado grande (máximo 4 MB).";

async function readBody(req: RawRequest, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    const b = typeof c === "string" ? Buffer.from(c) : c;
    size += b.length;
    if (size > max) throw new BadRequestException({ message: TOO_BIG, errors: [{ path: "file", message: TOO_BIG }] });
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

/** Phase 14: the free-scan report of a server lead (raw application/pdf, ≤ 4 MB). */
@ApiTags("ventas · servidores")
@Controller()
export class ServerScansController {
  constructor(@Inject(ServerScansService) private readonly scans: ServerScansService) {}

  @Roles("admin", "ventas")
  @Post("leads/:id/escaneos")
  @HttpCode(201)
  @ApiOperation({ summary: "Attach the free-scan report (raw application/pdf ≤ 4 MB); an open lead moves to «escaneo_gratis»" })
  async upload(@Param("id", new ParseUUIDPipe()) id: string, @Req() req: RawRequest, @CurrentUser() user: AuthUser | undefined) {
    const type = (header(req, "content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (type !== "application/pdf") throw new BadRequestException({ message: "El informe debe ser un PDF.", errors: [{ path: "file", message: "El informe debe ser un PDF." }] });
    const declared = Number(header(req, "content-length") ?? "0");
    if (Number.isFinite(declared) && declared > SCAN_REPORT_MAX_BYTES) throw new BadRequestException({ message: TOO_BIG, errors: [{ path: "file", message: TOO_BIG }] });
    const bytes = await readBody(req, SCAN_REPORT_MAX_BYTES);
    return this.scans.attach(id, bytes, user);
  }

  @Roles("admin", "ventas")
  @Get("leads/:id/escaneos")
  @ApiOperation({ summary: "The lead's scan reports, newest first" })
  list(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.scans.list(id);
  }

  @Roles("admin", "ventas")
  @Get("leads/:id/escaneos/:scanId")
  @ApiOperation({ summary: "One scan report (application/pdf)" })
  async file(@Param("id", new ParseUUIDPipe()) id: string, @Param("scanId", new ParseUUIDPipe()) scanId: string, @Res() res: RawResponse): Promise<void> {
    const bytes = await this.scans.file(id, scanId);
    res.setHeader("content-type", "application/pdf");
    res.setHeader("cache-control", "private, no-store");
    res.end(bytes);
  }
}
