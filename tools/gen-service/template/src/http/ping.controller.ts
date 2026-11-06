import { Controller, Get } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Public } from "@vijor/service-kit";

@ApiTags("__NAME__")
@Controller()
export class PingController {
  @Public()
  @Get("ping")
  ping() {
    return { module: "__NAME__", ok: true };
  }
}
