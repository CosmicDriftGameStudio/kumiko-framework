import {
  TemplateResolverHandlers,
  TemplateResolverQueries,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import type { HandlerContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { isCallResultReference } from "./call-references.ts";
import { AI_AGENT_I18N } from "./i18n/index.ts";
import type { ToolCallNotesResolver } from "./tool-call-notes.ts";
import type { AgentConsequence, AgentConsequencePreview, AgentToolCallNotes } from "./types.ts";

type PreviewRow = AgentConsequencePreview["rows"][number];
type Translate = (key: string, params?: Readonly<Record<string, string>>) => string;

const MAX_PUBLISH_EXCERPT = 600;

const EDITOR_SCREEN_BY_KIND: Readonly<Record<string, string>> = {
  mail: "mail-editor",
  "document-pdf": "pdf-template-editor",
};

function translatorFor(user: SessionUser): Translate {
  const language = user.locale?.slice(0, 2).toLowerCase();
  const code = language === "de" || language === "es" ? language : "en";
  return (key, params = {}) => {
    const entry = AI_AGENT_I18N[key];
    const text = entry?.[code] ?? entry?.en ?? key;
    return text.replace(/\{(\w+)\}/g, (placeholder, name: string) => params[name] ?? placeholder);
  };
}

function excerpt(text: string, maxLength: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxLength ? `${flat.slice(0, maxLength - 1)}…` : flat;
}

const publishInputSchema = z.object({ id: z.string().min(1) });

// find-by-id returns the stored row, whose meta and variable schema are JSON text columns.
function parsedJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

const templateRowSchema = z.object({
  slug: z.string(),
  kind: z.string(),
  locale: z.string(),
  content: z.string(),
  meta: z.preprocess(parsedJson, z.unknown()),
  variableSchema: z.preprocess(parsedJson, z.record(z.string(), z.unknown()).default({})),
});
type TemplateRow = z.infer<typeof templateRowSchema>;

const renderedPreviewSchema = z.object({
  subject: z.string().nullable(),
  previewText: z.string().nullable(),
  text: z.string().nullable(),
});

async function loadTemplateRow(
  ctx: HandlerContext,
  user: SessionUser,
  id: string,
): Promise<TemplateRow | undefined> {
  try {
    const row = templateRowSchema.safeParse(
      await ctx.dispatch.queryAs(user, TemplateResolverQueries.findById, { id }),
    );
    return row.success ? row.data : undefined;
  } catch {
    return undefined;
  }
}

// An invalid preview blocks the step, so a failed lookup or render yields no preview, never an error.
async function publishPreview(
  ctx: HandlerContext,
  user: SessionUser,
  row: TemplateRow,
  t: Translate,
): Promise<AgentConsequencePreview | undefined> {
  if (row.kind !== "mail") return undefined;
  try {
    const rendered = renderedPreviewSchema.safeParse(
      await ctx.dispatch.queryAs(user, TemplateResolverQueries.preview, {
        slug: row.slug,
        kind: row.kind,
        locale: row.locale,
        content: row.content,
        meta: row.meta,
        variableSchema: row.variableSchema,
      }),
    );
    if (!rendered.success || rendered.data.subject === null || rendered.data.text === null) {
      return undefined;
    }
    const { subject, previewText, text } = rendered.data;
    const rows: PreviewRow[] = [
      { heading: t("ai-agent:template.meta.subject"), body: excerpt(subject, MAX_PUBLISH_EXCERPT) },
      ...(previewText === null || previewText.trim() === ""
        ? []
        : [
            {
              heading: t("ai-agent:template.meta.previewText"),
              body: excerpt(previewText, MAX_PUBLISH_EXCERPT),
            },
          ]),
      { heading: t("ai-agent:template.preview.excerpt"), body: excerptOfBody(text) },
    ].filter((row) => row.body.trim() !== "");
    return rows.length === 0 ? undefined : { rows };
  } catch {
    return undefined;
  }
}

function excerptOfBody(text: string): string {
  const head = text.trim().slice(0, MAX_PUBLISH_EXCERPT);
  return head.length < text.trim().length ? `${head}…` : head;
}

function editOf(row: TemplateRow): AgentConsequence["edit"] {
  const screenId = EDITOR_SCREEN_BY_KIND[row.kind];
  if (screenId === undefined) return undefined;
  return {
    label: "ai-agent:template.publish.edit",
    screenId,
    params: { slug: row.slug, locale: row.locale },
  };
}

async function publishNotes(
  ctx: HandlerContext,
  user: SessionUser,
  rawInput: unknown,
): Promise<AgentToolCallNotes> {
  const consequence: AgentConsequence = {
    kinds: ["irreversible"],
    text: "ai-agent:template.publish.consequence",
    confirmLabel: "ai-agent:template.publish.confirm",
  };
  const input = publishInputSchema.safeParse(rawInput);
  if (!input.success || isCallResultReference(input.data.id)) return { consequence };
  const row = await loadTemplateRow(ctx, user, input.data.id);
  if (row === undefined) return { consequence };
  const edit = editOf(row);
  const preview = await publishPreview(ctx, user, row, translatorFor(user));
  return {
    consequence: { ...consequence, ...(edit !== undefined && { edit }) },
    ...(preview !== undefined && { preview }),
  };
}

/** Built-in notes for the template-resolver tools the agent edits mail templates with. */
export const templateToolCallNotes: ToolCallNotesResolver = async (ctx, user, call) => {
  const isMounted = ctx.registry.getAllWriteHandlers().has(call.handlerQn);
  if (!isMounted) return undefined;
  switch (call.handlerQn) {
    case TemplateResolverHandlers.publish:
    case TemplateResolverHandlers.publishSystem:
      return publishNotes(ctx, user, call.input);
    default:
      return undefined;
  }
};
