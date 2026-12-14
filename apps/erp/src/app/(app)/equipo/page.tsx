import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { NewTechnician, SellerTeamRow, TechnicianRow } from "@/components/team-admin";
import { PageHeader } from "@/components/ui";
import { tryApi } from "@/lib/api";

interface Technician { id: string; name: string; email: string | null; active: boolean }
interface Seller { ownerId: string; name: string; profile: string | null; active: boolean; commissionEligible: boolean; phone: string | null }

/** Admin: who may enter the técnico app, and the sales team (profile, commission, phone on proposals). */
export default async function TeamPage() {
  const session = await auth();
  if (!(session?.roles ?? []).includes("admin")) notFound();
  const [techs, sellers] = await Promise.all([tryApi<Technician[]>("mesa", "/technicians", []), tryApi<Seller[]>("ventas", "/sales-team", [])]);
  return (
    <div className="space-y-8">
      <PageHeader title="Equipo" subtitle="Técnicos y vendedores." />
      <section className="space-y-3">
        <h2 className="font-bold">Técnicos</h2>
        <p className="text-xs text-muted">Entran a tecnico.vijornetworks.com con este correo.</p>
        <NewTechnician />
        <table className="data">
          <thead><tr><th>Nombre</th><th>Correo</th><th></th></tr></thead>
          <tbody>{techs.map((t) => <TechnicianRow key={t.id} id={t.id} name={t.name} email={t.email} active={t.active} />)}</tbody>
        </table>
      </section>
      <section className="space-y-3">
        <h2 className="font-bold">Vendedores</h2>
        <p className="text-xs text-muted">Aparecen aquí la primera vez que entran al ERP.</p>
        <table className="data">
          <thead><tr><th>Nombre</th><th>Perfil</th><th></th><th></th><th>Teléfono en propuestas</th><th></th></tr></thead>
          <tbody>
            {sellers.map((s) => (
              <SellerTeamRow key={s.ownerId} ownerId={s.ownerId} name={s.name} profile={s.profile} active={s.active} commissionEligible={s.commissionEligible} phone={s.phone} />
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
