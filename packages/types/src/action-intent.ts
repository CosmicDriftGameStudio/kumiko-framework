import { lookupByActionId } from "./action-id-lookup.ts";

export const ACTION_INTENTS = ["create", "complete", "destructive", "neutral"] as const;

export type ActionIntent = (typeof ACTION_INTENTS)[number];

export const ACTION_INTENT_BY_ID: Readonly<Partial<Record<string, ActionIntent>>> = {
  create: "create",
  new: "create",
  add: "create",
  complete: "complete",
  resolve: "complete",
  approve: "complete",
  close: "complete",
  finish: "complete",
  delete: "destructive",
  deletion: "destructive",
};

// Resolution order: author-declared `intent`, then `style: "danger"`, then the id-derived default.
export function resolveActionIntent(action: {
  readonly id: string;
  readonly style?: string;
  readonly intent?: ActionIntent;
}): ActionIntent {
  if (action.intent !== undefined) return action.intent;
  if (action.style === "danger") return "destructive";
  return lookupByActionId(ACTION_INTENT_BY_ID, action.id) ?? "neutral";
}
