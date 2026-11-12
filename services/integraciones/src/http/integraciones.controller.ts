import { Controller, Get, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CustomerData, Roles, STAFF_ROLES, ZodValidationPipe } from "@vijor/service-kit";

import { type CustomerSyncView, CustomerSyncService } from "../application/customer-sync.service.js";
import { type AccountNetopsView, type IntegracionesStatus, StatusService } from "../application/status.service.js";
import { type DeliveryView, WebhookService } from "../application/webhook.service.js";
import type { ControlsView } from "../domain/controls.js";

import { type CustomersQuery, type DeliveriesQuery, customersQuery, deliveriesQuery, idParam } from "./dto.js";

/** CONTRACT §4.1: staff reads, admin/coordinador lists, admin actions. */
const STAFF = STAFF_ROLES;
const LISTS = ["admin", "coordinador"] as const;

@ApiTags("integraciones")
@ApiBearerAuth()
@Controller()
export class IntegracionesController {
  constructor(
    @Inject(StatusService) private readonly statusService: StatusService,
    @Inject(WebhookService) private readonly webhooks: WebhookService,
    @Inject(CustomerSyncService) private readonly customers: CustomerSyncService,
  ) {}

  @Roles(...STAFF)
  @Get("status")
  @ApiOperation({ summary: "Mode, last webhook, pending deliveries, unsynced customers, controls freshness, dev tools (no secrets)" })
  status(): Promise<IntegracionesStatus> {
    return this.statusService.status();
  }

  @Roles(...STAFF)
  @Get("controls")
  @ApiOperation({ summary: "Controls reported by Vijor NetOps (what the ERP content-flag locks read)" })
  controls(): Promise<ControlsView> {
    return this.statusService.controlsView();
  }

  @Roles(...LISTS)
  @Get("deliveries")
  @ApiOperation({ summary: "NetOps webhook deliveries, newest first (no payload)" })
  deliveries(@Query(new ZodValidationPipe(deliveriesQuery)) q: DeliveriesQuery): Promise<DeliveryView[]> {
    return this.webhooks.list(q);
  }

  @Roles("admin")
  @Post("deliveries/:id/retry")
  @HttpCode(200)
  @ApiOperation({ summary: "Apply a pendiente, descartado or rechazado delivery again now" })
  retry(@Param("id", new ZodValidationPipe(idParam)) id: string) {
    return this.webhooks.retry(id);
  }

  @Roles(...LISTS)
  @Get("customers")
  @ApiOperation({ summary: "Customer snapshots sent (or to send) to Vijor NetOps" })
  customersList(@Query(new ZodValidationPipe(customersQuery)) q: CustomersQuery): Promise<CustomerSyncView[]> {
    return this.customers.list(q);
  }

  @Roles("admin")
  @Post("customers/:accountId/push")
  @HttpCode(200)
  @ApiOperation({ summary: "Send this customer's snapshot to Vijor NetOps again (due now)" })
  push(@Param("accountId", new ZodValidationPipe(idParam)) accountId: string) {
    return this.customers.markDue(accountId);
  }

  @Roles("admin")
  @Post("admin/resync")
  @HttpCode(200)
  @ApiOperation({ summary: "Rebuild and send every customer again (after a NetOps reset)" })
  resync() {
    return this.customers.resyncAll();
  }

  @Roles(...STAFF)
  @Get("accounts/:accountId/netops")
  @CustomerData({ resource: "monitoreo", account: "param:accountId" })
  @ApiOperation({ summary: "An account's Vijor NetOps data: sync state, last usage, technical reports, open tickets" })
  account(@Param("accountId", new ZodValidationPipe(idParam)) accountId: string): Promise<AccountNetopsView> {
    return this.statusService.account(accountId);
  }
}
