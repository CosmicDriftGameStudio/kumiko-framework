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

function kebabLastSegment(id: string): string {
  const idx = id.lastIndexOf("-");
  return idx === -1 ? id : id.slice(idx + 1);
}

function kebabFirstSegment(id: string): string {
  const idx = id.indexOf("-");
  return idx === -1 ? id : id.slice(0, idx);
}

// Resolution order: author-declared `intent`, then `style: "danger"`, then the
// id-derived default (full id, last kebab segment, first kebab segment).
export function resolveActionIntent(action: {
  readonly id: string;
  readonly style?: string;
  readonly intent?: ActionIntent;
}): ActionIntent {
  if (action.intent !== undefined) return action.intent;
  if (action.style === "danger") return "destructive";
  return (
    ACTION_INTENT_BY_ID[action.id] ??
    ACTION_INTENT_BY_ID[kebabLastSegment(action.id)] ??
    ACTION_INTENT_BY_ID[kebabFirstSegment(action.id)] ??
    "neutral"
  );
}
