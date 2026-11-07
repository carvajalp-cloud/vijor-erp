import { describe, expect, it } from "vitest";

import { type QueueKey, compareQueue, slaUrgency } from "./queue.js";
import { fromPanama } from "./time.js";

const at = (hour: number) => fromPanama(2026, 11, 12, hour);
const key = (k: Partial<QueueKey>): QueueKey => ({ open: true, slaState: "en_curso", priority: "media", openedAt: at(10), ...k });

describe("single queue order (§4.3)", () => {
  it("ranks the SLA badge: incumplido, en_riesgo, the rest", () => {
    expect(slaUrgency("incumplido")).toBe(0);
    expect(slaUrgency("en_riesgo")).toBe(1);
    expect(slaUrgency("en_curso")).toBe(2);
    expect(slaUrgency("pausado")).toBe(2);
    expect(slaUrgency("exento")).toBe(2);
  });

  it("puts open tickets before resolved ones whatever their SLA", () => {
    expect(compareQueue(key({ open: true }), key({ open: false, slaState: "incumplido" }))).toBeLessThan(0);
    expect(compareQueue(key({ open: false }), key({ open: true }))).toBeGreaterThan(0);
  });

  it("then breached, then at risk, then priority, then the oldest", () => {
    expect(compareQueue(key({ slaState: "incumplido" }), key({ slaState: "en_riesgo", priority: "critica" }))).toBeLessThan(0);
    expect(compareQueue(key({ priority: "critica" }), key({ priority: "baja" }))).toBeLessThan(0);
    expect(compareQueue(key({ priority: "baja" }), key({ priority: "alta" }))).toBeGreaterThan(0);
    expect(compareQueue(key({ openedAt: at(8) }), key({ openedAt: at(9) }))).toBeLessThan(0);
    expect(compareQueue(key({}), key({}))).toBe(0);
  });

  it("sorts a mixed list", () => {
    const list: (QueueKey & { id: string })[] = [
      { id: "closed", ...key({ open: false, slaState: "incumplido", priority: "critica" }) },
      { id: "fresh-baja", ...key({ priority: "baja", openedAt: at(8) }) },
      { id: "risk", ...key({ slaState: "en_riesgo", priority: "baja" }) },
      { id: "fresh-alta", ...key({ priority: "alta", openedAt: at(11) }) },
      { id: "breached", ...key({ slaState: "incumplido", priority: "media" }) },
      { id: "fresh-alta-old", ...key({ priority: "alta", openedAt: at(9) }) },
    ];
    expect([...list].sort(compareQueue).map((k) => k.id)).toEqual([
      "breached",
      "risk",
      "fresh-alta-old",
      "fresh-alta",
      "fresh-baja",
      "closed",
    ]);
  });
});
