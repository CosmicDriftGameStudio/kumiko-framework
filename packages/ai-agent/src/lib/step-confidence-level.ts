// @runtime client
export type ConfidenceLevel = "high" | "mid" | "low";

const HIGH_CONFIDENCE = 0.9;
const MID_CONFIDENCE = 0.7;

/** A missing required field is always red; without a model value the step reads "please check". */
export function confidenceLevelOf(call: {
  readonly confidence?: number;
  readonly missingRequired?: readonly string[];
}): ConfidenceLevel {
  if ((call.missingRequired?.length ?? 0) > 0) return "low";
  if (call.confidence === undefined) return "mid";
  if (call.confidence >= HIGH_CONFIDENCE) return "high";
  if (call.confidence >= MID_CONFIDENCE) return "mid";
  return "low";
}
