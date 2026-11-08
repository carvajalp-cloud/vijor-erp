import { Injectable } from "@nestjs/common";

/**
 * Phase 7 (CONTRACT §4.4): a dependency-free Prometheus registry. Every service exposes it at `GET /metrics`
 * (outside `/api`, text format 0.0.4). Services add their own gauges with `register` in `onModuleInit`.
 */
export type MetricType = "gauge" | "counter";

export interface MetricSample {
  labels?: Readonly<Record<string, string>> | undefined;
  value: number;
}

export interface MetricDef {
  /** Must match /^vijor_[a-z0-9_]+$/ (register throws otherwise). */
  name: string;
  help: string;
  type: MetricType;
  collect: () => number | readonly MetricSample[] | Promise<number | readonly MetricSample[]>;
}

export interface MetricSeries {
  def: Pick<MetricDef, "name" | "help" | "type">;
  samples: readonly MetricSample[];
}

export const METRIC_NAME = /^vijor_[a-z0-9_]+$/;
/** Each `collect` gets this long per scrape; a slower or failing one is omitted from that scrape. */
export const METRIC_COLLECT_TIMEOUT_MS = 2_000;
export const COLLECT_ERRORS_METRIC = "vijor_metrics_collect_errors_total";

function escapeHelp(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\n/g, "\\n");
}

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function formatLabels(labels: Readonly<Record<string, string>> | undefined): string {
  if (!labels) return "";
  const keys = Object.keys(labels).sort();
  if (keys.length === 0) return "";
  return `{${keys.map((k) => `${k}="${escapeLabelValue(labels[k] ?? "")}"`).join(",")}}`;
}

function formatValue(value: number): string {
  if (Number.isNaN(value)) return "NaN";
  if (value === Number.POSITIVE_INFINITY) return "+Inf";
  if (value === Number.NEGATIVE_INFINITY) return "-Inf";
  return String(value);
}

/**
 * Pure: Prometheus text format 0.0.4. Series sorted by name, sample lines sorted, label keys sorted;
 * `# HELP` / `# TYPE` are printed even for a series without samples.
 */
export function renderPrometheus(series: readonly MetricSeries[]): string {
  const sorted = [...series].sort((a, b) => (a.def.name < b.def.name ? -1 : a.def.name > b.def.name ? 1 : 0));
  const lines: string[] = [];
  for (const { def, samples } of sorted) {
    lines.push(`# HELP ${def.name} ${escapeHelp(def.help)}`, `# TYPE ${def.name} ${def.type}`);
    lines.push(...samples.map((s) => `${def.name}${formatLabels(s.labels)} ${formatValue(s.value)}`).sort());
  }
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

function labelKey(labels: Readonly<Record<string, string>> | undefined): string {
  if (!labels) return "";
  return JSON.stringify(Object.keys(labels).sort().map((k) => [k, labels[k]]));
}

function normalize(result: number | readonly MetricSample[]): readonly MetricSample[] {
  return typeof result === "number" ? [{ value: result }] : result;
}

async function withTimeout<T>(work: () => T | Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`collect timed out after ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type CounterFn = (labels?: Record<string, string>, by?: number) => void;

@Injectable()
export class MetricsRegistry {
  private readonly defs = new Map<string, MetricDef>();
  /** In-process counters (rendered after the collected metrics, so this scrape's collect errors show up). */
  private readonly counters = new Map<string, { fn: CounterFn; values: Map<string, MetricSample> }>();
  private readonly collectErrors: CounterFn;

  constructor() {
    this.collectErrors = this.counter(COLLECT_ERRORS_METRIC, "Metric collections that failed or timed out, by metric.");
  }

  /** Adds a metric. A name outside /^vijor_[a-z0-9_]+$/ or a duplicate name throws. */
  register(def: MetricDef): void {
    if (!METRIC_NAME.test(def.name)) throw new Error(`invalid metric name "${def.name}" (expected /^vijor_[a-z0-9_]+$/)`);
    if (this.defs.has(def.name)) throw new Error(`metric "${def.name}" is already registered`);
    this.defs.set(def.name, def);
  }

  /**
   * An in-process counter; returns its increment function. Asking again for the same counter returns the same
   * function (a name already used by `register` throws). Negative or non-finite increments are ignored.
   */
  counter(name: string, help: string): CounterFn {
    const existing = this.counters.get(name);
    if (existing) return existing.fn;
    const values = new Map<string, MetricSample>();
    const fn: CounterFn = (labels, by = 1) => {
      if (!Number.isFinite(by) || by < 0) return;
      const key = labelKey(labels);
      const current = values.get(key);
      if (current) current.value += by;
      else values.set(key, { labels: labels ? { ...labels } : undefined, value: by });
    };
    this.register({ name, help, type: "counter", collect: () => [...values.values()].map((s) => ({ labels: s.labels, value: s.value })) });
    this.counters.set(name, { fn, values });
    return fn;
  }

  has(name: string): boolean {
    return this.defs.has(name);
  }

  /** Collects every metric (2-s timeout each); a failing one is omitted and counted in vijor_metrics_collect_errors_total{metric}. */
  async render(): Promise<string> {
    const collected = [...this.defs.values()].filter((d) => !this.counters.has(d.name));
    const series: MetricSeries[] = [];
    const results = await Promise.all(
      collected.map(async (def) => {
        try {
          return { def, samples: normalize(await withTimeout(def.collect, METRIC_COLLECT_TIMEOUT_MS)) };
        } catch {
          this.collectErrors({ metric: def.name });
          return undefined;
        }
      }),
    );
    for (const r of results) if (r) series.push(r);
    for (const name of this.counters.keys()) {
      const def = this.defs.get(name);
      if (def) series.push({ def, samples: normalize(await def.collect()) });
    }
    return renderPrometheus(series);
  }
}
