import { describe, expect, test } from "bun:test";
import { fieldFormatViolation, isValidIban } from "../field-format.ts";

describe("fieldFormatViolation", () => {
  test("empty is valid for every format", () => {
    for (const format of ["email", "url", "website", "iban", "bic", "vatId"] as const) {
      expect(fieldFormatViolation(format, "")).toBeUndefined();
    }
  });

  test("whitespace-only is a violation, not an empty value", () => {
    for (const format of ["email", "url", "website", "iban", "bic", "vatId"] as const) {
      expect(fieldFormatViolation(format, "  ")).toBe(format);
    }
  });

  test("IBAN: spaces and case allowed, bad check digits rejected", () => {
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(fieldFormatViolation("iban", "de89370400440532013000")).toBeUndefined();
    expect(fieldFormatViolation("iban", "DE89 3704 0044 0532 0130 01")).toBe("iban");
    expect(fieldFormatViolation("iban", "12345")).toBe("iban");
  });

  test("VAT ID: generic shape, German variant needs DE plus 9 digits", () => {
    expect(fieldFormatViolation("vatId", "ATU12345678")).toBeUndefined();
    expect(fieldFormatViolation("vatId", "DE 123 456 789")).toBeUndefined();
    expect(fieldFormatViolation("vatId", "DE12345678")).toBe("vatIdDe");
    expect(fieldFormatViolation("vatId", "DE12345678A")).toBe("vatIdDe");
    expect(fieldFormatViolation("vatId", "1234")).toBe("vatId");
  });

  test("input longer than 254 characters is rejected without running the pattern", () => {
    expect(fieldFormatViolation("email", `${"a".repeat(300)}@firma.de`)).toBe("email");
    expect(fieldFormatViolation("website", `${"a.".repeat(200)}de`)).toBe("website");
  });

  test("a url may exceed the 254 character limit of the other formats up to 2048", () => {
    const url = (length: number) => `https://firma.de/${"a".repeat(length - 17)}`;
    expect(fieldFormatViolation("url", url(300))).toBeUndefined();
    expect(fieldFormatViolation("url", url(2048))).toBeUndefined();
    expect(fieldFormatViolation("url", url(2049))).toBe("url");
  });

  test("email, url, website, BIC", () => {
    expect(fieldFormatViolation("email", "info@firma.de")).toBeUndefined();
    expect(fieldFormatViolation("email", "info@firma")).toBe("email");
    expect(fieldFormatViolation("url", "https://firma.de")).toBeUndefined();
    expect(fieldFormatViolation("url", "www.firma.de")).toBe("url");
    expect(fieldFormatViolation("website", "www.firma.de")).toBeUndefined();
    expect(fieldFormatViolation("website", "mfg-hausverwaltung.de")).toBeUndefined();
    expect(fieldFormatViolation("website", "https://x.de/pfad?a=1")).toBeUndefined();
    expect(fieldFormatViolation("website", "http://www.x.de:8080")).toBeUndefined();
    expect(fieldFormatViolation("website", "firma")).toBe("website");
    expect(fieldFormatViolation("website", "firma.d")).toBe("website");
    expect(fieldFormatViolation("website", "mfg hausverwaltung.de")).toBe("website");
    expect(fieldFormatViolation("website", "-.de")).toBe("website");
    expect(fieldFormatViolation("bic", "GENODEF1S04")).toBeUndefined();
    expect(fieldFormatViolation("bic", "GENODEF1")).toBeUndefined();
    expect(fieldFormatViolation("bic", "GENODEF1S0")).toBe("bic");
  });
});
