import { describe, expect, it } from "vitest";

import * as domain from "./index.js";

describe("domain index", () => {
  it("re-exports the contract names (§8.2)", () => {
    for (const name of [
      "CHANNEL_KEYS",
      "CHANNEL_LABELS",
      "normalizeTouch",
      "classifyTouch",
      "leadTouches",
      "withUtm",
      "inWindow",
      "nextSendAt",
      "PA_HOLIDAYS",
      "personKey",
      "eligibility",
      "chooseCampaignChannel",
      "matchesLead",
      "matchesAccount",
      "exitReason",
      "isWhatsappCapable",
      "pickChannel",
      "nextStepAt",
      "renderMessage",
      "UnknownPlaceholderError",
      "TooLongError",
      "attributionReport",
      "maskEmail",
      "maskPhone",
      "PROMISE_WORDS",
      "promiseWordWarnings",
      "SEEDED_SEQUENCES",
      "money",
      "isoDatePa",
    ]) {
      expect(domain, name).toHaveProperty(name);
    }
  });
});
