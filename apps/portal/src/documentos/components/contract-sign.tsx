"use client";

import { Button, Checkbox, Field, Input, Select } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { formatDay } from "@/documentos/lib/format";
import { t } from "@/documentos/lib/t";

const ID_TYPES = ["cedula", "pasaporte", "ruc"] as const;
type IdType = (typeof ID_TYPES)[number];

interface Props {
  id: string;
  token: string;
  number: string;
  company: string;
  channels: { whatsapp: boolean; email: boolean };
  maskedWhatsapp: string | null;
  maskedEmail: string | null;
  /** A1 (D23): the three texts the signer accepts, served by ventas (never written in the site). */
  declarations: { version: string; items: { key: string; text: string }[] };
  documentSha256: string | null;
}

type Errors = Partial<Record<"code" | "signerName" | "signerIdNumber" | "signerRole" | "declarations" | "form", string>>;

/**
 * Step 1: ask for the one-time code (WhatsApp; e-mail only when ventas allows it for this contract).
 * Step 2: code + name + identity document + role + the three declarations → signed (A1 signature evidence).
 */
export function ContractSign({ id, token, number, channels, maskedWhatsapp, maskedEmail, declarations }: Props) {
  const router = useRouter();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [otpError, setOtpError] = useState<string | null>(null);
  const [signed, setSigned] = useState<string | null>(null);
  const s = t.signing;
  const whatsappOnly = channels.whatsapp && !channels.email;

  async function requestCode(channel: "whatsapp" | "email") {
    setBusy(true);
    setOtpError(null);
    const res = await fetch(`/api/contratos/${id}?token=${token}&accion=codigo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel }) }).catch(() => null);
    const json: { to?: string; detail?: string; errors?: { path: string; message: string }[] } = res ? ((await res.json().catch(() => ({}))) as object) : {};
    if (res?.ok && json.to) setSentTo(json.to);
    else setOtpError(json.errors?.find((e) => e.path === "channel")?.message ?? t.common.errorGeneric);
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
    const rawType = field("signerIdType");
    const signerIdType: IdType = (ID_TYPES as readonly string[]).includes(rawType) ? (rawType as IdType) : "cedula";
    const signerIdNumber = field("signerIdNumber");
    const signerRole = field("signerRole");
    const next: Errors = {};
    if (!/^\d{6}$/.test(code)) next.code = s.codeInvalid;
    if (signerName.length < 2) next.signerName = t.common.required;
    if (signerIdNumber.length < 3) next.signerIdNumber = s.signerIdInvalid;
    if (signerRole.length < 2) next.signerRole = s.signerRoleRequired;
    if (declarations.items.some((d) => !data.get(`decl-${d.key}`))) next.declarations = s.declarationsRequired;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setBusy(true);
    const res = await fetch(`/api/contratos/${id}?token=${token}&accion=firmar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, signerName, signerIdType, signerIdNumber, signerRole, accepted: true, authorityDeclared: true, remoteAccessAuthorized: true }),
    }).catch(() => null);
    const json: { status?: string; signedAt?: string | null; errors?: { path: string; message: string }[] } = res ? ((await res.json().catch(() => ({}))) as object) : {};
    if (res?.ok && json.status === "firmado") {
      setSigned(json.signedAt ?? new Date().toISOString());
      router.refresh();
      setBusy(false);
      return;
    }
    const status = res?.status ?? 503;
    const byPath = (p: string) => json.errors?.find((x) => x.path === p)?.message;
    const codeMsg = byPath("code");
    const contractMsg = byPath("contract");
    if (status === 503) setErrors({ form: s.retry });
    else if (byPath("signerIdNumber")) setErrors({ signerIdNumber: s.signerIdInvalid });
    else if (codeMsg) setErrors({ code: codeMsg });
    else if (contractMsg) setErrors({ form: contractMsg });
    else setErrors({ form: t.common.errorGeneric });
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
        {whatsappOnly ? (
          <p className="mt-3 text-sm text-muted" data-testid="otp-whatsapp-only">
            {s.whatsappOnly}
          </p>
        ) : null}
        {sentTo ? (
          <p className="mt-3 text-sm text-brand-dark" role="status" data-testid="otp-sent">
            {s.sent.replace("{{to}}", sentTo)}
          </p>
        ) : null}
        {otpError ? (
          <p className="mt-3 text-sm text-red-600" role="alert">
            {otpError}
          </p>
        ) : null}
      </div>
      <form onSubmit={(e) => void sign(e)} noValidate className="space-y-5">
        <h2 className="text-xl font-bold text-ink">{s.step2}</h2>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={s.code} htmlFor="code" required error={errors.code}>
            <Input id="code" name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required />
          </Field>
          <Field label={s.signerName} htmlFor="signerName" required error={errors.signerName}>
            <Input id="signerName" name="signerName" autoComplete="name" required />
          </Field>
          <Field label={s.signerIdType} htmlFor="signerIdType" required>
            <Select id="signerIdType" name="signerIdType" defaultValue="cedula">
              {ID_TYPES.map((k) => (
                <option key={k} value={k}>
                  {s.signerIdTypes[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={s.signerIdNumber} htmlFor="signerIdNumber" required error={errors.signerIdNumber}>
            <Input id="signerIdNumber" name="signerIdNumber" placeholder={s.signerIdPlaceholder} autoComplete="off" maxLength={40} required />
          </Field>
          <div className="sm:col-span-2">
            <Field label={s.signerRole} htmlFor="signerRole" required error={errors.signerRole}>
              <Input id="signerRole" name="signerRole" placeholder={s.signerRolePlaceholder} autoComplete="organization-title" maxLength={80} required />
            </Field>
          </div>
        </div>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-ink">{s.declarationsTitle}</legend>
          {declarations.items.map((d) => (
            <div key={d.key} className="flex items-start gap-3">
              <Checkbox id={`decl-${d.key}`} name={`decl-${d.key}`} />
              <label htmlFor={`decl-${d.key}`} className="text-sm text-muted">
                {d.text}
              </label>
            </div>
          ))}
          {errors.declarations ? (
            <p className="text-sm text-red-600" role="alert">
              {errors.declarations}
            </p>
          ) : null}
        </fieldset>
        {errors.form ? (
          <p className="text-sm text-red-600" role="alert">
            {errors.form}
          </p>
        ) : null}
        <Button type="submit" size="lg" disabled={busy} data-testid="sign-button">
          {busy ? t.common.sending : s.sign}
        </Button>
      </form>
    </div>
  );
}
