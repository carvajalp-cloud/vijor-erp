import Link from "next/link";

import { type HeldMessage, HeldWhatsapp } from "@/components/held-whatsapp";
import { Empty, PageHeader, Pill } from "@/components/ui";
import { WhatsappLive } from "@/components/whatsapp-live";
import { tryApi } from "@/lib/api";
import { MSG_STATUS, dateTime } from "@/lib/format";

interface Message { id: string; direction: "in" | "out"; channel: string; toAddr: string; fromAddr: string | null; templateCode: string | null; subject: string | null; body: string; status: string; providerId: string | null; error: string | null; at: string }
/** notificaciones GET /status (CONTRACT §4.5). */
interface NotifStatus { envName: string; whatsappMode: "real" | "simulated"; emailMode: "real" | "simulated"; internalWhatsapp: boolean; internalEmail: boolean }

const ALL_SIMULATED = "Modo simulado: los mensajes se registran pero no salen del servidor hasta cargar las credenciales de WhatsApp y correo";

/** The subtitle says which channels only record their messages; without /status, simulated provider ids tell it. */
function subtitle(status: NotifStatus | null, messages: Message[]): string {
  const whatsapp = status ? status.whatsappMode === "simulated" : null;
  const email = status ? status.emailMode === "simulated" : null;
  if (whatsapp === null || email === null) {
    return messages.some((m) => m.providerId?.startsWith("sim-")) ? ALL_SIMULATED : "WhatsApp y correo enviados por el sistema, y lo que responden los clientes";
  }
  if (whatsapp && email) return ALL_SIMULATED;
  if (whatsapp) return "Modo simulado para WhatsApp: esos mensajes se registran pero no salen del servidor hasta cargar sus credenciales; el correo sí sale";
  if (email) return "Modo simulado para el correo: esos mensajes se registran pero no salen del servidor hasta cargar sus credenciales; WhatsApp sí sale";
  return "WhatsApp y correo enviados por el sistema, y lo que responden los clientes";
}

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ canal?: string; n?: string }> }) {
  const sp = await searchParams;
  // O12: WhatsApp (live, by conversation) and e-mail in separate tabs
  const email = sp.canal === "correo";
  const [messages, status, held] = await Promise.all([
    tryApi<Message[]>("notificaciones", `/messages?limit=${email ? 200 : 300}&channel=${email ? "email" : "whatsapp"}`, []),
    tryApi<NotifStatus | null>("notificaciones", "/status", null),
    // admin only (403 for the rest → none shown)
    tryApi<HeldMessage[]>("notificaciones", "/whatsapp/retenidos", []),
  ]);
  // admin only (403 for the rest → hidden)
  const agent = await tryApi<{ mode: "on" | "off"; capUsd: number; monthTurns: number; monthCostUsd: number } | null>("notificaciones", "/agente/resumen", null);
  return (
    <div>
      <PageHeader title="Mensajes" subtitle={subtitle(status, messages)} />
      {agent ? (
        <p className="mb-4 text-xs text-muted" data-testid="agent-summary">
          Asistente IA de WhatsApp: {agent.mode === "on" ? "encendido" : "apagado"} · este mes {agent.monthTurns} respuestas, US${agent.monthCostUsd.toFixed(2)} de US${agent.capUsd}
        </p>
      ) : null}
      <nav className="mb-4 flex gap-2" aria-label="Canal">
        <Link href="/mensajes" className={`rounded-full px-4 py-2 text-sm font-medium ${email ? "border border-line bg-white" : "bg-brand text-white"}`}>
          WhatsApp
        </Link>
        <Link href="/mensajes?canal=correo" className={`rounded-full px-4 py-2 text-sm font-medium ${email ? "bg-brand text-white" : "border border-line bg-white"}`}>
          Correo
        </Link>
      </nav>
      {email ? null : <HeldWhatsapp messages={held} />}
      {!email ? <WhatsappLive initial={messages} open={sp.n} /> : messages.length === 0 ? <Empty text="Sin mensajes todavía." /> : (
        <div className="space-y-2" data-testid="messages">
          {messages.map((m) => (
            <details key={m.id} className="rounded-xl border border-line bg-white px-4 py-3 text-sm">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3">
                <span className="w-32 text-xs text-muted">{dateTime(m.at)}</span>
                <span className="pill bg-slate-100 text-slate-700">{m.channel}</span>
                <span className="font-medium">{m.direction === "out" ? `→ ${m.toAddr}` : `← ${m.fromAddr ?? ""}`}</span>
                <span className="text-muted">{m.templateCode ?? (m.subject ?? "")}</span>
                <Pill value={m.status} label={MSG_STATUS[m.status]} />
              </summary>
              <pre className="mt-3 whitespace-pre-wrap font-sans text-sm text-ink">{m.body}</pre>
              {m.error ? <p className="mt-2 text-xs text-red-600">{m.error}</p> : null}
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
