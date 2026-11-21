import {
  accountStatusSchema,
  claimChannelSchema,
  contractKindSchema,
  contractStatusSchema,
  equipmentItemSchema,
  equipmentStatusSchema,
  equipmentTypeSchema,
  netopsSeveritySchema,
  netopsTicketKindSchema,
  personalDataSchema,
  ticketChannelSchema,
  ticketKindSchema,
  ticketPrioritySchema,
  ticketStatusSchema,
  visitKindSchema,
} from "@vijor/events";
import { describe, expect, it } from "vitest";

import { SLOT_KINDS, SLOT_STATUSES } from "../src/domain/agenda.js";
import { CLAIM_CATEGORIES, CLAIM_STATUSES } from "../src/domain/claims.js";
import { ACCOUNT_STATUSES, CONTRACT_KINDS, CONTRACT_STATUSES } from "../src/domain/contract.js";
import { EQUIPMENT_SOURCES, EQUIPMENT_STATUSES, EQUIPMENT_TYPES } from "../src/domain/equipment.js";
import { NETOPS_SEVERITIES, NETOPS_TICKET_KINDS } from "../src/domain/netops.js";
import { PORTAL_COMMAND_OPS } from "../src/domain/portal.js";
import { CLOSE_REASONS, DETECTED_BY, PERSONAL_DATA, SECURITY_STATUSES } from "../src/domain/security.js";
import {
  TICKET_CHANNELS,
  TICKET_EVENT_AUTHORS,
  TICKET_EVENT_DIRECTIONS,
  TICKET_EVENT_KINDS,
  TICKET_KINDS,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
} from "../src/domain/ticket.js";
import { CLIENT_COMMAND_OPS, EXTRA_QUOTE_STATUSES, VISIT_KINDS, VISIT_STATUSES } from "../src/domain/visit.js";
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
  // Phase 5: the portal ops (domain/portal.ts) follow the visit/ticket/equipment ops of domain/visit.ts
  ["client_commands.op", schema.clientCommands.op.enumValues, [...CLIENT_COMMAND_OPS, ...PORTAL_COMMAND_OPS], null],
  // A1
  ["visits.extra_quote_status", schema.visits.extraQuoteStatus.enumValues, EXTRA_QUOTE_STATUSES, null],
  ["security_incidents.status", schema.securityIncidents.status.enumValues, SECURITY_STATUSES, null],
  ["security_incidents.detected_by", schema.securityIncidents.detectedBy.enumValues, DETECTED_BY, null],
  ["security_incidents.personal_data", schema.securityIncidents.personalData.enumValues, PERSONAL_DATA, personalDataSchema.options],
  ["security_incidents.closed_reason", schema.securityIncidents.closedReason.enumValues, CLOSE_REASONS, null],
  // A2 customer claims
  ["customer_claims.status", schema.customerClaims.status.enumValues, CLAIM_STATUSES, null],
  ["customer_claims.category", schema.customerClaims.category.enumValues, CLAIM_CATEGORIES, null],
  ["customer_claims.channel", schema.customerClaims.channel.enumValues, ["whatsapp", "email", "portal", "manual"], claimChannelSchema.options],
];

describe("schema enums = domain constants = event vocabularies (C11)", () => {
  it.each(CASES)("%s", (_name, column, domain, events) => {
    expect([...column]).toEqual([...domain]);
    if (events !== null) expect([...events]).toEqual([...domain]);
  });

  it("Phase 8: the NetOps vocabularies of domain/netops.ts equal integraciones.ticket.solicitado's", () => {
    expect([...NETOPS_TICKET_KINDS]).toEqual([...netopsTicketKindSchema.options]);
    expect([...NETOPS_SEVERITIES]).toEqual([...netopsSeveritySchema.options]);
  });

  it("Phase 8: the equipment table has no RMM columns (asset id, last seen)", () => {
    const columns = Object.keys(schema.equipment);
    expect(columns).not.toContain("assetId");
    expect(columns).not.toContain("lastSeenAt");
  });

  it("tickets.kind has the six kinds of A1 (incidente_seguridad last)", () => {
    expect(schema.tickets.kind.enumValues).toHaveLength(6);
    expect(schema.tickets.kind.enumValues.at(-1)).toBe("incidente_seguridad");
  });

  it("covers every table of the module", () => {
    expect(Object.keys(schema.mesaSchema).sort()).toEqual(
      [
        "accountRm",
        "businessCalendar",
        "clientCommands",
        "contractRm",
        "counters",
        "customerClaims",
        "equipment",
        "holidays",
        "kpiSnapshots",
        "mesaSettings",
        "securityIncidents",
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
