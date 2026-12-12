"use client";

import { Button, buttonClasses } from "@vijor/ui";
import { useEffect, useRef, useState } from "react";

import { formatDay, formatRange, formatTime, whatsappLink } from "@/documentos/lib/format";
import { t } from "@/documentos/lib/t";
import type { VisitStatus as Status } from "@/documentos/lib/ventas";

/** Follows the saga: polls the request until mesa confirms or rejects (normally < 1 s), then stops. */
export function VisitStatus({ id, token, whatsapp }: { id: string; token: string; whatsapp: string }) {
  const [data, setData] = useState<Status | null>(null);
  const [polls, setPolls] = useState(0);
  const [gone, setGone] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const s = t.booking.status;

  useEffect(() => {
    let active = true;
    const stop = () => {
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
    const tick = async () => {
      const res = await fetch(`/api/visitas/${id}?token=${token}`, { cache: "no-store" });
      if (!active) return;
      if (res.status === 404) {
        setGone(true);
        stop();
        return;
      }
      if (res.ok) {
        const next = (await res.json()) as Status;
        setData(next);
        if (next.status !== "solicitada") stop();
      }
      setPolls((n) => n + 1);
    };
    void tick();
    timer.current = setInterval(() => void tick(), 1500);
    return () => {
      active = false;
      stop();
    };
  }, [id, token]);

  async function cancel() {
    if (!window.confirm(s.cancelConfirm)) return;
    const res = await fetch(`/api/visitas/${id}?token=${token}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: "{}" });
    if (res.ok) setData((d) => (d ? { ...d, status: "cancelada" } : d));
  }

  if (gone) return <p className="text-muted">{t.booking.unavailable}</p>;
  if (!data) return <p className="text-muted" aria-live="polite">{s.solicitada}</p>;

  return (
    <div className="space-y-6" data-testid="visit-status" data-status={data.status} aria-live="polite">
      {data.status === "solicitada" ? (
        <>
          <p className="text-lg text-muted">{s.solicitada}</p>
          {polls > 10 ? <p className="text-sm text-muted">{s.pendingLong}</p> : null}
        </>
      ) : null}
      {data.status === "confirmada" && data.startAt ? (
        <>
          <p className="text-2xl font-bold text-ink">{s.confirmada}</p>
          <p className="text-lg text-muted">
            {s.confirmadaText
              .replace("{technician}", data.technicianName ?? t.company.name)
              .replace("{day}", formatDay(data.startAt))
              .replace("{range}", formatRange(data.startAt, data.durationMin))
              .replace("{address}", data.address)}
          </p>
          <p className="text-sm text-muted">{s.keepLink}</p>
          <Button variant="secondary" onClick={() => void cancel()}>
            {s.cancel}
          </Button>
        </>
      ) : null}
      {data.status === "rechazada" ? (
        <>
          <p className="text-2xl font-bold text-ink">{s.rechazada}</p>
          {data.nextAvailableAt ? (
            <p className="text-lg text-muted">{s.rechazadaText.replace("{day}", formatDay(data.nextAvailableAt)).replace("{time}", formatTime(data.nextAvailableAt))}</p>
          ) : null}
          <a href={whatsappLink(whatsapp, s.rebookWhatsapp)} className={buttonClasses("primary")} data-testid="visit-rebook">
            {s.rebook}
          </a>
        </>
      ) : null}
      {data.status === "cancelada" ? (
        <>
          <p className="text-2xl font-bold text-ink">{s.cancelada}</p>
          <a href={whatsappLink(whatsapp, s.rebookWhatsapp)} className={buttonClasses("primary")} data-testid="visit-rebook">
            {s.rebook}
          </a>
        </>
      ) : null}
    </div>
  );
}
