import { describe, expect, it } from "vitest";

import { A1_DECLARATION_TEMPLATES, SERVICES_TEMPLATE_VERSION, SERVICES_TEMPLATE_VERSION_A5, templateFor } from "./contract.js";
import { A5_BONO_ENDS_AT, installmentAmount } from "./serviceProposal.js";

describe("A5 template (the 2027 page)", () => {
  it("is chosen when the services snapshot carries the page's conditions", () => {
    expect(templateFor({ services: { conditions: {} } })).toBe(SERVICES_TEMPLATE_VERSION_A5);
    expect(templateFor({ services: {} })).toBe(SERVICES_TEMPLATE_VERSION);
    expect(A1_DECLARATION_TEMPLATES).toContain(SERVICES_TEMPLATE_VERSION_A5);
  });

  it("instalments: 133.75 in 3 = 44.58; bonus until 2027-01-31 Panamá", () => {
    expect(installmentAmount("133.75", 3)).toBe("44.58");
    expect(A5_BONO_ENDS_AT.toISOString()).toBe("2027-02-01T05:00:00.000Z");
  });
});
