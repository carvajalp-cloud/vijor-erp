"use client";

import { Button, Input } from "@vijor/ui";
import { useState, useTransition } from "react";

import { createTechnicianAction, type SellerProfile, updateSellerAction, updateTechnicianAction } from "@/lib/team-actions";

type R = { ok: true } | { ok: false; message: string };
function useRun() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<R>, ok = "Guardado.", after?: () => void) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.message });
      if (r.ok) after?.();
    });
  const note = msg ? <span className={`text-xs ${msg.ok ? "text-green-700" : "text-red-600"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</span> : null;
  return { run, busy, note };
}

export function NewTechnician() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const { run, busy, note } = useRun();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => createTechnicianAction(name, email), "Técnico agregado.", () => { setName(""); setEmail(""); });
      }}
    >
      <label className="text-sm">Nombre<Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="text-sm">Correo con el que entra<Input required type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <Button type="submit" className="min-h-12" disabled={busy}>Agregar técnico</Button>
      {note}
    </form>
  );
}

export function TechnicianRow({ id, name, email, active }: { id: string; name: string; email: string | null; active: boolean }) {
  const [on, setOn] = useState(active);
  const { run, busy, note } = useRun();
  return (
    <tr>
      <td>{name}</td>
      <td>{email ?? <span className="text-muted">Sin correo: no puede entrar a la app</span>}</td>
      <td>
        <Button
          size="sm"
          variant={on ? "secondary" : "primary"}
          className="min-h-12"
          disabled={busy}
          onClick={() => run(() => updateTechnicianAction(id, { active: !on }), on ? "Desactivado." : "Activado.", () => setOn(!on))}
        >
          {on ? "Desactivar" : "Activar"}
        </Button>
        {on ? null : <span className="ml-2 text-xs text-muted">Inactivo</span>} {note}
      </td>
    </tr>
  );
}

const PROFILES: { value: string; label: string }[] = [
  { value: "", label: "Sin perfil" },
  { value: "vendedora", label: "Vendedor/a" },
  { value: "supervisora", label: "Supervisor/a" },
  { value: "direccion", label: "Dirección" },
];

export function SellerTeamRow(p: { ownerId: string; name: string; profile: string | null; active: boolean; commissionEligible: boolean; phone: string | null }) {
  const [profile, setProfile] = useState(p.profile ?? "");
  const [active, setActive] = useState(p.active);
  const [commission, setCommission] = useState(p.commissionEligible);
  const [phone, setPhone] = useState(p.phone ?? "");
  const { run, busy, note } = useRun();
  return (
    <tr>
      <td>{p.name}</td>
      <td>
        <select aria-label={`Perfil de ${p.name}`} className="min-h-12 rounded border px-2" value={profile} onChange={(e) => setProfile(e.target.value)}>
          {PROFILES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </td>
      <td><label className="flex min-h-12 items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={active} onChange={(e) => setActive(e.target.checked)} /> Activo</label></td>
      <td><label className="flex min-h-12 items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={commission} onChange={(e) => setCommission(e.target.checked)} /> Comisión</label></td>
      <td><Input aria-label={`Teléfono de ${p.name}`} inputMode="tel" className="w-36" value={phone} onChange={(e) => setPhone(e.target.value)} /></td>
      <td>
        <Button
          size="sm"
          className="min-h-12"
          disabled={busy}
          onClick={() => run(() => updateSellerAction(p.ownerId, { profile: (profile || null) as SellerProfile, active, commissionEligible: commission, phone: phone.trim() || null }))}
        >
          Guardar
        </Button>
        {note}
      </td>
    </tr>
  );
}
