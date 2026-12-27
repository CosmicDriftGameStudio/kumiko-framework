import { dateVariableNames } from "@cosmicdrift/kumiko-bundled-features/template-resolver/web";
import type { Translate } from "@cosmicdrift/kumiko-renderer/headless";
import { fileUrl } from "./file-name.ts";
import { buildMeta, displayValue, systemLabelMap, variableLabelMap } from "./mail-draft.ts";
import type { EditorVocabulary } from "./mail-edit-center.tsx";
import type {
  LinkedResourceView,
  MailDraft,
  MailValidation,
  PickedValues,
  TemplateRowView,
} from "./mail-types.ts";

// The editor replaces this token with the decoded image size once the preview image loaded.
const SIZE_TOKEN = "{size}";

export type MailEditorBodyProps = {
  readonly slug: string;
  readonly locale: string;
  readonly locales: readonly string[];
  readonly title: string;
  /** When the mail goes out, in words; null when the owning feature says nothing. */
  readonly occasion: string | null;
  readonly moreOpen: boolean;
  readonly onMoreOpenChange: (open: boolean) => void;
  readonly isSystemAdmin: boolean;
  readonly row: TemplateRowView | null;
  readonly systemVersion: number | null;
  readonly fallbackLocale: string | null;
  readonly onLocaleChange: (locale: string) => void;
  /** Refetches and keeps the editor mounted, so input typed meanwhile survives. */
  readonly onSaved: () => Promise<void>;
  /** Refetches and remounts, so the draft is read from the stored row again. */
  readonly onReload: () => Promise<void>;
  readonly onRefreshRow: () => Promise<void>;
};

function uniqueValues(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export function placeholderNames(validation: MailValidation | null): string[] {
  if (validation === null) return [];
  const own = Object.entries(validation.variables).flatMap(([name, variable]) => [
    name,
    ...Object.keys(variable.item ?? {}).map((item) => `${name}.${item}`),
  ]);
  return uniqueValues([...own, ...validation.systemPlaceholders]);
}

export function mailSaveFlags(input: {
  readonly locked: boolean;
  readonly busy: boolean;
  readonly validation: MailValidation | null;
  readonly dirty: boolean;
  readonly creating: boolean;
  readonly row: TemplateRowView | null;
}): { readonly canSave: boolean; readonly canPublish: boolean } {
  const { locked, busy, validation, dirty, creating, row } = input;
  return {
    canSave: !locked && !busy && validation?.canSave === true && (dirty || creating),
    canPublish:
      !locked &&
      !busy &&
      validation?.canPublish === true &&
      (dirty || creating || row?.status !== "active"),
  };
}

export function resourcePreviewsOfMail(resources: readonly LinkedResourceView[], t: Translate) {
  return Object.fromEntries(
    resources.flatMap((resource) =>
      resource.kind === "image"
        ? [
            [
              resource.key,
              {
                src: fileUrl(resource.fileRefId),
                caption: t("documentDesigner.mail.resource.caption", {
                  key: resource.key,
                  size: SIZE_TOKEN,
                }),
              },
            ],
          ]
        : [],
    ),
  );
}

// Nothing is written yet in a missing language, so no placeholder may read as missing.
export function railValidationOf(locked: boolean, validation: MailValidation | null) {
  return locked && validation !== null ? { ...validation, missingRequired: [] } : validation;
}

export function vocabularyOf(t: Translate, validation: MailValidation | null): EditorVocabulary {
  return {
    names: placeholderNames(validation),
    labels: {
      ...systemLabelMap(t, validation?.systemPlaceholders ?? []),
      ...variableLabelMap(t, validation?.variables ?? {}),
    },
    system: validation?.systemPlaceholders ?? [],
    dates: dateVariableNames(validation?.variables ?? {}),
  };
}

const MAX_SAMPLE_LENGTH = 60;

// The chips show what the preview inserts. Lists, links and money keep their name: a link or a
// raw amount says less than its label.
export function withSampleValues(
  t: Translate,
  vocabulary: EditorVocabulary,
  validation: MailValidation | null,
  samples: PickedValues | null,
  locale: string,
): EditorVocabulary {
  const labels = { ...vocabulary.labels };
  for (const [name, value] of Object.entries(samples ?? {})) {
    const type = validation?.variables[name]?.type ?? "text";
    if (type === "list" || type === "link" || type === "money") continue;
    if (typeof value !== "string" && typeof value !== "number") continue;
    const shown = displayValue(t, value, type, { locale, tenantCurrency: undefined }).trim();
    const isShortText = shown !== "" && shown.length <= MAX_SAMPLE_LENGTH;
    if (isShortText && !/^https?:/.test(shown)) labels[name] = shown;
  }
  return { ...vocabulary, labels };
}

export function testMailPayload(input: {
  readonly slug: string;
  readonly locale: string;
  readonly draft: MailDraft;
  readonly variableSchema: Readonly<Record<string, unknown>>;
  readonly includeAttachments: boolean;
  readonly prefixSubject: boolean;
  readonly pickedVariables: PickedValues | null;
}) {
  return {
    slug: input.slug,
    locale: input.locale,
    content: input.draft.body,
    meta: buildMeta(input.draft),
    variableSchema: input.variableSchema,
    includeAttachments: input.includeAttachments,
    prefixSubject: input.prefixSubject,
    ...(input.pickedVariables !== null && { variables: input.pickedVariables }),
  };
}

export function previewPayload(input: {
  readonly slug: string;
  readonly locale: string;
  readonly settled: MailDraft;
  readonly variableSchema: Readonly<Record<string, unknown>>;
  readonly pickedVariables: PickedValues | null;
}) {
  return {
    slug: input.slug,
    kind: "mail" as const,
    locale: input.locale,
    content: input.settled.body,
    meta: buildMeta(input.settled),
    variableSchema: input.variableSchema,
    ...(input.pickedVariables !== null && { variables: input.pickedVariables }),
  };
}
