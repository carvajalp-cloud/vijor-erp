import { EXTRA_QUOTE_STATUS, TICKET_STATUS, dateTime } from "@/lib/format";
import type { TicketEventView } from "@/lib/types";

const txt = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

function label(e: TicketEventView): string {
  switch (e.kind) {
    case "mensaje":
      return e.direction === "in" ? "Mensaje del cliente" : "Respuesta del equipo";
    case "nota":
      return "Nota interna";
    case "estado":
      return "Cambio de estado";
    case "escalado":
      return "Escalamiento";
    case "sla":
      return "SLA incumplido";
    case "visita":
      return "Visita";
    case "adjunto":
      return "Foto adjunta";
    default:
      return "Sistema";
  }
}

function author(e: TicketEventView): string {
  if (e.authorName) return e.authorName;
  return e.authorKind === "cliente" ? "Cliente" : e.authorKind === "sistema" ? "Sistema" : "Equipo Vijor";
}

/** One line of context taken from the event data (mesa decides the data; unknown keys are ignored). */
function detail(e: TicketEventView): string {
  const d = e.data;
  if (e.kind === "estado") {
    const from = txt(d["from"]);
    const to = txt(d["to"]);
    return from && to ? `${TICKET_STATUS[from] ?? from} → ${TICKET_STATUS[to] ?? to}` : "";
  }
  if (e.kind === "escalado") {
    const level = txt(d["level"]);
    const to = txt(d["escalatedTo"]);
    return [level ? `${level} min hábiles` : "", to === "admin" ? "a administración" : to ? "a coordinación" : ""].filter(Boolean).join(" · ");
  }
  if (e.kind === "sla") {
    const k = txt(d["kind"]);
    return k === "sitio" ? "Visita en sitio fuera de plazo" : k === "respuesta" ? "Respuesta fuera de plazo" : "";
  }
  // the booking event of a billable extra visit: the quote is asked right after (A1 §5.4); later quote events carry their own text
  if (e.kind === "visita" && d["billableExtra"] === true) return EXTRA_QUOTE_STATUS[txt(d["extraQuoteStatus"]) || "pendiente"] ?? "";
  if (e.kind === "mensaje" && txt(d["mediaType"])) return `Adjunto: ${txt(d["mediaType"])}`;
  return "";
}

function tone(e: TicketEventView): string {
  if (e.kind === "mensaje") return e.direction === "in" ? "border-line bg-slate-50" : "border-brand/30 bg-brand-soft/60";
  if (e.kind === "nota") return "border-amber-200 bg-amber-50";
  if (e.kind === "escalado" || e.kind === "sla") return "border-red-200 bg-red-50";
  return "border-line bg-white";
}

/** The ticket's single history: customer messages, staff replies, notes, status changes, SLA and visits (at asc). */
export function TicketTimeline({ events }: { events: TicketEventView[] }) {
  if (events.length === 0) return <p className="mt-2 text-sm text-muted">Sin movimientos todavía.</p>;
  return (
    <ol className="mt-3 space-y-3" data-testid="ticket-timeline">
      {events.map((e) => {
        const extra = detail(e);
        return (
          <li key={e.id} data-testid="ticket-event" data-kind={e.kind} className={`rounded-lg border p-3 text-sm ${tone(e)}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">
                {label(e)} <span className="font-normal text-muted">· {author(e)}</span>
              </p>
              <p className="text-xs text-muted">{dateTime(e.at)}</p>
            </div>
            {extra ? <p className="mt-1 text-xs text-muted">{extra}</p> : null}
            {e.body ? <p className="mt-1 whitespace-pre-wrap break-words">{e.body}</p> : null}
          </li>
        );
      })}
    </ol>
  );
}
