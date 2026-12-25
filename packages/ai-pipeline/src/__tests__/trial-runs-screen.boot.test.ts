import { describe, expect, test } from "bun:test";
import { fieldOptionLabelKeyPrefix } from "@cosmicdrift/kumiko-renderer/headless";
import { TRIAL_RUN_VARIANTS, TRIAL_RUN_VERDICT_TONES, TRIAL_RUN_VERDICTS } from "../entity.ts";
import { createAiPipelineFeature } from "../feature.ts";

const FIELD_KEY = "ai-pipeline:entity:ai-trial-run:field";

describe("ai-pipeline trial runs list", () => {
  const feature = createAiPipelineFeature([]);
  const screen = feature.screens["trial-runs"];
  const columns = screen?.type === "projectionList" ? screen.columns : [];
  type ColumnObject = Exclude<(typeof columns)[number], string>;
  const column = (field: string) =>
    columns.find((c): c is ColumnObject => typeof c !== "string" && c.field === field);

  test("columns carry the formats the projection list cannot derive from the entity", () => {
    expect(column("ranAt")?.renderer).toEqual({ format: "timestamp" });
    expect(column("tokens")?.valueType).toBe("number");
    expect(column("variant")?.renderer).toEqual({
      format: "enumOption",
      keyPrefix: fieldOptionLabelKeyPrefix("ai-pipeline", "ai-trial-run", "variant"),
    });
    expect(column("verdict")?.renderer).toEqual({
      format: "enumOption",
      keyPrefix: fieldOptionLabelKeyPrefix("ai-pipeline", "ai-trial-run", "verdict"),
      tones: TRIAL_RUN_VERDICT_TONES,
    });
  });

  test("only ranAt is sortable because the list handler cannot order by the other columns", () => {
    const sortableFields = columns
      .filter((c): c is ColumnObject => typeof c !== "string" && c.sortable !== false)
      .map((c) => c.field);
    expect(sortableFields).toEqual(["ranAt"]);
  });

  test("every variant and verdict option resolves to a translation in en, de and es", () => {
    const optionKeys = [
      ...TRIAL_RUN_VARIANTS.map((v) => `${FIELD_KEY}:variant:option:${v}`),
      ...TRIAL_RUN_VERDICTS.map((v) => `${FIELD_KEY}:verdict:option:${v}`),
    ];
    const missing = optionKeys.flatMap((key) =>
      (["en", "de", "es"] as const)
        .filter((locale) => (feature.translations[key]?.[locale] ?? "") === "")
        .map((locale) => `${key}:${locale}`),
    );
    expect(missing).toEqual([]);
  });
});
