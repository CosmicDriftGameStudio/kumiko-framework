import { describe, expect, test } from "bun:test";
import {
  CONSENT_TEXTS,
  consentTextVersion,
  documentsAcknowledgementTextFor,
  legalLinksFor,
  recordedConsentCheckboxTexts,
  refundLinkFor,
  resolveConsentLocale,
} from "../consumer-protection/consent-text.ts";
import { createBillingFoundationFeature } from "../feature.ts";
import type { ConsumerProtectionOptions } from "../types.ts";

function options(overrides: Partial<ConsumerProtectionOptions> = {}): ConsumerProtectionOptions {
  return {
    termsTextBlock: "billing-terms",
    vatNote: { de: "inkl. USt.", en: "incl. VAT" },
    operatorEmail: "billing@example.com",
    legalLinks: { terms: "/terms", withdrawal: "/withdrawal", privacy: "https://example.com/p" },
    ...overrides,
  };
}

function create(consumerProtection: ConsumerProtectionOptions, baseUrl?: string) {
  return () =>
    createBillingFoundationFeature({
      ...(baseUrl !== undefined && { baseUrl }),
      consumerProtection,
    });
}

describe("consent text", () => {
  test("version is 16 hex chars, stable, and differs per locale", () => {
    expect(consentTextVersion("de")).toMatch(/^[0-9a-f]{16}$/);
    expect(consentTextVersion("de")).toBe(consentTextVersion("de"));
    expect(consentTextVersion("de")).not.toBe(consentTextVersion("en"));
  });

  test("the early-performance checkbox names the compensation owed on withdrawal", () => {
    expect(CONSENT_TEXTS.de.earlyPerformance).toContain("Wertersatz");
    expect(CONSENT_TEXTS.en.earlyPerformance).toContain("proportionate amount");
    expect(consentTextVersion("de")).toBe("3ff074ed0ed33a21");
    expect(consentTextVersion("en")).toBe("44c428dc3ef7e011");
  });

  test("stored versions resolve to the wording the buyer ticked, current and superseded", () => {
    for (const locale of ["de", "en"] as const) {
      const current = recordedConsentCheckboxTexts(consentTextVersion(locale), locale);
      expect(current?.earlyPerformance).toBe(CONSENT_TEXTS[locale].earlyPerformance);
    }
    const oldDe = recordedConsentCheckboxTexts("250fb76ba2c88170", "de");
    expect(oldDe?.earlyPerformance).toContain("mit der Ausführung des Vertrags beginnt.");
    expect(oldDe?.earlyPerformance).not.toContain("Wertersatz");
    const oldEn = recordedConsentCheckboxTexts("b015ba10668cf5e9", "en");
    expect(oldEn?.earlyPerformance).not.toContain("proportionate");
    expect(oldEn?.withdrawalLoss).toBe(CONSENT_TEXTS.en.withdrawalLoss);
  });

  test("an unknown version, a wrong locale or a missing documents text resolves to nothing", () => {
    expect(recordedConsentCheckboxTexts("0000000000000000", "de")).toBeUndefined();
    expect(recordedConsentCheckboxTexts("250fb76ba2c88170", "en")).toBeUndefined();
    const documentsText = "Ich habe die AGB gelesen und bin mit ihnen einverstanden.";
    expect(recordedConsentCheckboxTexts("250fb76ba2c88170", "de", documentsText)).toBeUndefined();
    const withDocuments = consentTextVersion("de", documentsText);
    expect(recordedConsentCheckboxTexts(withDocuments, "de", documentsText)).toBeDefined();
    expect(recordedConsentCheckboxTexts(withDocuments, "de")).toBeUndefined();
  });

  test("documents text joins the version only when given, per locale and refund variant", () => {
    const withRefund = documentsAcknowledgementTextFor(
      options({
        documentsAcknowledgement: true,
        legalLinks: { terms: "/t", withdrawal: "/w", privacy: "/p", refund: "/r" },
      }),
      "de",
    );
    const withoutRefund = documentsAcknowledgementTextFor(
      options({ documentsAcknowledgement: true }),
      "de",
    );
    expect(withRefund).toContain("Erstattungsrichtlinie");
    expect(withoutRefund).not.toContain("Erstattungsrichtlinie");
    expect(documentsAcknowledgementTextFor(options(), "de")).toBeUndefined();
    expect(consentTextVersion("de", withRefund)).not.toBe(consentTextVersion("de"));
    expect(consentTextVersion("de", withRefund)).not.toBe(consentTextVersion("de", withoutRefund));
  });

  test("the documents checkbox text never asks consent to the privacy policy", () => {
    const legalLinks = { terms: "/t", withdrawal: "/w", privacy: "/p", refund: "/r" };
    for (const locale of ["de", "en"] as const) {
      const withRefund = documentsAcknowledgementTextFor(
        options({ documentsAcknowledgement: true, legalLinks }),
        locale,
      );
      const withoutRefund = documentsAcknowledgementTextFor(
        options({ documentsAcknowledgement: true }),
        locale,
      );
      expect(withRefund).not.toMatch(/Datenschutz|Privacy/i);
      expect(withoutRefund).not.toMatch(/Datenschutz|Privacy/i);
    }
    expect(
      documentsAcknowledgementTextFor(
        options({ documentsAcknowledgement: true, legalLinks }),
        "en",
      ),
    ).toContain("Refund Policy");
    expect(
      documentsAcknowledgementTextFor(options({ documentsAcknowledgement: true }), "en"),
    ).not.toContain("Refund");
  });

  test("the effective refund link is the provider's own, else the global one", () => {
    const set = { terms: "/t", withdrawal: "/w", privacy: "/p" };
    const withProviders = options({
      documentsAcknowledgement: true,
      legalLinks: { ...set, refund: "/global" },
      providerTexts: {
        a: { refundLink: "/a-refund" },
        perLocale: { refundLink: { de: "/de-refund", en: "/en-refund" } },
        b: {},
      },
    });
    expect(refundLinkFor(withProviders, "de", "a")).toBe("/a-refund");
    expect(refundLinkFor(withProviders, "en", "perLocale")).toBe("/en-refund");
    expect(refundLinkFor(withProviders, "de", "b")).toBe("/global");
    expect(refundLinkFor(withProviders, "de")).toBe("/global");
    expect(legalLinksFor(withProviders, "a")["de"].refund).toBe("/a-refund");
    expect(legalLinksFor(withProviders, "b")["de"].refund).toBe("/global");

    const noGlobal = options({
      documentsAcknowledgement: true,
      providerTexts: { a: { refundLink: "/a-refund" }, b: {} },
    });
    expect(refundLinkFor(noGlobal, "de", "b")).toBeUndefined();
    expect(legalLinksFor(noGlobal, "b")["de"].refund).toBeUndefined();
    expect(documentsAcknowledgementTextFor(noGlobal, "de", "a")).toContain("Erstattungsrichtlinie");
    expect(documentsAcknowledgementTextFor(noGlobal, "de", "b")).not.toContain(
      "Erstattungsrichtlinie",
    );
  });

  test("every locale carries all four texts", () => {
    for (const texts of Object.values(CONSENT_TEXTS)) {
      for (const text of Object.values(texts)) expect(text.length).toBeGreaterThan(20);
    }
  });

  test("locale resolution: exact, language part, fallback en", () => {
    expect(resolveConsentLocale("en")).toBe("en");
    expect(resolveConsentLocale("EN-gb")).toBe("en");
    expect(resolveConsentLocale("de-AT")).toBe("de");
    expect(resolveConsentLocale("fr")).toBe("en");
    expect(resolveConsentLocale("es")).toBe("en");
    expect(resolveConsentLocale(undefined)).toBe("en");
  });
});

describe("consumerProtection option validation", () => {
  const base = "https://app.example.com";

  test("accepts a complete configuration", () => {
    expect(create(options(), base)).not.toThrow();
  });

  test("requires baseUrl", () => {
    expect(create(options())).toThrow(/consumerProtection requires baseUrl/);
  });

  test("rejects an empty termsTextBlock", () => {
    expect(create(options({ termsTextBlock: " " }), base)).toThrow(/termsTextBlock/);
  });

  test("requires de and en VAT notes", () => {
    expect(create(options({ vatNote: { de: "x" } }), base)).toThrow(/"en"/);
    expect(create(options({ vatNote: { en: "x" } }), base)).toThrow(/"de"/);
  });

  test("rejects an invalid operator email", () => {
    expect(create(options({ operatorEmail: "not-an-email" }), base)).toThrow(/operatorEmail/);
  });

  test("legal links must be root-relative or https", () => {
    for (const bad of [
      "//evil.example/x",
      "http://example.com/x",
      "terms",
      "javascript:alert(1)",
    ]) {
      expect(
        create(options({ legalLinks: { terms: bad, withdrawal: "/w", privacy: "/p" } }), base),
      ).toThrow(/legalLinks\.terms/);
    }
  });

  test("legalLinks per locale needs de and en, each link validated", () => {
    const set = { terms: "/t", withdrawal: "/w", privacy: "/p" };
    expect(create(options({ legalLinks: { de: set, en: set } }), base)).not.toThrow();
    const incomplete = { de: set } as unknown as ConsumerProtectionOptions["legalLinks"];
    expect(create(options({ legalLinks: incomplete }), base)).toThrow(/"en" entry/);
    expect(
      create(
        options({ legalLinks: { de: set, en: { ...set, privacy: "http://x.example" } } }),
        base,
      ),
    ).toThrow(/legalLinks\.en\.privacy/);
  });

  test("refund link is optional and validated like the others", () => {
    const set = { terms: "/t", withdrawal: "/w", privacy: "/p" };
    expect(create(options({ legalLinks: { ...set, refund: "/r" } }), base)).not.toThrow();
    expect(create(options({ legalLinks: { ...set, refund: "http://x.example" } }), base)).toThrow(
      /legalLinks\.refund/,
    );
    expect(
      create(options({ legalLinks: { de: set, en: { ...set, refund: "//evil.example" } } }), base),
    ).toThrow(/legalLinks\.en\.refund/);
  });

  test("providerTexts refundLink is validated like the other links", () => {
    const refundOf = (refundLink: unknown) =>
      options({
        providerTexts: {
          a: {
            refundLink: refundLink as NonNullable<
              ConsumerProtectionOptions["providerTexts"]
            >[string]["refundLink"],
          },
        },
      });
    expect(create(refundOf("/r"), base)).not.toThrow();
    expect(create(refundOf({ de: "/r", en: "https://x.example/r" }), base)).not.toThrow();
    expect(create(refundOf("http://x.example"), base)).toThrow(/providerTexts\.a\.refundLink/);
    expect(create(refundOf({ de: "/r", en: "//evil.example" }), base)).toThrow(
      /providerTexts\.a\.refundLink\.en/,
    );
    expect(create(refundOf({ de: "/r" }), base)).toThrow(/providerTexts\.a\.refundLink\.en/);
  });
});
