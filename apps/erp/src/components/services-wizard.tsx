"use client";

import { Button, Field, Input } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { previewServicesAction, saveServicesAction, type ServicesDraft, type ServicesPreview } from "@/lib/service-actions";
import copy from "@/messages/es-PA.json";

const T = copy.servicios;
type PresetCode = keyof typeof T.paquete.presets;
export interface ServicesOptions {
  services: { code: string; name: string; summary: string; unit: string; price: string }[];
  carriers: { code: string; name: string; inForce: boolean }[];
  presets: { preset: PresetCode; services: string[]; mrcPerSite: string | null }[];
  /** Phase 14: server plans (per server) */
  servers?: { code: string; name: string; summary: string; price: string; volumeMinQty: number | null; volumeDiscount: string | null }[] | undefined;
}

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
const usd = (a: string) => `US$${Number(a).toFixed(2)}`;
const PRESET_SERVICES: Record<PresetCode, string[]> = { vigilado: ["vigilado"], negocio_seguro: ["vigilado", "seguridad", "asistente_365"], siempre_abierto: ["vigilado", "respaldo", "seguridad", "asistente_365", "wifi_resenas"] };

/**
 * A4 (Phase 9): the 3-step wizard of the lead card (Paquete, Datos, Resumen). It holds no business rule: ventas prices
 * every step (`/service-proposals/preview`) and says whether Pablo must approve. Real buttons, 48 px, mobile first.
 */
export function ServicesWizard({ leadId, getLeadId, options, isAdmin }: {
  leadId?: string | undefined;
  /** «Nuevo lead»: the lead is saved only when the proposal is saved (once). */
  getLeadId?: (() => Promise<{ ok: true; leadId: string } | { ok: false; message: string }>) | undefined;
  options: ServicesOptions;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [preset, setPreset] = useState<PresetCode | null>("negocio_seguro");
  const [picked, setPicked] = useState<string[]>([]);
  const [sites, setSites] = useState("1");
  const [users, setUsers] = useState("1");
  const [ownInternet, setOwnInternet] = useState(true);
  const [ownSecond, setOwnSecond] = useState("");
  const [links, setLinks] = useState<Record<number, { carrierCode: string; carrierCost: string; dedicated: boolean; second: boolean; secondCode: string; secondCost: string }>>({});
  const [equipment, setEquipment] = useState<{ description: string; qty: string; unitCost: string; unitPrice: string }[]>([]);
  const [licenses, setLicenses] = useState<{ description: string; qty: string; unitCost: string; unitPrice: string }[]>([]);
  const [installation, setInstallation] = useState("");
  const [installments, setInstallments] = useState<"3" | "1">("3");
  const [discount, setDiscount] = useState({ block: "mrc" as "mrc" | "nrc", amount: "", reason: "" });
  const [preview, setPreview] = useState<ServicesPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [srv, setSrv] = useState<Record<string, string>>({});

  const chosen = preset ? PRESET_SERVICES[preset] : picked;
  const needsUsers = chosen.includes("asistente_365");
  const needsSecond = chosen.includes("respaldo");
  const carriers = options.carriers.filter((c) => c.inForce);
  const nSites = Math.max(1, Math.min(50, Number(sites) || 1));
  const serverPlans = options.servers ?? [];
  const serverLines = serverPlans.map((s) => ({ plan: s.code, qty: Math.max(0, Math.min(500, Math.trunc(Number(srv[s.code]) || 0))) })).filter((x) => x.qty > 0);
  const serverTotal = serverLines.reduce((a, x) => a + x.qty, 0);
  const volume = serverPlans.find((s) => s.volumeMinQty && s.volumeDiscount);
  // Phase 14: servers with no package and no service = «solo servidores» (no sites, no internet)
  const serversOnly = serverLines.length > 0 && chosen.length === 0;

  const draft = (): ServicesDraft => ({
    ...(serverLines.length > 0 ? { servers: serverLines } : {}),
    ...(preset ? { preset } : { services: picked }),
    sites: nSites,
    users: needsUsers ? Number(users) || 0 : 0,
    usesOwnInternet: serversOnly || ownInternet,
    ...(serversOnly || ownInternet
      ? {}
      : {
          internetLinks: Array.from({ length: nSites }, (_, i) => i + 1).flatMap((site) => {
            const l = links[site];
            if (!l?.carrierCode) return [];
            const out: NonNullable<ServicesDraft["internetLinks"]> = [{ site, role: "principal", carrierCode: l.carrierCode, carrierCost: l.carrierCost || "0", ...(l.dedicated ? { dedicated: true } : {}) }];
            if (l.second && l.secondCode) out.push({ site, role: "segundo", carrierCode: l.secondCode, carrierCost: l.secondCost || "0" });
            return out;
          }),
        }),
    ...(needsSecond && ownSecond.trim() ? { ownSecondLink: { description: ownSecond } } : {}),
    equipment: equipment.map((e) => ({ description: e.description, qty: Number(e.qty) || 1, unitCost: e.unitCost || "0", unitPrice: e.unitPrice || "0" })),
    ...(licenses.length > 0 ? { licenses: licenses.map((e) => ({ description: e.description, qty: Number(e.qty) || 1, unitCost: e.unitCost || "0", unitPrice: e.unitPrice || "0" })) } : {}),
    ...(isAdmin && installation.trim() ? { installationPrice: installation } : {}),
    nrcInstallments: installments === "1" ? 1 : 3,
    ...(Number(discount.amount) > 0 ? { discounts: [{ block: discount.block, amount: discount.amount, reason: discount.reason }] } : {}),
  });

  // step 3: ventas prices what was chosen
  useEffect(() => {
    if (step !== 3) return;
    setPreview(null);
    void previewServicesAction(draft()).then((r) => {
      if (r.ok) {
        setPreview(r.preview);
        setError(null);
      } else setError(r.message);
    });
  }, [step]); // only when entering step 3: the draft is read then

  const submit = (how: "whatsapp" | "email" | "pdf" | "aprobar") =>
    start(async () => {
      setError(null);
      const lead = leadId ? { ok: true as const, leadId } : getLeadId ? await getLeadId() : { ok: false as const, message: "Falta el lead." };
      if (!lead.ok) return setError(lead.message);
      const r = await saveServicesAction(lead.leadId, draft(), how);
      if (!r.ok) return setError(r.message);
      if (how === "pdf") window.open(`/servicios/${r.id}/pdf`, "_blank", "noopener");
      setDone(T.hecho[how === "email" ? "email" : how]);
      router.push(`/servicios/${r.id}`);
    });

  const big = "min-h-12 w-full sm:w-auto";
  const choice = (on: boolean) => `min-h-12 w-full rounded-xl border-2 p-4 text-left transition ${on ? "border-brand bg-brand/5" : "border-line bg-white hover:border-brand/40"}`;

  return (
    <div className="space-y-5" data-testid="services-wizard">
      <ol className="flex gap-2 text-sm" aria-label={fill(T.paso, { n: step })}>
        {T.pasos.map((p, i) => (
          <li key={p} aria-current={step === i + 1 ? "step" : undefined} className={`flex-1 rounded-lg px-3 py-2 text-center font-semibold ${step === i + 1 ? "bg-brand text-white" : "bg-surface text-muted"}`}>
            {i + 1}. {p}
          </li>
        ))}
      </ol>

      {step === 1 ? (
        <section className="space-y-3" aria-labelledby="paso1">
          <h2 id="paso1" className="text-lg font-bold">{T.paquete.titulo}</h2>
          {options.presets.map((p) => (
            <button key={p.preset} type="button" className={choice(preset === p.preset)} aria-pressed={preset === p.preset} onClick={() => setPreset(p.preset)} data-testid={`preset-${p.preset}`}>
              <span className="block font-bold">{T.paquete.presets[p.preset].nombre}</span>
              <span className="block text-sm text-muted">{T.paquete.presets[p.preset].texto}</span>
              {p.mrcPerSite ? <span className="mt-1 block text-sm font-semibold">{fill(T.paquete.porSede, { precio: usd(p.mrcPerSite) })}</span> : null}
            </button>
          ))}
          {/* owner 2026-12-08: the combos and the individual services side by side; ticking a service leaves the combo */}
          <fieldset className="space-y-1 rounded-xl border border-line bg-white p-4" data-testid="services-individual">
            <legend className="px-1 font-bold">{T.paquete.aMano}</legend>
            <p className="text-xs text-muted">{T.paquete.aManoAyuda}</p>
            {options.services.map((s) => (
              <label key={s.code} className="flex min-h-12 items-center gap-3">
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  checked={chosen.includes(s.code)}
                  onChange={(e) => {
                    const base = preset ? PRESET_SERVICES[preset] : picked;
                    setPreset(null);
                    setPicked(e.target.checked ? [...base.filter((c) => c !== s.code), s.code] : base.filter((c) => c !== s.code));
                  }}
                  data-testid={`service-${s.code}`}
                />
                <span><strong>{s.name}</strong> · {usd(s.price)}<span className="block text-xs text-muted">{s.summary}</span></span>
              </label>
            ))}
            <label className="flex min-h-12 items-center gap-3">
              <input
                type="checkbox"
                className="h-5 w-5"
                checked={!ownInternet}
                onChange={(e) => {
                  setOwnInternet(!e.target.checked);
                  // Internet Vijor always goes watched: it brings Vigilado along
                  if (e.target.checked && !chosen.includes("vigilado")) {
                    setPreset(null);
                    setPicked([...chosen, "vigilado"]);
                  }
                }}
                data-testid="service-internet_vijor"
              />
              <span><strong>Internet Vijor</strong> · según el operador<span className="block text-xs text-muted">Le vendemos el enlace; va con Vigilado.</span></span>
            </label>
          </fieldset>
          {serverPlans.length > 0 ? (
            <fieldset className="space-y-2 rounded-xl border border-line bg-white p-4" data-testid="services-servers">
              <legend className="px-1 font-bold">Servidores vigilados</legend>
              <p className="text-xs text-muted">
                Cuántos servidores en cada plan.{volume ? ` Desde ${volume.volumeMinQty} servidores, −${Math.round(Number(volume.volumeDiscount) * 100)} % en la mensualidad.` : ""}
              </p>
              {serverPlans.map((s) => (
                <label key={s.code} className="grid min-h-12 grid-cols-[5rem_1fr] items-center gap-3">
                  <Input type="number" inputMode="numeric" min={0} max={500} value={srv[s.code] ?? ""} placeholder="0" aria-label={s.name} onChange={(e) => setSrv((x) => ({ ...x, [s.code]: e.target.value }))} data-testid={`server-${s.code}`} />
                  <span><strong>{s.name}</strong> · {usd(s.price)} por servidor<span className="block text-xs text-muted">{s.summary}</span></span>
                </label>
              ))}
              {serverTotal > 0 && chosen.length > 0 ? (
                <Button variant="ghost" className="min-h-12" onClick={() => { setPreset(null); setPicked([]); setOwnInternet(true); }} data-testid="servers-only">
                  Solo servidores (sin paquete)
                </Button>
              ) : null}
            </fieldset>
          ) : null}
          <Button className={big} disabled={chosen.length === 0 && serverLines.length === 0} onClick={() => setStep(2)}>{T.botones.siguiente}</Button>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="space-y-4" aria-labelledby="paso2">
          <h2 id="paso2" className="text-lg font-bold">{T.datos.titulo}</h2>
          {serversOnly ? <p className="rounded-xl border border-line bg-white p-4 text-sm" data-testid="servers-only-note">Solo servidores: {serverTotal} {serverTotal === 1 ? "servidor" : "servidores"}, sin sedes ni internet.</p> : null}
          <div className={`grid gap-4 rounded-xl border border-line bg-white p-4 sm:grid-cols-2 ${serversOnly ? "hidden" : ""}`}>
            <Field label={T.datos.sedes} htmlFor="sites"><Input id="sites" type="number" inputMode="numeric" min={1} max={50} value={sites} onChange={(e) => setSites(e.target.value)} /></Field>
            {needsUsers ? (
              <Field label={T.datos.usuarios} htmlFor="users" hint={T.datos.usuariosAyuda}><Input id="users" type="number" inputMode="numeric" min={1} value={users} onChange={(e) => setUsers(e.target.value)} /></Field>
            ) : null}
          </div>

          <fieldset className={`space-y-2 rounded-xl border border-line bg-white p-4 ${serversOnly ? "hidden" : ""}`}>
            <legend className="font-semibold">{T.datos.internetActual}</legend>
            <button type="button" className={choice(ownInternet)} aria-pressed={ownInternet} onClick={() => setOwnInternet(true)}>{T.datos.si}</button>
            <button type="button" className={choice(!ownInternet)} aria-pressed={!ownInternet} onClick={() => setOwnInternet(false)}>{T.datos.no}</button>
            {needsSecond && ownInternet ? (
              <Field label={T.datos.segundoEnlace} htmlFor="ownSecond" hint={T.datos.segundoEnlaceAyuda}><Input id="ownSecond" value={ownSecond} onChange={(e) => setOwnSecond(e.target.value)} /></Field>
            ) : null}
            {!ownInternet ? (
              carriers.length === 0 ? (
                <p className="text-sm text-red-600">{T.datos.sinConvenio}</p>
              ) : (
                <div className="space-y-3">
                  <h3 className="font-semibold">{T.datos.enlaces}</h3>
                  {Array.from({ length: nSites }, (_, i) => i + 1).map((site) => {
                    const l = links[site] ?? { carrierCode: "", carrierCost: "", dedicated: false, second: false, secondCode: "", secondCost: "" };
                    const set = (patch: Partial<typeof l>) => setLinks((x) => ({ ...x, [site]: { ...l, ...patch } }));
                    return (
                      <div key={site} className="grid gap-2 rounded-lg border border-line p-3 sm:grid-cols-2">
                        <p className="font-semibold sm:col-span-2">{fill(T.datos.sede, { n: site })}</p>
                        <Field label={T.datos.operador} htmlFor={`op-${site}`}>
                          <select id={`op-${site}`} className="min-h-12 w-full rounded-lg border border-line px-2" value={l.carrierCode} onChange={(e) => set({ carrierCode: e.target.value })}>
                            <option value="">—</option>
                            {carriers.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                          </select>
                        </Field>
                        <Field label={T.datos.costoOperador} htmlFor={`cost-${site}`}><Input id={`cost-${site}`} inputMode="decimal" value={l.carrierCost} onChange={(e) => set({ carrierCost: e.target.value })} /></Field>
                        <label className="flex min-h-12 items-center gap-3 sm:col-span-2"><input type="checkbox" className="h-5 w-5" checked={l.dedicated} onChange={(e) => set({ dedicated: e.target.checked })} data-testid={`dedicated-${site}`} /> {T.datos.dedicado}</label>
                        {needsSecond ? (
                          <label className="flex min-h-12 items-center gap-3 sm:col-span-2"><input type="checkbox" className="h-5 w-5" checked={l.second} onChange={(e) => set({ second: e.target.checked })} /> {T.datos.segundo}</label>
                        ) : null}
                        {needsSecond && l.second ? (
                          <>
                            <Field label={T.datos.operador} htmlFor={`op2-${site}`}>
                              <select id={`op2-${site}`} className="min-h-12 w-full rounded-lg border border-line px-2" value={l.secondCode} onChange={(e) => set({ secondCode: e.target.value })}>
                                <option value="">—</option>
                                {carriers.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                              </select>
                            </Field>
                            <Field label={T.datos.costoOperador} htmlFor={`cost2-${site}`}><Input id={`cost2-${site}`} inputMode="decimal" value={l.secondCost} onChange={(e) => set({ secondCost: e.target.value })} /></Field>
                          </>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )
            ) : null}
          </fieldset>

          <details className="rounded-xl border border-line bg-white p-4">
            <summary className="min-h-12 cursor-pointer font-semibold">{T.datos.equipos}</summary>
            <p className="text-xs text-muted">{T.datos.equiposAyuda}</p>
            {equipment.map((e, i) => {
              const set = (patch: Partial<typeof e>) => setEquipment((x) => x.map((y, n) => (n === i ? { ...y, ...patch } : y)));
              return (
                <div key={i} className="mt-2 grid gap-2 sm:grid-cols-12">
                  <Input className="sm:col-span-5" placeholder={T.datos.descripcion} aria-label={T.datos.descripcion} value={e.description} onChange={(ev) => set({ description: ev.target.value })} />
                  <Input className="sm:col-span-2" placeholder={T.datos.cantidad} aria-label={T.datos.cantidad} inputMode="numeric" value={e.qty} onChange={(ev) => set({ qty: ev.target.value })} />
                  <Input className="sm:col-span-2" placeholder={T.datos.costo} aria-label={T.datos.costo} inputMode="decimal" value={e.unitCost} onChange={(ev) => set({ unitCost: ev.target.value })} />
                  <Input className="sm:col-span-2" placeholder={T.datos.precio} aria-label={T.datos.precio} inputMode="decimal" value={e.unitPrice} onChange={(ev) => set({ unitPrice: ev.target.value })} />
                  <Button variant="ghost" className="sm:col-span-1" onClick={() => setEquipment((x) => x.filter((_, n) => n !== i))}>{T.datos.quitar}</Button>
                </div>
              );
            })}
            <Button variant="ghost" className="mt-2 min-h-12" onClick={() => setEquipment((x) => [...x, { description: "", qty: "1", unitCost: "", unitPrice: "" }])}>{T.datos.agregarEquipo}</Button>
          </details>

          <details className="rounded-xl border border-line bg-white p-4" data-testid="services-licenses">
            <summary className="min-h-12 cursor-pointer font-semibold">{T.datos.licencias}</summary>
            <p className="text-xs text-muted">{T.datos.licenciasAyuda}</p>
            {licenses.map((e, i) => {
              const set = (patch: Partial<typeof e>) => setLicenses((x) => x.map((y, n) => (n === i ? { ...y, ...patch } : y)));
              return (
                <div key={i} className="mt-2 grid gap-2 sm:grid-cols-12">
                  <Input className="sm:col-span-5" placeholder={T.datos.licencia} aria-label={T.datos.licencia} value={e.description} onChange={(ev) => set({ description: ev.target.value })} />
                  <Input className="sm:col-span-2" placeholder={T.datos.cantidad} aria-label={T.datos.cantidad} inputMode="numeric" value={e.qty} onChange={(ev) => set({ qty: ev.target.value })} />
                  <Input className="sm:col-span-2" placeholder={T.datos.costo} aria-label={T.datos.costo} inputMode="decimal" value={e.unitCost} onChange={(ev) => set({ unitCost: ev.target.value })} />
                  <Input className="sm:col-span-2" placeholder={T.datos.precio} aria-label={T.datos.precio} inputMode="decimal" value={e.unitPrice} onChange={(ev) => set({ unitPrice: ev.target.value })} />
                  <Button variant="ghost" className="sm:col-span-1" onClick={() => setLicenses((x) => x.filter((_, n) => n !== i))}>{T.datos.quitar}</Button>
                </div>
              );
            })}
            <Button variant="ghost" className="mt-2 min-h-12" onClick={() => setLicenses((x) => [...x, { description: "", qty: "1", unitCost: "", unitPrice: "" }])}>{T.datos.agregarLicencia}</Button>
          </details>

          <details className="rounded-xl border border-line bg-white p-4">
            <summary className="min-h-12 cursor-pointer font-semibold">{T.datos.descuento}</summary>
            <p className="text-xs text-muted">{T.datos.descuentoAyuda}</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <Field label={T.datos.bloque} htmlFor="dblock">
                <select id="dblock" className="min-h-12 w-full rounded-lg border border-line px-2" value={discount.block} onChange={(e) => setDiscount((d) => ({ ...d, block: e.target.value as "mrc" | "nrc" }))}>
                  <option value="mrc">MRC</option>
                  <option value="nrc">NRC</option>
                </select>
              </Field>
              <Field label={T.datos.monto} htmlFor="damount"><Input id="damount" inputMode="decimal" value={discount.amount} onChange={(e) => setDiscount((d) => ({ ...d, amount: e.target.value }))} /></Field>
              <Field label={T.datos.motivo} htmlFor="dreason"><Input id="dreason" value={discount.reason} onChange={(e) => setDiscount((d) => ({ ...d, reason: e.target.value }))} /></Field>
            </div>
          </details>

          <Field label={T.datos.formaPago} htmlFor="cuotas">
            <select id="cuotas" className="min-h-12 w-full rounded-lg border border-line px-2" value={installments} onChange={(e) => setInstallments(e.target.value as "3" | "1")} data-testid="installments">
              <option value="3">{T.datos.cuotas}</option>
              <option value="1">{T.datos.contado}</option>
            </select>
          </Field>

          {isAdmin ? (
            <Field label={T.datos.instalacion} htmlFor="inst"><Input id="inst" inputMode="decimal" value={installation} onChange={(e) => setInstallation(e.target.value)} placeholder="125.00" /></Field>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="secondary" className={big} onClick={() => setStep(1)}>{T.botones.atras}</Button>
            <Button className={big} onClick={() => setStep(3)}>{T.botones.siguiente}</Button>
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="space-y-4" aria-labelledby="paso3" aria-live="polite">
          <h2 id="paso3" className="text-lg font-bold">{T.resumen.titulo}</h2>
          {!preview && !error ? <p className="text-sm text-muted">{T.resumen.calculando}</p> : null}
          {preview ? <Summary p={preview} isAdmin={isAdmin} /> : null}
          {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
          {done ? <p className="text-sm text-green-700" role="status">{done}</p> : null}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button variant="secondary" className={big} onClick={() => setStep(2)} disabled={busy}>{T.botones.atras}</Button>
            {preview && !preview.needsApproval ? (
              <>
                <Button className={big} onClick={() => submit("whatsapp")} disabled={busy} data-testid="send-whatsapp">{busy ? T.botones.enviando : T.botones.whatsapp}</Button>
                <Button className={big} onClick={() => submit("email")} disabled={busy}>{T.botones.correo}</Button>
                <Button variant="secondary" className={big} onClick={() => submit("pdf")} disabled={busy}>{T.botones.pdf}</Button>
              </>
            ) : null}
            {preview?.needsApproval ? (
              <Button className={big} onClick={() => submit("aprobar")} disabled={busy} data-testid="send-approval">{busy ? T.botones.enviando : T.botones.aprobar}</Button>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** The two blocks apart, the first payment and the 12-month value with their formulas; cost and margin for admins. */
export function Summary({ p, isAdmin }: { p: ServicesPreview; isAdmin: boolean }) {
  const R = T.resumen;
  const block = (type: "mrc" | "nrc") => {
    const b = p[type];
    const lines = p.lines.filter((l) => l.chargeType === type);
    if (lines.length === 0) return null;
    return (
      <div className="rounded-xl border border-line bg-white p-4" data-testid={`block-${type}`}>
        <h3 className="font-bold">{type === "mrc" ? R.mrc : R.nrc}</h3>
        <table className="data mt-2 w-full text-sm">
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}><td>{l.description}</td><td className="text-right">{l.qty} × {usd(l.unitPrice)}</td><td className="text-right">{usd(l.lineTotal)}</td></tr>
            ))}
          </tbody>
        </table>
        <dl className="ml-auto mt-2 grid max-w-xs grid-cols-2 gap-1 text-sm">
          <dt>{R.subtotal}</dt><dd className="text-right">{usd(b.subtotal)}</dd>
          {Number(b.discount) > 0 ? (<><dt>{R.descuento}</dt><dd className="text-right">−{usd(b.discount)}</dd></>) : null}
          <dt>{R.itbms}</dt><dd className="text-right">{usd(b.itbms)}</dd>
          <dt className="font-bold">{R.total}</dt><dd className="text-right font-bold">{fill(type === "mrc" ? R.alMes : R.unaVez, { monto: usd(b.total) })}</dd>
        </dl>
      </div>
    );
  };
  return (
    <div className="space-y-3">
      {block("mrc")}
      {block("nrc")}
      <div className="rounded-xl border-2 border-brand bg-brand/5 p-4 text-sm" data-testid="services-formulas">
        <p><strong>{R.primerPago}:</strong> {usd(p.firstPayment.nrc)} + {usd(p.firstPayment.mrc)} = <strong>{usd(p.firstPayment.total)}</strong></p>
        <p><strong>{R.contrato}:</strong> {usd(p.contractValue12m.nrc)} + {p.contractValue12m.months} × {usd(p.contractValue12m.mrcMonthly)} = <strong>{usd(p.contractValue12m.total)}</strong></p>
      </div>
      {p.needsApproval ? <p className="rounded-lg bg-amber-50 p-3 text-sm">{fill(R.aprobacion, { motivos: p.approvalReasons.map((m) => R.motivos[m]).join(", ") })}</p> : null}
      {isAdmin && p.margin ? (
        <dl className="grid grid-cols-2 gap-1 rounded-lg bg-surface p-3 text-xs text-muted" aria-label={R.interno}>
          <dt>{R.costoMensual}</dt><dd className="text-right">{usd(p.margin.mrcCost)}</dd>
          <dt>{R.margenMensual}</dt><dd className="text-right">{usd(p.margin.mrcMonthly)}</dd>
          <dt>{R.costoUnico}</dt><dd className="text-right">{usd(p.margin.nrcCost)}</dd>
          <dt>{R.margenUnico}</dt><dd className="text-right">{usd(p.margin.nrc)}</dd>
        </dl>
      ) : null}
    </div>
  );
}
