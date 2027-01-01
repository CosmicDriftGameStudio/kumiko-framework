import { MAX_PAYLOAD_DEPTH } from "@cosmicdrift/kumiko-framework/api";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import {
  PAT_DEFAULT_EXPIRES_IN_DAYS,
  PAT_DEFAULT_RATE_LIMIT,
  PAT_MAX_EXPIRES_IN_DAYS,
  PAT_REMINDER_DAYS_BEFORE,
} from "../../personal-access-tokens/index.ts";
import { curlExample } from "./curl.ts";
import { errorMeaningTable } from "./error-table.ts";
import { LIST_INPUT_JSON_SCHEMA, listParameterText } from "./list-parameters.ts";
import { codeSpan, fenced, pageBuilder, type RenderedPage, table } from "./markdown.ts";
import type { ApiDocsModel } from "./model.ts";
import { addressNote, repeatText } from "./render-call.ts";
import { exampleHandler } from "./render-overview.ts";
import { typeLabel } from "./schema-fields.ts";
import { tokensSectionIds as ids } from "./section-ids.ts";
import { type ApiDocsTexts, formatApiDocsText } from "./texts/index.ts";

export type TokensInput = {
  readonly model: ApiDocsModel;
  readonly locale: string;
  readonly texts: ApiDocsTexts;
  readonly baseUrl: string;
  readonly appName: string;
  readonly planNote: string | undefined;
};

function scopeTable(input: TokensInput): string {
  const { texts, locale } = input;
  const [area, level, calls] = texts.text["tokens.scopes.columns"].split(" | ");
  const titles = new Map(
    input.model.handlers.map((handler) => [handler.qn, handler.title[locale] ?? handler.qn]),
  );
  const rows = input.model.scopes.flatMap((scope) =>
    (scope.hasWriteLevel ? (["read", "write"] as const) : (["read"] as const)).map((grant) => [
      scope.label[locale] ?? scope.domain,
      `${texts.text[`level.${grant}`]} ${codeSpan(`${scope.domain}:${grant}`)}`,
      scope.handlers
        .filter((handler) => handler.grant === grant)
        .map((handler) => titles.get(handler.qn) ?? handler.qn)
        .join(", "),
    ]),
  );
  return table([area ?? "", level ?? "", calls ?? ""], rows);
}

// JSON Schema allows a bare boolean as a property schema; the list schema has none.
function propertyNode(property: unknown): Readonly<Record<string, unknown>> {
  return isPlainObject(property) ? property : {};
}

function listParameterTable(texts: ApiDocsTexts): string {
  const properties = LIST_INPUT_JSON_SCHEMA.properties ?? {};
  const [field, type, description] = texts.text["overview.lists.columns"].split(" | ");
  return table(
    [field ?? "", type ?? "", description ?? ""],
    Object.keys(texts.listParameters).map((name) => [
      codeSpan(name),
      typeLabel(propertyNode(properties[name]), LIST_INPUT_JSON_SCHEMA),
      listParameterText(texts, name) ?? "",
    ]),
  );
}

export function renderTokens(input: TokensInput): RenderedPage {
  const { model, texts, locale, appName, baseUrl } = input;
  const text = texts.text;
  const example = exampleHandler(model.handlers);
  const menuPath = model.menuPath[locale] ?? "";
  const page = pageBuilder(
    text["tokens.title"],
    formatApiDocsText(text["tokens.description"], { appName }),
  );
  page.add(formatApiDocsText(text["tokens.intro"], { appName }));
  if (input.planNote !== undefined) page.add(input.planNote);
  page.section(ids.create, text["tokens.create.heading"]);
  page.add(
    [
      formatApiDocsText(text["tokens.create.step1"], { menuPath }),
      formatApiDocsText(text["tokens.create.step2"], {
        createLabel: model.createLabel[locale] ?? "",
      }),
      text["tokens.create.step3"],
      text["tokens.create.step4"],
    ]
      .map((step, index) => `${index + 1}. ${step}`)
      .join("\n"),
    text["tokens.create.warning"],
    formatApiDocsText(text["tokens.expiry"], {
      defaultDays: PAT_DEFAULT_EXPIRES_IN_DAYS,
      maxDays: PAT_MAX_EXPIRES_IN_DAYS,
      reminderDays: PAT_REMINDER_DAYS_BEFORE,
    }),
  );
  page.section(ids.use, text["tokens.use.heading"]);
  page.add(
    text["tokens.use.body"],
    ...(example === undefined
      ? []
      : [`**${text["reference.exampleRequest"]}**`, fenced("bash", curlExample(example, baseUrl))]),
    addressNote(texts, baseUrl),
  );
  page.section(ids.scopes, text["tokens.scopes.heading"]);
  page.add(text["tokens.scopes.intro"], scopeTable(input));
  page.section(ids.rateLimit, text["tokens.rateLimit.heading"]);
  page.add(
    formatApiDocsText(text["tokens.rateLimit"], {
      max: model.rateLimit.maxRequests,
      windowSeconds: model.rateLimit.windowMs / 1000,
      defaultMax: PAT_DEFAULT_RATE_LIMIT.maxRequests,
      defaultWindowSeconds: PAT_DEFAULT_RATE_LIMIT.windowMs / 1000,
    }),
  );
  page.section(ids.revoke, text["tokens.revoke.heading"]);
  page.add(formatApiDocsText(text["tokens.revoke.body"], { menuPath }));
  page.section(ids.security, text["tokens.security.heading"]);
  page.add(
    [text["tokens.security.item1"], text["tokens.security.item2"], text["tokens.security.item3"]]
      .map((item) => `- ${item}`)
      .join("\n"),
  );
  page.section(ids.endpoints, text["overview.endpoints.heading"]);
  const [address, purpose] = text["overview.endpoints.columns"].split(" | ");
  page.add(
    table(
      [address ?? "", purpose ?? ""],
      [
        [codeSpan("POST /api/query"), text["overview.endpoints.query"]],
        [codeSpan("POST /api/query-batch"), text["overview.endpoints.queryBatch"]],
        [codeSpan("POST /api/write"), text["overview.endpoints.write"]],
        [codeSpan("POST /api/batch"), text["overview.endpoints.batch"]],
      ],
    ),
  );
  page.section(ids.auth, text["overview.auth.heading"]);
  page.add(text["overview.auth.body"]);
  page.section(ids.body, text["overview.body.heading"]);
  page.add(
    formatApiDocsText(text["overview.body.body"], {
      exampleType: example?.qn ?? "feature:query:entity:list",
      maxDepth: MAX_PAYLOAD_DEPTH,
    }),
  );
  page.section(ids.responses, text["overview.responses.heading"]);
  page.add(text["overview.responses.success"], text["overview.responses.error"]);
  page.section(ids.errors, text["overview.errors.heading"]);
  page.add(errorMeaningTable(texts, text["overview.errors.columns"]));
  page.section(ids.versions, text["overview.versions.heading"]);
  page.add(text["overview.versions.body"]);
  page.section(ids.lists, text["overview.lists.heading"]);
  page.add(
    text["overview.lists.intro"],
    listParameterTable(texts),
    text["overview.lists.response"],
  );
  page.section(ids.batch, text["overview.batch.heading"]);
  page.add(text["overview.batch.body"]);
  page.section(ids.retry, text["overview.retry.heading"]);
  page.add(repeatText(text["overview.retry.body"]));
  return page.finish();
}
