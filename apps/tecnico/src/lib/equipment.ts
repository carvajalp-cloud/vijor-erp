import type { EquipmentPatch } from "./sync";
import type { EquipmentType, EquipmentView } from "./types";

/** The "Editar" form of an equipment row (CONTRACT §10.1, F8.2); text inputs hold "" for an empty value. */
export interface EquipmentForm {
  type: EquipmentType;
  hostname: string;
  serial: string;
  os: string;
  note: string;
}

/** The form filled from the row as it is when "Editar" opens: the snapshot `equipmentChanges` compares against. */
export function equipmentForm(item: EquipmentView): EquipmentForm {
  return { type: item.type, hostname: item.hostname, serial: item.serial ?? "", os: item.os ?? "", note: item.note ?? "" };
}

/**
 * Only the fields the technician changed since the form opened on `base`. An untouched field is never sent: it would
 * revert what mesa learned meanwhile (an ERP edit or another technician's edit of the OS or the serial) and an untouched serial must
 * never trip mesa's duplicate check. A blank name is never sent; a cleared serial, OS or note is (null in mesa).
 */
export function equipmentChanges(base: EquipmentView, form: EquipmentForm): EquipmentPatch {
  const start = equipmentForm(base);
  const hostname = form.hostname.trim();
  return {
    ...(form.type !== start.type ? { type: form.type } : {}),
    ...(hostname && hostname !== start.hostname ? { hostname: form.hostname } : {}),
    ...(form.serial.trim() !== start.serial ? { serial: form.serial } : {}),
    ...(form.os.trim() !== start.os ? { os: form.os } : {}),
    ...(form.note.trim() !== start.note ? { note: form.note } : {}),
  };
}
