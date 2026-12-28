import type {
  ProjectionDetailScreenDefinition,
  RecordBreadcrumbItem,
  RecordNotice,
  RecordProgress,
  RecordStep,
  RecordTextParams,
  SelectOptionTone,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { Translate } from "../headless/index.ts";
import { shownText } from "../headless/shown-text.ts";
import { isSelectOptionTone } from "../status-tone.ts";

/** A server-sent text: the translated `i18nKey` with `params`, else the literal (also while the client has no such key). */
export function serverText(
  translate: Translate,
  literal: string,
  i18nKey: string | undefined,
  params: RecordTextParams | undefined,
): string {
  if (i18nKey === undefined) return shownText(translate, literal);
  const shownParams =
    params &&
    Object.fromEntries(
      Object.entries(params).map(([name, param]) => [
        name,
        typeof param === "string" ? shownText(translate, param) : param,
      ]),
    );
  const translated = translate(i18nKey, shownParams);
  return translated === i18nKey ? shownText(translate, literal) : translated;
}

function readTextParams(value: unknown): RecordTextParams | undefined {
  if (!isPlainObject(value)) return undefined;
  const params: Record<string, string | number> = {};
  for (const [name, param] of Object.entries(value)) {
    if (typeof param === "string" || typeof param === "number") params[name] = param;
  }
  return params;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function readTone(value: unknown): SelectOptionTone | undefined {
  return isSelectOptionTone(value) ? value : undefined;
}

export function readBreadcrumbItems(value: unknown): RecordBreadcrumbItem[] {
  if (!Array.isArray(value)) return [];
  const items: RecordBreadcrumbItem[] = [];
  for (const raw of value) {
    if (!isPlainObject(raw) || typeof raw["label"] !== "string" || raw["label"] === "") continue;
    const entity = optionalString(raw["entity"]);
    const id = optionalString(raw["id"]);
    items.push({
      label: raw["label"],
      ...(entity !== undefined && { entity }),
      ...(id !== undefined && { id }),
    });
  }
  return items;
}

export function readNotice(value: unknown): RecordNotice | undefined {
  if (!isPlainObject(value)) return undefined;
  // Typed keys are re-added only when valid, so a malformed tone or text can't ride along in `rest`.
  // `rest` is only input for the banner actions' show/enabled predicates; it is never rendered.
  const {
    title,
    text,
    narrowTitle,
    narrowText,
    tone,
    busy,
    i18nKey,
    textI18nKey,
    params,
    ...rest
  } = value;
  if (typeof title !== "string" || title === "") return undefined;
  const parsedTone = readTone(tone);
  const titleKey = optionalString(i18nKey);
  const textKey = optionalString(textI18nKey);
  const parsedParams = readTextParams(params);
  return {
    ...rest,
    title,
    ...(titleKey !== undefined && { i18nKey: titleKey }),
    ...(textKey !== undefined && { textI18nKey: textKey }),
    ...(parsedParams !== undefined && { params: parsedParams }),
    ...(typeof text === "string" && { text }),
    ...(typeof narrowTitle === "string" && narrowTitle !== "" && { narrowTitle }),
    ...(typeof narrowText === "string" && narrowText !== "" && { narrowText }),
    ...(parsedTone !== undefined && { tone: parsedTone }),
    ...(busy === true && { busy: true as const }),
  };
}

function readStepWhy(
  why: unknown,
  whyOpen: unknown,
  whyTitle: unknown,
): Pick<RecordStep, "why" | "whyOpen" | "whyTitle"> {
  return {
    ...(typeof why === "string" && why !== "" && { why }),
    ...(whyOpen === true && { whyOpen: true as const }),
    ...(typeof whyTitle === "string" && whyTitle !== "" && { whyTitle }),
  };
}

function readStep(raw: Record<string, unknown>): RecordStep | undefined {
  // `rest` is only input for the step actions' show/enabled predicates; it is never rendered.
  const {
    id,
    title,
    detail,
    why,
    whyOpen,
    whyTitle,
    tone,
    done,
    i18nKey,
    detailI18nKey,
    params,
    ...rest
  } = raw;
  if (typeof id !== "string" || id === "" || typeof title !== "string" || title === "") {
    return undefined;
  }
  const parsedTone = readTone(tone);
  const titleKey = optionalString(i18nKey);
  const detailKey = optionalString(detailI18nKey);
  const parsedParams = readTextParams(params);
  return {
    ...rest,
    id,
    title,
    ...(titleKey !== undefined && { i18nKey: titleKey }),
    ...(detailKey !== undefined && { detailI18nKey: detailKey }),
    ...(parsedParams !== undefined && { params: parsedParams }),
    ...(typeof detail === "string" && { detail }),
    ...readStepWhy(why, whyOpen, whyTitle),
    ...(parsedTone !== undefined && { tone: parsedTone }),
    ...(typeof done === "boolean" && { done }),
  };
}

export function readSteps(value: unknown): RecordStep[] {
  if (!Array.isArray(value)) return [];
  const steps: RecordStep[] = [];
  const seenIds = new Set<string>();
  for (const raw of value) {
    if (!isPlainObject(raw)) continue;
    const step = readStep(raw);
    if (step === undefined) continue;
    // The id is the React key and the test id; the first step of an id wins.
    if (seenIds.has(step.id)) continue;
    seenIds.add(step.id);
    steps.push(step);
  }
  return steps;
}

function isTextParams(value: unknown): value is RecordTextParams {
  return (
    isPlainObject(value) &&
    Object.values(value).every((param) => typeof param === "string" || typeof param === "number")
  );
}

function isRecordProgress(value: unknown): value is RecordProgress {
  if (!isPlainObject(value)) return false;
  const { title, steps, currentIndex } = value;
  return (
    typeof title === "string" &&
    typeof currentIndex === "number" &&
    Number.isFinite(currentIndex) &&
    Array.isArray(steps) &&
    steps.every(
      (step) =>
        isPlainObject(step) &&
        typeof step["id"] === "string" &&
        typeof step["label"] === "string" &&
        typeof step["done"] === "boolean" &&
        (step["detail"] === undefined || typeof step["detail"] === "string") &&
        (step["i18nKey"] === undefined || typeof step["i18nKey"] === "string") &&
        (step["detailI18nKey"] === undefined || typeof step["detailI18nKey"] === "string") &&
        (step["params"] === undefined || isTextParams(step["params"])),
    )
  );
}

export function isRecordProgressArray(value: unknown): value is readonly RecordProgress[] {
  return Array.isArray(value) && value.every(isRecordProgress);
}

export function hasRecordGuidance(screen: ProjectionDetailScreenDefinition): boolean {
  return (
    screen.breadcrumb !== undefined ||
    screen.summary !== undefined ||
    screen.nextStep !== undefined ||
    screen.banner !== undefined ||
    screen.steps !== undefined ||
    screen.progress !== undefined
  );
}
