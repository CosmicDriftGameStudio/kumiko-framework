import { describe, expect, test } from "bun:test";
import { SYSTEM_USER_ID } from "@cosmicdrift/kumiko-framework/engine";
import { BRANDING_LOGO_FILE_TYPE, BRANDING_SETTINGS_SCREEN_QN } from "../constants.ts";
import { hasBrandingLogoMarker, isServableBrandingLogoOrigin } from "../logo-origin.ts";

const UPLOADER_ID = "11111111-0000-4000-8000-000000000001";

describe("branding logo origin", () => {
  test("a file stored before the marker existed is servable only when the system wrote it, and never counts as marked", () => {
    const unmarked = { entityType: null, entityId: null, fieldName: null };
    expect(isServableBrandingLogoOrigin({ ...unmarked, insertedById: SYSTEM_USER_ID })).toBe(true);
    expect(hasBrandingLogoMarker({ ...unmarked, insertedById: SYSTEM_USER_ID })).toBe(false);
    expect(isServableBrandingLogoOrigin({ ...unmarked, insertedById: UPLOADER_ID })).toBe(false);
    expect(isServableBrandingLogoOrigin({ ...unmarked, insertedById: null })).toBe(false);
  });

  test("a marker counts only as a whole, whoever wrote the row", () => {
    const row = { insertedById: SYSTEM_USER_ID, fieldName: "logo" };
    expect(
      hasBrandingLogoMarker({ ...row, entityType: BRANDING_LOGO_FILE_TYPE, entityId: null }),
    ).toBe(false);
    expect(
      hasBrandingLogoMarker({
        ...row,
        entityType: BRANDING_SETTINGS_SCREEN_QN,
        entityId: "branding:config:other",
      }),
    ).toBe(false);
    expect(
      hasBrandingLogoMarker({ ...row, entityType: BRANDING_LOGO_FILE_TYPE, entityId: "logo" }),
    ).toBe(true);
  });
});
