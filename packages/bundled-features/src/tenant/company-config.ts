import { type ConfigKeyDefinition, createTenantConfig } from "@cosmicdrift/kumiko-framework/engine";
import type { ConfigEditPreview } from "@cosmicdrift/kumiko-framework/ui-types";
import type { CheckedTextFormat } from "@cosmicdrift/kumiko-types/field-format";
import type { NavIconKey } from "@cosmicdrift/kumiko-types/nav";

// Array order is the order on the settings screen (sections appear in the order of their first key).
export const COMPANY_DATA_KEYS = [
  "companyName",
  "companyAddress",
  "companyPhone",
  "companyEmail",
  "companyWebsite",
  "companyRegister",
  "companyVatId",
  "companyManagement",
  "companyBank",
  "companyIban",
  "companyBic",
] as const;
export type CompanyDataKey = (typeof COMPANY_DATA_KEYS)[number];

export const COMPANY_SECTION_I18N_KEYS = {
  contact: "tenant.company.section.contact",
  legal: "tenant.company.section.legal",
  bank: "tenant.company.section.bank",
} as const;
type CompanySection = keyof typeof COMPANY_SECTION_I18N_KEYS;

type CompanyKeyLayout = {
  readonly icon: NavIconKey;
  readonly section: CompanySection;
  readonly multiline?: true;
  readonly hasHint?: true;
};

const COMPANY_KEY_LAYOUT: Readonly<Record<CompanyDataKey, CompanyKeyLayout>> = {
  companyName: { icon: "building", section: "contact" },
  companyAddress: { icon: "map-pin", section: "contact", multiline: true },
  companyPhone: { icon: "phone", section: "contact" },
  companyEmail: { icon: "mail", section: "contact" },
  companyWebsite: { icon: "link", section: "contact" },
  companyRegister: { icon: "file", section: "legal", hasHint: true },
  companyVatId: { icon: "receipt", section: "legal" },
  companyManagement: { icon: "user", section: "legal", multiline: true, hasHint: true },
  companyBank: { icon: "building", section: "bank" },
  companyIban: { icon: "coins", section: "bank", hasHint: true },
  companyBic: { icon: "hash", section: "bank" },
};

// Mirrors the letterhead layout: sender block on top, legal and bank details in the footer.
export const COMPANY_LETTERHEAD_PREVIEW: ConfigEditPreview = {
  title: "tenant.company.preview.title",
  emptyHint: "tenant.company.preview.empty",
  head: [
    { fields: ["companyName"] },
    { fields: ["companyAddress"] },
    { fields: ["companyPhone", "companyEmail", "companyWebsite"] },
  ],
  foot: [
    { fields: ["companyManagement"] },
    { fields: ["companyRegister"] },
    { fields: ["companyVatId"], labeled: true },
    { fields: ["companyBank"] },
    { fields: ["companyIban", "companyBic"], labeled: true },
  ],
};

export function companyI18nKey(key: CompanyDataKey): string {
  return `tenant.company.${key}`;
}

export function companyHintI18nKey(key: CompanyDataKey): string {
  return `tenant.company.${key}.hint`;
}

const COMPANY_KEY_FORMATS: Readonly<Partial<Record<CompanyDataKey, CheckedTextFormat>>> = {
  companyEmail: "email",
  companyWebsite: "website",
  companyVatId: "vatId",
  companyIban: "iban",
  companyBic: "bic",
};

// Printed on documents (letterhead, footer); the generated settings screen groups them in three sections.
export function companyDataConfig(key: CompanyDataKey): ConfigKeyDefinition<"text"> {
  const layout = COMPANY_KEY_LAYOUT[key];
  const format = COMPANY_KEY_FORMATS[key];
  return createTenantConfig("text", {
    default: "",
    ...(format !== undefined && { format }),
    mask: {
      title: companyI18nKey(key),
      icon: layout.icon,
      order: 10 + COMPANY_DATA_KEYS.indexOf(key),
      section: COMPANY_SECTION_I18N_KEYS[layout.section],
      ...(layout.hasHint && { description: companyHintI18nKey(key) }),
      ...(layout.multiline && { multiline: true as const }),
      ...(key === "companyAddress" && { preview: COMPANY_LETTERHEAD_PREVIEW }),
    },
  });
}
