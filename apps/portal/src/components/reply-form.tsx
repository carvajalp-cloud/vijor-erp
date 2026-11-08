"use client";

import { Button, Textarea } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";

import { problemCode, problemDetail } from "@/lib/problem-body";
import { t } from "@/lib/t";

/** "Responder" (F2): POST /api/tickets/<id>/mensajes; 409 `ticket_closed` shows the closed note. */
export function ReplyForm({ ticketId }: { ticketId: string }) {
  const router = useRouter();
  const requestId = useRef<string | null>(null);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!body.trim()) return;
    requestId.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/mensajes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientRequestId: requestId.current, body: body.trim() }),
      });
      const answer: unknown = await res.json().catch(() => null);
      if (res.status === 401) {
        router.push(`/login?callbackUrl=/tickets/${ticketId}`);
        return;
      }
      if (!res.ok) {
        setError(problemCode(answer) === "ticket_closed" ? t("tickets.closedNote") : (problemDetail(answer) ?? t("common.error")));
        return;
      }
      requestId.current = null;
      setBody("");
      router.refresh();
    } catch {
      setError(t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3" data-testid="reply-form">
      <label htmlFor="reply" className="sr-only">
        {t("tickets.reply")}
      </label>
      <Textarea
        id="reply"
        name="reply"
        maxLength={4000}
        placeholder={t("tickets.replyPlaceholder")}
        value={body}
        onChange={(e) => {
          requestId.current = null;
          setBody(e.target.value);
        }}
      />
      {error ? (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy || !body.trim()} data-testid="reply-submit">
        {t("tickets.reply")}
      </Button>
    </form>
  );
}
