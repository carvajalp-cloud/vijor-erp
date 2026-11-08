"use client";

import { Button, Field, Input, Select, Textarea } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";

import { problemDetail } from "@/lib/problem-body";
import { t } from "@/lib/t";

/**
 * "Abrir un ticket" (F2): POST /api/tickets with a `clientRequestId` generated in the browser and kept across retries
 * of the same submission (mesa's ledger answers a replay with the same ticket). Opens the new ticket on success.
 */
export function TicketForm({ sites }: { sites: { id: string; name: string }[] }) {
  const router = useRouter();
  const requestId = useRef<string | null>(null);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [siteId, setSiteId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changed = (fn: () => void) => {
    requestId.current = null; // new content = new submission
    fn();
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (subject.trim().length < 3) {
      setError(t("common.invalidData"));
      return;
    }
    requestId.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const res = await fetch("/api/tickets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientRequestId: requestId.current,
          subject: subject.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(siteId ? { siteId } : {}),
        }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (res.status === 401) {
        router.push("/login?callbackUrl=/tickets/nuevo");
        return;
      }
      if (!res.ok || !body || typeof body !== "object" || typeof (body as { id?: unknown }).id !== "string") {
        setError(problemDetail(body) ?? t("common.error"));
        return;
      }
      router.push(`/tickets/${(body as { id: string }).id}?creado=1`);
      router.refresh();
    } catch {
      setError(t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4" data-testid="ticket-form">
      <Field label={t("tickets.form.subject")} htmlFor="subject" required>
        <Input id="subject" name="subject" maxLength={200} minLength={3} required value={subject} onChange={(e) => changed(() => setSubject(e.target.value))} />
      </Field>
      <Field label={t("tickets.form.description")} htmlFor="description">
        <Textarea id="description" name="description" maxLength={4000} value={description} onChange={(e) => changed(() => setDescription(e.target.value))} />
      </Field>
      {sites.length > 0 ? (
        <Field label={t("tickets.form.site")} htmlFor="site">
          <Select id="site" name="site" value={siteId} onChange={(e) => changed(() => setSiteId(e.target.value))}>
            <option value="">{t("tickets.form.noSite")}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {error ? (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy} data-testid="ticket-submit">
        {busy ? t("tickets.form.sending") : t("tickets.form.submit")}
      </Button>
    </form>
  );
}
