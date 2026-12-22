import { describe, expect, test } from "bun:test";
import { localeDeBundle } from "../strings";

describe("locale-de wording", () => {
  test("uses Mandant terminology, not raw Tenant/Organisation labels", () => {
    const roleAllowlist = new Set(["TenantAdmin", "SystemAdmin"]);
    const offenders: string[] = [];
    for (const [key, value] of Object.entries(localeDeBundle)) {
      if (roleAllowlist.has(value)) continue;
      if (/\bTenants?\b|\bOrganisation/i.test(value)) offenders.push(key);
    }
    expect(offenders).toEqual([]);
  });

  test("no German value uses the English word Account", () => {
    const offenders = Object.entries(localeDeBundle)
      .filter(([, value]) => /\bAccount/.test(value))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });
});
