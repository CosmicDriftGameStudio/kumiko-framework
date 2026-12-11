import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";

// Only an ancestor path counts as a cycle: a value reached twice by different paths must render twice.
function toSafeJson(value: unknown, ancestors: readonly unknown[] = []): unknown {
  if (typeof value === "bigint") return `${value.toString()}n`;
  if (typeof value !== "object" || value === null) return value;
  if (ancestors.includes(value)) return "[Circular]";
  const nextAncestors = [...ancestors, value];
  // Date, Temporal and the like serialize through toJSON; walking their own entries would give {}.
  const toJson = propertyOf(value, "toJSON");
  if (typeof toJson === "function") return toSafeJson(toJson.call(value), nextAncestors);
  if (Array.isArray(value)) return value.map((item) => toSafeJson(item, nextAncestors));
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) out[key] = toSafeJson(entry, nextAncestors);
  return out;
}

/** Pretty JSON of any value; a broken payload (cycle, BigInt, throwing getter) must not take the screen down. */
export function safeStringify(value: unknown, indent: number): string {
  try {
    return JSON.stringify(toSafeJson(value), null, indent) ?? String(value);
  } catch {
    try {
      return String(value);
    } catch {
      return "[unserializable value]";
    }
  }
}
