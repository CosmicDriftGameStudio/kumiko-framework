import { describe, expect, test } from "bun:test";
import { AiFoundationReasons } from "@cosmicdrift/kumiko-ai-foundation";
import { UnconfiguredError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { isStreamingNotSupported, isTenantSetupGap } from "../tenant-setup-gap.ts";

describe("isTenantSetupGap", () => {
  test("an empty setting is a setup gap", () => {
    expect(
      isTenantSetupGap(new UnconfiguredError({ feature: "ai-foundation", key: "text-connection" })),
    ).toBe(true);
  });

  test("a connection or model that points at nothing usable is a setup gap", () => {
    for (const reason of [
      AiFoundationReasons.unknownProvider,
      AiFoundationReasons.unknownModel,
      AiFoundationReasons.modelNotAllowedOnPlatformKey,
      AiFoundationReasons.euZdrEndpointNotAllowed,
      AiFoundationReasons.euZdrRequestNotRoutable,
      AiFoundationReasons.endpointInvalid,
    ]) {
      expect(isTenantSetupGap(new UnprocessableError(reason))).toBe(true);
    }
  });

  test("any other 422 is a real failure", () => {
    expect(
      isTenantSetupGap(new UnprocessableError(AiFoundationReasons.maxTokensExceedsModel)),
    ).toBe(false);
    expect(isTenantSetupGap(new UnprocessableError("somethingElse"))).toBe(false);
  });

  test("a non-422 error is a real failure", () => {
    expect(isTenantSetupGap(new Error("boom"))).toBe(false);
  });

  test("only streamingNotSupported means a model without live streaming", () => {
    expect(
      isStreamingNotSupported(new UnprocessableError(AiFoundationReasons.streamingNotSupported)),
    ).toBe(true);
    expect(isStreamingNotSupported(new UnprocessableError(AiFoundationReasons.unknownModel))).toBe(
      false,
    );
  });
});
