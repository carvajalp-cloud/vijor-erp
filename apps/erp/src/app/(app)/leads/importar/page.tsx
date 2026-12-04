import { ImportForm } from "@/components/import-form";
import { PageHeader } from "@/components/ui";

export default function ImportarPage() {
  return (
    <div className="max-w-3xl">
      <PageHeader title="Importar prospectos" subtitle="Sube la lista en CSV: primero se revisa (duplicados y errores) y luego se importa" />
      <ImportForm />
    </div>
  );
}
