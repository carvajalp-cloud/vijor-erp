import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";

import { DunningService } from "./dunning.service.js";
import { InvoicingService } from "./invoicing.service.js";
import { MethodsService } from "./methods.service.js";
import { PacService } from "./pac.service.js";
import { PaymentsService } from "./payments.service.js";
import { SettingsService } from "./settings.service.js";
import { type FactDb, type FacturacionEnv, type Scope, oneAccount } from "./support.js";
import { TerminationService } from "./termination.service.js";

export type StageCounts = Record<
  "issue" | "pac" | "emit" | "charge" | "pending" | "dunning" | "suspend" | "reactivate" | "close" | "refunds" | "expireSetups",
  number | "error" | "off"
>;

/**
 * P18 / §8: the in-process billing sweep. One entry (`run`) for the interval, `POST /jobs/billing/run` and
 * `POST /dev/billing/run {at, accountId}`; each stage is wrapped so one failure logs and the next stage runs.
 * No Redis: correctness depends only on this loop and the business-key idempotency of every write.
 */
@Injectable()
export class SweepService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private lastSweep: Date | null = null;

  constructor(
    @Inject(DB) private readonly db: FactDb,
    @Inject(ENV) private readonly env: FacturacionEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(InvoicingService) private readonly invoicing: InvoicingService,
    @Inject(PacService) private readonly pac: PacService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(DunningService) private readonly dunning: DunningService,
    @Inject(TerminationService) private readonly termination: TerminationService,
    @Inject(MethodsService) private readonly methods: MethodsService,
  ) {}

  /** Started after boot, never awaited; tests drive `run` directly. */
  onApplicationBootstrap(): void {
    if (this.env.ENV_NAME === "test") return;
    this.timer = setInterval(() => void this.tick(), this.env.BILLING_SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Phase 7 (CONTRACT §10.1, critique M14): end of the last all-accounts run (interval tick or `/jobs/billing/run`), in
   * memory; set also with `BILLING_ENABLED=false` (the loop keeps ticking), read by `vijor_billing_last_sweep_timestamp_seconds`.
   */
  get lastSweepAt(): Date | null {
    return this.lastSweep;
  }

  /** One interval pass (public for the metrics integration test; never overlaps a running sweep). */
  async tick(): Promise<void> {
    if (this.running) return;
    try {
      await this.run(new Date(), {});
    } catch (err) {
      this.log.error({ err }, "billing sweep failed");
    }
  }

  /**
   * `accountId` = a dev run for one account (holds ignored); otherwise every account except the dev holds (§17 H1b).
   * `BILLING_ENABLED=false` (§17 M11): only `expireSetups` runs; ledgers and subscriptions are kept by the consumers.
   */
  async run(now: Date, opts: { accountId?: string | undefined }): Promise<{ at: string; stages: StageCounts }> {
    const scope: Scope = opts.accountId ? oneAccount(opts.accountId) : await this.settings.defaultScope(this.db);
    const on = this.env.BILLING_ENABLED;
    const stage = async (name: keyof StageCounts, enabled: boolean, fn: () => Promise<number>): Promise<number | "error" | "off"> => {
      if (!enabled) return "off";
      try {
        return await fn();
      } catch (err) {
        this.log.error({ err, stage: name, accountId: opts.accountId }, "billing sweep stage failed");
        return "error";
      }
    };
    this.running = true;
    try {
      const stages: StageCounts = {
        issue: await stage("issue", on, () => this.invoicing.issueDue(now, scope)),
        pac: await stage("pac", on, () => this.pac.submitPac(now, scope)),
        emit: await stage("emit", on, () => this.pac.renderAndEmit(now, scope)),
        charge: await stage("charge", on, () => this.payments.chargeDue(now, scope)),
        pending: await stage("pending", on, () => this.payments.settlePending(now, scope)),
        dunning: await stage("dunning", on, () => this.dunning.dunning(now, scope)),
        suspend: await stage("suspend", on, () => this.dunning.suspendDue(now, scope)),
        reactivate: await stage("reactivate", on, () => this.dunning.reactivateDue(now, scope)),
        close: await stage("close", on, () => this.termination.closeEnded(now, scope)),
        refunds: await stage("refunds", on, () => this.payments.refundsDue(now, scope)),
        expireSetups: await stage("expireSetups", true, () => this.methods.expireSetups(now, scope)),
      };
      // A closing invoice or credit note created in stage 7 is authorized and emitted in the same run.
      if (on && typeof stages.close === "number" && stages.close > 0) {
        await stage("pac", true, () => this.pac.submitPac(now, scope));
        await stage("emit", true, () => this.pac.renderAndEmit(now, scope));
        await stage("charge", true, () => this.payments.chargeDue(now, scope));
        await stage("refunds", true, () => this.payments.refundsDue(now, scope));
      }
      if (!opts.accountId) {
        this.lastSweep = new Date();
        await this.settings.recordSweep(this.lastSweep).catch(() => undefined);
      }
      return { at: now.toISOString(), stages };
    } finally {
      this.running = false;
    }
  }
}
