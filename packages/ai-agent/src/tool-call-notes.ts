import type { HandlerContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { stripControlCharsKeepingLayout, stripDisplayControlChars } from "./label.ts";
import {
  AGENT_CONSEQUENCE_KINDS,
  type AgentConsequence,
  type AgentToolCallNotes,
  type ProposedToolCall,
} from "./types.ts";

export type { AgentToolCallNotes } from "./types.ts";

/**
 * Called for every proposed call before it is shown or auto-approved. A string value in `input`
 * may be a reference to the record an earlier step of the same plan creates
 * (`isCallResultReference`); it holds no record id yet, so skip id-based lookups for it, but still
 * declare the consequence: it must not depend on whether a value is known.
 */
export type ToolCallNotesResolver = (
  ctx: HandlerContext,
  user: SessionUser,
  call: { readonly handlerQn: string; readonly input: unknown },
) => Promise<AgentToolCallNotes | undefined> | AgentToolCallNotes | undefined;

const cleanedText = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .transform(stripDisplayControlChars)
    .refine((text) => text.length > 0);

export const MAX_PREVIEW_ROWS = 60;
export const MAX_PREVIEW_BODY_LENGTH = 2500;
const MAX_EDIT_PARAMS = 10;
const MAX_EDIT_VALUE_LENGTH = 200;

// The lookbehind lets a match start only at the first blank of a run, so a long run without a line
// break after it is scanned once.
const SPACE_BEFORE_LINE_BREAK = /(?<![^\S\n])[^\S\n]+\n/g;

function normalizedMultilineText(raw: string): string {
  return stripControlCharsKeepingLayout(raw)
    .replace(/\r\n?/g, "\n")
    .replace(SPACE_BEFORE_LINE_BREAK, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const consequenceCoreSchema = z.object({
  kinds: z.array(z.enum(AGENT_CONSEQUENCE_KINDS)),
  text: cleanedText(300),
  confirmLabel: cleanedText(60).optional(),
});

const costSchema = z.object({ amount: z.number().min(0), unit: cleanedText(32) });

const editSchema = z.object({
  label: cleanedText(60),
  screenId: z.string().min(1).max(200),
  params: z
    .record(z.string().max(MAX_EDIT_VALUE_LENGTH), z.string().max(MAX_EDIT_VALUE_LENGTH))
    .refine((params) => Object.keys(params).length <= MAX_EDIT_PARAMS)
    .optional(),
});

const previewSchema = z.object({
  rows: z
    .array(
      z.object({
        heading: cleanedText(80),
        date: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
        body: z
          .string()
          .min(1)
          .max(MAX_PREVIEW_BODY_LENGTH)
          .transform(normalizedMultilineText)
          .refine((text) => text.length > 0),
      }),
    )
    .min(1)
    .max(MAX_PREVIEW_ROWS),
});

// The registry stores screens under `<feature>:screen:<id>` and `screen.id` is that qualified name,
// while navigate actions and `nav.hrefFor` take the short id, so only the short id is accepted.
function screenIsRegistered(ctx: HandlerContext, screenId: string): boolean {
  if (screenId.includes(":")) return false;
  for (const screen of ctx.registry.getAllScreens().values()) {
    if (screen.id.slice(screen.id.lastIndexOf(":") + 1) === screenId) return true;
  }
  return false;
}

function parseEdit(
  ctx: HandlerContext,
  handlerQn: string,
  rawEdit: unknown,
): AgentConsequence["edit"] {
  if (rawEdit === undefined) return undefined;
  const parsed = editSchema.safeParse(rawEdit);
  if (parsed.success && screenIsRegistered(ctx, parsed.data.screenId)) {
    const { label, screenId, params } = parsed.data;
    return { label, screenId, ...(params !== undefined && { params }) };
  }
  ctx.obs.log.warn(
    `[ai-agent] resolveToolCallNotes returned an invalid or unknown edit screen for ${handlerQn}, edit link dropped`,
  );
  return undefined;
}

function fieldOf(value: unknown, key: string): unknown {
  return isPlainObject(value) ? value[key] : undefined;
}

/** Every part is parsed on its own: a bad one is dropped with a warning and never takes another
 *  part with it. */
function parseNotesPart<T>(
  ctx: HandlerContext,
  handlerQn: string,
  name: string,
  schema: z.ZodType<T>,
  raw: unknown,
): T | undefined {
  if (raw === undefined) return undefined;
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  ctx.obs.log.warn(
    `[ai-agent] resolveToolCallNotes returned an invalid ${name} for ${handlerQn}, ${name} dropped`,
  );
  return undefined;
}

const NOTES_UNAVAILABLE: AgentToolCallNotes = { notesUnavailable: true };

const NOTES_TEXT_PART_LIMITS = { title: 80, planTitle: 120, stepDetail: 160 } as const;

function notesTextParts(
  ctx: HandlerContext,
  handlerQn: string,
  resolved: unknown,
): Pick<AgentToolCallNotes, keyof typeof NOTES_TEXT_PART_LIMITS> {
  const part = (name: keyof typeof NOTES_TEXT_PART_LIMITS): string | undefined =>
    parseNotesPart(
      ctx,
      handlerQn,
      name,
      cleanedText(NOTES_TEXT_PART_LIMITS[name]),
      fieldOf(resolved, name),
    );
  const title = part("title");
  const planTitle = part("planTitle");
  const stepDetail = part("stepDetail");
  return {
    ...(title !== undefined && { title }),
    ...(planTitle !== undefined && { planTitle }),
    ...(stepDetail !== undefined && { stepDetail }),
  };
}

function notesFromResolved(
  ctx: HandlerContext,
  handlerQn: string,
  resolved: unknown,
): AgentToolCallNotes | undefined {
  const rawConsequence = fieldOf(resolved, "consequence");
  const core = parseNotesPart(ctx, handlerQn, "consequence", consequenceCoreSchema, rawConsequence);
  const cost = parseNotesPart(ctx, handlerQn, "cost", costSchema, fieldOf(resolved, "cost"));
  const edit = core && parseEdit(ctx, handlerQn, fieldOf(rawConsequence, "edit"));
  const rawPreview = fieldOf(resolved, "preview");
  const preview = parseNotesPart(ctx, handlerQn, "preview", previewSchema, rawPreview);
  // Fail closed: a consequence that cannot be read may hide a public or irreversible step, and an
  // unreadable preview is not shown, so neither step may run unseen.
  const notesUnavailable = rawConsequence !== undefined && core === undefined;
  const previewInvalid = rawPreview !== undefined && preview === undefined;
  const consequence = core === undefined ? undefined : { ...core, ...(edit && { edit }) };
  const notes: AgentToolCallNotes = {
    ...(consequence !== undefined && { consequence }),
    ...(preview !== undefined && { preview }),
    ...(previewInvalid && { previewInvalid: true as const }),
    ...(notesUnavailable && { notesUnavailable: true as const }),
    ...(cost !== undefined && { cost }),
    ...notesTextParts(ctx, handlerQn, resolved),
  };
  return Object.keys(notes).length === 0 ? undefined : notes;
}

/** The app's consequence adds to the built-in one: kinds are united and the built-in `edit` and
 *  `confirmLabel` stay unless the app sets its own, so an app answer cannot drop `irreversible`. */
function mergedConsequence(builtIn: AgentConsequence, app: AgentConsequence): AgentConsequence {
  // A malformed app answer stays as it is; parsing it later fails closed.
  if (!Array.isArray(app.kinds)) return app;
  return { ...builtIn, ...app, kinds: [...new Set([...builtIn.kinds, ...app.kinds])] };
}

/** Both resolvers always run; the app's parts (preview, cost) win part by part and the built-in one
 *  fills what the app left out, so a partial app answer cannot hide a built-in consequence. */
export function chainedToolCallNotes(
  appResolver: ToolCallNotesResolver | undefined,
  builtInResolver: ToolCallNotesResolver,
): ToolCallNotesResolver {
  return async (ctx, user, call) => {
    const app = await appResolver?.(ctx, user, call);
    const builtIn = await builtInResolver(ctx, user, call);
    if (app === undefined) return builtIn;
    if (builtIn === undefined || !isPlainObject(app)) return app;
    const appParts = Object.fromEntries(
      Object.entries(app).filter(([, part]) => part !== undefined),
    );
    const consequence =
      builtIn.consequence !== undefined && app.consequence !== undefined
        ? mergedConsequence(builtIn.consequence, app.consequence)
        : undefined;
    return { ...builtIn, ...appParts, ...(consequence !== undefined && { consequence }) };
  };
}

/** The server-owned flags and display notes of a call, as they are stored on a `ProposedToolCall`. */
export function proposedCallNotes(
  notes: AgentToolCallNotes | undefined,
): Pick<
  AgentToolCallNotes,
  "preview" | "previewInvalid" | "notesUnavailable" | "cost" | "title" | "planTitle" | "stepDetail"
> {
  return {
    ...(notes?.planTitle !== undefined && { planTitle: notes.planTitle }),
    ...(notes?.stepDetail !== undefined && { stepDetail: notes.stepDetail }),
    ...(notes?.preview !== undefined && { preview: notes.preview }),
    ...(notes?.previewInvalid && { previewInvalid: true as const }),
    ...(notes?.notesUnavailable && { notesUnavailable: true as const }),
    ...(notes?.cost !== undefined && { cost: notes.cost }),
    ...(notes?.title !== undefined && { title: notes.title }),
  };
}

/** Shown is what holds now: notes are read again on the persisted input. The consequence keeps its
 *  fail-closed floor, so a resolver that fails or stays silent cannot drop it; preview and cost never
 *  fall back to the stored ones. */
export async function withCurrentNotes(
  resolveNotes: (target: {
    readonly handlerQn: string;
    readonly input: unknown;
  }) => Promise<AgentToolCallNotes | undefined> | undefined,
  stored: ProposedToolCall,
): Promise<ProposedToolCall> {
  const {
    preview: _preview,
    previewInvalid: _previewInvalid,
    notesUnavailable: _notesUnavailable,
    cost: _cost,
    title: _title,
    planTitle: _planTitle,
    stepDetail: _stepDetail,
    ...persisted
  } = stored;
  const notes = await resolveNotes({ handlerQn: stored.handlerQn, input: stored.input });
  const consequence = notes?.consequence ?? stored.consequence;
  return {
    ...persisted,
    ...(consequence !== undefined && { consequence }),
    ...proposedCallNotes(notes),
  };
}

/** A failing or malformed resolver must not let the step through unseen: the call is marked
 *  `notesUnavailable` and can only be re-checked, postponed or cancelled. */
export async function resolveToolCallNotesOrUndefined(
  resolver: ToolCallNotesResolver | undefined,
  ctx: HandlerContext,
  user: SessionUser,
  call: { readonly handlerQn: string; readonly input: unknown },
): Promise<AgentToolCallNotes | undefined> {
  if (resolver === undefined) return undefined;
  try {
    const resolved = await resolver(ctx, user, call);
    if (resolved === undefined) return undefined;
    if (isPlainObject(resolved)) return notesFromResolved(ctx, call.handlerQn, resolved);
    ctx.obs.log.warn(
      `[ai-agent] resolveToolCallNotes returned an invalid value for ${call.handlerQn}, step cannot be approved until re-checked`,
    );
  } catch (error) {
    ctx.obs.log.warn(
      `[ai-agent] resolveToolCallNotes threw for ${call.handlerQn}, step cannot be approved until re-checked: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return NOTES_UNAVAILABLE;
}
