import { asRecord } from "./as-record.ts";

export type ParsedProposedAction = {
  readonly actionType: string;
  readonly confidence: number;
  readonly rationale: string;
};

/** A confidence is a probability: callers threshold on it, so NaN, Infinity or 5 must never pass. */
export function isConfidence(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

/**
 * Parse the model's `proposedActions` array against a caller-owned catalogue.
 * Entries with an unknown type or malformed fields are dropped, never repaired.
 */
export function parseProposedActions(
  raw: unknown,
  allowedTypes: ReadonlySet<string>,
): { readonly actions: readonly ParsedProposedAction[]; readonly dropped: number } {
  const entries = Array.isArray(raw) ? raw : [];
  const actions: ParsedProposedAction[] = [];
  let dropped = 0;
  for (const entry of entries) {
    const rec = asRecord(entry);
    const actionType = rec?.["actionType"];
    const confidence = rec?.["confidence"];
    const rationale = rec?.["rationale"];
    if (
      typeof actionType !== "string" ||
      !allowedTypes.has(actionType) ||
      !isConfidence(confidence) ||
      typeof rationale !== "string"
    ) {
      dropped += 1;
      continue;
    }
    actions.push({ actionType, confidence, rationale });
  }
  return { actions, dropped };
}
