import { Empty, PageHeader, Pill } from "@/components/ui";
import { tryApi } from "@/lib/api";
import { MSG_STATUS, dateTime } from "@/lib/format";

interface Message { id: string; direction: "in" | "out"; channel: string; toAddr: string; fromAddr: string | null; templateCode: string | null; subject: string | null; body: string; status: string; providerId: string | null; error: string | null; at: string }

export default async function MessagesPage() {
  const messages = await tryApi<Message[]>("notificaciones", "/messages?limit=200", []);
  const simulated = messages.some((m) => m.providerId?.startsWith("sim-"));
  return (
    <div>
      <PageHeader title="Mensajes" subtitle={simulated ? "Modo simulado: los mensajes se registran pero no salen del servidor hasta cargar las credenciales de WhatsApp y correo" : "WhatsApp y correo enviados por el sistema, y lo que responden los clientes"} />
      {messages.length === 0 ? <Empty text="Sin mensajes todavía." /> : (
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
