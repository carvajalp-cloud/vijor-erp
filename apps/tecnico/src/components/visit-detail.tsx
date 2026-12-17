"use client";

import { Button, Field, Input, Textarea, buttonClasses } from "@vijor/ui";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { EquipmentSection } from "@/components/equipment-section";
import { SignaturePad } from "@/components/signature-pad";
import { pendingVisitText } from "@/components/today-view";
import { ExtraQuoteBadge, Loading, Notice, type NoticeTone, Panel, Pill } from "@/components/ui";
import { formatDateTime, mapLink, telLink, waLink } from "@/lib/format";
import {
  captureGeo,
  findVisit,
  ownItems,
  queueCheckin,
  queueDepart,
  queueCheckout,
  queueNoShow,
  queuePhoto,
  queueVisitNote,
  queuedOps,
  scopes,
  useSync,
} from "@/lib/sync";
import { fill, t } from "@/lib/t";
import type { MeVisit } from "@/lib/types";

type Message = { tone: NoticeTone; text: string } | null;

/** Plan B: the installation checklist (same codes as mesa's INSTALL_CHECKS). */
const INSTALL_CHECKS = [
  { code: "internet", label: "Conexión a internet verificada en el sitio" },
  { code: "wifi", label: "Wi-Fi verificado en las áreas acordadas" },
  { code: "equipos", label: "Equipos instalados, encendidos y etiquetados" },
  { code: "servicios", label: "Servicios contratados configurados y probados" },
  { code: "accesos", label: "Accesos y credenciales entregados al cliente" },
  { code: "soporte", label: "Se explicó cómo pedir soporte (WhatsApp, portal y horario)" },
] as const;

const CLOSED: ReadonlySet<string> = new Set(["hecha", "no_show", "cancelada"]);

function Contacts({ visit }: { visit: MeVisit }) {
  const contacts = visit.account?.contacts ?? [];
  const whatsapp = visit.account?.whatsapp ? waLink(visit.account.whatsapp) : null;
  if (contacts.length === 0 && !whatsapp) return <p className="text-sm text-muted">{t.visit.noContacts}</p>;
  return (
    <ul className="space-y-3">
      {contacts.map((c, i) => {
        const wa = c.phone ? waLink(c.phone) : null;
        return (
          <li key={`${c.name}-${i}`} className="text-sm">
            <p className="font-semibold text-ink">
              {c.name}
              {c.role ? <span className="font-normal text-muted"> · {c.role}</span> : null}
            </p>
            <div className="mt-1 flex flex-wrap gap-3">
              {c.phone ? (
                <a className="font-semibold text-brand underline" href={telLink(c.phone)}>
                  {t.visit.call} {c.phone}
                </a>
              ) : null}
              {wa ? (
                <a className="font-semibold text-brand underline" href={wa} target="_blank" rel="noopener noreferrer">
                  {t.visit.whatsapp}
                </a>
              ) : null}
              {c.email ? (
                <a className="text-brand underline" href={`mailto:${c.email}`}>
                  {c.email}
                </a>
              ) : null}
            </div>
          </li>
        );
      })}
      {whatsapp ? (
        <li className="text-sm">
          <a className="font-semibold text-brand underline" href={whatsapp} target="_blank" rel="noopener noreferrer">
            {t.visit.whatsapp} {visit.account?.company}
          </a>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * `/visita?id=` (CONTRACT §10.1): the visit from the IndexedDB cache and every write the technician makes on site.
 * Each button only queues the change (§10.4); the replay sends it to mesa now or when the signal comes back.
 */
export function VisitDetail() {
  const id = useSearchParams().get("id") ?? "";
  const s = useSync();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [summary, setSummary] = useState("");
  const [signerName, setSignerName] = useState("");
  const [signerId, setSignerId] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [absent, setAbsent] = useState(false);
  // Plan B: installation checklist of the acta
  const [checks, setChecks] = useState<ReadonlySet<string>>(new Set());
  const [padKey, setPadKey] = useState(0);
  const [note, setNote] = useState("");
  const [noShowNote, setNoShowNote] = useState("");

  if (!s.ready) return <Loading />;
  const visit = findVisit(s, id);
  if (!visit) {
    return (
      <div className="space-y-4">
        <Notice>{t.visit.notFound}</Notice>
        <a href="/" className={buttonClasses("secondary", "md")}>
          {t.visit.back}
        </a>
      </div>
    );
  }
  const v = visit;

  const ops = queuedOps(s, scopes.visit(v.id));
  const closed = CLOSED.has(v.status);
  const ended = v.checkoutAt !== null || ops.includes("checkout") || ops.includes("no_show");
  const arrived = v.checkinAt !== null || ops.includes("checkin");
  const canCheckin = !closed && !arrived && !ops.includes("no_show");
  const canDepart = v.status === "confirmada" && !arrived && !ops.includes("depart") && !ops.includes("no_show");
  const canCheckout = !closed && arrived && !ended;
  const canNoShow = !closed && !arrived && !ended;
  const queuedPhotos = ownItems(s).filter((i) => i.scope === scopes.visit(v.id) && i.op === "photo").length;
  const pending = pendingVisitText(ops);
  const idle = busy === null;

  async function act(key: string, work: () => Promise<Message>): Promise<void> {
    setBusy(key);
    setMessage(null);
    try {
      setMessage(await work());
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : t.errors.unknown });
    } finally {
      setBusy(null);
    }
  }

  const checkin = () =>
    act("checkin", async () => {
      const geo = await captureGeo();
      await queueCheckin(v.id, geo);
      return geo ? { tone: "ok", text: t.visit.queued } : { tone: "warn", text: t.visit.noGeo };
    });
  const depart = () =>
    act("depart", async () => {
      await queueDepart(v.id);
      return { tone: "ok", text: t.visit.departDone };
    });
  const checkout = () =>
    act("checkout", async () => {
      if (!absent && !signature) return { tone: "error", text: t.visit.signMissing };
      if (!absent && signerName.trim().length < 2) return { tone: "error", text: t.visit.signerMissing };
      await queueCheckout(v.id, {
        summary,
        ...(absent ? { customerAbsent: true } : { signature: { name: signerName.trim(), idNumber: signerId.trim() || undefined, image: signature! } }),
        ...(v.kind === "instalacion" ? { checklist: [...checks] } : {}),
      });
      setSummary("");
      setSignerName("");
      setSignerId("");
      setSignature(null);
      setAbsent(false);
      setPadKey((k) => k + 1);
      return { tone: "ok", text: t.visit.queued };
    });
  const noShow = () => {
    if (!window.confirm(t.visit.noShowConfirm)) return;
    void act("no-show", async () => {
      await queueNoShow(v.id, noShowNote);
      setNoShowNote("");
      return { tone: "ok", text: t.visit.queued };
    });
  };
  const addNote = () =>
    act("note", async () => {
      await queueVisitNote(v.id, note);
      setNote("");
      return { tone: "ok", text: t.visit.queued };
    });
  const takePhoto = (file: File) =>
    act("photo", async () => {
      await queuePhoto(v.id, file);
      return { tone: "ok", text: t.visit.photoQueued };
    });

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Pill value={v.status} label={t.visitStatus[v.status]} />
          <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t.visitKind[v.kind]}</span>
          <ExtraQuoteBadge visit={v} />
        </div>
        <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-ink">{v.account?.company ?? v.company ?? t.visit.noCompany}</h1>
        <p className="mt-1 text-sm text-muted">
          {fill(t.visit.scheduledAt, { when: formatDateTime(v.scheduledAt) })} · {fill(t.visit.duration, { n: v.durationMin })}
        </p>
        {pending ? <p className="mt-1 text-sm font-semibold text-amber-700">{pending}</p> : null}
      </div>

      <Panel title={t.visit.address}>
        <p className="text-sm text-ink">{v.address}</p>
        {v.site && v.site.address !== v.address ? <p className="text-sm text-muted">{v.site.name}</p> : null}
        <a className="mt-2 inline-block text-sm font-semibold text-brand underline" href={mapLink(v.address)} target="_blank" rel="noopener noreferrer">
          {t.visit.openMap}
        </a>
      </Panel>

      <Panel title={t.visit.contacts}>
        <Contacts visit={v} />
      </Panel>

      {v.ticket ? (
        <Panel title={t.visit.ticket}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-brand-dark">{v.ticket.number}</span>
            <Pill value={v.ticket.status} label={t.tickets.status[v.ticket.status]} />
            <Pill value={v.ticket.priority} label={t.tickets.priority[v.ticket.priority]} />
          </div>
          <p className="mt-1 font-semibold text-ink">{v.ticket.subject}</p>
          {v.ticket.description ? <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{v.ticket.description}</p> : null}
          <a className="mt-2 inline-block text-sm font-semibold text-brand underline" href={"/ticket?id=" + v.ticket.id}>
            {t.visit.openTicket}
          </a>
        </Panel>
      ) : null}

      <Panel title={t.visit.actions}>
        <dl className="mb-3 grid grid-cols-2 gap-2 text-sm">
          <div>
            <dt className="text-muted">{t.visit.checkinAt}</dt>
            <dd className="font-semibold text-ink">
              {v.checkinAt ? formatDateTime(v.checkinAt) : ops.includes("checkin") ? t.equipment.pending : t.visit.notYet}
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t.visit.checkoutAt}</dt>
            <dd className="font-semibold text-ink">
              {v.checkoutAt ? formatDateTime(v.checkoutAt) : ops.includes("checkout") ? t.equipment.pending : t.visit.notYet}
            </dd>
          </div>
        </dl>
        <div className="space-y-3">
          {canDepart ? (
            <Button data-testid="depart" size="lg" variant="secondary" className="w-full" disabled={!idle} onClick={() => void depart()}>
              {t.visit.depart}
            </Button>
          ) : v.status === "en_camino" || ops.includes("depart") ? (
            <p className="text-center text-sm text-muted">{t.visit.onTheWay}</p>
          ) : null}
          <Button data-testid="checkin" size="lg" className="w-full" disabled={!canCheckin || !idle} onClick={() => void checkin()}>
            {busy === "checkin" ? t.visit.locating : t.visit.checkin}
          </Button>
          <Field label={t.visit.summary} htmlFor="visit-summary">
            <Textarea id="visit-summary" value={summary} maxLength={2000} disabled={!canCheckout} onChange={(e) => setSummary(e.target.value)} />
          </Field>
          {canCheckout && v.kind === "instalacion" ? (
            <div className="space-y-2 rounded-lg border border-line p-3" data-testid="install-checklist">
              <p className="text-sm font-semibold text-ink">{t.visit.checklistTitle}</p>
              <p className="text-xs text-muted">{t.visit.checklistHint}</p>
              {INSTALL_CHECKS.map((c) => (
                <label key={c.code} className="flex min-h-12 items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={checks.has(c.code)}
                    onChange={(e) =>
                      setChecks((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(c.code);
                        else next.delete(c.code);
                        return next;
                      })
                    }
                  />
                  {c.label}
                </label>
              ))}
            </div>
          ) : null}
          {canCheckout ? (
            <div className="space-y-3 rounded-lg border border-line p-3">
              <p className="text-sm font-semibold text-ink">{t.visit.signTitle}</p>
              <p className="text-xs text-muted">{t.visit.signHint}</p>
              <label className="flex min-h-12 items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5" checked={absent} onChange={(e) => setAbsent(e.target.checked)} />
                {t.visit.customerAbsent}
              </label>
              {absent ? null : (
                <>
                  <SignaturePad key={padKey} onChange={setSignature} />
                  <Field label={t.visit.signerName} htmlFor="visit-signer">
                    <Input id="visit-signer" value={signerName} maxLength={120} autoComplete="off" onChange={(e) => setSignerName(e.target.value)} />
                  </Field>
                  <Field label={t.visit.signerId} htmlFor="visit-signer-id">
                    <Input id="visit-signer-id" value={signerId} maxLength={30} inputMode="text" autoComplete="off" onChange={(e) => setSignerId(e.target.value)} />
                  </Field>
                </>
              )}
            </div>
          ) : null}
          <Button data-testid="checkout" size="lg" className="w-full" disabled={!canCheckout || !idle} onClick={() => void checkout()}>
            {t.visit.checkout}
          </Button>
          {canNoShow ? (
            <details className="rounded-lg border border-line p-3">
              <summary className="cursor-pointer text-sm font-semibold text-ink">{t.visit.noShow}</summary>
              <div className="mt-3 space-y-3">
                <Field label={t.visit.noShowNote} htmlFor="visit-noshow">
                  <Textarea id="visit-noshow" className="min-h-20" value={noShowNote} maxLength={500} onChange={(e) => setNoShowNote(e.target.value)} />
                </Field>
                <Button variant="secondary" disabled={!idle} onClick={noShow}>
                  {t.visit.noShowSubmit}
                </Button>
              </div>
            </details>
          ) : null}
        </div>
        {message ? (
          <div className="mt-3">
            <Notice tone={message.tone}>{message.text}</Notice>
          </div>
        ) : null}
      </Panel>

      <Panel title={t.visit.notesAndPhotos}>
        <div className="space-y-3">
          <Field label={t.visit.noteLabel} htmlFor="visit-note">
            <Textarea id="visit-note" value={note} maxLength={2000} placeholder={t.visit.notePlaceholder} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!note.trim() || !idle} onClick={() => void addNote()}>
              {t.visit.note}
            </Button>
            <label className={buttonClasses("secondary", "md", idle ? "cursor-pointer" : "pointer-events-none opacity-50")}>
              {t.visit.photo}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                disabled={!idle}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void takePhoto(file);
                }}
              />
            </label>
          </div>
          <p className="text-xs text-muted">
            {fill(t.visit.photosSent, { n: v.photos.length })}
            {queuedPhotos > 0 ? ` · ${fill(t.visit.photosPending, { n: queuedPhotos })}` : ""}
          </p>
          {v.notes ? (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t.visit.existingNotes}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{v.notes}</p>
            </div>
          ) : null}
        </div>
      </Panel>

      {v.accountId ? <EquipmentSection accountId={v.accountId} visitId={v.id} siteId={v.siteId} equipment={v.equipment} /> : null}
    </div>
  );
}
