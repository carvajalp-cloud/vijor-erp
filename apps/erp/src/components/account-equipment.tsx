import { Field, Input, Select } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { Pill } from "@/components/ui";
import { createEquipmentAction, updateEquipmentAction } from "@/lib/actions";
import type { ApiResult } from "@/lib/api";
import { EQUIPMENT_SOURCE, EQUIPMENT_STATUS, EQUIPMENT_TYPE, dateTime, shortTime } from "@/lib/format";
import type { AgentView, EquipmentView } from "@/lib/types";

export interface AccountSite {
  id: string;
  name: string;
  address: string;
}

/** monitoreo's last RMM check-in per agent (`AgentView.rmmAgentId` → `lastSeenAt`); null when monitoreo could not answer. */
export type Checkins = ReadonlyMap<string, string | null> | null;

export function checkinsOf(agents: ApiResult<AgentView[]>): Checkins {
  return agents.ok ? new Map(agents.data.map((a) => [a.rmmAgentId, a.lastSeenAt])) : null;
}

/**
 * "Última conexión": for an RMM row, the agent's current check-in as monitoreo sees it (the same value as /monitoreo).
 * mesa's own `lastSeenAt` only moves when monitoreo sends a new inventory, and monitoreo sends one only when the
 * agents' identity changes (hostname, OS, serial, type, retired), never for a check-in: on its own it would show the
 * time of the last inventory change. It is the fallback, labelled as such, when monitoreo does not know the agent.
 */
export function LastSeen({ e, checkins }: { e: EquipmentView; checkins: Checkins }) {
  if (e.source !== "rmm" || e.assetId === null) return <>{shortTime(e.lastSeenAt)}</>;
  if (checkins?.has(e.assetId)) return <>{shortTime(checkins.get(e.assetId) ?? null)}</>;
  return (
    <>
      {shortTime(e.lastSeenAt)}
      {e.lastSeenAt ? <span className="block text-xs text-muted">según el último inventario</span> : null}
    </>
  );
}

function TypeSelect({ id, defaultValue }: { id: string; defaultValue: string }) {
  return (
    <Select id={id} name="type" required defaultValue={defaultValue}>
      {Object.entries(EQUIPMENT_TYPE).map(([k, v]) => (
        <option key={k} value={k}>{v}</option>
      ))}
    </Select>
  );
}

function SiteSelect({ id, sites, defaultValue }: { id: string; sites: AccountSite[]; defaultValue: string }) {
  return (
    <Select id={id} name="siteId" defaultValue={defaultValue}>
      <option value="">Sin sede</option>
      {sites.map((s) => (
        <option key={s.id} value={s.id}>{s.name}</option>
      ))}
    </Select>
  );
}

/** "Agregar equipo" (F8.1): manual register in mesa (`source manual`). */
export function NewEquipmentForm({ accountId, sites }: { accountId: string; sites: AccountSite[] }) {
  return (
    <ActionForm action={createEquipmentAction} submitLabel="Agregar equipo" className="mt-3 space-y-3">
      <input type="hidden" name="accountId" value={accountId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Tipo" htmlFor="eq-type">
          <TypeSelect id="eq-type" defaultValue="computadora" />
        </Field>
        <Field label="Nombre del equipo" htmlFor="eq-hostname">
          <Input id="eq-hostname" name="hostname" required maxLength={120} placeholder="Ej.: PC-RECEPCION" />
        </Field>
        <Field label="Serie" htmlFor="eq-serial">
          <Input id="eq-serial" name="serial" maxLength={120} />
        </Field>
        <Field label="Sistema operativo" htmlFor="eq-os">
          <Input id="eq-os" name="os" maxLength={200} placeholder="Ej.: Windows 11 Pro" />
        </Field>
        <Field label="Sede" htmlFor="eq-site">
          <SiteSelect id="eq-site" sites={sites} defaultValue="" />
        </Field>
        <Field label="Nota" htmlFor="eq-note">
          <Input id="eq-note" name="note" maxLength={500} />
        </Field>
      </div>
    </ActionForm>
  );
}

function EditEquipment({ e, accountId, sites }: { e: EquipmentView; accountId: string; sites: AccountSite[] }) {
  const key = (field: string) => `eq-${field}-${e.id}`;
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs font-medium text-brand">Editar</summary>
      <ActionForm action={updateEquipmentAction} submitLabel="Guardar cambios" variant="secondary" className="mt-2 space-y-2" resetOnSuccess={false}>
        <input type="hidden" name="id" value={e.id} />
        <input type="hidden" name="accountId" value={accountId} />
        <Field label="Tipo" htmlFor={key("type")}>
          <TypeSelect id={key("type")} defaultValue={e.type} />
        </Field>
        <Field label="Nombre del equipo" htmlFor={key("hostname")}>
          <Input id={key("hostname")} name="hostname" defaultValue={e.hostname} required maxLength={120} />
        </Field>
        <Field label="Serie" htmlFor={key("serial")}>
          <Input id={key("serial")} name="serial" defaultValue={e.serial ?? ""} maxLength={120} />
        </Field>
        <Field label="Sistema operativo" htmlFor={key("os")}>
          <Input id={key("os")} name="os" defaultValue={e.os ?? ""} maxLength={200} />
        </Field>
        <Field label="Sede" htmlFor={key("site")}>
          <SiteSelect id={key("site")} sites={sites} defaultValue={e.siteId ?? ""} />
        </Field>
        <Field label="Nota" htmlFor={key("note")}>
          <Input id={key("note")} name="note" defaultValue={e.note ?? ""} maxLength={500} />
        </Field>
      </ActionForm>
      <ActionForm
        action={updateEquipmentAction}
        submitLabel={e.status === "retirado" ? "Marcar activo" : "Retirar equipo"}
        variant="ghost"
        {...(e.status === "retirado" ? {} : { confirm: "¿Retirar este equipo? Queda en el historial como retirado." })}
      >
        <input type="hidden" name="id" value={e.id} />
        <input type="hidden" name="accountId" value={accountId} />
        <input type="hidden" name="status" value={e.status === "retirado" ? "activo" : "retirado"} />
      </ActionForm>
    </details>
  );
}

/** The account's equipment as mesa keeps it (non-retired first, hostname asc), manual and RMM rows alike. */
export function EquipmentTable({
  accountId,
  items,
  sites,
  canEdit,
  checkins,
}: {
  accountId: string;
  items: EquipmentView[];
  sites: AccountSite[];
  canEdit: boolean;
  checkins: Checkins;
}) {
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="account-equipment">
        <thead>
          <tr><th>Equipo</th><th>Tipo</th><th>Sede</th><th>Sistema</th><th>Estado</th><th>Origen</th><th>Última conexión</th></tr>
        </thead>
        <tbody>
          {items.map((e) => (
            <tr key={e.id}>
              <td>
                <span className="font-medium">{e.hostname}</span>
                {e.serial ? <span className="block text-xs text-muted">Serie {e.serial}</span> : null}
                {e.note ? <span className="block whitespace-pre-wrap text-xs text-muted">{e.note}</span> : null}
                {canEdit ? <EditEquipment e={e} accountId={accountId} sites={sites} /> : null}
              </td>
              <td>{EQUIPMENT_TYPE[e.type] ?? e.type}</td>
              <td>{e.siteId ? (siteName.get(e.siteId) ?? "—") : "—"}</td>
              <td>{e.os ?? "—"}</td>
              <td><Pill value={e.status} label={EQUIPMENT_STATUS[e.status] ?? e.status} /></td>
              <td>{EQUIPMENT_SOURCE[e.source] ?? e.source}</td>
              <td>
                <LastSeen e={e} checkins={checkins} />
                <span className="block text-xs text-muted">actualizado {dateTime(e.updatedAt)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
