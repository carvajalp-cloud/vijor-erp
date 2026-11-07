import { Inject, Injectable } from "@nestjs/common";
import { DB, LOGGER, type Logger } from "@vijor/service-kit";
import { and, eq, inArray } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { activeOfKind } from "../domain/contract.js";
import { periodEnd, periodLabel, periodStart } from "../domain/quota.js";
import { earliestOnsiteStart } from "../domain/sla.js";
import { fmtWhen, whatsappDigits } from "../domain/text.js";
import { ticketRefs } from "../domain/ticket.js";
import type { PreventiveRunResult } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import { AgendaService, type MesaTx } from "./agenda.service.js";
import { QuotaService } from "./quota.service.js";
import type { AccountRow, ContractRow } from "./read-model.service.js";
import { SlaService } from "./sla.service.js";
import { LOCK_PREVENTIVE, type MesaDb, xactLock } from "./support.js";
import { TicketsService } from "./tickets.service.js";
import { VisitsService } from "./visits.service.js";

/** Test data prefix (C10): accounts named like this are fixtures replayed from other services' test runs. */
const TEST_PREFIX = "TEST ";

type Outcome =
  | { kind: "booked"; visit: PreventiveRunResult["visits"][number] }
  | { kind: "remote" }
  | { kind: "ya_existe" | "cupo_agotado" | "sin_cupo" };

/**
 * Monthly preventive visit (F7, decision 29, N38): one SLA-exempt `mantenimiento` ticket per
 * account and period (key `preventiva:<accountId>:<YYYY-MM>` under lock 7303), with a preventive
 * visit inside the period when a site has on-site coverage. Never books an extra visit; a second
 * run for the same period creates nothing.
 */
@Injectable()
export class PreventiveService {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(AgendaService) private readonly agenda: AgendaService,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(VisitsService) private readonly visits: VisitsService,
    @Inject(QuotaService) private readonly quota: QuotaService,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** `PreventiveService.run(period, now, { accountId? })`: one transaction per eligible account. */
  async run(period: string, now = new Date(), opts: { accountId?: string | undefined } = {}): Promise<PreventiveRunResult> {
    const result: PreventiveRunResult = { period, booked: 0, remoteOnly: 0, skipped: { cupo_agotado: 0, sin_cupo: 0, ya_existe: 0 }, visits: [] };
    const start = periodStart(period);
    const eligible = await this.db.transaction(async (tx) => {
      const accounts = await tx
        .select()
        .from(schema.accountRm)
        .where(and(eq(schema.accountRm.status, "activo"), opts.accountId ? eq(schema.accountRm.accountId, opts.accountId) : undefined));
      if (accounts.length === 0) return [];
      const contracts = await tx
        .select()
        .from(schema.contractRm)
        .where(
          inArray(
            schema.contractRm.accountId,
            accounts.map((a) => a.accountId),
          ),
        );
      // Active at the first instant of the period and started on or before it (an account onboarded during the month waits for the next one).
      return accounts.flatMap((account) => {
        // Automatic runs (cron, catch-up) never book test fixtures (C10 prefix); an explicit accountId always runs.
        if (!opts.accountId && account.company.startsWith(TEST_PREFIX)) return [];
        const contract = activeOfKind(
          contracts.filter((c) => c.accountId === account.accountId),
          "soporte",
          start,
        );
        return contract && contract.visitsIncluded > 0 && contract.startAt <= start ? [{ account, contract }] : [];
      });
    });
    for (const { account, contract } of eligible) {
      try {
        const outcome = await this.db.transaction((tx) => this.bookOne(tx, account, contract, period, now));
        if (outcome.kind === "booked") {
          result.booked++;
          result.visits.push(outcome.visit);
        } else if (outcome.kind === "remote") result.remoteOnly++;
        else result.skipped[outcome.kind]++;
      } catch (err) {
        this.log.error({ err, accountId: account.accountId, period }, "preventive booking failed");
      }
    }
    if (eligible.length > 0) this.log.info({ ...result, visits: result.visits.length }, "preventive visits run");
    return result;
  }

  private async bookOne(tx: MesaTx, account: AccountRow, contract: ContractRow, period: string, now: Date): Promise<Outcome> {
    const key = ticketRefs.preventiva(account.accountId, period);
    await xactLock(tx, LOCK_PREVENTIVE, key);
    const [existing] = await tx.select({ id: schema.tickets.id }).from(schema.tickets).where(eq(schema.tickets.externalRef, key)).limit(1);
    if (existing) return { kind: "ya_existe" };
    const start = periodStart(period);
    const q = await this.quota.lockForBooking(tx, account.accountId, period, start, now);
    if (q.committed >= q.row.included) return { kind: "cupo_agotado" };
    const site = account.sites.find((s) => s.onsiteCoverage);
    const label = periodLabel(period);
    const ticket = await this.tickets.createTicket(
      tx,
      {
        id: uuidv7(),
        channel: "manual",
        kind: "mantenimiento",
        priority: "baja",
        subject: site ? `Mantenimiento preventivo — ${label}` : `Mantenimiento preventivo remoto — ${label}`,
        description: site
          ? `Visita preventiva mensual incluida en el plan (${label}).`
          : `Mantenimiento preventivo remoto de ${label}: la cuenta no tiene sedes con visitas en sitio.`,
        accountId: account.accountId,
        contractId: contract.contractId,
        siteId: site?.siteId ?? null,
        externalRef: key,
        notifyCustomer: false,
        classification: { rule: "mantenimiento:preventiva", auto: true },
        openedAt: now,
        slaExempt: true,
        correlationId: uuidv7(),
        createdBy: "preventiva",
      },
      [{ kind: "sistema", body: `Mantenimiento preventivo de ${label}` }],
      { actor: { kind: "system" } },
      now,
    );
    if (!ticket) return { kind: "ya_existe" };
    if (!site) return { kind: "remote" };
    const cal = await this.sla.calendar(tx);
    const first = earliestOnsiteStart("preventiva", now, cal);
    const earliest = first > start ? first : start;
    const customerWhatsapp = whatsappDigits(account.whatsapp);
    const contactName = account.contacts[0]?.name;
    const input = {
      kind: "preventiva" as const,
      ticketId: ticket.id,
      ticketNumber: ticket.number,
      accountId: account.accountId,
      siteId: site.siteId,
      siteName: site.name,
      ...(customerWhatsapp ? { customerWhatsapp } : {}),
      ...(contactName ? { contactName } : {}),
      earliest,
      until: periodEnd(period),
      address: site.address,
      durationMin: cal.cfg.visitDurationMin,
      billableExtra: false,
      period,
      correlationId: ticket.correlationId,
    };
    let r = await this.agenda.reserve(tx, input, now);
    if (!r.ok) r = await this.agenda.reserve(tx, input, now); // one retry after a concurrent booking of the same slot
    if (!r.ok) {
      await this.tickets.addSystemEvent(tx, ticket.id, { kind: "visita", body: `Sin cupo para la visita preventiva de ${label}` }, now);
      return { kind: "sin_cupo" };
    }
    await this.tickets.addSystemEvent(
      tx,
      ticket.id,
      { kind: "visita", body: `Visita preventiva agendada para el ${fmtWhen(r.startAt)}`, data: { visitId: r.visitId } },
      now,
    );
    this.visits.scheduleWatch(r.visitId, r.startAt);
    return {
      kind: "booked",
      visit: { accountId: account.accountId, ticketId: ticket.id, visitId: r.visitId, scheduledAt: r.startAt.toISOString() },
    };
  }
}
