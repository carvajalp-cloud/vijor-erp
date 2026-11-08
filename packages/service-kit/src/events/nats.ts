import {
  AckPolicy,
  DeliverPolicy,
  RetentionPolicy,
  StorageType,
  connect,
  nanos,
  type JetStreamManager,
  type NatsConnection,
} from "nats";

import type { Logger } from "../logger.js";

export const STREAM_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const STREAM_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const CONSUMER_MAX_DELIVER = 10;

/** Phase 7 (D29): optional NATS user/password (staging/prod); both or none. Never logged. */
export interface NatsCredentials {
  user?: string | undefined;
  pass?: string | undefined;
}

export async function connectNats(url: string, name: string, log: Logger, credentials: NatsCredentials = {}): Promise<NatsConnection> {
  const { user, pass } = credentials;
  const nc = await connect({
    servers: url,
    name,
    reconnect: true,
    maxReconnectAttempts: -1,
    waitOnFirstConnect: true,
    ...(user && pass ? { user, pass } : {}),
  });
  log.info({ server: nc.getServer(), authenticated: !!(user && pass) }, "nats connected");
  const noteworthy: string[] = ["disconnect", "reconnect", "error"];
  void (async () => {
    for await (const s of nc.status()) {
      if (noteworthy.includes(s.type)) log.warn({ status: s.type }, "nats status");
    }
  })();
  return nc;
}

/** ADR-0003: one stream per module, `<module>.>`. Idempotent. */
export async function ensureStream(jsm: JetStreamManager, name: string, subjects: string[], log: Logger): Promise<void> {
  try {
    await jsm.streams.info(name);
  } catch {
    await jsm.streams.add({
      name,
      subjects,
      storage: StorageType.File,
      retention: RetentionPolicy.Limits,
      max_age: nanos(STREAM_MAX_AGE_MS),
      max_bytes: STREAM_MAX_BYTES,
      duplicate_window: nanos(2 * 60 * 1000),
      num_replicas: 1,
    });
    log.info({ stream: name, subjects }, "jetstream stream created");
  }
}

/** Durable pull consumer `<service>-on-<module>` filtered to the subjects the service handles. */
export async function ensureConsumer(
  jsm: JetStreamManager,
  stream: string,
  durable: string,
  filterSubjects: string[],
  log: Logger,
): Promise<void> {
  const config = {
    durable_name: durable,
    ack_policy: AckPolicy.Explicit,
    deliver_policy: DeliverPolicy.All,
    filter_subjects: filterSubjects,
    max_deliver: CONSUMER_MAX_DELIVER,
    ack_wait: nanos(30_000),
    max_ack_pending: 100,
  };
  try {
    const info = await jsm.consumers.info(stream, durable);
    const current = [...(info.config.filter_subjects ?? [info.config.filter_subject ?? ""])].sort().join(",");
    if (current !== [...filterSubjects].sort().join(",")) {
      await jsm.consumers.update(stream, durable, { filter_subjects: filterSubjects });
      log.info({ stream, durable, filterSubjects }, "jetstream consumer updated");
    }
  } catch {
    await jsm.consumers.add(stream, config);
    log.info({ stream, durable, filterSubjects }, "jetstream consumer created");
  }
}
