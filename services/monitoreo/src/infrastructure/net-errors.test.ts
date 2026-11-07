import { describe, expect, it } from "vitest";

import { MAX_REASON, codeOf, isTimeout, networkReason, socketReason, timeoutReason } from "./net-errors.js";

const withCode = (code: string, message = `${code} detail`) => Object.assign(new Error(message), { code });

describe("net-errors (Spanish reasons staff read, review MONITOREO-FOUNDATION-1)", () => {
  it("maps known socket codes and keeps the code in parentheses", () => {
    expect(socketReason("ECONNREFUSED")).toBe("conexión rechazada (ECONNREFUSED)");
    expect(socketReason("ENOTFOUND")).toBe("no se encontró el nombre del destino (ENOTFOUND)");
    expect(socketReason("ECONNRESET")).toBe("conexión interrumpida (ECONNRESET)");
    expect(socketReason("EHOSTUNREACH")).toBe("destino inalcanzable (EHOSTUNREACH)");
    expect(socketReason("UND_ERR_SOCKET")).toBe("la conexión se cerró (UND_ERR_SOCKET)");
    expect(socketReason("EWEIRD")).toBe("conexión fallida (EWEIRD)");
  });

  it("timeouts read as 'sin respuesta en <ms> ms'", () => {
    expect(timeoutReason(5000)).toBe("sin respuesta en 5000 ms");
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), {
      name: "TimeoutError",
    });
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    expect(isTimeout(timeout)).toBe(true);
    expect(isTimeout(abort)).toBe(true);
    expect(isTimeout(new Error("x"))).toBe(false);
    expect(isTimeout("TimeoutError")).toBe(false);
    expect(networkReason(timeout, 1500)).toBe("sin respuesta en 1500 ms");
  });

  it("reads the code from undici's cause first, then from the error itself", () => {
    const fetchFailed = new TypeError("fetch failed", { cause: withCode("ECONNREFUSED") });
    expect(networkReason(fetchFailed, 5000)).toBe("conexión rechazada (ECONNREFUSED)");
    expect(networkReason(withCode("EAI_AGAIN"), 5000)).toBe(
      "no se pudo resolver el nombre del destino (EAI_AGAIN)",
    );
    expect(codeOf({ code: 42 })).toBeUndefined();
    expect(codeOf(null)).toBeUndefined();
  });

  it("without a code the library message is a detail in parentheses; nothing at all → 'error desconocido'", () => {
    expect(
      networkReason(new TypeError("fetch failed", { cause: new Error("other side closed") }), 5000),
    ).toBe("conexión fallida (other side closed)");
    expect(networkReason(new Error("socket hang up"), 5000)).toBe("conexión fallida (socket hang up)");
    expect(networkReason(new TypeError("fetch failed", { cause: new Error("bad port") }), 5000)).toBe(
      "puerto no permitido para http (bad port)",
    );
    expect(networkReason(new Error("   "), 5000)).toBe("error desconocido");
    expect(networkReason("weird", 5000)).toBe("error desconocido");
    const long = networkReason(new Error("x".repeat(400)), 5000);
    expect(long).toHaveLength(MAX_REASON);
    expect(long.startsWith("conexión fallida (xxx")).toBe(true);
  });
});
