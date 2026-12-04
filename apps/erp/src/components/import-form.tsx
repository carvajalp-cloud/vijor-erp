"use client";

import { Button } from "@vijor/ui";
import Link from "next/link";
import { useActionState, useRef, useState } from "react";

import { submitKeepingFields } from "@/components/action-form";
import { type ImportState, importLeadsAction } from "@/lib/actions";

/** CSV import: choose the file → preview (nothing is written) → "Importar N prospectos". */
export function ImportForm() {
  const [state, action, pending] = useActionState<ImportState, FormData>(importLeadsAction, null);
  const [csv, setCsv] = useState("");
  const [filename, setFilename] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const preview = state?.ok && state.dryRun ? state.result : null;
  const done = state?.ok && !state.dryRun ? state.result : null;

  return (
    <div className="space-y-4">
      <form
        ref={form}
        action={action}
        onSubmit={(e) => submitKeepingFields(e, action)}
        className="space-y-4 rounded-xl border border-line bg-white p-5"
        data-testid="import-form"
      >
        <input type="hidden" name="csv" value={csv} />
        <input type="hidden" name="filename" value={filename} />
        <label className="block text-sm font-semibold" htmlFor="file">Archivo CSV</label>
        <input
          id="file"
          type="file"
          accept=".csv,text/csv"
          className="block w-full text-sm"
          onChange={(e) => {
            const f = e.target.files?.[0];
            setFilename(f?.name ?? "");
            if (!f) return setCsv("");
            void f.text().then(setCsv);
          }}
        />
        <p className="text-xs text-muted">
          En Excel: Archivo → Guardar como → «CSV UTF-8». Columnas que se reconocen (en cualquier orden): Empresa, Contacto, Cargo, Teléfono, Correo, RUC, Rubro, Empleados, Sedes, Provincia, LinkedIn, Sitio web, Señal, Fuente, Prioridad, Notas, Valor estimado. Hasta 1000 filas por archivo.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="mode" value="preview" disabled={pending || !csv}>{pending ? "Revisando…" : "Revisar archivo"}</Button>
          {preview && preview.toCreate > 0 ? (
            <Button type="submit" name="mode" value="import" variant="secondary" disabled={pending}>
              Importar {preview.toCreate} prospecto{preview.toCreate === 1 ? "" : "s"}
            </Button>
          ) : null}
        </div>
        {state && !state.ok ? <p className="text-sm text-red-600">{state.message}</p> : null}
      </form>

      {done ? (
        <div className="rounded-xl border border-green-300 bg-green-50 p-5 text-sm" data-testid="import-done">
          <p className="font-semibold">Se importaron {done.created} prospectos.</p>
          <p className="mt-1">Quedaron en «1. Por contactar», a tu nombre y sin consentimiento de mercadeo (nunca entran a secuencias automáticas).</p>
          {done.batchId ? <Link href={`/leads?batch=${done.batchId}`} className="mt-2 inline-block text-brand hover:underline">Ver los prospectos de este archivo →</Link> : null}
        </div>
      ) : null}

      {preview || done ? <ImportDetail result={(preview ?? done)!} /> : null}
    </div>
  );
}

function ImportDetail({ result }: { result: NonNullable<Extract<ImportState, { ok: true }>>["result"] }) {
  return (
    <div className="space-y-4 rounded-xl border border-line bg-white p-5 text-sm">
      <p>
        Filas leídas: <strong>{result.read}</strong> · Nuevos: <strong>{result.toCreate}</strong> · Duplicados: <strong>{result.duplicates.length}</strong> · Avisos: <strong>{result.issues.length}</strong>
      </p>
      {result.duplicates.length > 0 ? (
        <div>
          <h3 className="font-semibold">Duplicados (no se importan)</h3>
          <ul className="mt-1 space-y-1">
            {result.duplicates.map((d) => (
              <li key={`${d.line}-${d.name}`}>
                Fila {d.line}: {d.name} → ya existe{" "}
                {d.existingLeadId ? <Link href={`/leads/${d.existingLeadId}`} className="text-brand hover:underline">{d.existingName}</Link> : d.existingName}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {result.issues.length > 0 ? (
        <div>
          <h3 className="font-semibold">Avisos</h3>
          <ul className="mt-1 space-y-1">
            {result.issues.map((i, n) => (
              <li key={n}>Fila {i.line}: {i.message}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
