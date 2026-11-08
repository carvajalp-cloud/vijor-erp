"use client";

import { Button, Field, Input } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { Pill } from "@/components/ui";
import { aliasValid, upnPreview } from "@/lib/format";
import { problemCode } from "@/lib/problem-body";
import { m365ErrorText, t } from "@/lib/t";

export interface PanelUser {
  id: string;
  upn: string;
  name: string;
  enabled: boolean;
  licensed: boolean;
  protected: boolean;
}

type Notice = { tone: "ok" | "error" | "info"; text: string } | null;

interface ChangeAnswer {
  change?: { status?: string; errorCode?: string | null; userPrincipalName?: string };
  user?: unknown;
  temporaryPassword?: string;
  replayed?: boolean;
}

/** The Spanish line of a 201/200 change answer (§12.1): fallido → its error text (licence partial when the user exists). */
function outcomeNotice(answer: ChangeAnswer, action: "alta" | "baja", upn: string): Notice {
  const status = answer.change?.status;
  if (status === "fallido") {
    if (action === "alta" && answer.user) return { tone: "error", text: t("m365.licencePartial") };
    return { tone: "error", text: m365ErrorText(answer.change?.errorCode) };
  }
  if (status === "pendiente") return { tone: "info", text: t("m365.errors.m365_en_proceso") };
  if (action === "alta" && !answer.temporaryPassword) return { tone: "info", text: t("m365.pendingLost") };
  return { tone: "ok", text: action === "alta" ? t("m365.created", { upn }) : t("m365.done", { upn }) };
}

/**
 * Users table with "Dar de baja" (inline confirmation) and the "Dar de alta un usuario" form (F4.3–F4.4). Each
 * submission keeps its `clientRequestId` across retries (a timeout or 409 `m365_en_proceso` replays the same change);
 * the temporary password is shown once, from this component's state only — a reload never shows it again (D11).
 */
export function M365Panel({ available, domain, users }: { available: boolean; domain: string | null; users: PanelUser[] }) {
  const router = useRouter();
  const altaId = useRef<string | null>(null);
  const bajaIds = useRef(new Map<string, string>());
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [alias, setAlias] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [password, setPassword] = useState<{ upn: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    [],
  );

  const refreshSoon = () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => router.refresh(), 5_000);
  };

  const preview = upnPreview(alias, domain);

  async function post(url: string, body: unknown): Promise<{ status: number; answer: ChangeAnswer | null }> {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, answer: (await res.json().catch(() => null)) as ChangeAnswer | null };
  }

  /** Non-2xx: 409 en_proceso → its line and a refresh in 5 s (the id is kept for a retry); others → their text. */
  function failure(status: number, answer: unknown, keepId: () => void, dropId: () => void) {
    const code = problemCode(answer);
    if (status === 401) {
      router.push("/login?callbackUrl=/microsoft-365");
      return;
    }
    if (code === "m365_en_proceso" || status === 504 || status === 502) {
      keepId();
      setNotice({ tone: "info", text: t("m365.errors.m365_en_proceso") });
      refreshSoon();
      return;
    }
    dropId();
    setNotice({ tone: "error", text: code?.startsWith("m365_") ? m365ErrorText(code) : t("common.error") });
  }

  async function alta(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    setPassword(null);
    const a = alias.trim().toLowerCase();
    if (!firstName.trim() || !lastName.trim() || !aliasValid(a)) {
      setNotice({ tone: "error", text: t("common.invalidData") });
      return;
    }
    altaId.current ??= crypto.randomUUID();
    setBusy("alta");
    try {
      const { status, answer } = await post("/api/microsoft-365/usuarios", { clientRequestId: altaId.current, firstName: firstName.trim(), lastName: lastName.trim(), alias: a });
      if (status === 200 || status === 201) {
        const ans = answer ?? {};
        const upn = ans.change?.userPrincipalName ?? preview;
        altaId.current = null;
        if (ans.change?.status === "aplicado" && ans.temporaryPassword) setPassword({ upn, password: ans.temporaryPassword });
        setNotice(outcomeNotice(ans, "alta", upn));
        setFirstName("");
        setLastName("");
        setAlias("");
        router.refresh();
        return;
      }
      failure(
        status,
        answer,
        () => undefined,
        () => {
          altaId.current = null;
        },
      );
    } catch {
      setNotice({ tone: "info", text: t("m365.errors.m365_en_proceso") });
      refreshSoon();
    } finally {
      setBusy(null);
    }
  }

  async function baja(user: PanelUser) {
    setNotice(null);
    setConfirming(null);
    const id = bajaIds.current.get(user.id) ?? crypto.randomUUID();
    bajaIds.current.set(user.id, id);
    setBusy(user.id);
    try {
      const { status, answer } = await post(`/api/microsoft-365/usuarios/${user.id}/baja`, { clientRequestId: id });
      if (status === 200 || status === 201) {
        bajaIds.current.delete(user.id);
        setNotice(outcomeNotice(answer ?? {}, "baja", user.upn));
        router.refresh();
        return;
      }
      failure(
        status,
        answer,
        () => undefined,
        () => bajaIds.current.delete(user.id),
      );
    } catch {
      setNotice({ tone: "info", text: t("m365.errors.m365_en_proceso") });
      refreshSoon();
    } finally {
      setBusy(null);
    }
  }

  const resetAlta = () => {
    altaId.current = null; // new content = new submission
  };

  return (
    <div className="space-y-4">
      {password ? (
        <div role="alert" className="rounded-xl border border-green-300 bg-green-50 p-4 text-sm text-green-900" data-testid="m365-password">
          <p>{t("m365.password", { upn: password.upn, password: password.password })}</p>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="mt-3"
            onClick={() => {
              void navigator.clipboard?.writeText(password.password).then(() => setCopied(true));
            }}
          >
            {copied ? t("m365.copied") : t("m365.copy")}
          </Button>
        </div>
      ) : null}
      {notice ? (
        <p
          role="status"
          data-testid="m365-notice"
          className={`rounded-xl border p-4 text-sm ${notice.tone === "error" ? "border-red-300 bg-red-50 text-red-900" : notice.tone === "ok" ? "border-green-300 bg-green-50 text-green-900" : "border-blue-200 bg-blue-50 text-blue-900"}`}
        >
          {notice.text}
        </p>
      ) : null}
      <section className="rounded-xl border border-line bg-white p-5">
        {users.length === 0 ? (
          <p className="text-sm text-muted">{t("m365.usersEmpty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data" data-testid="m365-users">
              <thead>
                <tr>
                  <th>{t("m365.col.name")}</th>
                  <th>{t("m365.col.email")}</th>
                  <th>{t("m365.col.status")}</th>
                  <th>{t("m365.col.licence")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} data-testid="m365-user" data-upn={u.upn}>
                    <td className="font-medium">{u.name}</td>
                    <td>{u.upn}</td>
                    <td>
                      <Pill value={u.enabled ? "active" : "blocked"} label={u.enabled ? t("m365.state.active") : t("m365.state.blocked")} />
                    </td>
                    <td>{u.licensed ? t("m365.licensed") : t("m365.unlicensed")}</td>
                    <td className="text-right">
                      {u.protected ? (
                        <span className="text-xs text-muted">{t("m365.protected")}</span>
                      ) : available && u.enabled ? (
                        confirming === u.id ? (
                          <div className="max-w-sm text-left" data-testid="m365-confirm">
                            <p className="text-sm">{t("m365.confirmDisable", { upn: u.upn })}</p>
                            <div className="mt-2 flex gap-2">
                              <Button type="button" size="sm" onClick={() => void baja(u)} disabled={busy !== null} data-testid="m365-confirm-yes">
                                {t("m365.confirmYes")}
                              </Button>
                              <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                                {t("m365.cancel")}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <Button type="button" size="sm" variant="secondary" onClick={() => setConfirming(u.id)} disabled={busy !== null} data-testid="m365-disable">
                            {busy === u.id ? t("m365.form.sending") : t("m365.disable")}
                          </Button>
                        )
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {available ? (
        <section className="rounded-xl border border-line bg-white p-5">
          <h2 className="mb-3 font-bold">{t("m365.add")}</h2>
          <form onSubmit={(e) => void alta(e)} className="grid gap-4 sm:grid-cols-3" data-testid="m365-alta">
            <Field label={t("m365.form.firstName")} htmlFor="m365-first" required>
              <Input id="m365-first" maxLength={60} required value={firstName} onChange={(e) => { resetAlta(); setFirstName(e.target.value); }} />
            </Field>
            <Field label={t("m365.form.lastName")} htmlFor="m365-last" required>
              <Input id="m365-last" maxLength={60} required value={lastName} onChange={(e) => { resetAlta(); setLastName(e.target.value); }} />
            </Field>
            <Field label={t("m365.form.alias")} htmlFor="m365-alias" required hint={preview ? t("m365.form.preview", { upn: preview }) : undefined}>
              <Input id="m365-alias" maxLength={64} required autoCapitalize="none" value={alias} onChange={(e) => { resetAlta(); setAlias(e.target.value); }} />
            </Field>
            <div className="sm:col-span-3">
              <Button type="submit" disabled={busy !== null} data-testid="m365-alta-submit">
                {busy === "alta" ? t("m365.form.sending") : t("m365.form.submit")}
              </Button>
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}
