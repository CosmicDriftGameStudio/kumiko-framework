import { describe, expect, test } from "bun:test";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { PLATFORM_SLOTS } from "../../connections/platform.ts";
import { AiFoundationReasons } from "../../reasons.ts";
import { availabilityReasonOf } from "../availability.ts";

const unknownProvider = (providerId: string) =>
  new UnprocessableError(AiFoundationReasons.unknownProvider, {
    message: `unknown ai connection "${providerId}"`,
    details: { providerId },
  });

describe("availabilityReasonOf for an unknown provider", () => {
  test("a platform slot without its key is noKey", () => {
    const [slot] = PLATFORM_SLOTS;
    if (!slot) throw new Error("platform slot expected");
    expect(availabilityReasonOf(unknownProvider(slot.id))).toBe("noKey");
  });

  test("a platform reference to no slot is notConfigured, not a missing key", () => {
    expect(availabilityReasonOf(unknownProvider("platform:no-such-slot"))).toBe("notConfigured");
  });
});
