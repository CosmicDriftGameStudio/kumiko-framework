import type * as z from "zod";
import { isPlainObject } from "./extractors/shared.ts";
import type { PatternChangeIssue } from "./pattern-change-schema.ts";

function formatPath(index: number, path: readonly PropertyKey[]): string {
  let out = `changes[${index}]`;
  for (const segment of path) {
    out += typeof segment === "number" ? `[${segment}]` : `.${String(segment)}`;
  }
  return out;
}

function getAtPath(root: unknown, path: readonly PropertyKey[]): unknown {
  let current: unknown = root;
  for (const segment of path) {
    if (isPlainObject(current)) {
      current = current[String(segment)];
    } else if (Array.isArray(current) && typeof segment === "number") {
      current = current[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

// zod v4 reports `.strict()` violations as a single `unrecognized_keys`
// issue per offending object, carrying all extra key names at once. We
// split it into one PatternChangeIssue per key so each unexpected key gets
// its own actionable path — except `definition` on a handler-kind pattern
// nesting an `access` sub-key, which gets the more specific message the
// spec calls for (a caller who nests `access` under a stray `definition`
// key is making one specific, common mistake, not an arbitrary unknown key).
// Only these kinds render a top-level `access`; on any other kind the hint
// would send the caller into a second rejection.
function isKindWithTopLevelAccess(kind: unknown): boolean {
  return kind === "writeHandler" || kind === "queryHandler" || kind === "streamHandler";
}

export function formatZodIssues(
  issues: readonly z.core.$ZodIssue[],
  index: number,
  rawItem: unknown,
): PatternChangeIssue[] {
  const out: PatternChangeIssue[] = [];
  for (const issue of issues) {
    if (issue.code === "unrecognized_keys") {
      const parentValue = getAtPath(rawItem, issue.path);
      for (const key of issue.keys) {
        const keyValue = isPlainObject(parentValue) ? parentValue[key] : undefined;
        if (
          key === "definition" &&
          isPlainObject(parentValue) &&
          isKindWithTopLevelAccess(parentValue["kind"]) &&
          isPlainObject(keyValue) &&
          "access" in keyValue
        ) {
          out.push({
            path: `${formatPath(index, issue.path)}.definition.access`,
            message: "unexpected key; access belongs at top level of the pattern",
          });
          continue;
        }
        out.push({
          path: `${formatPath(index, issue.path)}.${key}`,
          message: "unexpected key",
        });
      }
      continue;
    }
    out.push({ path: formatPath(index, issue.path), message: issue.message });
  }
  return out;
}
