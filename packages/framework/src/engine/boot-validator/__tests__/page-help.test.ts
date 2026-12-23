import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { stubQuery } from "../../__tests__/boot-fixtures.ts";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createSelectField, createTextField } from "../../factories.ts";
import { BootValidationError } from "../boot-rule.ts";

const PII = { personal: false, reason: "test_fixture" } as const;
const OPTION = "entity:doc:field:status:option";
const INVALID = ["page-help/status-field-invalid"];
const ADMIN = { access: { roles: ["Admin"] }, result: [] };

type Violation = { readonly ruleId: string; readonly message: string };

function violationsOf(...features: Parameters<typeof validateBootRaw>[0]): readonly Violation[] {
  try {
    validateBootRaw(withBootValidatorFixture(features));
  } catch (e) {
    if (e instanceof BootValidationError) {
      return e.violations.filter((v) => v.ruleId.startsWith("page-help/"));
    }
    throw e;
  }
  return [];
}
const ruleIds = (found: readonly Violation[]) => found.map((v) => v.ruleId);

const statusHelp = (field: string, entity?: string) => ({
  sections: [{ kind: "status", field, ...(entity !== undefined && { entity }) }],
});

const ALL_HELP = {
  [`${OPTION}:draft:help`]: { de: "Noch nicht angesehen.", en: "Not looked at yet." },
  [`${OPTION}:checked:help`]: { de: "Freigegeben.", en: "Approved." },
};
const { [`${OPTION}:checked:help`]: _omitted, ...ONLY_DRAFT_HELP } = ALL_HELP;

const title = createTextField({ ...PII, sortable: true });

/** Feature "docs": a doc list carrying `pageHelp`, with `helpTexts` as option help. */
function docs(
  pageHelp: object = statusHelp("status"),
  helpTexts: Record<string, Record<string, string>> = ALL_HELP,
) {
  return defineFeature("docs", (r) => {
    const status = createSelectField({ ...PII, options: ["draft", "checked"] as const });
    r.entity(createEntity({ name: "doc", fields: { title, status } }));
    r.screen({
      id: "doc-list",
      type: "entityList",
      entity: "doc",
      columns: ["title"],
      defaultSort: { field: "title", dir: "asc" },
      pageHelp,
    } as never);
    r.translations({
      keys: {
        [`${OPTION}:draft`]: { de: "Ungeprüft", en: "Unchecked" },
        [`${OPTION}:checked`]: { de: "Geprüft", en: "Checked" },
        ...helpTexts,
      },
    });
  });
}

describe("pageHelp boot rules", () => {
  test("a select field with help text for every option and locale boots", () => {
    expect(violationsOf(docs())).toEqual([]);
  });

  test("each status section of one pageHelp is checked, text sections are not", () => {
    const sections = [
      { kind: "text", title: "docs:t", text: "docs:b" },
      { kind: "status", field: "status" },
      { kind: "status", field: "title" },
    ];
    expect(ruleIds(violationsOf(docs({ sections })))).toEqual(INVALID);
  });

  test("a field that is not a select field is page-help/status-field-invalid", () => {
    const found = violationsOf(docs(statusHelp("title")));
    expect(ruleIds(found)).toEqual(INVALID);
    expect(found[0]?.message).toContain('screen "doc-list"');
    expect(found[0]?.message).toContain('"title"');
  });

  test("an option without help text names screen, field, option and key", () => {
    const found = violationsOf(docs(statusHelp("status"), ONLY_DRAFT_HELP));
    expect(ruleIds(found)).toEqual(["page-help/option-help-missing"]);
    const message = found[0]?.message ?? "";
    expect(message).toContain('screen "doc-list"');
    expect(message).toContain('"status"');
    expect(message).toContain(`checked -> docs:${OPTION}:checked:help`);
    expect(message).not.toContain("draft ->");
  });

  test("a locale of the option label that the help text lacks is reported", () => {
    const deOnly = { ...ALL_HELP, [`${OPTION}:draft:help`]: { de: "Noch nicht angesehen." } };
    const found = violationsOf(docs(statusHelp("status"), deOnly));
    expect(ruleIds(found)).toContain("page-help/option-help-missing");
    expect(found.map((v) => v.message).join("\n")).toContain("(en)");
  });

  describe("entity of another feature", () => {
    const relatedDocs = (pageHelp: object) =>
      defineFeature("cases", (r) => {
        for (const name of ["case-detail", "doc-list"]) r.queryHandler(stubQuery(name, ADMIN));
        const section = {
          kind: "relatedList",
          title: "cases.docs",
          query: "cases:query:doc-list",
          entity: "docs:doc",
          columns: ["title"],
          pageHelp,
        };
        r.screen({
          id: "case-detail",
          type: "projectionDetail",
          query: "cases:query:case-detail",
          layout: { sections: [section] },
        } as never);
      });

    test("a relatedList section resolves entity and help texts from the owning feature", () => {
      expect(violationsOf(docs(), relatedDocs(statusHelp("status")))).toEqual([]);
      expect(violationsOf(docs(), relatedDocs(statusHelp("status", "docs:doc")))).toEqual([]);
    });

    test("a missing help key is reported with the owning feature's key", () => {
      const owner = docs(statusHelp("status"), ONLY_DRAFT_HELP);
      const found = violationsOf(owner, relatedDocs(statusHelp("status")));
      const message = found.find((v) => v.message.includes("relatedList"))?.message;
      expect(message).toContain('relatedList "cases.docs"');
      expect(message).toContain(`checked -> docs:${OPTION}:checked:help`);
    });

    test("an unknown feature or entity stays an error", () => {
      const unknownFeature = violationsOf(docs(), relatedDocs(statusHelp("status", "nope:doc")));
      expect(ruleIds(unknownFeature)).toEqual(INVALID);
      expect(unknownFeature[0]?.message).toContain('unknown feature "nope"');
      const unknownEntity = violationsOf(docs(), relatedDocs(statusHelp("status", "docs:nope")));
      expect(ruleIds(unknownEntity)).toEqual(INVALID);
    });
  });

  describe("pageHelp.entity is required where no default entity exists", () => {
    const detail = (screenPageHelp: object | undefined, relatedPageHelp?: object) =>
      defineFeature("docs", (r) => {
        r.queryHandler(stubQuery("doc-detail", ADMIN));
        const section = {
          kind: "relatedList",
          title: "docs.related",
          query: "docs:query:doc-detail",
          columns: ["title"],
          ...(relatedPageHelp !== undefined && { pageHelp: relatedPageHelp }),
        };
        r.screen({
          id: "doc-detail",
          type: "projectionDetail",
          query: "docs:query:doc-detail",
          ...(screenPageHelp !== undefined && { pageHelp: screenPageHelp }),
          layout: { sections: [section] },
        } as never);
      });

    test("a projectionDetail pageHelp without entity names the screen", () => {
      const found = violationsOf(detail(statusHelp("status")));
      expect(ruleIds(found)).toEqual(INVALID);
      expect(found[0]?.message).toContain('screen "doc-detail":');
      expect(found[0]?.message).toContain("pageHelp.entity is required on a projectionDetail");
    });

    test("a relatedList pageHelp without section or pageHelp entity names the relatedList", () => {
      const found = violationsOf(detail(undefined, statusHelp("status")));
      expect(ruleIds(found)).toEqual(INVALID);
      expect(found[0]?.message).toContain('relatedList "docs.related"');
      expect(found[0]?.message).toContain(
        "pageHelp.entity is required when the relatedList section names no entity",
      );
      expect(found[0]?.message).not.toContain("on a projectionDetail");
    });
  });

  test("a relatedList pageHelp on an entityEdit is rejected, it would never be shown", () => {
    const feature = defineFeature("docs", (r) => {
      r.entity(createEntity({ name: "doc", fields: { title } }));
      r.queryHandler(stubQuery("related", ADMIN));
      const section = {
        kind: "relatedList",
        title: "docs.related",
        query: "docs:query:related",
        columns: ["title"],
        pageHelp: statusHelp("status", "doc"),
      };
      r.screen({
        id: "doc-edit",
        type: "entityEdit",
        entity: "doc",
        layout: { sections: [section] },
      } as never);
    });
    const found = violationsOf(feature);
    expect(ruleIds(found)).toEqual(["page-help/unsupported-site"]);
    expect(found[0]?.message).toContain('relatedList "docs.related"');
  });
});
