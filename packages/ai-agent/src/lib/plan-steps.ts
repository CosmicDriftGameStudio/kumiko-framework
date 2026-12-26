// @runtime client
import { stripDisplayControlChars } from "../label.ts";
import type { ProposedToolCall } from "../types.ts";
import { referenceLabelFor } from "./proposal-references.ts";

function inputText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Step number per toolCallId, counted from 1 in card order. */
export function stepPositions(calls: readonly ProposedToolCall[]): ReadonlyMap<string, number> {
  return new Map(calls.map((call, index) => [call.toolCallId, index + 1]));
}

/** What the step acts on, in words: its record and the records it references by name. */
export function stepSubject(call: ProposedToolCall): string | undefined {
  const names = [
    ...(call.label !== call.toolName && call.label !== call.entity ? [call.label] : []),
    ...Object.keys(call.references ?? {}).flatMap(
      (key) => referenceLabelFor(call.references, key, inputText(call.input[key])) ?? [],
    ),
  ]
    .map(stripDisplayControlChars)
    .filter((name) => name.length > 0 && name !== call.handlerQn);
  return names.length === 0 ? undefined : [...new Set(names)].join(", ");
}

/** Name of the record a step writes, for steps whose label does not carry it. */
export function proposedRecordName(call: ProposedToolCall): string | undefined {
  const name = call.input["name"] ?? call.input["title"];
  return typeof name === "string" ? stripDisplayControlChars(name) || undefined : undefined;
}

/** The heading the app's notes give the plan; the first step that sets one wins. */
export function planTitleOf(calls: readonly ProposedToolCall[]): string | undefined {
  return calls.find((call) => call.planTitle !== undefined)?.planTitle;
}
