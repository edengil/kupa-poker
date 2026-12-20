/* C5 PoC — טסטים לצינור חילוץ אישורי התשלום (דמה בלבד, לא מחווט לייצור). */
import { describe, it, expect } from "vitest";
import { parseAmount, parseCurrency, parseDate, cleanName, normalizeExtraction } from "../lib/paymentProof/normalize.js";
import { extractPaymentConfirmation, visionClientFromText } from "../lib/paymentProof/extract.js";
import { createGatewayVisionClient, gatewayConfigured } from "../lib/paymentProof/gateway.js";
import { simulateOcrText } from "../lib/paymentProof/simulatedOcr.js";
import { SYNTHETIC_CASES, caseLines } from "../lib/paymentProof/syntheticCases.js";

describe("c5 normalize: amounts", () => {
  it("parses plain, grouped and decimal amounts", () => {
    expect(parseAmount("₪250")).toBe(250);
    expect(parseAmount("₪1,250.50")).toBe(1250.5);
    expect(parseAmount('180 ש"ח')).toBe(180);
    expect(parseAmount(300)).toBe(300);
  });
  it("rejects empty / non-numeric / non-positive", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("אין")).toBeNull();
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount(null)).toBeNull();
  });
});

describe("c5 normalize: dates", () => {
  it("parses numeric formats incl. two-digit year", () => {
    expect(parseDate("12/12/2026 21:43")).toBe("2026-12-12");
    expect(parseDate("05.12.2026")).toBe("2026-12-05");
    expect(parseDate("01/12/26")).toBe("2026-12-01");
    expect(parseDate("2026-12-12")).toBe("2026-12-12");
  });
  it("parses Hebrew month names", () => {
    expect(parseDate("12 בדצמבר 2026")).toBe("2026-12-12");
    expect(parseDate("3 בינואר 2027")).toBe("2027-01-03");
  });
  it("rejects impossible dates", () => {
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("99/99/2026")).toBeNull();
    expect(parseDate("")).toBeNull();
    expect(parseDate(null)).toBeNull();
  });
});

describe("c5 normalize: currency & name", () => {
  it("detects ILS variants and flags assumption", () => {
    expect(parseCurrency("₪", "")).toEqual({ currency: "ILS", assumed: false });
    expect(parseCurrency("", '180 ש"ח')).toEqual({ currency: "ILS", assumed: false });
    expect(parseCurrency("", "180")).toEqual({ currency: "ILS", assumed: true });
    expect(parseCurrency("$", "")).toEqual({ currency: "USD", assumed: false });
  });
  it("cleans names and rejects junk", () => {
    expect(cleanName("שם השולח: דנה לוי")).toBe("דנה לוי");
    expect(cleanName("  שירה   בן דוד ")).toBe("שירה בן דוד");
    expect(cleanName("123")).toBeNull();
    expect(cleanName("")).toBeNull();
  });
});

describe("c5 normalizeExtraction", () => {
  it("full extraction scores high confidence, no issues", () => {
    const r = normalizeExtraction({ payerName: "דנה לוי", amountText: "₪250", dateText: "12/12/2026" });
    expect(r).toMatchObject({ name: "דנה לוי", amount: 250, currency: "ILS", date: "2026-12-12", level: "high" });
    expect(r.issues).toEqual([]);
  });
  it("missing date stays null and is reported, money fields still parse", () => {
    const r = normalizeExtraction({ payerName: "ליאור פז", amountText: "₪500", dateText: "" });
    expect(r.date).toBeNull();
    expect(r.issues).toContain("date_unparsed");
    expect(r.amount).toBe(500);
  });
  it("empty raw yields low confidence and all issues", () => {
    const r = normalizeExtraction(null);
    expect(r.level).toBe("low");
    expect(r.name).toBeNull();
    expect(r.amount).toBeNull();
  });
});

describe("c5 extract pipeline", () => {
  const img = { data: new Uint8Array([1, 2, 3]), mediaType: "image/png" };
  it("requires image data and a vision client", async () => {
    await expect(extractPaymentConfirmation(null, { visionClient: async () => ({}) })).rejects.toThrow(/image data/);
    await expect(extractPaymentConfirmation(img, {})).rejects.toThrow(/visionClient/);
  });
  it("runs vision client → normalize end to end", async () => {
    const r = await extractPaymentConfirmation(img, {
      visionClient: async () => ({ payerName: "יוסי כהן", amountText: "₪100", currencyText: "₪", dateText: "05.12.2026" }),
    });
    expect(r).toMatchObject({ name: "יוסי כהן", amount: 100, date: "2026-12-05", level: "high" });
    expect(r.raw.payerName).toBe("יוסי כהן");
  });
  it("text-label client parses a transcribed receipt", async () => {
    const text = caseLines(SYNTHETIC_CASES[0]).join("\n");
    const r = await extractPaymentConfirmation(img, { visionClient: visionClientFromText(text) });
    expect(r).toMatchObject({ name: "דנה לוי", amount: 250, date: "2026-12-12" });
  });
  it("non-object vision output degrades to low-confidence empty result", async () => {
    const r = await extractPaymentConfirmation(img, { visionClient: async () => null });
    expect(r.level).toBe("low");
    expect(r.amount).toBeNull();
  });
});

describe("c5 gateway client (offline)", () => {
  it("reports unconfigured without any gateway credential", () => {
    expect(gatewayConfigured({})).toBe(false);
    expect(gatewayConfigured({ AI_GATEWAY_API_KEY: "x" })).toBe(true);
    expect(gatewayConfigured({ VERCEL_OIDC_TOKEN: "x" })).toBe(true);
  });
  it("throws a clear config error before any network call", () => {
    expect(() => createGatewayVisionClient({ env: {} })).toThrow(/AI_GATEWAY_API_KEY/);
  });
});

describe("c5 simulated OCR", () => {
  it("clean level is identity; noise is deterministic per seed", () => {
    const t = "שם השולח: דנה לוי\nסכום: ₪250";
    expect(simulateOcrText(t, "clean", 1)).toBe(t);
    expect(simulateOcrText(t, "heavy", 7)).toBe(simulateOcrText(t, "heavy", 7));
  });
});

describe("c5 synthetic cases sanity", () => {
  it("has 12-15 fictional cases with unique ids", () => {
    expect(SYNTHETIC_CASES.length).toBeGreaterThanOrEqual(12);
    expect(SYNTHETIC_CASES.length).toBeLessThanOrEqual(15);
    expect(new Set(SYNTHETIC_CASES.map((c) => c.id)).size).toBe(SYNTHETIC_CASES.length);
  });
});
