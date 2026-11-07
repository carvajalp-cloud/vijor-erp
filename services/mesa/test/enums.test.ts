import {
  accountStatusSchema,
  contractKindSchema,
  contractStatusSchema,
  equipmentItemSchema,
  equipmentStatusSchema,
  equipmentTypeSchema,
  ticketChannelSchema,
  ticketKindSchema,
  ticketPrioritySchema,
  ticketStatusSchema,
  visitKindSchema,
} from "@vijor/events";
import { describe, expect, it } from "vitest";

import { SLOT_KINDS, SLOT_STATUSES } from "../src/domain/agenda.js";
import { ACCOUNT_STATUSES, CONTRACT_KINDS, CONTRACT_STATUSES } from "../src/domain/contract.js";
import { EQUIPMENT_SOURCES, EQUIPMENT_STATUSES, EQUIPMENT_TYPES } from "../src/domain/equipment.js";
import {
  TICKET_CHANNELS,
  TICKET_EVENT_AUTHORS,
  TICKET_EVENT_DIRECTIONS,
  TICKET_EVENT_KINDS,
  TICKET_KINDS,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
} from "../src/domain/ticket.js";
import { CLIENT_COMMAND_OPS, VISIT_KINDS, VISIT_STATUSES } from "../src/domain/visit.js";
import * as schema from "../src/infrastructure/db/schema.js";

/**
 * C11 / N25: every inline enum of schema.ts equals its domain constant and, where the vocabulary
 * travels in events, the @vijor/events enum. Pure (no database).
 */
const CASES: [string, readonly string[], readonly string[], readonly string[] | null][] = [
  ["tickets.channel", schema.tickets.channel.enumValues, TICKET_CHANNELS, ticketChannelSchema.options],
  ["tickets.kind", schema.tickets.kind.enumValues, TICKET_KINDS, ticketKindSchema.options],
  ["tickets.priority", schema.tickets.priority.enumValues, TICKET_PRIORITIES, ticketPrioritySchema.options],
  ["tickets.status", schema.tickets.status.enumValues, TICKET_STATUSES, ticketStatusSchema.options],
  ["ticket_events.kind", schema.ticketEvents.kind.enumValues, TICKET_EVENT_KINDS, null],
  ["ticket_events.direction", schema.ticketEvents.direction.enumValues, TICKET_EVENT_DIRECTIONS, null],
  ["ticket_events.author_kind", schema.ticketEvents.authorKind.enumValues, TICKET_EVENT_AUTHORS, null],
  ["visits.kind", schema.visits.kind.enumValues, VISIT_KINDS, visitKindSchema.options],
  ["visits.status", schema.visits.status.enumValues, VISIT_STATUSES, null],
  ["tech_slots.kind", schema.techSlots.kind.enumValues, SLOT_KINDS, null],
  ["tech_slots.status", schema.techSlots.status.enumValues, SLOT_STATUSES, null],
  ["account_rm.status", schema.accountRm.status.enumValues, ACCOUNT_STATUSES, accountStatusSchema.options],
  ["contract_rm.kind", schema.contractRm.kind.enumValues, CONTRACT_KINDS, contractKindSchema.options],
  ["contract_rm.status", schema.contractRm.status.enumValues, CONTRACT_STATUSES, contractStatusSchema.options],
  ["equipment.type", schema.equipment.type.enumValues, EQUIPMENT_TYPES, equipmentTypeSchema.options],
  ["equipment.status", schema.equipment.status.enumValues, EQUIPMENT_STATUSES, equipmentStatusSchema.options],
  ["equipment.source", schema.equipment.source.enumValues, EQUIPMENT_SOURCES, equipmentItemSchema.shape.source.options],
  ["client_commands.op", schema.clientCommands.op.enumValues, CLIENT_COMMAND_OPS, null],
];

describe("schema enums = domain constants = event vocabularies (C11)", () => {
  it.each(CASES)("%s", (_name, column, domain, events) => {
    expect([...column]).toEqual([...domain]);
    if (events !== null) expect([...events]).toEqual([...domain]);
  });

  it("covers every table of the module", () => {
    expect(Object.keys(schema.mesaSchema).sort()).toEqual(
      [
        "accountRm",
        "businessCalendar",
        "clientCommands",
        "contractRm",
        "counters",
        "equipment",
        "holidays",
        "mesaSettings",
        "slaPolicies",
        "techSlots",
        "technicians",
        "ticketEvents",
        "tickets",
        "visitPhotos",
        "visitQuotas",
        "visits",
      ].sort(),
    );
  });
});
