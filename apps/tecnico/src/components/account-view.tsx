"use client";

import { Button } from "@vijor/ui";
import { useEffect, useState } from "react";

import { Loading, Notice, type NoticeTone, PageHeader, Panel } from "@/components/ui";
import { logout } from "@/lib/actions";
import { formatDateTime } from "@/lib/format";
import { checkSession, ownItems, prepareLogout, useSync } from "@/lib/sync";
import { fill, t } from "@/lib/t";
import type { SessionInfo } from "@/lib/types";

type Message = { tone: NoticeTone; text: string; pending?: boolean } | null;

/**
 * `/cuenta` (CONTRACT §10.1): name and e-mail, the last sync and "Salir" — refused while changes are unsent (§10.4
 * rule 8) and without signal: only the server can delete the session cookie, so nothing is cleared and the technician
 * stays on this page until the sign-out really happened.
 */
export function AccountView() {
  const s = useSync();
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  useEffect(() => {
    let alive = true;
    void checkSession().then((check) => {
      if (alive && check.reachable && check.session) setInfo(check.session);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function signOutNow(): Promise<void> {
    setMessage(null);
    if (!navigator.onLine) {
      setMessage({ tone: "warn", text: t.account.logoutOffline });
      return;
    }
    setBusy(true);
    let signedOut = false;
    try {
      // the app must answer before anything is cleared (a weak signal can look online)
      const check = await checkSession();
      if (!check.reachable) {
        setMessage({ tone: "warn", text: t.account.logoutOffline });
      } else {
        const prepared = await prepareLogout();
        if (!prepared.ok) {
          setMessage({ tone: "warn", text: fill(t.account.logoutPending, { n: prepared.pending }), pending: true });
        } else {
          // Auth.js deletes the session cookie and answers with the redirect to /login
          await logout();
          signedOut = true;
        }
      }
    } catch {
      // the sign-out did not reach the server: the session is still open on this device
      setMessage({ tone: "error", text: t.account.logoutFailed });
    }
    if (signedOut) window.location.assign("/login");
    else setBusy(false);
  }

  if (!s.ready) return <Loading />;
  const technician = s.data?.me.technician ?? null;
  const name = info?.name ?? technician?.name ?? t.account.unknown;
  const email = info?.email ?? technician?.email ?? t.account.unknown;
  const unsent = ownItems(s).length;

  return (
    <div className="space-y-4">
      <PageHeader title={t.account.title} />
      <Panel>
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="text-muted">{t.account.name}</dt>
            <dd className="font-semibold text-ink">{name}</dd>
          </div>
          <div>
            <dt className="text-muted">{t.account.email}</dt>
            <dd className="font-semibold text-ink">{email}</dd>
          </div>
          <div>
            <dt className="text-muted">{t.account.technician}</dt>
            <dd className="font-semibold text-ink">{technician ? technician.name : t.errors.not_technician}</dd>
          </div>
          <div>
            <dt className="text-muted">{t.account.lastSync}</dt>
            <dd className="font-semibold text-ink">{s.data ? formatDateTime(s.data.fetchedAt) : t.account.never}</dd>
          </div>
        </dl>
      </Panel>
      {message ? (
        <Notice tone={message.tone}>
          {message.text}
          {message.pending ? (
            <>
              {" "}
              <a className="font-semibold underline" href="/pendientes">
                {t.nav.pending}
              </a>
            </>
          ) : null}
        </Notice>
      ) : null}
      {!s.online && !message ? <Notice tone="warn">{t.account.logoutOffline}</Notice> : null}
      {unsent > 0 && !message ? <Notice>{fill(t.account.unsentHint, { n: unsent })}</Notice> : null}
      <Button variant="secondary" size="lg" className="w-full" disabled={busy || !s.online} onClick={() => void signOutNow()}>
        {busy ? t.account.loggingOut : t.account.logout}
      </Button>
    </div>
  );
}
