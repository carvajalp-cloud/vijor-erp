"use client";

import { Button, Field, Input, Select } from "@vijor/ui";
import { useState } from "react";

import { Notice, type NoticeTone, Panel, Pill } from "@/components/ui";
import { type EquipmentForm, equipmentChanges, equipmentForm } from "@/lib/equipment";
import { type EquipmentPatch, ownItems, queueEquipmentCreate, queueEquipmentUpdate, queuedOps, scopes, useSync } from "@/lib/sync";
import { t } from "@/lib/t";
import { EQUIPMENT_TYPES, type EquipmentType, type EquipmentView } from "@/lib/types";

type Message = { tone: NoticeTone; text: string } | null;
type TextField = Exclude<keyof EquipmentForm, "type">;

function isEquipmentType(value: string): value is EquipmentType {
  return (EQUIPMENT_TYPES as readonly string[]).includes(value);
}

function TypeSelect({ id, value, onChange }: { id: string; value: EquipmentType; onChange: (v: EquipmentType) => void }) {
  return (
    <Select
      id={id}
      value={value}
      onChange={(e) => {
        if (isEquipmentType(e.target.value)) onChange(e.target.value);
      }}
    >
      {EQUIPMENT_TYPES.map((code) => (
        <option key={code} value={code}>
          {t.equipment.types[code]}
        </option>
      ))}
    </Select>
  );
}

function EquipmentRow({ item, queued, onMessage }: { item: EquipmentView; queued: boolean; onMessage: (m: Message) => void }) {
  // The row as it was when "Editar" opened (null = not editing). The bootstrap of the same page load may replace the
  // cached row right after the first render, so the form is filled from the current row only when editing starts.
  const [base, setBase] = useState<EquipmentView | null>(null);
  const [form, setForm] = useState<EquipmentForm>(() => equipmentForm(item));
  const [busy, setBusy] = useState(false);

  function startEditing(): void {
    setForm(equipmentForm(item));
    setBase(item);
  }

  function field(key: TextField) {
    return (e: { target: { value: string } }) => {
      const value = e.target.value;
      setForm((current) => ({ ...current, [key]: value }));
    };
  }

  async function send(patch: EquipmentPatch): Promise<void> {
    setBusy(true);
    try {
      await queueEquipmentUpdate(item.id, patch);
      onMessage({ tone: "ok", text: t.equipment.queued });
      setBase(null);
    } catch (err) {
      onMessage({ tone: "error", text: err instanceof Error ? err.message : t.errors.unknown });
    } finally {
      setBusy(false);
    }
  }

  function save(): void {
    if (!base) return;
    // only the fields the technician changed since the form opened (equipmentChanges)
    const patch = equipmentChanges(base, form);
    if (Object.keys(patch).length === 0) {
      setBase(null);
      return;
    }
    void send(patch);
  }

  function retire(): void {
    if (window.confirm(t.equipment.retireConfirm)) void send({ status: "retirado" });
  }

  const prefix = `eq-${item.id}`;
  return (
    <li className="rounded-lg border border-line p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-ink">{item.hostname}</p>
          <p className="text-xs text-muted">
            {t.equipment.types[item.type]}
            {item.serial ? ` · ${t.equipment.serial} ${item.serial}` : ""}
          </p>
          {queued ? <p className="text-xs font-semibold text-amber-700">{t.equipment.pending}</p> : null}
        </div>
        <Pill value={item.status} label={t.equipment.status[item.status]} />
      </div>
      {base ? (
        <form
          className="mt-3 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Field label={t.equipment.type} htmlFor={`${prefix}-type`}>
            <TypeSelect id={`${prefix}-type`} value={form.type} onChange={(type) => setForm((current) => ({ ...current, type }))} />
          </Field>
          <Field label={t.equipment.hostname} htmlFor={`${prefix}-hostname`}>
            <Input id={`${prefix}-hostname`} value={form.hostname} maxLength={120} required onChange={field("hostname")} />
          </Field>
          <Field label={t.equipment.serial} htmlFor={`${prefix}-serial`}>
            <Input id={`${prefix}-serial`} value={form.serial} maxLength={120} onChange={field("serial")} />
          </Field>
          <Field label={t.equipment.os} htmlFor={`${prefix}-os`}>
            <Input id={`${prefix}-os`} value={form.os} maxLength={200} onChange={field("os")} />
          </Field>
          <Field label={t.equipment.note} htmlFor={`${prefix}-note`}>
            <Input id={`${prefix}-note`} value={form.note} maxLength={500} onChange={field("note")} />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {t.equipment.save}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setBase(null)}>
              {t.equipment.cancel}
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="secondary" disabled={busy} onClick={startEditing}>
            {t.equipment.edit}
          </Button>
          {item.status !== "retirado" ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={retire}>
              {t.equipment.retire}
            </Button>
          ) : null}
        </div>
      )}
    </li>
  );
}

/**
 * Account equipment on a visit (CONTRACT §10.1, REQ-12): form `equipment-form` "Agregar equipo" (tipo, nombre, serie)
 * queued as `equipment_create` (source manual in mesa), and the account's list with "Editar" / "Retirar".
 */
export function EquipmentSection({
  accountId,
  visitId,
  siteId,
  equipment,
}: {
  accountId: string;
  visitId: string;
  siteId: string | null;
  equipment: readonly EquipmentView[];
}) {
  const s = useSync();
  const [type, setType] = useState<EquipmentType>("computadora");
  const [hostname, setHostname] = useState("");
  const [serial, setSerial] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const queuedCreates = ownItems(s).filter((i) => i.op === "equipment_create" && i.scope === scopes.account(accountId));
  const rows = [...equipment].sort((a, b) => Number(a.status === "retirado") - Number(b.status === "retirado") || a.hostname.localeCompare(b.hostname));

  async function create(): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      await queueEquipmentCreate(accountId, { type, hostname, serial, visitId, ...(siteId ? { siteId } : {}) });
      setHostname("");
      setSerial("");
      setMessage({ tone: "ok", text: t.equipment.queued });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : t.errors.unknown });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={t.visit.equipmentList}>
      <form
        data-testid="equipment-form"
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <Field label={t.equipment.type} htmlFor="eq-new-type">
          <TypeSelect id="eq-new-type" value={type} onChange={setType} />
        </Field>
        <Field label={t.equipment.hostname} htmlFor="eq-new-hostname">
          <Input id="eq-new-hostname" value={hostname} maxLength={120} required onChange={(e) => setHostname(e.target.value)} />
        </Field>
        <Field label={t.equipment.serial} htmlFor="eq-new-serial">
          <Input id="eq-new-serial" value={serial} maxLength={120} onChange={(e) => setSerial(e.target.value)} />
        </Field>
        <Button type="submit" disabled={busy || !hostname.trim()}>
          {t.visit.equipment}
        </Button>
      </form>
      {message ? (
        <div className="mt-3">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      ) : null}
      <ul className="mt-4 space-y-2">
        {queuedCreates.map((item) => {
          const host = item.body?.["hostname"];
          return (
            <li key={item.id} className="rounded-lg border border-dashed border-amber-300 bg-amber-50 p-3">
              <p className="font-semibold text-ink">{typeof host === "string" ? host : ""}</p>
              <p className="text-xs font-semibold text-amber-700">{t.equipment.pending}</p>
            </li>
          );
        })}
        {rows.map((item) => (
          <EquipmentRow key={item.id} item={item} queued={queuedOps(s, scopes.equipment(item.id)).length > 0} onMessage={setMessage} />
        ))}
      </ul>
      {rows.length === 0 && queuedCreates.length === 0 ? <p className="mt-3 text-sm text-muted">{t.visit.equipmentEmpty}</p> : null}
    </Panel>
  );
}
