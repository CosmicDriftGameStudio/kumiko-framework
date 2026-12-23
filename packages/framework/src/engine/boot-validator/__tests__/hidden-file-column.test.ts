import { describe, expect, test } from "bun:test";
import type {
  EditRelatedListSection,
  ListColumnSpec,
  RowAction,
} from "@cosmicdrift/kumiko-types/screen";
import { editScreen, listScreen, textEntity } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import {
  createEntity,
  createFileField,
  createFilesField,
  createReferenceField,
  createTextField,
} from "../../factories.ts";
import type { BootWarning } from "../boot-warning.ts";
import { warnOnUnreachableHiddenFileColumns } from "../card-meta-overflow.ts";

type Options = {
  readonly rowActions?: readonly RowAction[];
  readonly editScreenFields?: readonly string[];
};

const marker = { personal: false, reason: "test_fixture" } as const;
const text = createTextField(marker);
const statement = createEntity({
  name: "statement",
  fields: { name: text, report: createFileField(), receiptId: text },
});
const filed = createEntity({
  name: "filed-document",
  fields: { title: text, file: createFileField() },
});
const bundle = createEntity({ name: "bundle", fields: { title: text, files: createFilesField() } });
const toFiled = { entity: "documents:filed-document", ...marker };
const offer = createEntity({
  name: "offer",
  fields: {
    name: text,
    receipt: createReferenceField({ ...toFiled, labelField: "title" }),
    receipts: createReferenceField({ ...toFiled, multiple: true }),
    bundle: createReferenceField({ entity: "documents:bundle", ...marker }),
    documentId: text,
  },
});
const documents = defineFeature("documents", (r) => {
  r.entity(filed);
  r.entity(bundle);
});
const opener: RowAction = {
  kind: "navigate",
  id: "open",
  label: "Open",
  screen: "x",
  rowClick: true,
};

function warningsFor(...features: ReturnType<typeof defineFeature>[]): readonly BootWarning[] {
  const warnings: BootWarning[] = [];
  warnOnUnreachableHiddenFileColumns((w) => warnings.push(w), features);
  return warnings;
}

/** Feature `<name>s` with a list screen of `entity` and, on request, an edit screen. */
function listFeature(
  entity: typeof statement | typeof offer,
  columns: readonly ListColumnSpec[],
  { rowActions, editScreenFields }: Options,
) {
  const { name } = entity;
  return defineFeature(`${name}s`, (r) => {
    r.entity(entity);
    r.screen(listScreen(`${name}-list`, name, columns, rowActions && { rowActions }));
    if (editScreenFields !== undefined) {
      r.screen(editScreen(`${name}-edit`, name, editScreenFields));
    }
  });
}
const statementWarnings = (columns: readonly ListColumnSpec[], options: Options = {}) =>
  warningsFor(listFeature(statement, columns, options));
const offerWarnings = (columns: readonly ListColumnSpec[], options: Options = {}) =>
  warningsFor(documents, listFeature(offer, columns, options));

const hidden = (field: string) => ({ field, hideOnNarrow: true });
const hiddenReport = ["name", hidden("report")];
const hiddenReceipt = ["name", hidden("receipt")];
const hiddenFileWarning = (feature: string) => [
  expect.objectContaining({ kind: "list/hidden-file-column", feature }),
];

describe("warnOnUnreachableHiddenFileColumns", () => {
  test("a file column hidden on narrow without a row opener or detail screen warns", () => {
    const warnings = statementWarnings(hiddenReport);
    expect(warnings).toEqual(hiddenFileWarning("statements"));
    expect(warnings[0]?.message).toContain('"statement-list"');
    expect(warnings[0]?.message).toContain("report");
    // The app-wide opener is invisible to the boot check, so the message has to name it.
    expect(warnings[0]?.message).toContain("onRowClick");
  });

  test.each<[string, ListColumnSpec[], Options]>([
    ["an edit screen not showing the file field", hiddenReport, { editScreenFields: ["name"] }],
    [
      "a FormatSpec file column",
      ["name", { ...hidden("receiptId"), renderer: { format: "file" } }],
      {},
    ],
  ])("%s still warns", (_case, columns, options) => {
    expect(statementWarnings(columns, options)).toHaveLength(1);
  });

  test.each<[string, ListColumnSpec[], Options]>([
    ["a visible file column", ["name", "report"], {}],
    ["a rowClick action", hiddenReport, { rowActions: [opener] }],
    ["an edit screen", hiddenReport, { editScreenFields: ["name", "report"] }],
  ])("%s keeps the file reachable", (_case, columns, options) => {
    expect(statementWarnings(columns, options)).toEqual([]);
  });
});

describe("warnOnUnreachableHiddenFileColumns on reference columns", () => {
  test("a hidden reference to an entity with one file field warns, its cell links the file", () => {
    const warnings = offerWarnings(hiddenReceipt);
    expect(warnings).toEqual(hiddenFileWarning("offers"));
    expect(warnings[0]?.message).toContain("receipt");
  });

  test("a declared refEntity on a text column counts like a stored reference", () => {
    const column = { ...hidden("documentId"), refEntity: "documents:filed-document" };
    expect(offerWarnings(["name", column])).toHaveLength(1);
  });

  test("a row opener keeps the referenced file reachable", () => {
    expect(offerWarnings(hiddenReceipt, { rowActions: [opener] })).toEqual([]);
  });

  test("an edit screen showing the reference still warns, its form shows the picker only", () => {
    const options = { editScreenFields: ["name", "receipt"] };
    expect(offerWarnings(hiddenReceipt, options)).toHaveLength(1);
  });

  test("references whose cell shows text only never warn", () => {
    expect(offerWarnings(["name", hidden("receipts"), hidden("bundle")])).toEqual([]);
  });
});

type ScreenType = "projectionDetail" | "entityEdit";
type Section = Pick<EditRelatedListSection, "columns" | "entity" | "rowClick" | "rowActions">;

function relatedListWarnings(section: Section, screenType: ScreenType = "projectionDetail") {
  const feature = defineFeature("offers", (r) => {
    r.entity(offer);
    r.entity(textEntity("job", ["name"]));
    const quotes: EditRelatedListSection = {
      id: "quotes",
      kind: "relatedList",
      title: "Quotes",
      query: "offers:query:offer:list",
      ...section,
    };
    if (screenType === "projectionDetail") {
      r.screen({
        id: "job-detail",
        type: "projectionDetail",
        query: "offers:query:job:get",
        layout: {
          mode: "tabs",
          sections: [{ id: "main", title: "Main", fields: ["name"] }, quotes],
        },
      });
    } else {
      r.screen({
        id: "job-edit",
        type: "entityEdit",
        entity: "job",
        layout: { sections: [{ fields: ["name"] }, quotes] },
      });
    }
  });
  return warningsFor(documents, feature);
}

describe("warnOnUnreachableHiddenFileColumns on relatedList sections", () => {
  const offers = { entity: "offers:offer", columns: hiddenReceipt };

  test.each(["projectionDetail", "entityEdit"] as const)(
    "a hidden reference column in a %s relatedList without a row opener warns",
    (type) => {
      const warnings = relatedListWarnings(offers, type);
      expect(warnings).toEqual(hiddenFileWarning("offers"));
      expect(warnings[0]?.message).toContain('section "Quotes"');
      expect(warnings[0]?.message).toContain("receipt");
    },
  );

  test("a hidden file column of the section entity warns", () => {
    const columns = ["title", hidden("file")];
    const section = { entity: "documents:filed-document", columns };
    expect(relatedListWarnings(section)).toHaveLength(1);
  });

  test.each<[string, Partial<Section>]>([
    ["a section rowClick", { rowClick: { entity: "offers:offer" } }],
    ["a rowClick action", { rowActions: [opener] }],
  ])("%s keeps the file reachable", (_case, extra) => {
    expect(relatedListWarnings({ ...offers, ...extra })).toEqual([]);
  });
});
