import { describe, expect, it } from "vitest";

import { attachmentOf } from "./notify.service.js";

describe("O4 attachments", () => {
  it("only attaches files of bucket reportes", () => {
    expect(attachmentOf({ attachment: { bucket: "reportes", key: "visitas/x/f.pdf", filename: "f.pdf" } })).toEqual({
      bucket: "reportes",
      key: "visitas/x/f.pdf",
      filename: "f.pdf",
      contentType: "application/pdf",
    });
    expect(attachmentOf({ attachment: { bucket: "firmas", key: "visitas/x/firma.png", filename: "firma.png" } })).toBeUndefined();
    expect(attachmentOf({})).toBeUndefined();
  });
});
