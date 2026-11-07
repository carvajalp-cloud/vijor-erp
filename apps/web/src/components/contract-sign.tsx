"use client";

import { Button, Checkbox, Field, Input } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { formatDay } from "@/lib/format";
import { t } from "@/lib/t";

interface Props {
  id: string;
  token: string;
  number: string;
  channels: { whatsapp: boolean; email: boolean };
  maskedWhatsapp: string | null;
  maskedEmail: string | null;
}

/** Step 1: ask for the one-time code (WhatsApp or email). Step 2: code + name + acceptance → signed. */
export function ContractSign({ id, token, number, channels, maskedWhatsapp, maskedEmail }: Props) {
  const router = useRouter();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [signed, setSigned] = useState<string | null>(null);
  const s = t.signing;

  async function requestCode(channel: "whatsapp" | "email") {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/contratos/${id}?token=${token}&accion=codigo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel }) });
    const json = (await res.json().catch(() => ({}))) as { to?: string; detail?: string };
    if (res.ok && json.to) setSentTo(json.to);
    else setError(json.detail ?? t.common.errorGeneric);
    setBusy(false);
  }

  async function sign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const field = (k: string) => {
      const v = data.get(k);
      return typeof v === "string" ? v.trim() : "";
    };
    const code = field("code");
    const signerName = field("signerName");
    setCodeError(null);
    setError(null);
    if (!/^\d{6}$/.test(code)) {
      setCodeError(s.codeInvalid);
      return;
    }
    if (signerName.length < 2 || !data.get("accepted")) {
      setError(t.forms.consentRequired);
      return;
    }
    setBusy(true);
    const res = await fetch(`/api/contratos/${id}?token=${token}&accion=firmar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, signerName, accepted: true }) });
    const json = (await res.json().catch(() => ({}))) as { status?: string; signedAt?: string | null; errors?: { path: string; message: string }[] };
    if (res.ok && json.status === "firmado") {
      setSigned(json.signedAt ?? new Date().toISOString());
      router.refresh();
    } else {
      const codeErr = json.errors?.find((x) => x.path === "code");
      if (codeErr) setCodeError(codeErr.message);
      else setError(t.common.errorGeneric);
    }
    setBusy(false);
  }

  if (signed) {
    return (
      <div data-testid="contract-signed">
        <h2 className="text-2xl font-bold text-ink">{s.signed}</h2>
        <p className="mt-2 leading-7 text-muted">{s.signedText.replace("{{number}}", number).replace("{{date}}", formatDay(signed))}</p>
      </div>
    );
  }

  return (
    <div className="space-y-8" data-testid="contract-sign">
      <div>
        <h2 className="text-xl font-bold text-ink">{s.step1}</h2>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          {channels.whatsapp && maskedWhatsapp ? (
            <Button variant="primary" onClick={() => void requestCode("whatsapp")} disabled={busy} data-testid="otp-whatsapp">
              {s.channelWhatsapp.replace("{{masked}}", maskedWhatsapp)}
            </Button>
          ) : null}
          {channels.email && maskedEmail ? (
            <Button variant="secondary" onClick={() => void requestCode("email")} disabled={busy} data-testid="otp-email">
              {s.channelEmail.replace("{{masked}}", maskedEmail)}
            </Button>
          ) : null}
        </div>
        {sentTo ? (
          <p className="mt-3 text-sm text-brand-dark" role="status" data-testid="otp-sent">
            {s.sent.replace("{{to}}", sentTo)}
          </p>
        ) : null}
      </div>
      <form onSubmit={(e) => void sign(e)} noValidate className="space-y-5">
        <h2 className="text-xl font-bold text-ink">{s.step2}</h2>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={s.code} htmlFor="code" required error={codeError ?? undefined}>
            <Input id="code" name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required />
          </Field>
          <Field label={s.signerName} htmlFor="signerName" required>
            <Input id="signerName" name="signerName" autoComplete="name" required />
          </Field>
        </div>
        <div className="flex items-start gap-3">
          <Checkbox id="accepted" name="accepted" />
          <label htmlFor="accepted" className="text-sm text-muted">
            {s.accept}
          </label>
        </div>
        {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
        <Button type="submit" size="lg" disabled={busy} data-testid="sign-button">
          {busy ? t.common.sending : s.sign}
        </Button>
      </form>
    </div>
  );
}
