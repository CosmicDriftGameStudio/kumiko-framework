import {
  type ContentCollectionDefinition,
  type Registry,
  SYSTEM_TENANT_ID,
  type TemplateVariables,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  type FieldIssue,
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import { documentViolationsToFieldIssues } from "../document-sanitizer.ts";
import { sanitizeTemplateWriteBody, type TemplateWriteScope } from "../layout-regions.ts";
import { imageResourceKeysOf } from "../linked-resources.ts";
import type { TemplateResourceRow } from "../table.ts";
import type { TemplateEditPolicy } from "../template-edit-policy.ts";
import { parseTemplateMeta, type TemplateMetaIssue } from "../template-meta.ts";
import {
  resolveTemplateVariables,
  type TemplateValidation,
  validateTemplatePlaceholders,
} from "../template-validation.ts";
import {
  CONTENT_FORMATS,
  type ContentFormat,
  TEMPLATE_KINDS,
  TEXT_BLOCK_KIND,
  type TemplateKind,
} from "../web/constants.ts";

const PLACEHOLDER_VALIDATED_KINDS: ReadonlySet<TemplateKind> = new Set([
  "mail",
  "document-pdf",
  "pdf-layout",
]);

// The parser's wording is English and meant for logs; the UI gets a key per setting instead.
const META_FIELDS_WITH_MESSAGES: ReadonlySet<string> = new Set([
  "subject",
  "previewText",
  "senderName",
  "replyTo",
  "layoutSlug",
  "fileName",
]);

function metaIssueToFieldIssue(issue: TemplateMetaIssue): FieldIssue {
  const hasMessage = META_FIELDS_WITH_MESSAGES.has(issue.field);
  return {
    path: issue.path,
    code: "invalid_meta",
    i18nKey: hasMessage
      ? `templateResolver.errors.template.meta.${issue.field}.${issue.missing ? "required" : "invalid"}`
      : "templateResolver.errors.template.invalidMeta",
  };
}

export function placeholderIssues(
  validation: TemplateValidation,
  opts: { readonly requireAllRequired: boolean },
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (validation.unknown.length > 0) {
    issues.push({
      path: "content",
      code: "unknown_placeholder",
      i18nKey: "templateResolver.errors.template.unknownPlaceholders",
      params: { detail: validation.unknown.join(", ") },
    });
  }
  if (opts.requireAllRequired && validation.missingRequired.length > 0) {
    issues.push({
      path: "content",
      code: "missing_required_placeholder",
      i18nKey: "templateResolver.errors.template.missingRequiredPlaceholders",
      params: { detail: validation.missingRequired.join(", ") },
    });
  }
  return issues;
}

export type TemplateWriteInput = {
  readonly kind: TemplateKind;
  readonly scope: TemplateWriteScope;
  readonly contentFormat: ContentFormat;
  readonly content: string | null;
  readonly rawMeta: unknown;
  readonly variables: TemplateVariables;
  /** Keys with an uploaded file besides the built-in `logo`; only feeds the unknownResources warning. */
  readonly resourceKeys?: readonly string[];
};

export type TemplateWriteResult =
  | {
      readonly ok: true;
      readonly content: string | null;
      readonly metaJson: string | null;
      readonly validation: TemplateValidation | null;
      /** Problems that still allow a draft but block publishing. */
      readonly publishIssues: readonly FieldIssue[];
    }
  | {
      readonly ok: false;
      readonly issues: readonly FieldIssue[];
      /** Set when the placeholder scan ran, so callers can still list what it found. */
      readonly validation: TemplateValidation | null;
    };

const NO_PUBLISH_ISSUES: readonly FieldIssue[] = [];

function isPlaceholderValidated(kind: TemplateKind, contentFormat: ContentFormat): boolean {
  if (kind === "mail-layout") return contentFormat === "html";
  return PLACEHOLDER_VALIDATED_KINDS.has(kind);
}

// The single validation pipeline of every template write: sanitize and layout
// rules, then meta, then placeholders.
export function evaluateTemplateWrite(input: TemplateWriteInput): TemplateWriteResult {
  const body = sanitizeTemplateWriteBody({
    kind: input.kind,
    scope: input.scope,
    contentFormat: input.contentFormat,
    content: input.content,
  });
  if (!body.ok)
    return {
      ok: false,
      issues: documentViolationsToFieldIssues(body.violations),
      validation: null,
    };

  const parsedMeta = parseTemplateMeta(input.kind, input.rawMeta);
  if (!parsedMeta.ok) {
    return { ok: false, issues: parsedMeta.issues.map(metaIssueToFieldIssue), validation: null };
  }
  const metaJson = parsedMeta.meta === null ? null : JSON.stringify(parsedMeta.meta);
  if (!isPlaceholderValidated(input.kind, input.contentFormat)) {
    return {
      ok: true,
      content: body.content,
      metaJson,
      validation: null,
      publishIssues: NO_PUBLISH_ISSUES,
    };
  }

  const validation = validateTemplatePlaceholders({
    kind: input.kind,
    body: body.content ?? "",
    meta: parsedMeta.meta,
    variables: input.variables,
    resourceKeys: input.resourceKeys,
  });
  const issues = placeholderIssues(validation, { requireAllRequired: false });
  if (issues.length > 0) return { ok: false, issues, validation };
  return {
    ok: true,
    content: body.content,
    metaJson,
    validation,
    publishIssues: placeholderIssues(validation, { requireAllRequired: true }),
  };
}

const TEXT_BLOCK_CODE_MANAGED_ERROR = "text_block_code_managed";

// The app seeds these rows into the system tenant's template table; a user-owned collection keeps
// its entries in another table, so a matching slug there is the user's own entry.
export function isCodeManagedTextBlock(
  policy: Pick<TemplateEditPolicy, "codeManagedTextBlocks">,
  target: {
    readonly tenantId: string;
    readonly kind: string;
    readonly slug: string;
    readonly ownership?: ContentCollectionDefinition["ownership"];
  },
): boolean {
  return (
    target.ownership !== "user" &&
    target.tenantId === SYSTEM_TENANT_ID &&
    target.kind === TEXT_BLOCK_KIND &&
    policy.codeManagedTextBlocks.includes(target.slug)
  );
}

// Every text-block write path on the system tenant asks this, so a slug the app seeds from code
// cannot be changed through set, a collection, or a status change.
export function refuseCodeManagedTextBlock(
  policy: Pick<TemplateEditPolicy, "codeManagedTextBlocks">,
  target: Parameters<typeof isCodeManagedTextBlock>[1],
): WriteFailure | null {
  if (!isCodeManagedTextBlock(policy, target)) return null;
  return writeFailure(
    new UnprocessableError(TEXT_BLOCK_CODE_MANAGED_ERROR, {
      i18nKey: "templateResolver.errors.textBlockCodeManaged",
      message: "This text block is maintained centrally and cannot be edited here.",
    }),
  );
}

function isTemplateKind(kind: string): kind is TemplateKind {
  return isOneOf(TEMPLATE_KINDS, kind);
}

export function parseStoredJson(raw: string | null): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isGatedKind(kind: string): kind is TemplateKind {
  return isTemplateKind(kind) && (kind === "mail-layout" || PLACEHOLDER_VALIDATED_KINDS.has(kind));
}

export function storedRecord(raw: string | null): Readonly<Record<string, unknown>> {
  const parsed = parseStoredJson(raw);
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? Object.fromEntries(Object.entries(parsed))
    : {};
}

// Publishing makes a row servable, so a stored row must pass the same pipeline
// as an active write would have.
export function publishGateIssues(
  registry: Registry,
  row: TemplateResourceRow,
): readonly FieldIssue[] {
  if (!isGatedKind(row.kind) || !isOneOf(CONTENT_FORMATS, row.contentFormat)) return [];
  const result = evaluateTemplateWrite({
    kind: row.kind,
    scope: row.scope === "system" ? "system" : "tenant",
    contentFormat: row.contentFormat,
    content: row.content,
    rawMeta: parseStoredJson(row.meta),
    variables: resolveTemplateVariables(registry, row.slug, storedRecord(row.variableSchema)),
    resourceKeys: imageResourceKeysOf(row.linkedResources),
  });
  return result.ok ? result.publishIssues : result.issues;
}
