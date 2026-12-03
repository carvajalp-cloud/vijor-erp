"use client";

import { Button, Field, Input } from "@vijor/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { createExpenseAction } from "@/lib/expense-actions";

interface Option { role: string; label: string }

const ITBMS_RATE = 0.07;
const today = (): string => new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10); // Panamá (UTC−5)

/** Phone photos are 3–8 MB: shrink to 1600 px JPEG (~300 KB) before sending. A PDF goes as is. */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.8));
    return blob ? new File([blob], "factura.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

/** Big tap targets for a choice (phone first: no drop-down lists). */
function Choice({ name, options, value, onChange }: { name: string; options: Option[]; value: string; onChange: (v: string) => void }) {
  return (
    <div role="radiogroup" className="flex flex-wrap gap-2">
      {options.map((o) => (
        <label key={o.role} className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 py-2 text-sm font-semibold ${value === o.role ? "border-brand bg-brand text-white" : "border-line bg-white text-ink hover:border-brand"}`}>
          <input type="radio" className="sr-only" name={name} value={o.role} checked={value === o.role} onChange={() => onChange(o.role)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

/** «Nuevo gasto»: photo first (the invoice), then the amounts; the entry is posted by contabilidad. */
export function ExpenseForm({ categories, paidWith }: { categories: Option[]; paidWith: Option[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [total, setTotal] = useState("");
  const [withItbms, setWithItbms] = useState(true);
  const [itbms, setItbms] = useState("");
  const [itbmsTouched, setItbmsTouched] = useState(false);
  const [category, setCategory] = useState("");
  const [paid, setPaid] = useState(paidWith[0]?.role ?? "");
  const [form, setForm] = useState({ date: today(), supplierName: "", supplierRuc: "", supplierDv: "", documentNumber: "", description: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // ITBMS included in the total: total − total / 1.07 (editable when the invoice says otherwise)
  const autoItbms = (t: string): string => {
    const n = Number(t.replace(",", "."));
    return Number.isFinite(n) && n > 0 ? (n - n / (1 + ITBMS_RATE)).toFixed(2) : "";
  };
  const shownItbms = !withItbms ? "0.00" : itbmsTouched ? itbms : autoItbms(total);
  const base = Number(total.replace(",", ".")) - Number(shownItbms || 0);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    const small = await shrink(f);
    setPhoto(small);
    setPreview(small.type.startsWith("image/") ? URL.createObjectURL(small) : null);
  };

  const submit = () =>
    start(async () => {
      setError(null);
      const fd = new FormData();
      for (const [k, v] of Object.entries(form)) fd.set(k, v);
      fd.set("total", total);
      fd.set("itbms", shownItbms || "0");
      fd.set("category", category);
      fd.set("paidWith", paid);
      if (photo) fd.set("photo", photo);
      const r = await createExpenseAction(fd);
      if (!r.ok) return setError(r.message);
      const q = new URLSearchParams({ nuevo: r.id, estado: r.status });
      if (r.photoError) q.set("foto", r.photoError);
      if (r.detail && r.status !== "contabilizado") q.set("detalle", r.detail);
      router.push(`/contabilidad/gastos?${q.toString()}`);
    });

  return (
    <div className="space-y-5 rounded-xl border border-line bg-white p-5" data-testid="expense-form">
      <section className="space-y-2">
        <p className="text-sm font-semibold text-ink">Foto de la factura</p>
        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-brand/40 bg-brand/5 p-4 text-center hover:border-brand">
          {preview ? <img src={preview} alt="Factura" className="max-h-56 rounded-lg" /> : <span className="text-base font-bold text-brand">{photo ? `PDF: ${photo.name}` : "Tomar foto o elegir archivo"}</span>}
          <span className="text-xs text-muted">{photo ? "Toca para cambiarla" : "Opcional, pero recomendada para el contador"}</span>
          <input type="file" accept="image/*,application/pdf" capture="environment" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} data-testid="expense-photo" />
        </label>
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Total pagado" htmlFor="total" required hint="Con ITBMS incluido, como dice la factura">
          <Input id="total" inputMode="decimal" placeholder="0.00" value={total} onChange={(e) => setTotal(e.target.value.replace(",", "."))} />
        </Field>
        <Field label="Fecha" htmlFor="date" required><Input id="date" type="date" value={form.date} max={today()} onChange={set("date")} /></Field>
      </div>

      <div className="space-y-2">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={withItbms} onChange={(e) => setWithItbms(e.target.checked)} />
          La factura tiene ITBMS (7 %)
        </label>
        {withItbms ? (
          <Field label="ITBMS" htmlFor="itbms" hint="Calculado del total; cámbialo si la factura dice otro monto">
            <Input id="itbms" inputMode="decimal" value={shownItbms} onChange={(e) => { setItbmsTouched(true); setItbms(e.target.value.replace(",", ".")); }} />
          </Field>
        ) : null}
        {Number.isFinite(base) && base > 0 ? <p className="text-xs text-muted">Sin ITBMS: ${base.toFixed(2)}</p> : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Proveedor" htmlFor="supplierName" required><Input id="supplierName" value={form.supplierName} onChange={set("supplierName")} placeholder="A quién le compraste" /></Field>
        <Field label="Qué compraste" htmlFor="description" required><Input id="description" value={form.description} onChange={set("description")} placeholder="2 access points, gasolina…" /></Field>
      </div>

      <Field label="Categoría" htmlFor="category" required>
        <Choice name="category" options={categories} value={category} onChange={setCategory} />
      </Field>
      <Field label="Con qué pagaste" htmlFor="paidWith" required>
        <Choice name="paidWith" options={paidWith} value={paid} onChange={setPaid} />
      </Field>

      <details className="rounded-xl border border-line p-3">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-ink">Datos fiscales del proveedor (para el contador)</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-3">
          <Field label="RUC" htmlFor="supplierRuc"><Input id="supplierRuc" value={form.supplierRuc} onChange={set("supplierRuc")} /></Field>
          <Field label="DV" htmlFor="supplierDv"><Input id="supplierDv" inputMode="numeric" value={form.supplierDv} onChange={set("supplierDv")} /></Field>
          <Field label="N.º de factura" htmlFor="documentNumber"><Input id="documentNumber" value={form.documentNumber} onChange={set("documentNumber")} /></Field>
        </div>
      </details>

      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
      <Button className="w-full sm:w-auto" disabled={pending || !total || !category} onClick={submit} data-testid="expense-save">{pending ? "Guardando…" : "Guardar gasto"}</Button>
    </div>
  );
}
