import { describe, expect, test } from "bun:test";
import { mergeModelSettings, modelSettingsOfRevision } from "../model-settings.ts";

describe("mergeModelSettings — provider/model pair", () => {
  test("a revision provider brings its own model and ignores the fallback model", () => {
    expect(
      mergeModelSettings(
        { providerId: "beta", model: "beta-1" },
        { providerId: "alpha", model: "alpha-1" },
      ),
    ).toEqual({ providerId: "beta", model: "beta-1" });
  });

  test("a revision provider without model leaves the model open, never the fallback's", () => {
    expect(
      mergeModelSettings({ providerId: "beta" }, { providerId: "alpha", model: "alpha-1" }),
    ).toEqual({ providerId: "beta" });
  });

  test("without a revision provider the fallback pair applies", () => {
    expect(
      mergeModelSettings({ effort: "high" }, { providerId: "alpha", model: "alpha-1" }),
    ).toEqual({ providerId: "alpha", model: "alpha-1", effort: "high" });
  });

  test("nothing on either side stays empty", () => {
    expect(mergeModelSettings({}, {})).toEqual({});
  });
});

describe("mergeModelSettings — per-field effort and maxTokens", () => {
  test("each field takes the revision value first, then the fallback", () => {
    expect(mergeModelSettings({ effort: "high" }, { effort: "low", maxTokens: 2000 })).toEqual({
      effort: "high",
      maxTokens: 2000,
    });
    expect(mergeModelSettings({ maxTokens: 500 }, { effort: "low", maxTokens: 2000 })).toEqual({
      effort: "low",
      maxTokens: 500,
    });
  });
});

describe("modelSettingsOfRevision", () => {
  test("null columns become absent keys", () => {
    expect(
      modelSettingsOfRevision({ providerId: null, model: null, effort: null, maxTokens: null }),
    ).toEqual({});
  });

  test("stored columns become settings", () => {
    expect(
      modelSettingsOfRevision({
        providerId: "alpha",
        model: "alpha-1",
        effort: "max",
        maxTokens: 10,
      }),
    ).toEqual({ providerId: "alpha", model: "alpha-1", effort: "max", maxTokens: 10 });
  });

  test("a stored effort outside the effort levels is dropped", () => {
    expect(
      modelSettingsOfRevision({ providerId: null, model: null, effort: "turbo", maxTokens: null }),
    ).toEqual({});
  });
});
