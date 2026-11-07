"use client";

import { Button, Field, Select, Textarea, buttonClasses } from "@vijor/ui";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { SlaLine } from "@/components/ticket-list";
import { Loading, Notice, type NoticeTone, Panel, Pill } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { findTicket, queueTicketInProgress, queueTicketNote, queueTicketResolve, queuedOps, scopes, useSync } from "@/lib/sync";
import { fill, t } from "@/lib/t";
import { type ResolutionCode, TECHNICIAN_RESOLUTION_CODES, type TicketStatus } from "@/lib/types";

type Message = { tone: NoticeTone; text: string } | null;

const OPEN: ReadonlySet<TicketStatus> = new Set<TicketStatus>(["nuevo", "asignado", "en_proceso", "esperando_cliente", "en_sitio"]);

function isTechnicianCode(value: string): value is ResolutionCode {
  return (TECHNICIAN_RESOLUTION_CODES as readonly string[]).includes(value);
}

/**
 * `/ticket?id=` (CONTRACT §10.1): one of the technician's tickets from the cache, with "Agregar nota", "En proceso"
 * and "Resolver" (código + resumen para el cliente), all queued (§10.4).
 */
export function TicketDetail() {
  const id = useSearchParams().get("id") ?? "";
  const s = useSync();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [note, setNote] = useState("");
  const [code, setCode] = useState<ResolutionCode>(TECHNICIAN_RESOLUTION_CODES[0] ?? "resuelto_en_sitio");
  const [customerSummary, setCustomerSummary] = useState("");
  const [internalNote, setInternalNote] = useState("");

  if (!s.ready) return <Loading />;
  const listed = findTicket(s, id);
  const visits = (s.data?.visits ?? []).filter((v) => v.ticketId === id || v.ticket?.id === id);
  const fromVisit = visits.find((v) => v.ticket)?.ticket ?? null;
  if (!listed && !fromVisit) {
    return (
      <div className="space-y-4">
        <Notice>{t.tickets.notFound}</Notice>
        <a href="/tickets" className={buttonClasses("secondary", "md")}>
          {t.tickets.back}
        </a>
      </div>
    );
  }
  const number = listed?.number ?? fromVisit?.number ?? "";
  const subject = listed?.subject ?? fromVisit?.subject ?? "";
  const status: TicketStatus = listed?.status ?? fromVisit?.status ?? "nuevo";
  const priority = listed?.priority ?? fromVisit?.priority ?? "media";
  const kind = listed?.kind ?? fromVisit?.kind ?? "incidente";
  const company = listed?.company ?? visits[0]?.account?.company ?? visits[0]?.company ?? null;
  const description = fromVisit?.description ?? null;

  const ops = queuedOps(s, scopes.ticket(id));
  const open = OPEN.has(status);
  const resolving = ops.includes("ticket_resolve");
  const canProgress = open && status !== "en_proceso" && !ops.includes("ticket_status") && !resolving;
  const canResolve = open && !resolving;
  const canNote = status !== "cerrado";
  const idle = busy === null;

  async function act(key: string, work: () => Promise<void>): Promise<void> {
    setBusy(key);
    setMessage(null);
    try {
      await work();
      setMessage({ tone: "ok", text: t.tickets.queued });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : t.errors.unknown });
    } finally {
      setBusy(null);
    }
  }

  const addNote = () =>
    act("note", async () => {
      await queueTicketNote(id, note);
      setNote("");
    });
  const progress = () =>
    act("status", async () => {
      await queueTicketInProgress(id);
    });
  const resolve = () =>
    act("resolve", async () => {
      await queueTicketResolve(id, { resolutionCode: code, customerSummary, note: internalNote });
      setCustomerSummary("");
      setInternalNote("");
    });

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-brand-dark">{number}</span>
          <Pill value={status} label={t.tickets.status[status]} />
          <Pill value={priority} label={t.tickets.priority[priority]} />
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t.tickets.kind[kind]}</span>
        </div>
        <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-ink">{subject}</h1>
        <p className="mt-1 text-sm text-muted">{company ?? t.tickets.noCompany}</p>
        {listed ? (
          <div className="mt-2 space-y-1">
            <SlaLine sla={listed.sla} />
            <p className="text-xs text-muted">{fill(t.tickets.openedAt, { when: formatDateTime(listed.openedAt) })}</p>
          </div>
        ) : null}
        {resolving ? <p className="mt-1 text-sm font-semibold text-amber-700">{t.tickets.pendingResolve}</p> : null}
        {ops.includes("ticket_status") ? <p className="mt-1 text-sm font-semibold text-amber-700">{t.tickets.pendingStatus}</p> : null}
      </div>

      {description ? (
        <Panel title={t.tickets.description}>
          <p className="whitespace-pre-wrap text-sm text-ink">{description}</p>
        </Panel>
      ) : null}

      {visits.length ? (
        <Panel title={t.tickets.visits}>
          <ul className="space-y-2">
            {visits.map((v) => (
              <li key={v.id}>
                <a className="flex items-center justify-between gap-2 text-sm font-semibold text-brand underline" href={"/visita?id=" + v.id}>
                  <span>{formatDateTime(v.scheduledAt)}</span>
                  <Pill value={v.status} label={t.visitStatus[v.status]} />
                </a>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

      {canNote ? (
        <Panel title={t.tickets.note}>
          <div className="space-y-3">
            <Field label={t.tickets.noteLabel} htmlFor="ticket-note">
              <Textarea id="ticket-note" value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <Button variant="secondary" disabled={!note.trim() || !idle} onClick={() => void addNote()}>
              {t.tickets.note}
            </Button>
          </div>
        </Panel>
      ) : null}

      {canProgress ? (
        <Button size="lg" className="w-full" disabled={!idle} onClick={() => void progress()}>
          {t.tickets.inProgress}
        </Button>
      ) : null}

      {canResolve ? (
        <Panel title={t.tickets.resolveTitle}>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void resolve();
            }}
          >
            <Field label={t.tickets.resolutionCode} htmlFor="ticket-code">
              <Select
                id="ticket-code"
                value={code}
                onChange={(e) => {
                  if (isTechnicianCode(e.target.value)) setCode(e.target.value);
                }}
              >
                {TECHNICIAN_RESOLUTION_CODES.map((c) => (
                  <option key={c} value={c}>
                    {t.tickets.resolutionCodes[c]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t.tickets.customerSummary} htmlFor="ticket-summary" hint={t.tickets.customerSummaryHint}>
              <Textarea id="ticket-summary" value={customerSummary} maxLength={1000} onChange={(e) => setCustomerSummary(e.target.value)} />
            </Field>
            <Field label={t.tickets.internalNote} htmlFor="ticket-internal">
              <Textarea id="ticket-internal" className="min-h-20" value={internalNote} maxLength={2000} onChange={(e) => setInternalNote(e.target.value)} />
            </Field>
            <Button type="submit" size="lg" className="w-full" disabled={!idle}>
              {t.tickets.resolve}
            </Button>
          </form>
        </Panel>
      ) : null}
    </div>
  );
}
