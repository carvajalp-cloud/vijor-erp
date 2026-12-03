import Link from "next/link";

import { ExpenseForm } from "@/components/expense-form";
import { PageHeader } from "@/components/ui";
import { tryApi } from "@/lib/api";

interface Options { categories: { role: string; label: string }[]; paidWith: { role: string; label: string }[] }

export default async function NewExpensePage() {
  const options = await tryApi<Options | null>("contabilidad", "/expenses/options", null);
  return (
    <div className="max-w-2xl">
      <PageHeader title="Nuevo gasto" subtitle="Foto de la factura, monto y listo" actions={<Link href="/contabilidad/gastos" className="text-sm font-semibold text-brand hover:underline">Volver</Link>} />
      {options ? <ExpenseForm categories={options.categories} paidWith={options.paidWith} /> : <p className="rounded-xl border border-line bg-white p-5 text-sm text-muted">Contabilidad no responde en este momento. Intenta en un rato.</p>}
    </div>
  );
}
