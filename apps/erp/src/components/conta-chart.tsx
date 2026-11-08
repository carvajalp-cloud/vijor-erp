import { Field, Input, Select } from "@vijor/ui";

import { ActionForm } from "@/components/action-form";
import { ACCOUNT_KIND, CHART_REVIEW_BANNER, Tag } from "@/components/conta-ui";
import { Banner, Panel, ResultRows } from "@/components/ui";
import { createAccountAction, setRoleAction, updateAccountAction } from "@/lib/actions";
import { apiResult } from "@/lib/api";
import type { ChartAccount, RoleMapping } from "@/lib/types";

/**
 * "Plan de cuentas": the chart (new account, rename, activate/deactivate) and "Conceptos y cuentas" (one account per
 * posting concept, D3). The rules never name an account number: changing a concept's account changes future entries
 * only (D3); history is fixed by reversal.
 */
export async function ChartTab() {
  const [accounts, roles] = await Promise.all([
    apiResult<ChartAccount[]>("contabilidad", "/accounts"),
    apiResult<RoleMapping[]>("contabilidad", "/roles"),
  ]);
  const all = accounts.ok ? accounts.data : [];
  return (
    <section data-testid="tab-plan" className="space-y-6">
      <Banner tone="warning" testId="chart-review">{CHART_REVIEW_BANNER}</Banner>
      <Panel title="Cuentas">
        <ResultRows result={accounts} what="Contabilidad" empty="El plan de cuentas está vacío.">
          {(rows) => (
            <div className="mt-3 overflow-x-auto">
              <table className="data" data-testid="chart-table">
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Cuenta</th>
                    <th>Tipo</th>
                    <th>Estado</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <td className="tabular-nums">{a.code}</td>
                      <td>
                        <details>
                          <summary className="cursor-pointer">{a.name}</summary>
                          <ActionForm action={updateAccountAction} submitLabel="Guardar nombre" variant="secondary" className="mt-2" resetOnSuccess={false}>
                            <input type="hidden" name="id" value={a.id} />
                            <Field label="Nombre" htmlFor={`acc-${a.id}`}>
                              <Input id={`acc-${a.id}`} name="name" defaultValue={a.name} required minLength={3} maxLength={120} />
                            </Field>
                          </ActionForm>
                        </details>
                      </td>
                      <td>{ACCOUNT_KIND[a.kind] ?? a.kind}</td>
                      <td>{a.active ? <Tag>Activa</Tag> : <Tag tone="red">Desactivada</Tag>}</td>
                      <td>
                        <ActionForm action={updateAccountAction} submitLabel={a.active ? "Desactivar" : "Activar"} variant="ghost">
                          <input type="hidden" name="id" value={a.id} />
                          <input type="hidden" name="active" value={a.active ? "false" : "true"} />
                        </ActionForm>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ResultRows>
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium text-brand">Nueva cuenta</summary>
          <ActionForm action={createAccountAction} submitLabel="Crear cuenta" className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field label="Código" htmlFor="new-code" hint="De 3 a 8 dígitos.">
              <Input id="new-code" name="code" required inputMode="numeric" pattern="[0-9]{3,8}" />
            </Field>
            <Field label="Nombre" htmlFor="new-name">
              <Input id="new-name" name="name" required minLength={3} maxLength={120} />
            </Field>
            <Field label="Tipo" htmlFor="new-kind">
              <Select id="new-kind" name="kind" defaultValue="activo">
                {Object.entries(ACCOUNT_KIND).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </Field>
          </ActionForm>
        </details>
      </Panel>
      <Panel title="Conceptos y cuentas" testId="role-mapping">
        <p className="mt-1 text-sm text-muted">Cada concepto de los asientos automáticos usa la cuenta que elijas aquí. Un concepto sin cuenta deja sus documentos en «Pendientes».</p>
        <ResultRows result={roles} what="Contabilidad" empty="No hay conceptos.">
          {(rows) => (
            <ul className="mt-3 divide-y divide-line">
              {rows.map((r) => (
                <li key={r.role} className="py-2">
                  <ActionForm action={setRoleAction} submitLabel="Guardar" variant="secondary" resetOnSuccess={false} className="flex flex-wrap items-end gap-3">
                    <input type="hidden" name="role" value={r.role} />
                    <div className="min-w-64 flex-1">
                      <Field label={r.label} htmlFor={`role-${r.role}`}>
                        <Select id={`role-${r.role}`} name="accountId" defaultValue={r.accountId ?? ""}>
                          <option value="">Sin cuenta</option>
                          {all.filter((a) => a.active || a.id === r.accountId).map((a) => (
                            <option key={a.id} value={a.id}>{a.code} · {a.name}{a.active ? "" : " (desactivada)"}</option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                    {r.accountId === null ? <Tag tone="amber">Sin cuenta</Tag> : null}
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </ResultRows>
      </Panel>
    </section>
  );
}
