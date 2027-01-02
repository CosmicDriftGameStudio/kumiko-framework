// @runtime client

import { handlerFieldLabelKey } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  fieldLabelKey,
  fieldOptionLabelKey,
  formatMoney,
} from "@cosmicdrift/kumiko-renderer/headless";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { AttachmentRef } from "../attachments.ts";
import { sanitizeAgentLabel } from "../label.ts";
import type { ProposedReferences } from "../types.ts";
import { formatIsoDateValue } from "./preview-rows.ts";
import { referenceDisplayText, referenceLabelFor } from "./proposal-references.ts";
import { entityFromHandlerQn } from "./screen-for-proposal.ts";
import type { Translate } from "./translate.ts";
import { translateOrFallback } from "./translate.ts";
import { inputValues, proposedFieldValues } from "./turn-input-values.ts";

// `id` is the record's own identifier and `version` its optimistic-concurrency
// token; neither is something the user asked to change, and showing them would
// put a raw UUID or counter in front of the user (see contextLabel).
const HIDDEN_FIELDS = new Set(["id", "version"]);

// The first QN segment is the feature and doubles as the i18n namespace a field label would be
// authored under; bare CRUD verbs have 3-segment QNs, so the entity can't be read from them.
function featureFromHandlerQn(handlerQn: string): string | undefined {
  const parts = handlerQn.split(":");
  return parts.length >= 3 ? parts[0] : undefined;
}

function isPrimitive(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

const MAX_NESTED_ENTRIES = 20;
const COLLAPSED_MARKER = "…";
const CLEARED_MARKER = "—";
// Keys whose value names an array element better than its position does, in priority order.
const ELEMENT_NAME_KEYS = ["name", "title", "label", "channel"];

const LANGUAGE_KEY = /(?:language|locale)$/i;
const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

// Intl.DisplayNames is missing on some native JS engines and throws on malformed codes; both mean "keep the raw code".
function languageDisplayName(
  key: string,
  raw: string,
  locale: string | undefined,
): string | undefined {
  if (locale === undefined || !LANGUAGE_KEY.test(key) || !LANGUAGE_CODE.test(raw)) return undefined;
  if (typeof Intl === "undefined" || typeof Intl.DisplayNames !== "function") return undefined;
  try {
    const name = new Intl.DisplayNames([locale], { type: "language" }).of(raw);
    return name === undefined || name === raw ? undefined : name;
  } catch {
    return undefined;
  }
}

function hasText(value: unknown): value is string {
  return typeof value === "string" && sanitizeAgentLabel(value).length > 0;
}

/** An explicit `null` or empty list clears the field: the card has to show it. */
function isClearedValue(value: unknown): boolean {
  return value === null || (Array.isArray(value) && value.length === 0);
}

// Only the exact shape of a money field, in minor units: any further key would vanish from the card.
function moneyText(value: unknown, locale: string | undefined): string | undefined {
  if (!isPlainObject(value) || Object.keys(value).length !== 2) return undefined;
  const { amount, currency } = value;
  if (!Number.isSafeInteger(amount) || typeof amount !== "number") return undefined;
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return undefined;
  return formatMoney(amount, currency, { ...(locale !== undefined && { locale }) });
}

function isNestedValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0 && !value.every(isPrimitive);
  return isPlainObject(value);
}

function primitiveArrays(
  input: Readonly<Record<string, unknown>>,
): Record<string, readonly string[]> {
  const arrays: Record<string, readonly string[]> = {};
  for (const [key, value] of Object.entries(input)) {
    if (Array.isArray(value) && value.length > 0 && value.every(isPrimitive)) {
      arrays[key] = value.map(String);
    }
  }
  return arrays;
}

/** Primitive sub-line of a nested field; the card renders it indented, never deeper. */
export type ProposalFieldChild = {
  readonly id: string;
  readonly label: string;
  readonly value: string;
};

export type ProposalFieldRow = {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  /** Sub-lines of an object or array element. Nesting deeper than this collapses to `…`.
   *  They carry no previous value: `current` only holds primitive top-level values. */
  readonly children?: readonly ProposalFieldChild[];
  /** Present only when the field's current value is known and differs from `value`. */
  readonly previous?: string;
  /** File behind an image attachment value, for a small preview next to its name. */
  readonly thumbnailFileRefId?: string;
  /** Files behind the image attachments of a list value. */
  readonly thumbnailFileRefIds?: readonly string[];
};

export type ProposalFieldDisplayOptions = {
  /** UI language; shows a language-code field as the language's name. */
  readonly locale?: string;
  /** The conversation's attachments per `attachment:N` label; shown by file name, images with a thumbnail. */
  readonly attachments?: ReadonlyMap<string, AttachmentRef>;
};

/** Label of one input field: the target entity's field i18n key where the handler QN lets us derive one, then the handler's own field key, then the sanitized raw key (model-generated too). */
export function proposalFieldLabel(
  handlerQn: string,
  key: string,
  t: Translate,
  entityName?: string,
): string {
  const feature = featureFromHandlerQn(handlerQn);
  const entity = entityName ?? entityFromHandlerQn(handlerQn);
  const handlerFieldLabel = translateOrFallback(
    t,
    handlerFieldLabelKey(handlerQn, key),
    sanitizeAgentLabel(key),
  );
  return feature === undefined || entity === undefined
    ? handlerFieldLabel
    : translateOrFallback(t, fieldLabelKey(feature, entity, key), handlerFieldLabel);
}

/** Payload fields of a proposed write, as rows for a `DetailList` — labels
 *  and enum values resolve against the target entity's field i18n keys where
 *  the handler QN's shape lets us derive one, otherwise the raw field name
 *  and the sanitized raw value. `current` adds the pre-change value per row. */
export function proposalFieldRows(
  handlerQn: string,
  proposedInput: Readonly<Record<string, unknown>>,
  t: Translate,
  current?: Readonly<Record<string, string | number | boolean>>,
  entityName?: string,
  references?: ProposedReferences,
  { locale, attachments }: ProposalFieldDisplayOptions = {},
): readonly ProposalFieldRow[] {
  const feature = featureFromHandlerQn(handlerQn);
  const entity = entityName ?? entityFromHandlerQn(handlerQn);
  const input = proposedFieldValues(proposedInput);
  const values = inputValues(input);
  const arrays = primitiveArrays(input);
  const displayedKeys = Object.keys(input).filter(
    (key) =>
      key in values || key in arrays || isClearedValue(input[key]) || isNestedValue(input[key]),
  );

  // Same untrusted-input treatment and enum translation for old and new values.
  function display(key: string, raw: string): string {
    const attachment = attachments?.get(raw);
    if (attachment !== undefined) return sanitizeAgentLabel(attachment.fileName);
    const sanitized = sanitizeAgentLabel(raw);
    const isoDate = locale === undefined ? undefined : formatIsoDateValue(sanitized, locale);
    const fallback = languageDisplayName(key, sanitized, locale) ?? isoDate ?? sanitized;
    if (feature === undefined || entity === undefined) return fallback;
    return translateOrFallback(t, fieldOptionLabelKey(feature, entity, key, raw), fallback);
  }

  function moreChild(parentId: string, hidden: number): ProposalFieldChild {
    return {
      id: `${parentId}.more`,
      label: COLLAPSED_MARKER,
      value: t("ai-agent:ui.proposalMoreEntries", { count: hidden }),
    };
  }

  // Primitives only; anything nested below this level collapses instead of printing JSON.
  function childrenOf(
    parentId: string,
    listKey: string,
    object: Readonly<Record<string, unknown>>,
    skipKey?: string,
  ): readonly ProposalFieldChild[] {
    const entries = Object.entries(object).filter(
      ([key, value]) => key !== skipKey && value !== undefined,
    );
    const shown = entries.slice(0, MAX_NESTED_ENTRIES).map(([key, value]) => ({
      id: `${parentId}.${key}`,
      label: labelFor(key),
      value:
        (hasText(value) ? referencedName(listKey, key, value) : undefined) ??
        nestedValueText(key, value),
    }));
    return entries.length > MAX_NESTED_ENTRIES
      ? [...shown, moreChild(parentId, entries.length - MAX_NESTED_ENTRIES)]
      : shown;
  }

  function nestedValueText(key: string, value: unknown): string {
    if (isClearedValue(value)) return CLEARED_MARKER;
    if (isPrimitive(value)) return display(key, String(value));
    if (Array.isArray(value) && value.every(isPrimitive)) {
      return value.map((item) => display(key, String(item))).join(", ");
    }
    return moneyText(value, locale) ?? COLLAPSED_MARKER;
  }

  function referencedName(listKey: string, nameKey: string, name: string): string | undefined {
    const label = referenceLabelFor(references, `${listKey}.${nameKey}`, name);
    return label === undefined ? undefined : sanitizeAgentLabel(label);
  }

  // A record's name alone does not say what the list is about, so the list's own label leads.
  function elementLabel(listKey: string, listLabel: string, nameKey: string, name: string): string {
    const record = referencedName(listKey, nameKey, name);
    return record === undefined ? display(nameKey, name) : `${listLabel}: ${record}`;
  }

  function elementNameKey(element: Readonly<Record<string, unknown>>): string | undefined {
    const named = ELEMENT_NAME_KEYS.find((key) => hasText(element[key]));
    return named ?? Object.keys(element).find((key) => hasText(element[key]));
  }

  // Elements that carry nothing but their name read as one comma-separated line under the field label.
  function namesOnlyRow(
    key: string,
    label: string,
    elements: readonly unknown[],
  ): ProposalFieldRow | undefined {
    if (elements.length === 0) return undefined;
    const names: string[] = [];
    for (const element of elements.slice(0, MAX_NESTED_ENTRIES)) {
      if (!isPlainObject(element)) return undefined;
      const nameKey = elementNameKey(element);
      const name = nameKey === undefined ? undefined : element[nameKey];
      if (
        nameKey === undefined ||
        !hasText(name) ||
        childrenOf(key, key, element, nameKey).length > 0
      ) {
        return undefined;
      }
      names.push(referencedName(key, nameKey, name) ?? display(nameKey, name));
    }
    if (elements.length > MAX_NESTED_ENTRIES) names.push(COLLAPSED_MARKER);
    return { id: key, label, value: names.join(", ") };
  }

  function nestedRows(key: string, label: string, value: unknown): readonly ProposalFieldRow[] {
    const money = moneyText(value, locale);
    if (money !== undefined) return [{ id: key, label, value: money }];
    if (isPlainObject(value)) {
      const children = childrenOf(key, key, value);
      return [{ id: key, label, value: children.length === 0 ? COLLAPSED_MARKER : "", children }];
    }
    const elements = Array.isArray(value) ? value : [];
    const namesOnly = namesOnlyRow(key, label, elements);
    if (namesOnly !== undefined) return [namesOnly];
    const rows = elements.slice(0, MAX_NESTED_ENTRIES).map((element, index): ProposalFieldRow => {
      const id = `${key}.${index}`;
      const position = `${label} ${index + 1}`;
      if (isPrimitive(element))
        return { id, label: position, value: display(key, String(element)) };
      const amount = moneyText(element, locale);
      if (amount !== undefined) return { id, label: position, value: amount };
      if (!isPlainObject(element)) return { id, label: position, value: COLLAPSED_MARKER };
      const nameKey = elementNameKey(element);
      const name = nameKey === undefined ? undefined : element[nameKey];
      const children = childrenOf(id, key, element, nameKey);
      return {
        id,
        label: hasText(name) ? elementLabel(key, label, nameKey ?? key, name) : position,
        value: children.length === 0 && nameKey === undefined ? COLLAPSED_MARKER : "",
        children,
      };
    });
    return elements.length > MAX_NESTED_ENTRIES
      ? [
          ...rows,
          {
            id: `${key}.more`,
            label: COLLAPSED_MARKER,
            value: moreChild(key, elements.length - MAX_NESTED_ENTRIES).value,
          },
        ]
      : rows;
  }

  function labelFor(key: string): string {
    return proposalFieldLabel(handlerQn, key, t, entityName);
  }

  function imageFileRefIdOf(raw: string): string | undefined {
    const attachment = attachments?.get(raw);
    return attachment?.fileRefId !== undefined && attachment.mimeType.startsWith("image/")
      ? attachment.fileRefId
      : undefined;
  }

  function singleRow(key: string): ProposalFieldRow {
    const items = arrays[key];
    if (items !== undefined) {
      const thumbnailFileRefIds = items.flatMap((item) => imageFileRefIdOf(item) ?? []);
      return {
        id: key,
        label: labelFor(key),
        value: items
          .map((item) => referenceDisplayText(references, key, item) ?? display(key, item))
          .join(", "),
        ...(thumbnailFileRefIds.length > 0 && { thumbnailFileRefIds }),
      };
    }
    const raw = values[key] ?? "";
    const thumbnailFileRefId = imageFileRefIdOf(raw);
    const currentValue = current?.[key];
    const previousRaw = currentValue === undefined ? undefined : String(currentValue);
    return {
      id: key,
      label: labelFor(key),
      value: isClearedValue(input[key])
        ? CLEARED_MARKER
        : (referenceDisplayText(references, key, raw) ?? display(key, raw)),
      ...(thumbnailFileRefId !== undefined && { thumbnailFileRefId }),
      ...(previousRaw !== undefined &&
        previousRaw !== raw && { previous: display(key, previousRaw) }),
    };
  }

  return displayedKeys
    .filter((key) => !HIDDEN_FIELDS.has(key))
    .flatMap((key) =>
      isNestedValue(input[key]) ? nestedRows(key, labelFor(key), input[key]) : [singleRow(key)],
    );
}
