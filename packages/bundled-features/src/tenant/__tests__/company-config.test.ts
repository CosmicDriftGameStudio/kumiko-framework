import { describe, expect, test } from "bun:test";
import { fieldFormatViolation } from "@cosmicdrift/kumiko-types/field-format";
import { COMPANY_DATA_KEYS, companyDataConfig } from "../company-config.ts";

describe("company data config", () => {
  test("email, website, VAT ID, IBAN and BIC carry the matching format", () => {
    expect(companyDataConfig("companyEmail").format).toBe("email");
    expect(companyDataConfig("companyWebsite").format).toBe("website");
    expect(companyDataConfig("companyVatId").format).toBe("vatId");
    expect(companyDataConfig("companyIban").format).toBe("iban");
    expect(companyDataConfig("companyBic").format).toBe("bic");
    expect(companyDataConfig("companyAddress").format).toBeUndefined();
  });

  test("each key's format accepts empty, a valid value and rejects an invalid one", () => {
    const samples = {
      companyEmail: ["info@firma.de", "info@firma"],
      companyWebsite: ["firma.de", "firma"],
      companyVatId: ["DE 123 456 789", "DE12345678"],
      companyIban: ["DE89 3704 0044 0532 0130 00", "DE89 3704 0044 0532 0130 01"],
      companyBic: ["GENODEF1S04", "GENODEF1S0"],
    } as const;
    for (const [key, [valid, invalid]] of Object.entries(samples)) {
      const format = companyDataConfig(key as keyof typeof samples).format;
      if (format === undefined) throw new Error(`no format on ${key}`);
      expect(fieldFormatViolation(format, "")).toBeUndefined();
      expect(fieldFormatViolation(format, valid)).toBeUndefined();
      expect(fieldFormatViolation(format, invalid)).toBeDefined();
    }
  });

  test("the company name is the first field and the first letterhead line", () => {
    expect(COMPANY_DATA_KEYS[0]).toBe("companyName");
    expect(companyDataConfig("companyName").mask?.section).toBe("tenant.company.section.contact");
    expect(companyDataConfig("companyAddress").mask?.preview?.head[0]?.fields).toEqual([
      "companyName",
    ]);
  });

  test("address and management are multiline, keys form three sections", () => {
    expect(companyDataConfig("companyAddress").mask?.multiline).toBe(true);
    expect(companyDataConfig("companyManagement").mask?.multiline).toBe(true);
    expect(companyDataConfig("companyPhone").mask?.multiline).toBeUndefined();
    const sections = new Set(COMPANY_DATA_KEYS.map((k) => companyDataConfig(k).mask?.section));
    expect(sections.size).toBe(3);
  });

  test("the bank section lists bank name, IBAN, BIC in that order", () => {
    const bankKeys = COMPANY_DATA_KEYS.filter(
      (k) => companyDataConfig(k).mask?.section === "tenant.company.section.bank",
    ).sort(
      (a, b) => (companyDataConfig(a).mask?.order ?? 0) - (companyDataConfig(b).mask?.order ?? 0),
    );
    expect(bankKeys).toEqual(["companyBank", "companyIban", "companyBic"]);
  });
});
