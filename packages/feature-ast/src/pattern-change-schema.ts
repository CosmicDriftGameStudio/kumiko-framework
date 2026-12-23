// Runtime validator for the `unknown → PatternChange[]` boundary. An AI
// tool (or any external caller) hands us JSON; before it ever reaches
// `applyChanges` it must pass through here. Every rejection carries an
// exact dotted/bracketed path so the caller (frequently an LLM) can
// self-correct without a human in the loop.

import * as z from "zod";
import type { PatternChange, PatternId } from "./patch.ts";
import { formatZodIssues } from "./pattern-change-issues.ts";
import { patternIdSchema } from "./pattern-id-schema.ts";
import {
  patternSchema,
  QUERY_HANDLER_HEADER_SHAPE,
  STREAM_HANDLER_HEADER_SHAPE,
  WRITE_HANDLER_HEADER_SHAPE,
} from "./pattern-schema.ts";

export type PatternChangeIssue = {
  readonly path: string;
  readonly message: string;
};

export type PatternChangesParseResult =
  | { readonly ok: true; readonly changes: readonly PatternChange[] }
  | { readonly ok: false; readonly issues: readonly PatternChangeIssue[] };

// `rationale` is accepted (optional, on every member) and dropped when the
// final PatternChange is assembled below (plain field selection, not a
// schema-level transform).
const addChangeSchema = z.strictObject({
  op: z.literal("add"),
  pattern: patternSchema,
  rationale: z.string().optional(),
});

const replaceChangeSchema = z.strictObject({
  op: z.literal("replace"),
  id: patternIdSchema,
  pattern: patternSchema,
  rationale: z.string().optional(),
});

const removeChangeSchema = z.strictObject({
  op: z.literal("remove"),
  id: patternIdSchema,
  rationale: z.string().optional(),
});

// `set`/`unset` are validated loosely here; the real per-kind check happens
// in a second pass once `id.kind` is known (see parseUpdateChange).
const updateChangeSchema = z.strictObject({
  op: z.literal("update"),
  id: patternIdSchema,
  set: z.record(z.string(), z.unknown()).optional(),
  unset: z.array(z.string()).optional(),
  rationale: z.string().optional(),
});

const changeSchema = z.discriminatedUnion("op", [
  addChangeSchema,
  replaceChangeSchema,
  removeChangeSchema,
  updateChangeSchema,
]);

// `update`'s set-schema stays exactly as strict as the extractor's own
// output: Designer/AI-authored values must be structured, never a raw
// reference or a partially-literal shape — those only ever come from
// statically parsed source, not from a `set` payload.
// `unset` may name any header field except `access` (always required).
const WRITE_HANDLER_UPDATE = {
  set: z.object(WRITE_HANDLER_HEADER_SHAPE).partial().strict(),
  unset: z.object(WRITE_HANDLER_HEADER_SHAPE).omit({ access: true }).keyof(),
};
const QUERY_HANDLER_UPDATE = {
  set: z.object(QUERY_HANDLER_HEADER_SHAPE).partial().strict(),
  unset: z.object(QUERY_HANDLER_HEADER_SHAPE).omit({ access: true }).keyof(),
};
const STREAM_HANDLER_UPDATE = {
  set: z.object(STREAM_HANDLER_HEADER_SHAPE).partial().strict(),
  unset: z.object(STREAM_HANDLER_HEADER_SHAPE).omit({ access: true }).keyof(),
};

function prefixIssuePath(
  issues: readonly z.core.$ZodIssue[],
  prefix: PropertyKey,
): z.core.$ZodIssue[] {
  return issues.map((issue) => ({ ...issue, path: [prefix, ...issue.path] }));
}

type HeaderSetAndUnset<HeaderSet, UnsetKey> =
  | { readonly ok: true; readonly set: HeaderSet; readonly unset: readonly UnsetKey[] }
  | { readonly ok: false; readonly issues: readonly PatternChangeIssue[] };

function parseHeaderSetAndUnset<
  SetSchema extends z.ZodType<Record<string, unknown>>,
  UnsetKey extends string,
>(
  schemas: { readonly set: SetSchema; readonly unset: z.ZodType<UnsetKey> },
  value: z.output<typeof updateChangeSchema>,
  index: number,
  rawItem: unknown,
): HeaderSetAndUnset<z.output<SetSchema>, UnsetKey> {
  const issues: PatternChangeIssue[] = [];
  const setResult = schemas.set.safeParse(value.set ?? {});
  if (!setResult.success) {
    issues.push(...formatZodIssues(prefixIssuePath(setResult.error.issues, "set"), index, rawItem));
  }
  const setKeys = new Set(Object.keys(value.set ?? {}));
  const unsetInput = value.unset ?? [];
  const validatedUnset: UnsetKey[] = [];
  unsetInput.forEach((key, j) => {
    const path = `changes[${index}].unset[${j}]`;
    const parsed = schemas.unset.safeParse(key);
    if (key === "access") {
      issues.push({ path, message: "access is required and cannot be unset" });
    } else if (setKeys.has(key)) {
      issues.push({ path, message: "key is also in set" });
    } else if (!parsed.success) {
      issues.push({ path, message: `"${key}" is not a header field of ${value.id.kind}` });
    } else {
      validatedUnset.push(parsed.data);
    }
  });
  if (setKeys.size === 0 && unsetInput.length === 0) {
    issues.push({
      path: `changes[${index}].set`,
      message: "update needs at least one key in set or unset",
    });
  }
  if (!setResult.success || issues.length > 0) return { ok: false, issues };
  return { ok: true, set: setResult.data, unset: validatedUnset };
}

function toUpdateOutcome<Id extends PatternId, HeaderSet, UnsetKey>(
  id: Id,
  parsed: HeaderSetAndUnset<HeaderSet, UnsetKey>,
) {
  if (!parsed.ok) return { issues: parsed.issues };
  const { set, unset } = parsed;
  const change = { op: "update" as const, id, set, ...(unset.length > 0 ? { unset } : {}) };
  return { change, issues: [] };
}

type ChangeOutcome = {
  readonly change?: PatternChange;
  readonly issues: readonly PatternChangeIssue[];
};

// Per-kind switch so `value.id` narrows and `change` needs no cast.
function parseUpdateChange(
  value: z.output<typeof updateChangeSchema>,
  index: number,
  rawItem: unknown,
): ChangeOutcome {
  switch (value.id.kind) {
    case "writeHandler":
      return toUpdateOutcome(
        value.id,
        parseHeaderSetAndUnset(WRITE_HANDLER_UPDATE, value, index, rawItem),
      );
    case "queryHandler":
      return toUpdateOutcome(
        value.id,
        parseHeaderSetAndUnset(QUERY_HANDLER_UPDATE, value, index, rawItem),
      );
    case "streamHandler":
      return toUpdateOutcome(
        value.id,
        parseHeaderSetAndUnset(STREAM_HANDLER_UPDATE, value, index, rawItem),
      );
    default:
      return {
        issues: [
          {
            path: `changes[${index}].id.kind`,
            message: `update is not supported for kind "${value.id.kind}"; use replace`,
          },
        ],
      };
  }
}

function parseChange(item: unknown, index: number): ChangeOutcome {
  const result = changeSchema.safeParse(item);
  if (!result.success) return { issues: formatZodIssues(result.error.issues, index, item) };
  const value = result.data;
  switch (value.op) {
    case "add":
      return { change: { op: "add", pattern: value.pattern }, issues: [] };
    case "replace":
      if (value.id.kind !== value.pattern.kind) {
        const message = `pattern.kind "${value.pattern.kind}" does not match id.kind "${value.id.kind}"`;
        return { issues: [{ path: `changes[${index}].pattern.kind`, message }] };
      }
      return { change: { op: "replace", id: value.id, pattern: value.pattern }, issues: [] };
    case "remove":
      return { change: { op: "remove", id: value.id }, issues: [] };
    case "update":
      return parseUpdateChange(value, index, item);
  }
}

export function parsePatternChanges(input: unknown): PatternChangesParseResult {
  if (!Array.isArray(input)) {
    return { ok: false, issues: [{ path: "changes", message: "must be an array" }] };
  }
  const outcomes = input.map((item, index) => parseChange(item, index));
  const issues = outcomes.flatMap((outcome) => outcome.issues);
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, changes: outcomes.flatMap((outcome) => outcome.change ?? []) };
}
