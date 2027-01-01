import { describe, expect, test } from "bun:test";
import { COMPANY_DATA_KEYS } from "../../tenant/company-config.ts";
import { COMPANY_PLACEHOLDERS } from "../web/constants.ts";

describe("COMPANY_PLACEHOLDERS", () => {
  // The company name has no placeholder of its own: `{{tenantName}}` prints it.
  test("names exactly the other tenant company config keys", () => {
    expect([...COMPANY_PLACEHOLDERS]).toEqual(
      COMPANY_DATA_KEYS.filter((key) => key !== "companyName"),
    );
  });
});
