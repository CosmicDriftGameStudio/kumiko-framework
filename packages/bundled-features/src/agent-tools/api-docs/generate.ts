import type { TranslationEntry, TranslationKeys } from "@cosmicdrift/kumiko-types/config";
import { findApiDocHandlerGaps, findDescriptionTranslationGaps } from "../agent-doc-lint.ts";
import type { RegistryManifestView } from "../types.ts";
import { anchorsForPage, slugify } from "./anchors.ts";
import { collectApiDocsModel } from "./collect.ts";
import {
  examplesByHandler,
  type NamedApiExample,
  type NamedWebhookExample,
  webhookExamplesByEvent,
} from "./examples.ts";
import { type ApiDocsPageEntry, INDEX_FILE, renderIndexJson } from "./index-json.ts";
import type { RenderedPage } from "./markdown.ts";
import type { ApiDocsSource, ResolvedApiDocsConfig } from "./model.ts";
import { type ApiDocsProblem, sortApiDocsProblems } from "./problems.ts";
import { renderEventsPage } from "./render-events.ts";
import { renderOpenApi } from "./render-openapi.ts";
import { renderOverview } from "./render-overview.ts";
import { renderReferencePage } from "./render-reference.ts";
import { renderTokens } from "./render-tokens.ts";
import { scopeSlugCollisionProblems } from "./scope-slug-collisions.ts";
import { isApiDocsLocale, resolveApiDocsTexts } from "./texts/index.ts";
import { findTitleAndFieldLabelProblems } from "./translation-gaps.ts";
import { uiWriteProblems } from "./ui-writes.ts";
import { webhookExampleProblems } from "./webhook-example-problems.ts";

export const OPENAPI_FILE = "openapi.json";

const OVERVIEW_ORDER = 1;
const REFERENCE_ORDER_START = 10;

export type ApiDocsInput = {
  readonly registry: RegistryManifestView;
  readonly config: ResolvedApiDocsConfig;
  readonly source: ApiDocsSource;
  readonly examples: readonly NamedApiExample[];
  readonly webhookExamples?: readonly NamedWebhookExample[];
};

export type ApiDocsResult = {
  readonly files: ReadonlyMap<string, string>;
  readonly problems: readonly ApiDocsProblem[];
};

/** Layers apiDocs.translations under the registry's texts: a locale the registry defines for a key wins, the doc texts fill the rest. */
function withDocTranslations(
  registry: RegistryManifestView,
  docTranslations: TranslationKeys | undefined,
): RegistryManifestView {
  if (docTranslations === undefined) return registry;
  const registryTranslations = registry.getAllTranslations();
  const merged: Record<string, TranslationEntry> = { ...registryTranslations };
  for (const [key, byLocale] of Object.entries(docTranslations)) {
    merged[key] = { ...byLocale, ...registryTranslations[key] };
  }
  return { ...registry, getAllTranslations: () => merged };
}

/** Pure: registry in, files and problems out. No I/O, clock or environment, so the
 *  same input always yields byte-identical files. */
export function generateApiDocs(input: ApiDocsInput): ApiDocsResult {
  const { config } = input;
  const registry = withDocTranslations(input.registry, config.translations);
  const { locales } = config;
  if (locales.length === 0) throw new Error("apiDocs needs at least one locale.");
  const unsupported = locales.filter((locale) => !isApiDocsLocale(locale));
  if (unsupported.length > 0) {
    throw new Error(`Unsupported apiDocs locales: ${unsupported.join(", ")}.`);
  }

  const collected = collectApiDocsModel(registry, {
    locales,
    examples: examplesByHandler(input.examples),
    webhookExamples: webhookExamplesByEvent(input.webhookExamples ?? []),
  });
  if (collected === undefined) {
    return { files: new Map(), problems: [{ kind: "patFeatureMissing" }] };
  }
  const { model } = collected;
  const problems: ApiDocsProblem[] = [];
  const files = new Map<string, string>();
  const pages: ApiDocsPageEntry[] = [];
  const handlersByQn = new Map(model.handlers.map((handler) => [handler.qn, handler]));

  const addPage = (
    path: string,
    locale: string,
    kind: ApiDocsPageEntry["kind"],
    order: number,
    page: RenderedPage,
    scope?: string,
  ): void => {
    files.set(path, page.content);
    pages.push({
      path,
      locale,
      kind,
      order,
      title: page.title,
      description: page.description,
      ...(scope !== undefined && { scope }),
      anchors: page.anchors,
    });
  };

  for (const locale of locales) {
    if (!isApiDocsLocale(locale)) continue;
    const resolved = resolveApiDocsTexts(locale, config.texts?.[locale]);
    problems.push(...resolved.problems);
    const { texts } = resolved;
    addPage(
      `${locale}/overview.md`,
      locale,
      "overview",
      OVERVIEW_ORDER,
      renderOverview({
        model,
        locale,
        texts,
        baseUrl: config.baseUrl,
        planNote: config.planNote?.[locale],
        entry: config.entry,
      }),
    );
    addPage(
      `${locale}/tokens.md`,
      locale,
      "tokens",
      // Last: the lookup page for rights, errors and lists follows the calls and events.
      REFERENCE_ORDER_START + model.scopes.length + 1,
      renderTokens({
        model,
        locale,
        texts,
        baseUrl: config.baseUrl,
        appName: config.appName,
        planNote: config.planNote?.[locale],
      }),
    );
    const entryQns = config.entry?.steps.map((step) => step.handler) ?? [];
    // The calls of the entry page first, then what changes data, then reads.
    const taskRank = (qn: string): number => {
      const step = entryQns.indexOf(qn);
      if (step >= 0) return step;
      return entryQns.length + (handlersByQn.get(qn)?.kind === "write" ? 0 : 1);
    };
    model.scopes.forEach((scope, index) => {
      const ordered = [...scope.handlers].sort((a, b) => taskRank(a.qn) - taskRank(b.qn));
      addPage(
        `${locale}/reference/${slugify(scope.domain)}.md`,
        locale,
        "reference",
        REFERENCE_ORDER_START + index,
        renderReferencePage({
          scope: { ...scope, handlers: ordered },
          handlers: handlersByQn,
          anchors: anchorsForPage(ordered.map((entry) => entry.qn)),
          toggleable: model.toggleable,
          locale,
          texts,
          baseUrl: config.baseUrl,
        }),
        scope.domain,
      );
    });
    if (model.events.length > 0) {
      const deliveryText = config.webhookDelivery?.[locale];
      if (deliveryText === undefined) problems.push({ kind: "webhookDeliveryTextMissing", locale });
      addPage(
        `${locale}/events.md`,
        locale,
        "events",
        REFERENCE_ORDER_START + model.scopes.length,
        renderEventsPage({ events: model.events, locale, texts, deliveryText }),
      );
    }
  }

  files.set(
    OPENAPI_FILE,
    renderOpenApi({
      model,
      source: input.source,
      baseUrl: config.baseUrl,
      appName: config.appName,
      descriptionLocale: locales.includes("en") ? "en" : (locales[0] ?? "en"),
    }),
  );
  files.set(INDEX_FILE, renderIndexJson(input.source, locales, pages));

  const handlerQns = model.handlers.map((handler) => handler.qn);
  problems.push(
    ...(config.entry?.steps ?? [])
      .filter((step) => !handlersByQn.has(step.handler))
      .map((step): ApiDocsProblem => ({ kind: "unknownEntryStep", handler: step.handler })),
    ...findApiDocHandlerGaps([...registry.features.values()], new Set(handlerQns)).map(
      (gap): ApiDocsProblem => ({ kind: "docGap", gap }),
    ),
    ...findDescriptionTranslationGaps(registry, { handlerQns, locales }).flatMap(
      (gap): ApiDocsProblem[] =>
        gap.locale === undefined
          ? []
          : [{ kind: "descriptionTranslationMissing", qn: gap.qn, locale: gap.locale }],
    ),
    ...findTitleAndFieldLabelProblems(registry, model, locales),
    ...uiWriteProblems(registry, model, config.uiOnlyWrites ?? []),
    ...scopeSlugCollisionProblems(model.scopes),
    ...webhookExampleProblems(input.webhookExamples ?? [], model.events),
    ...model.events.flatMap((event) =>
      event.untranslatedLocales.map(
        (locale): ApiDocsProblem => ({
          kind: "webhookEventWithoutDescriptionTranslation",
          qn: event.qn,
          locale,
        }),
      ),
    ),
  );
  return { files, problems: sortApiDocsProblems(problems) };
}
