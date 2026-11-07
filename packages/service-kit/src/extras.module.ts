import { type DynamicModule, Module } from "@nestjs/common";

import { KeycloakAdminClient } from "./auth/keycloak-admin.js";
import { JobsService } from "./jobs/jobs.service.js";
import { PdfService } from "./pdf/pdf.service.js";
import { StorageService } from "./storage/storage.service.js";

/**
 * Optional capabilities a service opts into (they need extra env):
 *   ServiceExtrasModule.with({ jobs: true, storage: true, pdf: true, keycloakAdmin: true })
 * All providers read ENV/LOGGER from ServiceKitModule (global).
 */
@Module({})
export class ServiceExtrasModule {
  static with(opts: { jobs?: boolean; storage?: boolean; pdf?: boolean; keycloakAdmin?: boolean }): DynamicModule {
    const providers = [
      ...(opts.jobs ? [JobsService] : []),
      ...(opts.storage ? [StorageService] : []),
      ...(opts.pdf ? [PdfService] : []),
      ...(opts.keycloakAdmin ? [KeycloakAdminClient] : []),
    ];
    return { module: ServiceExtrasModule, global: true, providers, exports: providers };
  }
}
