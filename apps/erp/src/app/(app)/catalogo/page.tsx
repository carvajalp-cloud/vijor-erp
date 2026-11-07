import { Input } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { Empty, PageHeader } from "@/components/ui";
import { setFlagAction, updatePlanPriceAction } from "@/lib/actions";
import { tryApi } from "@/lib/api";
import { money } from "@/lib/format";

interface Plan { code: string; name: string; type: string; price: string | null; maxUsers: number; visitsIncluded: number; recommended: boolean; active: boolean }
interface Flag { key: string; module: string; implemented: boolean; note: string | null }
interface Product { slug: string; category: string; name: string; summary: string; active: boolean }

const FLAG_LABEL: Record<string, string> = {
  precios_planes: "Precios de los planes (desde el catálogo)",
  instalacion_gratis: "Instalación gratis primeros clientes (tope)",
  visita_gratis_2h: "Visita sin costo de 2 horas (agenda real)",
  combo_10: "10 % combo con internet",
  respuesta_remota_2h: "Respuesta remota 2 h hábiles",
  en_sitio_siguiente_dia: "En sitio al siguiente día hábil",
  visitas_incluidas: "Visitas incluidas al mes",
  soporte_whatsapp_ilimitado: "Soporte ilimitado por WhatsApp",
  monitoreo_antivirus: "Monitoreo y antivirus gestionado",
  respaldo_nube: "Respaldo en la nube",
  m365_administrado: "Microsoft 365 administrado",
  internet_lo_resolvemos: "Si se cae el internet, lo resolvemos",
  reporte_mensual: "Reporte mensual al dueño",
  contrato_12_meses: "Contrato 12 meses con firma digital",
  garantia_primer_mes: "Garantía del primer mes",
  cobro_automatico: "Cobro automático",
  confidencialidad_nda: "Acuerdo de confidencialidad",
  confidencialidad_bitacora: "Bitácora de accesos en el portal",
  un_solo_responsable: "Un solo responsable (cola única)",
  usuario_adicional_automatico: "Usuario adicional ajustado solo (conteo RMM)",
};

export default async function CatalogPage() {
  const [plans, flags, products] = await Promise.all([tryApi<Plan[]>("catalogo", "/plans", []), tryApi<Flag[]>("catalogo", "/flags", []), tryApi<Product[]>("catalogo", "/products", [])]);
  return (
    <div className="space-y-8">
      <PageHeader title="Catálogo" subtitle="Una sola fuente para el sitio, el cotizador y la facturación. Un precio se cambia aquí y en ningún otro lugar." />
      <section>
        <h2 className="mb-3 text-lg font-bold">Planes y precios</h2>
        {plans.length === 0 ? <Empty text="Sin planes." /> : (
          <div className="grid gap-4 md:grid-cols-2">
            {plans.map((p) => (
              <div key={p.code} className="rounded-xl border border-line bg-white p-4 text-sm">
                <p className="font-bold">{p.name} <span className="font-normal text-muted">· {p.type} · hasta {p.maxUsers} usuarios · {p.visitsIncluded} visita(s)</span></p>
                <p className="mt-1 text-2xl font-extrabold text-brand-dark">{money(p.price)}<span className="text-sm font-normal text-muted">/mes</span></p>
                <ActionForm action={updatePlanPriceAction} submitLabel="Cambiar precio" variant="secondary" className="mt-2">
                  <input type="hidden" name="code" value={p.code} />
                  <Input name="price" placeholder="Nuevo precio, ej. 300.00" pattern="\d+\.\d{2}" required className="max-w-40" />
                </ActionForm>
              </div>
            ))}
          </div>
        )}
      </section>
      <section>
        <h2 className="mb-1 text-lg font-bold">Promesas del sitio (regla de oro)</h2>
        <p className="mb-3 text-sm text-muted">Una promesa solo se publica cuando el sistema tiene el control que la mide y la cumple. Enciende un flag cuando su fase está en producción.</p>
        <div className="grid gap-2 md:grid-cols-2">
          {flags.map((f) => (
            <div key={f.key} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-white px-4 py-2 text-sm">
              <div>
                <p className="font-medium">{FLAG_LABEL[f.key] ?? f.key}</p>
                <p className="text-xs text-muted">{f.key} · {f.module}</p>
              </div>
              <ActionForm action={setFlagAction} submitLabel={f.implemented ? "Apagar" : "Encender"} variant={f.implemented ? "ghost" : "primary"}>
                <input type="hidden" name="key" value={f.key} />
                <input type="hidden" name="implemented" value={f.implemented ? "false" : "true"} />
                <span className={`pill ${f.implemented ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-600"}`}>{f.implemented ? "publicada" : "oculta"}</span>
              </ActionForm>
            </div>
          ))}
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
