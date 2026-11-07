import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { type Job, type JobsOptions, Queue, Worker } from "bullmq";
import { Redis } from "ioredis";

import type { BaseEnv } from "../env.js";
import type { Logger } from "../logger.js";
import { ENV, LOGGER } from "../tokens.js";

export type JobHandler<T = unknown> = (data: T, job: Job<T>) => Promise<void>;

/**
 * Delayed and repeatable work on BullMQ/Redis (brief §3). One queue per service
 * (`<service>`), job names distinguish the kind of work. Handlers are idempotent
 * by convention: they re-check state before acting, because a job may run twice.
 *
 *   jobs.define("visit-reminder", async (data) => { ... });
 *   await jobs.schedule("visit-reminder", { visitId }, runAt, `reminder:${visitId}`);
 *   await jobs.every("contracts-daily", "0 6 * * *", {});
 */
@Injectable()
export class JobsService implements OnModuleDestroy {
  private connection: Redis | undefined;
  private queue: Queue | undefined;
  private worker: Worker | undefined;
  private readonly handlers = new Map<string, JobHandler<never>>();

  constructor(
    @Inject(ENV) private readonly env: BaseEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  get enabled(): boolean {
    return !!this.env.REDIS_URL;
  }

  private conn(): Redis {
    if (!this.env.REDIS_URL) throw new Error("REDIS_URL is required for jobs");
    this.connection ??= new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false, lazyConnect: false });
    return this.connection;
  }

  private q(): Queue {
    this.queue ??= new Queue(this.env.SERVICE_NAME, {
      connection: this.conn(),
      defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 5000 }, removeOnComplete: 500, removeOnFail: 1000 },
    });
    return this.queue;
  }

  /** Registers the handler for a job name. The single worker starts with the first definition. */
  define<T>(name: string, handler: JobHandler<T>): void {
    this.handlers.set(name, handler as JobHandler<never>);
    if (!this.enabled || this.worker) return;
    this.worker = new Worker(
      this.env.SERVICE_NAME,
      async (job) => {
        const h = this.handlers.get(job.name);
        if (!h) {
          this.log.warn({ job: job.name }, "no handler for job");
          return;
        }
        await (h as JobHandler<unknown>)(job.data, job);
      },
      { connection: this.conn(), concurrency: 4 },
    );
    this.worker.on("failed", (job, err) => this.log.error({ err, job: job?.name, id: job?.id }, "job failed"));
  }

  async enqueue<T>(name: string, data: T, opts: JobsOptions = {}): Promise<void> {
    if (!this.enabled) return;
    await this.q().add(name, data, opts);
  }

  /** Runs once at `runAt`; `jobId` makes the schedule idempotent (same id = same job). Colons are not allowed by BullMQ. */
  async schedule<T>(name: string, data: T, runAt: Date, jobId: string): Promise<void> {
    if (!this.enabled) return;
    const delay = Math.max(0, runAt.getTime() - Date.now());
    await this.q().add(name, data, { delay, jobId: jobId.replace(/:/g, "-") });
  }

  async cancel(jobId: string): Promise<void> {
    if (!this.enabled) return;
    const job = await this.q().getJob(jobId.replace(/:/g, "-"));
    if (job) await job.remove().catch(() => undefined);
  }

  /** Cron schedule (server time = UTC; Panamá is UTC-5). BullMQ ids must not contain ":". */
  async every(name: string, pattern: string, data: unknown = {}): Promise<void> {
    if (!this.enabled) return;
    await this.q().upsertJobScheduler(`${name}-scheduler`, { pattern }, { name, data });
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
    this.connection?.disconnect();
  }
}
