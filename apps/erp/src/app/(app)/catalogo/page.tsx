import { Button } from "@vijor/ui";
import Link from "next/link";

import { auth } from "@/auth";
import { ActionForm } from "@/components/action-form";
import { Empty, PageHeader } from "@/components/ui";
import { setFlagAction } from "@/lib/actions";
import { apiResult, tryApi } from "@/lib/api";
import { type ControlsView, type LockStatuses, lockReason } from "@/lib/flags";
import { money } from "@/lib/format";
import type { ServiceRow } from "@/lib/service-actions";
import type { ClientesStatus, FacturacionStatus, NotificacionesStatus, ReportesStatus } from "@/lib/types";

interface Flag { key: string; module: string; implemented: boolean; note: string | null }
interface Product { slug: string; category: string; name: string; summary: string; active: boolean }

const FLAG_LABEL: Record<string, string> = {
  precios_planes: "Precios de los planes (desde el catálogo)",
  instalacion_gratis: "Instalación gratis primeros clientes (tope)",
  visita_gratis_2h: "Visita sin costo de 2 horas (agenda real)",
  combo_10: "10 % combo con Conecta",
  respuesta_remota_2h: "Respuesta remota 2 h hábiles",
  en_sitio_siguiente_dia: "En sitio al siguiente día hábil",
  visitas_incluidas: "Visitas incluidas al mes",
  soporte_whatsapp_ilimitado: "Soporte ilimitado por WhatsApp",
  monitoreo_antivirus: "Monitoreo y antivirus gestionado",
  respaldo_nube: "Respaldo en la nube",
  m365_administrado: "Microsoft 365 administrado",
  internet_lo_resolvemos: "Si se cae el internet, nos encargamos",
  reporte_mensual: "Reporte mensual al dueño",
  contrato_12_meses: "Contrato 12 meses con firma electrónica",
  garantia_primer_mes: "Garantía del primer mes",
  cobro_automatico: "Cobro automático",
  confidencialidad_nda: "Acuerdo de confidencialidad",
  confidencialidad_bitacora: "Bitácora de accesos en el portal",
  un_solo_responsable: "Un solo responsable (cola única)",
  usuario_adicional_automatico: "Usuario adicional ajustado solo (conteo de Vijor NetOps)",
  // A1 (§0.4)
  precio_congelado_12m: "Precio congelado 12 meses",
  salida_por_sla: "Salida sin penalidad por incumplimiento del SLA",
  respaldo_probado_mensual: "Respaldo probado cada mes",
  aviso_incidentes_seguridad: "Aviso de incidentes de seguridad (72 h)",
  visita_adicional_cotizada: "Visita adicional cotizada antes",
  mfa_cuentas: "Verificación en dos pasos en las cuentas",
  // A4 (2027)
  asistente_whatsapp_24_7: "Asistente por WhatsApp 24/7",
  reporte_mensual_automatico: "Reporte mensual automático",
};
/** Promises of the old plans (owner 2026-12-08: no longer offered): listed only while published, so they can be switched off. */
const OLD_OFFER_FLAGS = new Set(["precios_planes", "instalacion_gratis", "visita_gratis_2h", "combo_10", "visitas_incluidas", "usuario_adicional_automatico", "visita_adicional_cotizada"]);
const UNIT: Record<string, string> = { sede: "sede", usuario: "usuario", local: "local", enlace: "enlace", unidad: "unidad" };

export default async function CatalogPage() {
  const session = await auth();
  const isAdmin = (session?.roles ?? []).includes("admin");
  const [services, flags, products, controls, facturacion, clientes, reportes, notificaciones] = await Promise.all([
    tryApi<Omit<ServiceRow, "internalCost">[]>("catalogo", "/services", []),
    tryApi<Flag[]>("catalogo", "/flags", []),
    tryApi<Product[]>("catalogo", "/products", []),
    apiResult<ControlsView>("integraciones", "/controls"),
    apiResult<FacturacionStatus>("facturacion", "/status"),
    apiResult<ClientesStatus>("clientes", "/status"),
    apiResult<ReportesStatus>("reportes", "/status"),
    apiResult<NotificacionesStatus>("notificaciones", "/status"),
  ]);
  // Locks (lib/flags.ts lockReason, CONTRACT §6.12): no-control → mfa → NetOps (Phase 8: the controls Vijor NetOps
  // reports through integraciones) → billing → graph ?? report. setFlagAction re-checks with the same function.
  const statuses: LockStatuses = {
    clientes: clientes.ok ? clientes.data : null,
    facturacion: facturacion.ok ? facturacion.data : null,
    controls: controls.ok ? controls.data : null,
    reportes: reportes.ok ? reportes.data : null,
    notificaciones: notificaciones.ok ? notificaciones.data : null,
  };
  const unmonitored = controls.ok ? controls.data.unmonitoredInternetSites : 0;
  return (
    <div className="space-y-8">
      <PageHeader title="Catálogo" subtitle="La oferta 2027: una sola fuente para la propuesta, el contrato y la factura." />
      <section data-testid="catalog-services">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">Servicios 2027</h2>
          {isAdmin ? (
            <span className="flex gap-3 text-sm">
              <Link href="/servicios/catalogo" className="font-semibold text-brand hover:underline">Cambiar precios</Link>
              <Link href="/servicios/operadores" className="font-semibold text-brand hover:underline">Operadores</Link>
            </span>
          ) : null}
        </div>
        {services.length === 0 ? <Empty text="Sin servicios publicados." /> : (
          <table className="data">
            <thead><tr><th>Servicio</th><th>Precio</th><th>Cobro</th></tr></thead>
            <tbody>
              {services.map((s) => (
                <tr key={s.code}>
                  <td><p className="font-medium">{s.name}</p><p className="text-xs text-muted">{s.summary}</p></td>
                  <td>{s.pricing === "costo_mas_margen" ? <span className="text-muted">{s.code === "internet_vijor" || s.code === "internet_empresarial" ? "Según el operador" : "Se cotiza"}</span> : <>{money(s.price)} <span className="text-xs text-muted">por {UNIT[s.unit] ?? s.unit}, más ITBMS</span></>}</td>
                  <td>{s.chargeType === "mrc" ? "Mensual" : "Una sola vez"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-muted">Los planes anteriores (Básico, Negocio, Empresa y Conecta) ya no se ofrecen; los contratos firmados conservan los suyos.</p>
      </section>
      <section>
        <h2 className="mb-1 text-lg font-bold">Promesas del sitio (regla de oro)</h2>
        <p className="mb-3 text-sm text-muted">Una promesa solo se publica cuando el sistema tiene el control que la mide y la cumple. Enciende un flag cuando su fase está en producción.</p>
        <div className="grid gap-2 md:grid-cols-2">
          {flags.filter((f) => !OLD_OFFER_FLAGS.has(f.key) || f.implemented).map((f) => {
            const locked = lockReason(f.key, statuses);
            return (
              <div key={f.key} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-white px-4 py-2 text-sm" data-testid={`flag-${f.key}`}>
                <div>
                  <p className="font-medium">{FLAG_LABEL[f.key] ?? f.key}</p>
                  <p className="text-xs text-muted">{f.key} · {f.module}</p>
                  {locked ? <p className="mt-1 text-xs text-amber-800">{f.implemented ? `${locked} Conviene apagarla.` : locked}</p> : null}
                  {f.key === "internet_lo_resolvemos" && !f.implemented && unmonitored > 0 ? (
                    <p className="mt-1 text-xs text-amber-800">Antes de encenderla: hay {unmonitored} sede(s) con internet sin monitoreo en Vijor NetOps (ver Integraciones).</p>
                  ) : null}
                </div>
                {locked && !f.implemented ? (
                  // switching OFF always works; switching ON waits for the control (A1 §0.4, Phase 8 §6.12)
                  <div className="flex items-center gap-3">
                    <span className="pill bg-slate-100 text-slate-600">oculta</span>
                    <Button type="button" size="sm" disabled title={locked} aria-describedby={`flag-${f.key}-reason`}>
                      Encender
                    </Button>
                    <span id={`flag-${f.key}-reason`} className="sr-only">{locked}</span>
                  </div>
                ) : (
                  <ActionForm action={setFlagAction} submitLabel={f.implemented ? "Apagar" : "Encender"} variant={f.implemented ? "ghost" : "primary"}>
                    <input type="hidden" name="key" value={f.key} />
                    <input type="hidden" name="implemented" value={f.implemented ? "false" : "true"} />
                    <span className={`pill ${f.implemented ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-600"}`}>{f.implemented ? "publicada" : "oculta"}</span>
                  </ActionForm>
                )}
              </div>
            );
          })}
        </div>
      </section>
      <section>
        <h2 className="mb-3 text-lg font-bold">Catálogo de equipos ({products.length})</h2>
        <table className="data"><thead><tr><th>Categoría</th><th>Equipo</th><th>Resumen</th><th>Activo</th></tr></thead>
          <tbody>{products.map((p) => (<tr key={p.slug}><td>{p.category}</td><td>{p.name}</td><td>{p.summary}</td><td>{p.active ? "sí" : "no"}</td></tr>))}</tbody>
        </table>
      </section>
    </div>
  );
}
