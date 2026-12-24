// WriteForm Section Sample — Unit Test (no DB / HTTP needed).
// Proves:
//   - note-desk boots clean (r.translations covers the writeForm
//     pseudo-entity keys required by fw editable-detail-screens)
//   - the writeForm section's field list on note-detail is identical to
//     the entityEdit section's field list on note-edit — the precondition
//     for the e2e layout-parity comparison between the two forms

import { describe, expect, test } from "bun:test";
import {
  createEntity,
  createRegistry,
  createSelectField,
  createTextField,
  defineFeature,
  type FeatureRegistrar,
  sectionFieldSpecs,
  validateBoot as validateBootRaw,
} from "@cosmicdrift/kumiko-framework/engine";
import type {
  FieldCondition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { z } from "zod";
import { noteDeskFeature } from "../feature";
import { noteShareFeature } from "../note-share";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

function fieldName(spec: string | { readonly field: string }): string {
  return typeof spec === "string" ? spec : spec.field;
}

const registry = createRegistry([noteDeskFeature, noteShareFeature]);

function detailScreen(id: string) {
  const screen = registry.getScreen(`note-desk:screen:${id}`);
  if (screen?.type !== "projectionDetail") throw new Error("expected projectionDetail");
  return screen;
}

function editScreen() {
  const screen = registry.getScreen("note-desk:screen:note-edit");
  if (screen?.type !== "entityEdit") throw new Error("expected entityEdit");
  return screen;
}

function writeFormOf(screenId: string) {
  const section = detailScreen(screenId).layout.sections[0];
  if (section?.kind !== "writeForm") throw new Error("expected writeForm section");
  return section;
}

const access = {
  openToAll: { reason: "test handler callable by any signed-in test user" },
} as const;
const text = createTextField({ personal: false, reason: "is_business_data" });

// What the deliberately built features below share: a title key, one detail query
// and, where the screen submits something, one write handler.
function deskFeature<const TName extends string>(
  name: TName,
  desk: {
    readonly query: string;
    readonly write?: string;
    readonly keys?: Record<string, { en: string }>;
  },
  register: (r: FeatureRegistrar<TName>) => void,
) {
  return defineFeature(name, (r) => {
    r.translations({ keys: { "screen:x.title": { en: "X" }, ...desk.keys } });
    r.queryHandler({
      name: desk.query,
      schema: z.object({ id: z.string() }),
      handler: async () => ({}),
      access,
    });
    if (desk.write !== undefined) {
      r.writeHandler({
        name: desk.write,
        schema: z.object({}).passthrough(),
        handler: async () => ({ isSuccess: true as const, data: null }),
        access,
      });
    }
    register(r);
  });
}

describe("writeform-section sample — registration", () => {
  test("validateBoot accepts the full registered app", () => {
    expect(() => validateBoot([noteDeskFeature, noteShareFeature])).not.toThrow();
  });

  test("note-edit registers as entityEdit with one fields section", () => {
    const screen = editScreen();
    expect(screen.layout.sections).toHaveLength(1);
    expect(screen.layout.sections[0]?.kind).toBeUndefined();
  });

  test("note-detail registers as projectionDetail with one writeForm section", () => {
    const screen = detailScreen("note-detail");
    expect(screen.layout.sections).toHaveLength(1);
    expect(screen.layout.sections[0]?.kind).toBe("writeForm");
  });

  test("the writeForm section and the entityEdit section render the same field list", () => {
    const editSection = editScreen().layout.sections[0];
    const detailSection = writeFormOf("note-detail");
    if (
      editSection === undefined ||
      editSection.kind === "extension" ||
      editSection.kind === "relatedList" ||
      editSection.kind === "stepList" ||
      editSection.kind === "chart"
    ) {
      throw new Error("expected an entityEdit fields section");
    }

    const editFields = sectionFieldSpecs(editSection).map(fieldName);
    const writeFormFields = detailSection.fields.map(fieldName);
    expect(writeFormFields).toEqual(editFields);
  });

  test("the writeForm section's fieldDefs cover every field it renders", () => {
    const section = writeFormOf("note-detail");
    for (const spec of section.fields) {
      expect(Object.keys(section.fieldDefs)).toContain(fieldName(spec));
    }
  });
});

describe("writeform-section sample — optionsQuery plan field", () => {
  test("the triage form reads its plan choices from a registered query as a radio group", () => {
    const screen = registry.getScreen("note-desk:screen:note-triage");
    if (screen?.type !== "actionForm") throw new Error("expected actionForm");
    expect(screen.fields["plan"]).toMatchObject({
      type: "select",
      optionsQuery: "note-desk:query:note:plan-options",
      display: "radio",
    });
  });
});

describe("writeform-section sample — form and header shortcuts", () => {
  test("the triage form declares date quick choices and a text chip", () => {
    const screen = registry.getScreen("note-desk:screen:note-triage");
    if (screen?.type !== "actionForm") throw new Error("expected actionForm");
    const [section] = screen.layout.sections;
    if (section === undefined || !("fields" in section))
      throw new Error("expected a fields section");
    expect(section.fields).toContainEqual(
      expect.objectContaining({ field: "followUpOn", prefill: { kind: "today", addDays: 7 } }),
    );
    expect(section.fields).toContainEqual(
      expect.objectContaining({ field: "remark", textChips: [expect.anything()] }),
    );
  });

  test("the note board changes the category at its header badge", () => {
    expect(detailScreen("note-board").header?.statusEdit).toEqual({
      entity: "note",
      handler: "note-desk:write:note:set-category",
    });
  });
});

describe("writeform-section sample — boot-validator catches author mistakes", () => {
  test("a writeForm field without its pseudo-entity translation key fails boot", () => {
    const broken = deskFeature("broken-note-desk", { query: "foo:detail", write: "save" }, (r) => {
      r.screen({
        id: "x",
        type: "projectionDetail",
        query: "broken-note-desk:query:foo:detail",
        layout: {
          sections: [
            {
              kind: "writeForm",
              title: "s",
              fieldDefs: { name: text },
              fields: ["name"],
              handler: "broken-note-desk:write:save",
            },
          ],
        },
      });
    });

    expect(() => validateBootRaw([broken])).toThrow(
      '[i18n] Feature "broken-note-desk": required translation key missing: "broken-note-desk:entity:__write-form-section__:field:name"',
    );
  });
});

describe("writeform-section sample — submitWith and narrow options", () => {
  test("note-approval registers the form with submitWith and tab labels", () => {
    expect(() => validateBoot([noteDeskFeature, noteShareFeature])).not.toThrow();
    const screen = detailScreen("note-approval");
    expect(writeFormOf("note-approval").submitWith).toBe("approve");
    expect(screen.layout.sections.map((s) => s.tabLabel)).toStrictEqual(["Review", "History"]);
    expect(screen.layout.narrowTabs).toBe(false);
  });

  function approvalFeature(options: {
    readonly submitWith: string;
    readonly payload?: { readonly map: Record<string, string> };
    readonly fields?: readonly string[];
  }) {
    const desk = {
      query: "foo:detail",
      write: "approve",
      keys: {
        "approval-desk:entity:__write-form-section__:field:name": { en: "Name" },
        "approval-desk:entity:__write-form-section__:field:noteId": { en: "Note" },
      },
    };
    return deskFeature("approval-desk", desk, (r) => {
      r.screen({
        id: "x",
        type: "projectionDetail",
        query: "approval-desk:query:foo:detail",
        layout: {
          sections: [
            {
              kind: "writeForm",
              title: "s",
              fieldDefs: { name: text, noteId: text },
              fields: options.fields ?? ["name"],
              handler: "approval-desk:write:approve",
              submitWith: options.submitWith,
            },
          ],
        },
        actions: [
          {
            id: "approve",
            label: "Approve",
            handler: "approval-desk:write:approve",
            ...(options.payload !== undefined && { payload: options.payload }),
          },
        ],
      });
    });
  }

  test("in a tabs layout the submitWith action must be limited to the form's tab", () => {
    const desk = {
      query: "foo:detail",
      write: "approve",
      keys: { "tabs-desk:entity:__write-form-section__:field:name": { en: "Name" } },
    };
    const tabsFeature = (showOnTabs: readonly string[] | undefined) =>
      deskFeature("tabs-desk", desk, (r) => {
        r.screen({
          id: "x",
          type: "projectionDetail",
          query: "tabs-desk:query:foo:detail",
          layout: {
            mode: "tabs",
            sections: [
              {
                id: "review",
                kind: "writeForm",
                title: "s",
                fieldDefs: { name: text },
                fields: ["name"],
                handler: "tabs-desk:write:approve",
                submitWith: "approve",
              },
              { id: "log", title: "Log", fields: ["name"] },
            ],
          },
          actions: [
            {
              id: "approve",
              label: "Approve",
              handler: "tabs-desk:write:approve",
              ...(showOnTabs !== undefined && { showOnTabs }),
            },
          ],
        });
      });
    expect(() => validateBoot([tabsFeature(undefined)])).toThrow('showOnTabs: ["<that id>"]');
    expect(() => validateBoot([tabsFeature(["review", "log"])])).toThrow("showOnTabs");
    expect(() => validateBoot([tabsFeature(["review"])])).not.toThrow();
  });

  test("submitWith that names no action of the screen fails boot", () => {
    expect(() => validateBoot([approvalFeature({ submitWith: "missing" })])).toThrow(
      'sets submitWith "missing"',
    );
  });

  test("a form field that the action also sends in its payload fails boot", () => {
    expect(() =>
      validateBoot([
        approvalFeature({
          submitWith: "approve",
          payload: { map: { noteId: "id" } },
          fields: ["name", "noteId"],
        }),
      ]),
    ).toThrow('has the field "noteId"');
  });

  test("a valid submitWith boots", () => {
    expect(() =>
      validateBoot([
        approvalFeature({ submitWith: "approve", payload: { map: { noteId: "id" } } }),
      ]),
    ).not.toThrow();
  });
});

describe("writeform-section sample — presentation options are checked at boot", () => {
  function bootDetail(
    layout: ProjectionDetailScreenDefinition["layout"],
    actions?: ProjectionDetailScreenDefinition["actions"],
  ) {
    const build = () =>
      deskFeature("layout-desk", { query: "foo:detail" }, (r) => {
        r.screen({
          id: "x",
          type: "projectionDetail",
          query: "layout-desk:query:foo:detail",
          layout,
          ...(actions !== undefined && { actions }),
        });
      });
    return () => validateBoot([build()]);
  }
  const fields = ["name"];

  test("hideOnNarrow together with showOnNarrowOnly fails", () => {
    expect(
      bootDetail({ sections: [{ fields, hideOnNarrow: true, showOnNarrowOnly: true }] }),
    ).toThrow("hideOnNarrow and showOnNarrowOnly");
  });

  test("tabLabel and narrowTabs without tabs mode fail", () => {
    expect(bootDetail({ sections: [{ fields, tabLabel: "Tab" }] })).toThrow(
      "tabLabel without layout.mode",
    );
    expect(bootDetail({ narrowTabs: false, sections: [{ fields }] })).toThrow(
      "narrowTabs without layout.mode",
    );
  });

  test("photoGrid.badgeFirst without badgeField fails", () => {
    const boot = bootDetail({
      sections: [
        {
          kind: "relatedList",
          title: "Photos",
          query: "layout-desk:query:foo:detail",
          parentParam: "id",
          columns: [{ field: "name", label: "Name" }],
          photoGrid: { imageField: "name", badgeFirst: true },
        },
      ],
    });
    expect(boot).toThrow("badgeFirst without badgeField");
  });

  test("a navigate action with icon: false needs no icon", () => {
    const action = {
      kind: "navigate" as const,
      id: "open-board",
      label: "Board",
      screen: "x",
      icon: false as const,
    };
    expect(bootDetail({ sections: [{ fields }] }, [action])).not.toThrow();
  });
});

describe("writeform-section sample — footer writeForm and editable select cell", () => {
  const itemEntity = createEntity({
    name: "item",
    table: "read_sample_footer_items",
    fields: {
      name: text,
      status: createSelectField({ options: ["open", "done"] as const }),
    },
  });
  const footerForm = {
    kind: "writeForm" as const,
    placement: "footer" as const,
    fieldDefs: { name: text },
    fields: ["name"],
    actions: [
      {
        id: "save",
        label: "Save",
        handler: "footer-desk:write:save",
        payload: { map: { itemId: "id" } },
        icon: "save" as const,
      },
    ],
  };

  const save = { id: "save", label: "Save", handler: "footer-desk:write:save" };
  const fieldsSection = { fields: ["name"] };

  function bootFooter(
    sections: ProjectionDetailScreenDefinition["layout"]["sections"],
    mode?: "tabs",
    actions?: ProjectionDetailScreenDefinition["actions"],
  ) {
    const desk = {
      query: "item:detail",
      write: "save",
      keys: {
        "footer-desk:entity:__write-form-section__:field:name": { en: "Name" },
        "footer-desk:entity:item:field:name": { en: "Name" },
        "footer-desk:entity:item:field:status": { en: "Status" },
        "footer-desk:entity:item:field:status:option:open": { en: "Open" },
        "footer-desk:entity:item:field:status:option:done": { en: "Done" },
      },
    };
    const build = () =>
      deskFeature("footer-desk", desk, (r) => {
        r.entity(itemEntity);
        r.screen({
          id: "x",
          type: "projectionDetail",
          query: "footer-desk:query:item:detail",
          layout: { ...(mode !== undefined && { mode }), sections },
          ...(actions !== undefined && { actions }),
        });
      });
    return () => validateBoot([build()]);
  }

  const rows = (edit: { readonly handler: string }, entity: string | null = "item") =>
    ({
      kind: "relatedList" as const,
      title: "Items",
      query: "footer-desk:query:item:detail",
      ...(entity !== null && { entity }),
      columns: [{ field: "status", edit }],
    }) as const;

  test("a footer form beside a body section boots; tabs mode needs no id for it", () => {
    expect(bootFooter([fieldsSection, footerForm])).not.toThrow();
    const tabs = bootFooter(
      [
        { id: "a", title: "A", tabLabel: "A", fields: ["name"] },
        { id: "b", title: "B", tabLabel: "B", fields: ["name"] },
        footerForm,
      ],
      "tabs",
    );
    expect(tabs).not.toThrow();
  });

  test("two footer forms fail", () => {
    expect(bootFooter([fieldsSection, footerForm, footerForm])).toThrow("at most one footer form");
  });

  test("a footer form with handler or submitWith fails", () => {
    // Inline on purpose: beside a named section TypeScript widens the list and accepts the handler.
    const boot = bootFooter([
      { fields: ["name"] },
      // @ts-expect-error the type forbids a footer handler; boot must still reject it from untyped specs
      Object.assign({}, footerForm, { handler: "footer-desk:write:save" }),
    ]);
    expect(boot).toThrow("sets handler, submitLabel or submitWith");
  });

  test("a footer form without a writeHandler action fails", () => {
    expect(bootFooter([fieldsSection, { ...footerForm, actions: [] }])).toThrow(
      "no writeHandler action",
    );
  });

  test("a footer action whose handler is not registered fails", () => {
    const actions = [{ ...save, handler: "footer-desk:write:missing", icon: "save" as const }];
    expect(bootFooter([fieldsSection, { ...footerForm, actions }])).toThrow(
      "footer-desk:write:missing",
    );
  });

  test("a footer field that an action also sends in its payload fails", () => {
    const actions = [{ ...save, payload: { map: { name: "id" } }, icon: "save" as const }];
    expect(bootFooter([fieldsSection, { ...footerForm, actions }])).toThrow('has the field "name"');
  });

  test("an edit column on a select field of the section's entity boots", () => {
    const list = rows({ handler: "footer-desk:write:save" });
    expect(bootFooter([fieldsSection, list])).not.toThrow();
  });

  test("an edit column needs an entity", () => {
    const list = rows({ handler: "footer-desk:write:save" }, null);
    expect(bootFooter([fieldsSection, list])).toThrow("needs the section to set entity");
  });

  test("an edit column on a non-select field fails", () => {
    const section = {
      ...rows({ handler: "footer-desk:write:save" }),
      columns: [{ field: "name", edit: { handler: "footer-desk:write:save" } }],
    };
    expect(bootFooter([fieldsSection, section])).toThrow("is not one");
  });

  test("neither a column nor the header badge may edit through a CRUD update", () => {
    const boot = (header: boolean) =>
      validateBoot([
        defineFeature("crud-desk", (r) => {
          const openWrite = { access };
          r.crud(itemEntity, { write: openWrite, read: openWrite });
          r.translations({ keys: { "screen:x.title": { en: "X" } } });
          r.queryHandler({
            name: "desk:detail",
            schema: z.object({ id: z.string() }),
            handler: async () => ({}),
            access,
          });
          const edit = { handler: "crud-desk:write:item:update" };
          r.screen({
            id: "x",
            type: "projectionDetail",
            query: "crud-desk:query:desk:detail",
            ...(header && {
              header: { title: "name", status: "status", statusEdit: { entity: "item", ...edit } },
            }),
            layout: {
              sections: [
                header
                  ? { fields: ["name"] }
                  : {
                      kind: "relatedList",
                      title: "Items",
                      query: "crud-desk:query:desk:detail",
                      entity: "item",
                      columns: [{ field: "status", edit }],
                    },
              ],
            },
          });
        }),
      ]);
    expect(() => boot(false)).toThrow(
      'column "status" edit handler "crud-desk:write:item:update" expects { id, version, changes }',
    );
    expect(() => boot(true)).toThrow("expects { id, version, changes }");
  });

  test("edit.field must name a select field of the entity", () => {
    const section = (field: string) => ({
      ...rows({ handler: "footer-desk:write:save" }),
      columns: [{ field: "name", edit: { field, handler: "footer-desk:write:save" } }],
    });
    expect(bootFooter([fieldsSection, section("status")])).not.toThrow();
    expect(bootFooter([fieldsSection, section("name")])).toThrow('"name" is not one');
  });

  test("edit.when must read fields of the entity and keep all at two or more entries", () => {
    const boot = (when: Exclude<FieldCondition, boolean>) =>
      bootFooter([
        fieldsSection,
        {
          ...rows({ handler: "footer-desk:write:save" }),
          columns: [{ field: "status", edit: { handler: "footer-desk:write:save", when } }],
        },
      ]);
    expect(boot({ field: "name", eq: "x" })).not.toThrow();
    expect(boot({ field: "nope", eq: "x" })).toThrow('reads "nope"');
    expect(boot({ all: [{ field: "name", eq: "x" }] })).toThrow('"all" condition with 1 entries');
  });

  test("a footer action id that an action of the screen also uses fails", () => {
    const screenAction = { ...save, icon: "save" as const };
    const boot = bootFooter([fieldsSection, footerForm], undefined, [screenAction]);
    expect(boot).toThrow("has the id of an action of the screen");
  });

  test("an edit column with an unregistered handler fails", () => {
    const list = rows({ handler: "footer-desk:write:missing" });
    expect(bootFooter([fieldsSection, list])).toThrow("footer-desk:write:missing");
  });

  test("phoneRow of the note list links to a screen of this app", () => {
    const [list] = detailScreen("note-board").layout.sections;
    if (list?.kind !== "relatedList") throw new Error("expected the note list first");
    expect(list.phoneRow?.summaryField).toBe("category");
    expect(detailScreen(list.phoneRow?.link?.screen ?? "").id).toEndWith("note-detail");
  });

  test("note-board registers one footer form and an edit column", () => {
    const screen = detailScreen("note-board");
    const footers = screen.layout.sections.filter(
      (section) => section.kind === "writeForm" && section.placement === "footer",
    );
    expect(footers).toHaveLength(1);
    expect(footers[0]).toMatchObject({
      title: "Reply",
      fields: ["body"],
      actions: [{ id: "send", handler: "note-desk:write:note:approve" }],
    });
    const list = screen.layout.sections.find((section) => section.kind === "relatedList");
    expect(list).toMatchObject({
      columns: [
        "title",
        {
          field: "priority",
          edit: {
            field: "category",
            handler: "note-desk:write:note:set-category",
            when: { field: "priority", ne: 0 },
            required: true,
          },
        },
      ],
    });
  });
});
