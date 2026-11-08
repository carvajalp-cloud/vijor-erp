import { Controller, Get } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Public } from "@vijor/service-kit";

@ApiTags("contabilidad")
@Controller()
export class PingController {
  @Public()
  @Get("ping")
  ping() {
    return { module: "contabilidad", ok: true };
  }
}
