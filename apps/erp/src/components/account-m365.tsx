import { Button, Checkbox, Field, Input, Select, Textarea } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { Banner, Panel, Pill, ServiceProblem } from "@/components/ui";
import { linkM365Action, m365AltaAction, m365BajaAction, protectedUpnsAction, syncM365Action } from "@/lib/actions";
import { apiResult } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { isUuid, qs } from "@/lib/params";
import { R2, hasRole } from "@/lib/roles";
import { type ClientesStatus, type M365ChangeView, type M365SkuView, type M365StaffView, type M365UserView, M365_ERROR } from "@/lib/types";

const CHANGE_STATUS: Record<string, string> = { pendiente: "En proceso", aplicado: "Aplicado", fallido: "No se completó" };
const CHANGE_TONE: Record<string, string> = { pendiente: "pendiente", aplicado: "aceptada", fallido: "rechazada" };
const USER_SOURCE: Record<string, string> = { portal: "Portal", erp: "Sistema interno", sync: "Sincronización" };
const APP_LABEL: Record<string, string> = { portal: "Portal", erp: "Sistema interno" };

/** A fresh idempotency key per rendered form (§5.1): a retry of the same submission reuses it; a revalidation renews it. */
const newRequestId = (): string => globalThis.crypto.randomUUID();

/** "Microsoft 365 en modo de prueba" / "no disponible en este ambiente" (§12.2, §19 minor 13). */
function GraphBanner({ mode }: { mode: string }) {
  if (mode === "simulated") {
    return (
      <Banner tone="warning" testId="m365-simulated">
        <p className="font-semibold">Microsoft 365 en modo de prueba</p>
        <p>Los usuarios y licencias salen de un directorio simulado: ningún cambio llega a Microsoft.</p>
      </Banner>
    );
  }
  if (mode === "no_disponible") {
    return (
      <Banner tone="danger" testId="m365-unavailable">
        <p className="font-semibold">Microsoft 365 no disponible en este ambiente</p>
        <p>Falta conectar Microsoft Graph con credenciales reales: no se pueden vincular directorios ni hacer altas o bajas.</p>
      </Banner>
    );
  }
  return null;
}

/** Step 1 of the link form: the directory id, so clientes can list its licences (`/m365/skus`). */
function SkuLookup({ accountId, msTenantId }: { accountId: string; msTenantId: string }) {
  return (
    <form method="get" action={`/clientes/${accountId}`} className="mt-3 flex flex-wrap items-end gap-3" data-testid="m365-sku-lookup">
      <input type="hidden" name="tab" value="m365" />
      <Field label="Directorio (tenant id)" htmlFor="m365-tenant">
        <Input id="m365-tenant" name="msTenantId" defaultValue={msTenantId} required className="min-w-80 font-mono text-xs" />
      </Field>
      <Button type="submit" variant="secondary" size="sm">Consultar licencias</Button>
    </form>
  );
}

function LinkForm({ accountId, msTenantId, skus, view }: { accountId: string; msTenantId: string; skus: M365SkuView[]; view: M365StaffView | null }) {
  return (
    <ActionForm action={linkM365Action} submitLabel={view?.linked ? "Guardar vínculo" : "Vincular directorio"} className="mt-3 space-y-3" resetOnSuccess={false}>
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="msTenantId" value={msTenantId} />
      <p className="text-xs text-muted">Directorio <span className="font-mono">{msTenantId}</span></p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Dominio" htmlFor="m365-domain">
          <Input id="m365-domain" name="domain" required defaultValue={view?.domain ?? ""} placeholder="empresa.com.pa" />
        </Field>
        <Field label="Licencia por defecto" htmlFor="m365-sku">
          <Select id="m365-sku" name="defaultSkuId" required defaultValue={view?.sku?.skuId ?? skus[0]?.skuId ?? ""}>
            {skus.map((s) => (
              <option key={s.skuId} value={s.skuId}>
                {s.name} · {s.consumed} de {s.total} en uso
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox name="portalChangesEnabled" defaultChecked={view?.portalChangesEnabled ?? false} />
        Permitir cambios desde el portal
      </label>
    </ActionForm>
  );
}

function LinkPanel({ accountId, view, msTenantId, canWrite }: { accountId: string; view: M365StaffView | null; msTenantId: string; canWrite: boolean }) {
  return (
    <Panel title="Directorio de Microsoft 365" testId="m365-link">
      {view?.linked ? (
        <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
          <div><dt className="text-muted">Dominio</dt><dd>{view.domain ?? "—"}</dd></div>
          <div><dt className="text-muted">Directorio (tenant id)</dt><dd className="font-mono text-xs">{view.tenantId ?? "—"}</dd></div>
          <div><dt className="text-muted">Licencia por defecto</dt><dd>{view.sku?.name ?? "—"}</dd></div>
          <div><dt className="text-muted">Cambios desde el portal</dt><dd>{view.portalChangesEnabled ? "Permitidos" : "No permitidos"}</dd></div>
          <div><dt className="text-muted">Última sincronización</dt><dd>{dateTime(view.lastSyncAt)}</dd></div>
          {view.lastSyncError ? <div><dt className="text-muted">Error de la última sincronización</dt><dd className="text-red-700">{view.lastSyncError}</dd></div> : null}
        </dl>
      ) : (
        <p className="mt-2 text-sm text-muted">Esta cuenta todavía no tiene un directorio de Microsoft 365 vinculado.</p>
      )}
      {canWrite ? (
        <details className="mt-3" open={!view?.linked || msTenantId !== ""}>
          <summary className="cursor-pointer font-medium text-brand">{view?.linked ? "Cambiar el vínculo" : "Vincular el directorio del cliente"}</summary>
          <SkuLookup accountId={accountId} msTenantId={msTenantId || (view?.tenantId ?? "")} />
          {msTenantId ? <SkuStep accountId={accountId} msTenantId={msTenantId} view={view} /> : null}
        </details>
      ) : null}
    </Panel>
  );
}

/** Step 2: the licences of that directory, then the link itself (clientes verifies the SKU and runs a first sync). */
async function SkuStep({ accountId, msTenantId, view }: { accountId: string; msTenantId: string; view: M365StaffView | null }) {
  const skus = await apiResult<M365SkuView[]>("clientes", `/accounts/${accountId}/m365/skus${qs({ msTenantId })}`);
  if (!skus.ok) {
    return skus.status === 409 || skus.status === 503 || skus.status === 400 ? (
      <p className="mt-3 text-sm text-red-700">{skus.message}</p>
    ) : (
      <div className="mt-3"><ServiceProblem what="Microsoft 365" status={skus.status} /></div>
    );
  }
  if (skus.data.length === 0) return <p className="mt-3 text-sm text-muted">Ese directorio no tiene licencias contratadas.</p>;
  return <LinkForm accountId={accountId} msTenantId={msTenantId} skus={skus.data} view={view} />;
}

function UsersTable({ accountId, users, canWrite }: { accountId: string; users: M365UserView[]; canWrite: boolean }) {
  if (users.length === 0) return <p className="mt-2 text-sm text-muted">Sin usuarios en el directorio.</p>;
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="m365-users">
        <thead>
          <tr><th>Nombre</th><th>Correo</th><th>Estado</th><th>Licencia</th><th>Origen</th>{canWrite ? <th /> : null}</tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>
                {u.displayName}
                {u.protected ? <span className="ml-2"><Pill value="incidente_seguridad" label="Protegido" /></span> : null}
              </td>
              <td className="font-mono text-xs">{u.userPrincipalName}</td>
              <td><Pill value={u.enabled ? "activo" : "cerrado"} label={u.enabled ? "Activo" : "Bloqueado"} /></td>
              <td>{u.licensed ? "Sí" : "No"}</td>
              <td>{USER_SOURCE[u.source] ?? u.source}</td>
              {canWrite ? (
                <td>
                  {u.enabled && !u.protected ? (
                    <ActionForm
                      action={m365BajaAction}
                      submitLabel="Dar de baja"
                      variant="ghost"
                      confirm={`¿Seguro que quieres dar de baja a ${u.userPrincipalName}? No podrá entrar a su correo y su licencia quedará libre. Sus datos no se borran.`}
                    >
                      <input type="hidden" name="accountId" value={accountId} />
                      <input type="hidden" name="userId" value={u.id} />
                      <input type="hidden" name="clientRequestId" value={newRequestId()} />
                    </ActionForm>
                  ) : u.protected && u.enabled ? (
                    <span className="text-xs text-muted">Solo desde el centro de administración</span>
                  ) : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChangesTable({ changes }: { changes: M365ChangeView[] }) {
  if (changes.length === 0) return <p className="mt-2 text-sm text-muted">Todavía no hay altas ni bajas.</p>;
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="data" data-testid="m365-changes">
        <thead>
          <tr><th>Fecha</th><th>Cambio</th><th>Usuario</th><th>Estado</th><th>Pidió</th><th>Desde</th></tr>
        </thead>
        <tbody>
          {changes.map((c) => (
            <tr key={c.id}>
              <td>{dateTime(c.at)}</td>
              <td>{c.action === "alta" ? "Alta" : "Baja"}</td>
              <td>
                {c.displayName}
                <span className="block font-mono text-xs text-muted">{c.userPrincipalName}</span>
              </td>
              <td>
                <Pill value={CHANGE_TONE[c.status] ?? c.status} label={CHANGE_STATUS[c.status] ?? c.status} />
                {c.errorCode ? <span className="block text-xs text-red-700">{M365_ERROR[c.errorCode] ?? c.errorCode}</span> : null}
              </td>
              <td>{c.requestedByName ?? "—"}</td>
              <td>{APP_LABEL[c.app] ?? c.app}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The "Microsoft 365" tab of /clientes/[id] (§12.2, F4.1, F4.4b): link, protected users, sync, staff alta/baja, history. */
export async function AccountM365Tab({ accountId, roles, msTenantId: rawTenant }: { accountId: string; roles: string[]; msTenantId: string }) {
  const msTenantId = isUuid(rawTenant) ? rawTenant.toLowerCase() : "";
  const [result, status] = await Promise.all([
    apiResult<M365StaffView>("clientes", `/accounts/${accountId}/m365`),
    apiResult<ClientesStatus>("clientes", "/status"),
  ]);
  const mode = result.ok ? result.data.graphMode : status.ok ? status.data.graphMode : "";
  const canWrite = hasRole(roles, R2) && mode !== "no_disponible";
  if (!result.ok && result.status !== 404) {
    return (
      <div className="space-y-4" data-testid="tab-m365">
        <GraphBanner mode={mode} />
        <ServiceProblem what="Microsoft 365" status={result.status} />
      </div>
    );
  }
  const view = result.ok ? result.data : null;
  const free = view?.licences ? Math.max(0, view.licences.total - view.licences.consumed) : null;
  return (
    <div className="space-y-6" data-testid="tab-m365">
      <GraphBanner mode={mode} />
      <LinkPanel accountId={accountId} view={view} msTenantId={msTenantId} canWrite={canWrite} />
      {view?.linked ? (
        <>
          <Panel title="Usuarios" testId="m365-users-panel">
            <p className="mt-1 text-sm" data-testid="m365-counts">
              {view.licensedUsers} usuarios con licencia · {view.enabledUsers} activos
              {free !== null && view.licences ? ` · ${free} licencias libres de ${view.licences.total}` : ""}
            </p>
            {canWrite ? (
              <ActionForm action={syncM365Action} submitLabel="Sincronizar ahora" variant="secondary" className="mt-2">
                <input type="hidden" name="accountId" value={accountId} />
              </ActionForm>
            ) : null}
            <UsersTable accountId={accountId} users={view.users} canWrite={canWrite} />
          </Panel>
          {canWrite ? (
            <Panel title="Dar de alta un usuario" testId="m365-alta">
              <p className="mt-1 text-xs text-muted">La contraseña temporal se muestra una sola vez aquí. Al entrar por primera vez el usuario deberá cambiarla.</p>
              <ActionForm action={m365AltaAction} submitLabel="Dar de alta" className="mt-3 space-y-3">
                <input type="hidden" name="accountId" value={accountId} />
                <input type="hidden" name="clientRequestId" value={newRequestId()} />
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Nombre" htmlFor="m365-first">
                    <Input id="m365-first" name="firstName" required maxLength={60} />
                  </Field>
                  <Field label="Apellido" htmlFor="m365-last">
                    <Input id="m365-last" name="lastName" required maxLength={60} />
                  </Field>
                  <Field label="Usuario" htmlFor="m365-alias" hint={`El correo será usuario@${view.domain ?? "dominio"}`}>
                    <Input id="m365-alias" name="alias" required maxLength={64} />
                  </Field>
                </div>
              </ActionForm>
            </Panel>
          ) : null}
          <Panel title="Usuarios protegidos" testId="m365-protected">
            <p className="mt-1 text-sm text-muted">Solo nuestro equipo puede darlos de baja (también los que tienen un rol de administrador en Microsoft).</p>
            {canWrite ? (
              <ActionForm action={protectedUpnsAction} submitLabel="Guardar usuarios protegidos" variant="secondary" className="mt-3" resetOnSuccess={false}>
                <input type="hidden" name="accountId" value={accountId} />
                <Field label="Correos, uno por línea" htmlFor="m365-protected-upns">
                  <Textarea id="m365-protected-upns" name="upns" rows={3} defaultValue={(view.protectedUpns ?? []).join("\n")} />
                </Field>
              </ActionForm>
            ) : (
              <p className="mt-2 text-sm">{(view.protectedUpns ?? []).join(", ") || "Ninguno"}</p>
            )}
          </Panel>
          <Panel title="Historial de altas y bajas" testId="m365-history">
            <ChangesTable changes={view.changes} />
          </Panel>
        </>
      ) : null}
    </div>
  );
}
