import type { AppApiDocsConfig } from "@cosmicdrift/kumiko-framework/config";
import { errorMeaningTable } from "./error-table.ts";
import { pageBuilder, type RenderedPage } from "./markdown.ts";
import type { ApiDocsHandler, ApiDocsModel, ApiDocsScope } from "./model.ts";
import {
  addressNote,
  errorsOfEveryCall,
  exampleBlocks,
  failureExample,
  repeatText,
  rightLabel,
} from "./render-call.ts";
import { overviewSectionIds as ids } from "./section-ids.ts";
import { type ApiDocsTexts, formatApiDocsText } from "./texts/index.ts";

export type OverviewInput = {
  readonly model: ApiDocsModel;
  readonly locale: string;
  readonly texts: ApiDocsTexts;
  readonly baseUrl: string;
  readonly planNote: string | undefined;
  readonly entry: AppApiDocsConfig["entry"];
};

type Step = {
  readonly handler: ApiDocsHandler;
  readonly scope: ApiDocsScope;
  readonly grant: "read" | "write";
  readonly right: string;
  readonly text: string | undefined;
};

/** A read handler is the safest example: pasting it changes nothing. */
export function exampleHandler(handlers: readonly ApiDocsHandler[]): ApiDocsHandler | undefined {
  return handlers.find((handler) => handler.kind === "query") ?? handlers[0];
}

/** The app's entry calls, or one safe call when it names none. Unknown handlers drop out. */
function stepsOf(input: OverviewInput): readonly Step[] {
  const { model, locale } = input;
  const fallback = exampleHandler(model.handlers);
  const wanted: NonNullable<AppApiDocsConfig["entry"]>["steps"] =
    input.entry?.steps ?? (fallback === undefined ? [] : [{ handler: fallback.qn }]);
  return wanted.flatMap((step) => {
    const handler = model.handlers.find((candidate) => candidate.qn === step.handler);
    for (const scope of model.scopes) {
      const grant = scope.handlers.find((entry) => entry.qn === step.handler)?.grant;
      if (handler === undefined || grant === undefined) continue;
      const right = rightLabel(scope, grant, locale, input.texts);
      return [{ handler, scope, grant, right, text: step.text?.[locale] }];
    }
    return [];
  });
}

export function renderOverview(input: OverviewInput): RenderedPage {
  const { model, texts, locale, baseUrl } = input;
  const text = texts.text;
  const tokensTitle = text["tokens.title"];
  const steps = stepsOf(input);
  const page = pageBuilder(
    input.entry?.title?.[locale] ?? text["overview.title"],
    text["overview.description"],
  );
  page.add(text["overview.intro"]);
  page.section(ids.need, text["overview.need.heading"]);
  const needs = [
    ...(input.planNote === undefined ? [] : [input.planNote]),
    text["tokens.create.warning"],
  ];
  if (steps.length > 0) {
    // The write right of an area includes reading it, so naming both asks for a choice nobody can make.
    const needed = steps.filter(
      (step) =>
        step.grant === "write" ||
        !steps.some((other) => other.scope === step.scope && other.grant === "write"),
    );
    const rights = [...new Set(needed.map((step) => step.right))].join(", ");
    needs.push(formatApiDocsText(text["overview.rights"], { rights }));
  }
  needs.push(
    formatApiDocsText(text["overview.token"], {
      menuPath: model.menuPath[locale] ?? "",
      createLabel: model.createLabel[locale] ?? "",
      tokensTitle,
    }),
  );
  needs.push(addressNote(texts, baseUrl));
  page.add(needs.map((need, index) => `${index + 1}. ${need}`).join("\n"));
  const firstWrite = steps.findIndex((step) => step.handler.kind === "write");
  steps.forEach((step, index) => {
    const title = step.handler.title[locale] ?? step.handler.qn;
    if (input.entry === undefined) page.section(ids.firstCall, text["overview.firstCall.heading"]);
    else page.section(`step-${index + 1}`, `${index + 1}. ${title}`);
    if (step.text !== undefined) page.add(step.text);
    page.add(...exampleBlocks(step.handler, texts, baseUrl, index === firstWrite));
  });
  const closingTitle = input.entry?.closing?.title[locale];
  const closingText = input.entry?.closing?.text[locale];
  if (closingTitle !== undefined && closingText !== undefined) {
    page.section(ids.closing, closingTitle);
    page.add(closingText);
  }
  page.section(ids.failures, text["overview.failures.heading"]);
  page.add(
    text["overview.failures.body"],
    `**${text["reference.exampleResponse"]}**`,
    failureExample(
      { code: "access_denied", httpStatus: 403, message: "..." },
      steps.map((step) => step.handler),
    ),
    errorMeaningTable(texts, text["overview.errors.columns"], [
      "validation_error",
      ...errorsOfEveryCall(model.toggleable),
      "internal_error",
    ]),
    repeatText(text["overview.noResponse"]),
    formatApiDocsText(text["overview.allErrors"], { tokensTitle }),
  );
  return page.finish();
}
