// Every bundle is held to the English copy harvested from the real registrations, so no hand-kept key list can drift.

import { beforeAll, describe, expect, test } from "bun:test";
import type { TranslationValue } from "@cosmicdrift/kumiko-framework/ui-types";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { localeEsBundle } from "@cosmicdrift/kumiko-locale-es";
import { localeFrBundle } from "@cosmicdrift/kumiko-locale-fr";
import { localeItBundle } from "@cosmicdrift/kumiko-locale-it";
import { type EnHarvest, harvestEnglish } from "./i18n-harvest";

function placeholders(value: TranslationValue): string[] {
  const text = typeof value === "string" ? value : Object.values(value).join(" ");
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? "").sort();
}

type Bundle = Readonly<Record<string, string>>;

const SUPPORTED_LOCALES: readonly { readonly locale: string; readonly bundle: Bundle }[] = [
  { locale: "de", bundle: localeDeBundle },
  { locale: "es", bundle: localeEsBundle },
  { locale: "fr", bundle: localeFrBundle },
  { locale: "it", bundle: localeItBundle },
];

// Client plugins that ship no English copy of their own (their screens use server or renderer keys).
const CLIENTS_WITHOUT_OWN_COPY: ReadonlySet<string> = new Set([
  "client:cap-overview",
  "client:billing-foundation",
  "client:tenant",
  "client:delivery",
  "client:helpdesk",
  "client:legal-pages",
  "client:inbound-mail-foundation",
]);

let harvest: EnHarvest;

beforeAll(async () => {
  harvest = await harvestEnglish();
});

describe("i18n parity", () => {
  // A moved feature folder or catalog would otherwise drop out of the harvest silently.
  test("every harvest source family contributes entries", () => {
    const origins = Object.entries(harvest.entryCountByOrigin);
    const countFor = (prefix: string) =>
      origins.filter(([origin]) => origin.startsWith(prefix)).reduce((sum, [, n]) => sum + n, 0);
    expect(countFor("server:")).toBeGreaterThan(0);
    expect(countFor("client:")).toBeGreaterThan(0);
    expect(harvest.entryCountByOrigin["renderer"]).toBeGreaterThan(0);
    expect(harvest.entryCountByOrigin["mail:auth"]).toBeGreaterThan(0);
    expect(harvest.entryCountByOrigin["mail:gdpr"]).toBeGreaterThan(0);
  });

  test("every client and mail source yields entries", () => {
    const empty = Object.entries(harvest.entryCountByOrigin)
      .filter(
        ([origin, count]) =>
          /^(client|mail):/.test(origin) && count === 0 && !CLIENTS_WITHOUT_OWN_COPY.has(origin),
      )
      .map(([origin]) => origin);
    expect(empty).toEqual([]);
    expect(Object.keys(harvest.entryCountByOrigin).some((o) => o.startsWith("client:"))).toBe(true);
  });

  test("no key carries different English copy in different sources", () => {
    expect(harvest.conflicts).toEqual([]);
  });

  test("every registered English key has a value in every supported locale", () => {
    const missing = SUPPORTED_LOCALES.flatMap(({ locale, bundle }) =>
      Object.keys(harvest.en)
        .filter((key) => (bundle[key] ?? "").trim() === "")
        .map((key) => `${key} -> ${locale}`),
    );
    expect(missing).toEqual([]);
  });

  test("no locale bundle carries keys outside the registered English copy", () => {
    const extra = SUPPORTED_LOCALES.flatMap(({ locale, bundle }) =>
      Object.keys(bundle)
        .filter((key) => harvest.en[key] === undefined)
        .map((key) => `${key} -> ${locale}`),
    );
    expect(extra).toEqual([]);
  });

  test("interpolation placeholders match English in every locale", () => {
    const mismatched = SUPPORTED_LOCALES.flatMap(({ locale, bundle }) =>
      Object.keys(harvest.en)
        .filter(
          (key) =>
            placeholders(bundle[key] ?? "").join() !== placeholders(harvest.en[key] ?? "").join(),
        )
        .map((key) => `${key} -> ${locale}`),
    );
    expect(mismatched).toEqual([]);
  });

  test("locales use localized tenant wording, not raw English tenant labels", () => {
    const roleAllowlist = new Set(["TenantAdmin", "SystemAdmin"]);
    const offenders = SUPPORTED_LOCALES.flatMap(({ locale, bundle }) =>
      Object.entries(bundle)
        .filter(([, value]) => !roleAllowlist.has(value) && /\btenants?\b/i.test(value))
        .map(([key]) => `${key} -> ${locale}`),
    );
    expect(offenders).toEqual([]);
  });
});

describe("English copy", () => {
  test("typeToConfirm quotes the value in curly quotation marks", () => {
    expect(harvest.en["kumiko.dialog.typeToConfirm"]).toBe("Type “{value}” to confirm");
  });

  // The button label carries a price suffix after " · "; the hint names the button without it.
  test.each(["de", "en"])("%s names the paid readiness button by its label", (locale) => {
    const copy = locale === "en" ? harvest.en : localeDeBundle;
    const label = copy["readiness.screen.action.run-paid"];
    const buttonName = typeof label === "string" ? (label.split(" · ")[0] ?? "") : "";

    expect(buttonName.length).toBeGreaterThan(0);
    expect(copy["readiness.probe.paid-not-requested"]).toContain(buttonName);
  });
});
