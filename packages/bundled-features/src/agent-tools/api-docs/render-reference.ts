import type { HandlerAnchor } from "./anchors.ts";
import { endpointOf } from "./curl.ts";
import { errorMeaningTable } from "./error-table.ts";
import { listParameterText, takesEntityListInput } from "./list-parameters.ts";
import { codeSpan, pageBuilder, type RenderedPage, table } from "./markdown.ts";
import type { ApiDocsHandler, ApiDocsScope } from "./model.ts";
import {
  addressNote,
  errorsOfCall,
  errorsOfEveryCall,
  exampleBlocks,
  failureExample,
  rightLabel,
} from "./render-call.ts";
import { fieldRows } from "./schema-fields.ts";
import { type ApiDocsTexts, formatApiDocsText } from "./texts/index.ts";

export type ReferenceInput = {
  readonly scope: ApiDocsScope;
  readonly handlers: ReadonlyMap<string, ApiDocsHandler>;
  /** One per `scope.handlers` entry, same order. */
  readonly anchors: readonly HandlerAnchor[];
  readonly locale: string;
  readonly texts: ApiDocsTexts;
  readonly baseUrl: string;
  readonly toggleable: boolean;
};

function fieldTable(handler: ApiDocsHandler, locale: string, texts: ApiDocsTexts): string {
  // The shared list fields are explained once on the tokens page, not on every list call.
  if (takesEntityListInput(handler)) {
    return formatApiDocsText(texts.text["reference.listCall"], {
      tokensTitle: texts.text["tokens.title"],
    });
  }
  const rows = fieldRows(handler.inputSchema);
  if (rows.length === 0) return texts.text["reference.noFields"];
  const [name, type, required, description] = texts.text["reference.fields.columns"].split(" | ");
  return table(
    [name ?? "", type ?? "", required ?? "", description ?? ""],
    rows.map((row) => [
      codeSpan(row.name),
      row.type,
      row.required ? texts.text["reference.yes"] : texts.text["reference.no"],
      handler.fieldLabels[row.name]?.[locale] ??
        row.schemaDescription ??
        listParameterText(texts, row.name) ??
        "",
    ]),
  );
}

export function renderReferencePage(input: ReferenceInput): RenderedPage {
  const { scope, texts, locale } = input;
  const text = texts.text;
  const scopeLabel = scope.label[locale] ?? scope.domain;
  const page = pageBuilder(
    scopeLabel,
    formatApiDocsText(text["reference.description"], { scopeLabel }),
  );
  const calls = scope.handlers.flatMap((entry, index) => {
    const handler = input.handlers.get(entry.qn);
    const anchor = input.anchors[index];
    // skip: scope entries without a collected handler or anchor have nothing to render
    if (handler === undefined || anchor === undefined) return [];
    return [{ entry, handler, anchor, title: handler.title[locale] ?? handler.qn }];
  });
  const [task, typeName] = text["reference.tasks.columns"].split(" | ");
  page.add(
    addressNote(texts, input.baseUrl),
    table(
      [task ?? "", typeName ?? ""],
      calls.map((call) => [`[${call.title}](#${call.anchor.anchor})`, codeSpan(call.handler.qn)]),
    ),
  );
  for (const { entry, handler, anchor, title } of calls) {
    page.section(anchor.anchor, anchor.heading, 3, handler.qn);
    page.add(`**${title}**`);
    const description = handler.description[locale];
    if (description !== undefined) page.add(description);
    page.add(
      [
        `- ${text["reference.right"]}: ${rightLabel(scope, entry.grant, locale, texts)}`,
        `- ${text["reference.endpoint"]}: ${codeSpan(`POST ${endpointOf(handler)}`)}`,
        `- ${codeSpan("type")}: ${codeSpan(handler.qn)}`,
      ].join("\n"),
      fieldTable(handler, locale, texts),
      ...exampleBlocks(handler, texts, input.baseUrl),
      `**${text["reference.errors"]}**`,
      errorMeaningTable(texts, text["overview.errors.columns"], errorsOfCall(handler)),
      `[${text["reference.moreErrors"]}](#errors-every-call)`,
      `[${text["reference.answers.heading"]}](#answer-fields)`,
    );
  }
  page.section("answer-fields", text["reference.answers.heading"]);
  page.add(text["reference.answers.body"]);
  page.section("errors-every-call", text["reference.everyCall.heading"]);
  page.add(
    text["overview.failures.body"],
    `**${text["reference.exampleResponse"]}**`,
    failureExample({
      code: "validation_error",
      httpStatus: 400,
      message: "...",
      details: { fields: [{ path: "title", code: "invalid_type" }] },
    }),
    errorMeaningTable(texts, text["overview.errors.columns"], errorsOfEveryCall(input.toggleable)),
  );
  return page.finish();
}
