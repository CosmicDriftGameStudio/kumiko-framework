// The demo tenant's letterhead data: what the template editor shows in its company rail and what the
// layouts print in header and footer. The company is fictional; IBAN and BIC are format-valid examples.

import { BRANDING_QN } from "@cosmicdrift/kumiko-bundled-features/branding";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  type COMPANY_PLACEHOLDERS,
  companyConfigKey,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";

export const COMPANY_NAME = "Nordwind Service GmbH";
export const BRAND_COLOR = "#1F5468";

const COMPANY_DATA = {
  companyAddress: "Hafenstraße 14\n20457 Hamburg",
  companyPhone: "+49 40 5550 1200",
  companyEmail: "service@nordwind-service.example",
  companyWebsite: "www.nordwind-service.example",
  companyRegister: "Amtsgericht Hamburg, HRB 123456",
  companyVatId: "DE123456789",
  companyManagement: "Jana Berger, Timo Voss",
  companyBank: "Nordbank Hamburg",
  companyIban: "DE89 3704 0044 0532 0130 00",
  companyBic: "NOBADEHHXXX",
} as const satisfies Record<(typeof COMPANY_PLACEHOLDERS)[number], string>;

const CONFIG_VALUES: ReadonlyArray<readonly [string, string]> = [
  [BRANDING_QN.accentColor, BRAND_COLOR],
  [companyConfigKey("companyName"), COMPANY_NAME],
  ...Object.entries(COMPANY_DATA).map(([name, value]) => [companyConfigKey(name), value] as const),
];

export async function seedCompanyProfile(
  write: (qn: string, payload: Record<string, unknown>) => Promise<unknown>,
): Promise<void> {
  for (const [key, value] of CONFIG_VALUES) {
    await write(ConfigHandlers.set, { key, value, scope: "tenant" });
  }
}

// A 160 px PNG of the fictional wordmark tile; resources reject SVG, so the layouts embed this raster.
export const LOGO_RESOURCES = {
  logo: {
    fileName: "nordwind-logo.png",
    contentType: "image/png",
    base64:
      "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",
  },
} as const;
