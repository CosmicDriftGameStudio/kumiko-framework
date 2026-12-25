// @runtime client
import { sanitizeAgentLabel } from "../label.ts";
import type { ProposedReferenceLabel, ProposedReferences } from "../types.ts";

const SHORT_ID_LENGTH = 8;

function shortRecordId(id: string): string {
  const chars = Array.from(id);
  return chars.length <= SHORT_ID_LENGTH ? id : `${chars.slice(0, SHORT_ID_LENGTH).join("")}…`;
}

/** Name of the record a reference field points at, or undefined when the field's current value is no longer the id the name was resolved for. */
export function referenceLabelFor(
  references: ProposedReferences | undefined,
  key: string,
  currentValue: string,
): string | undefined {
  const reference = references?.[key];
  if (reference === undefined) return undefined;
  // Payloads stored before the id was kept carry the name alone and cannot be checked.
  if (typeof reference === "string") return reference;
  return matchingReference(reference, currentValue)?.label;
}

function matchingReference(
  reference: ProposedReferenceLabel | readonly ProposedReferenceLabel[],
  currentValue: string,
): ProposedReferenceLabel | undefined {
  if ("id" in reference) return reference.id === currentValue ? reference : undefined;
  return reference.find((item) => item.id === currentValue);
}

/** Name plus shortened id: two records can share a name, so the user needs something to tell them apart. */
export function referenceDisplayText(
  references: ProposedReferences | undefined,
  key: string,
  currentValue: string,
): string | undefined {
  const label = referenceLabelFor(references, key, currentValue);
  if (label === undefined) return undefined;
  const name = sanitizeAgentLabel(label);
  const reference = references?.[key];
  // A `by` reference on the name field resolves to the value itself; repeating it adds nothing.
  if (typeof reference === "string" || name === sanitizeAgentLabel(currentValue)) return name;
  return `${name} (${shortRecordId(currentValue)})`;
}
