import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { type AuthUser, CurrentUser, Roles, ZodValidationPipe } from "@vijor/service-kit";

import { EnrollmentsService } from "../application/enrollments.service.js";
import { SequencesService } from "../application/sequences.service.js";
import { NOT_FOUND, fail } from "../application/support.js";

import { type StepBody, type StopBody, UUID_PARAM, orEmpty, stepBody, stopBody } from "./dto.js";

const seqId = (id: string): string => {
  if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.sequence);
  return id.toLowerCase();
};

/** Follow-up sequences and their enrolments (§5.2, D19). Edit and (de)activation are admin-only. */
@ApiTags("mercadeo · secuencias")
@Controller()
export class SequencesController {
  constructor(
    @Inject(SequencesService) private readonly sequences: SequencesService,
    @Inject(EnrollmentsService) private readonly enrollments: EnrollmentsService,
  ) {}

  @Roles("ventas")
  @Get("sequences")
  @ApiOperation({ summary: "Sequences with steps and enrolment counts" })
  list() {
    return this.sequences.list();
  }

  @Roles("ventas")
  @Get("sequences/:id")
  @ApiOperation({ summary: "One sequence" })
  get(@Param("id") id: string) {
    return this.sequences.get(seqId(id));
  }

  @Roles("admin")
  @Put("sequences/:id/steps/:ordinal")
  @ApiOperation({ summary: "Edit a step (admin); promise-word warnings returned" })
  putStep(@Param("id") id: string, @Param("ordinal") ordinal: string, @Body(new ZodValidationPipe(stepBody)) body: StepBody, @CurrentUser() user: AuthUser | undefined) {
    const n = Number(ordinal);
    if (!Number.isInteger(n) || n < 1 || n > 20) throw fail.notFound("No encontramos ese paso de la secuencia.");
    return this.sequences.putStep(seqId(id), n, body, user);
  }

  @Roles("admin")
  @Post("sequences/:id/activate")
  @HttpCode(200)
  @ApiOperation({ summary: "Activate (admin): new triggers enrol" })
  activate(@Param("id") id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.sequences.setActive(seqId(id), true, user);
  }

  @Roles("admin")
  @Post("sequences/:id/deactivate")
  @HttpCode(200)
  @ApiOperation({ summary: "Deactivate (admin): active enrolments stop (secuencia_inactiva)" })
  deactivate(@Param("id") id: string, @CurrentUser() user: AuthUser | undefined) {
    return this.sequences.setActive(seqId(id), false, user);
  }

  @Roles("ventas")
  @Get("sequences/:id/enrollments")
  @ApiOperation({ summary: "Enrolments of a sequence (newest 500)" })
  enrollmentsOf(@Param("id") id: string) {
    return this.enrollments.list(seqId(id));
  }

  @Roles("ventas")
  @Post("enrollments/:id/stop")
  @HttpCode(200)
  @ApiOperation({ summary: "Stop an enrolment: manual, or respondio (\"Respondió por correo\"); 409 no_activa" })
  stop(@Param("id") id: string, @Body(new ZodValidationPipe(orEmpty(stopBody))) body: StopBody) {
    if (!UUID_PARAM.test(id)) throw fail.notFound(NOT_FOUND.enrollment);
    return this.enrollments.stop(id.toLowerCase(), body.reason);
  }
}
