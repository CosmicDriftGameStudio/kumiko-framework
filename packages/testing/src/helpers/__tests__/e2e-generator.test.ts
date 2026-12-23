import { describe, expect, test } from "bun:test";
import {
  createBooleanField,
  createDateField,
  createEntity,
  createRegistry,
  createSelectField,
  createTextField,
  createTimestampField,
  defineEntityCreateHandler,
  defineFeature,
  type EntityDefinition,
  type ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import {
  type E2ETestSpec,
  type EditFillOp,
  generateE2ESpec,
  generateZodFixture,
} from "../e2e-generator.ts";

const taskEntity = createEntity({
  name: "task",
  table: "tasks",
  fields: {
    title: createTextField({
      personal: false,
      reason: "test_fixture",
      required: true,
      maxLength: 200,
    }),
    done: createBooleanField({ default: false }),
    status: createSelectField({ options: ["todo", "doing", "done"] as const }),
  },
});

const openToAll = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const customScreen: ScreenDefinition = {
  id: "log",
  type: "custom",
  renderer: { react: { __component: "X" } },
};

function listScreen(id: string, columns: string[], entity = "task"): ScreenDefinition {
  return { id, type: "entityList", entity, columns };
}

function editScreen(
  id: string,
  title: string,
  fields: string[],
  entity = "task",
): ScreenDefinition {
  return { id, type: "entityEdit", entity, layout: { sections: [{ title, fields }] } };
}

function registryWith(
  featureName: string,
  entity: EntityDefinition,
  screens: ScreenDefinition[],
  createFor = "task",
) {
  const feature = defineFeature(featureName, (r) => {
    r.systemScope();
    r.entity(entity);
    r.writeHandler(defineEntityCreateHandler(createFor, entity, { access: openToAll }));
    for (const screen of screens) r.screen(screen);
  });
  return createRegistry([feature]);
}

// Minimal feature with both screen types AND a create handler: the generator emits
// different kinds depending on the screen content (buildListSpecs/buildEditSpecs).
function tasksRegistry() {
  return registryWith("tasks", taskEntity, [
    listScreen("task-list", ["title", "status", "done"]),
    editScreen("task-edit", "tasks:section.basics", ["title", "status", "done"]),
  ]);
}

function specOfKind<K extends E2ETestSpec["kind"]>(specs: readonly E2ETestSpec[], kind: K) {
  const found = specs.find((spec): spec is Extract<E2ETestSpec, { kind: K }> => spec.kind === kind);
  if (!found) throw new Error(`no ${kind} spec`);
  return found;
}

// A select field needs "select", boolean "check", text "fill", else Playwright
// calls .fill() on a dropdown and fails.
const taskFills: EditFillOp[] = [
  { kind: "fill", field: "title", value: "e2e title" },
  { kind: "select", field: "status", value: "todo" },
  { kind: "check", field: "done", value: true },
];

describe("generateE2ESpec", () => {
  test("emits list-renders + list-has-fixture-row for entityList screens", () => {
    const specs = generateE2ESpec(tasksRegistry());

    const listSpecs = specs.filter((s) => s.screenQn === "tasks:screen:task-list");
    expect(listSpecs.map((s) => s.kind)).toEqual(["list-renders", "list-has-fixture-row"]);

    const fixtureSpec = specOfKind(listSpecs, "list-has-fixture-row");
    expect(fixtureSpec.writeHandlerQn).toBe("tasks:write:task:create");
    expect(fixtureSpec.urlPath).toBe("/t/{tenant}/tasks/task-list");
    expect(fixtureSpec.fixture["title"]).toBe("e2e title");
    expect(fixtureSpec.identifyingValue).toBe("e2e title");
  });

  test("emits edit-validates-required + edit-save-persists for entityEdit screens", () => {
    const specs = generateE2ESpec(tasksRegistry());

    const editSpecs = specs.filter((s) => s.screenQn === "tasks:screen:task-edit");
    expect(editSpecs.map((s) => s.kind)).toEqual(["edit-validates-required", "edit-save-persists"]);

    expect(specOfKind(editSpecs, "edit-validates-required").requiredFields).toEqual(["title"]);

    const persists = specOfKind(editSpecs, "edit-save-persists");
    expect(persists.listUrlPath).toBe("/t/{tenant}/tasks/task-list");
    expect(persists.identifyingField).toBe("title");
    expect(persists.fills).toEqual(taskFills);
  });

  test("groups-only sections provide required fields, fill ops, and text assertion", () => {
    const registry = registryWith("tasks", taskEntity, [
      listScreen("task-list", ["title", "status", "done"]),
      {
        id: "task-edit",
        type: "entityEdit",
        entity: "task",
        layout: {
          sections: [
            {
              title: "tasks:section.basics",
              groups: [
                { title: "tasks:group.core", fields: ["title", "status"] },
                { title: "tasks:group.state", fields: ["done"] },
              ],
            },
          ],
        },
      },
    ]);
    const specs = generateE2ESpec(registry);
    const editSpecs = specs.filter((s) => s.screenQn === "tasks:screen:task-edit");

    expect(specOfKind(editSpecs, "edit-validates-required").requiredFields).toEqual(["title"]);

    const persists = specOfKind(editSpecs, "edit-save-persists");
    expect(persists.fills).toEqual(taskFills);
    expect(persists.identifyingField).toBe("title");
  });

  test("date emits fill, timestamp is skipped (two inputs)", () => {
    const entity = createEntity({
      name: "event",
      table: "events",
      fields: {
        title: createTextField({ personal: false, reason: "test_fixture", required: true }),
        day: createDateField(),
        at: createTimestampField(),
      },
    });
    const edit = editScreen("event-edit", "events:section", ["title", "day", "at"], "event");
    const specs = generateE2ESpec(registryWith("events", entity, [edit], "event"));
    const persists = specOfKind(specs, "edit-save-persists");
    const filledFields = persists.fills.map((f) => f.field);
    // timestamp = date + time inputs, which break a single .fill() in Playwright strict mode.
    expect(filledFields).toContain("day");
    expect(filledFields).not.toContain("at");
  });

  test("accepts tenant-slug override", () => {
    const specs = generateE2ESpec(tasksRegistry(), { tenantPlaceholder: "acme" });
    expect(specs[0]?.urlPath).toMatch(/^\/t\/acme\//);
  });

  test("skips custom screens", () => {
    const feature = defineFeature("audit", (r) => {
      r.systemScope();
      r.screen(customScreen);
    });
    const specs = generateE2ESpec(createRegistry([feature]));
    expect(specs).toEqual([]);
  });

  test("skips list-has-fixture-row when no create-handler is registered", () => {
    // Without a handler the generator cannot seed: the fixture test is dropped.
    const list = listScreen("list", ["title"]);
    const feature = defineFeature("read-only", (r) => {
      r.systemScope();
      r.entity(taskEntity);
      r.screen(list);
    });
    const specs = generateE2ESpec(createRegistry([feature]));
    expect(specs.map((s) => s.kind)).toEqual(["list-renders"]);
  });

  test("edit-save-persists has undefined listUrlPath when no matching list-screen exists", () => {
    // E.g. a detail page validated via SSE refresh: the renderer verifies in the edit view.
    const edit = editScreen("edit", "s", ["title"]);
    const specs = generateE2ESpec(registryWith("edit-only", taskEntity, [edit]));
    expect(specOfKind(specs, "edit-save-persists").listUrlPath).toBeUndefined();
  });

  test("text-field formats (email/url) produce format-specific fixtures", () => {
    // A non-mail value would fail server-side Zod validation against a real API.
    const contactEntity = createEntity({
      name: "contact",
      table: "contacts",
      fields: {
        name: createTextField({ personal: false, reason: "test_fixture", required: true }),
        email: createTextField({
          personal: false,
          reason: "test_fixture",
          required: true,
          format: "email",
        }),
        homepage: createTextField({ personal: false, reason: "test_fixture", format: "url" }),
      },
    });
    const list = listScreen("list", ["name", "email", "homepage"], "contact");
    const specs = generateE2ESpec(registryWith("contacts", contactEntity, [list], "contact"));
    const fixtureSpec = specOfKind(specs, "list-has-fixture-row");
    expect(fixtureSpec.fixture["email"]).toMatch(/^e2e-email@/);
    expect(fixtureSpec.fixture["homepage"]).toBe("https://example.com");
  });

  test("mixed feature (list + edit + custom) — generates for list/edit, skips custom", () => {
    const registry = registryWith("mixed", taskEntity, [
      listScreen("list", ["title"]),
      editScreen("edit", "mixed:s", ["title"]),
      { ...customScreen, id: "dashboard" },
    ]);
    const specs = generateE2ESpec(registry);
    const screens = new Set(specs.map((s) => s.screenQn));
    expect(screens).toEqual(new Set(["mixed:screen:list", "mixed:screen:edit"]));
    expect(specs.map((s) => s.kind).sort()).toEqual([
      "edit-save-persists",
      "edit-validates-required",
      "list-has-fixture-row",
      "list-renders",
    ]);
  });
});

describe("generateZodFixture", () => {
  test.each<[string, z.ZodType, unknown]>([
    ["string", z.string(), "e2e-fixture"],
    ["number", z.number(), 1],
    ["boolean", z.boolean(), true],
    ["enum", z.enum(["a", "b"]), "a"],
    ["email format", z.email(), "e2e@example.com"],
    ["url format", z.url(), "https://example.com"],
    ["uuid format", z.uuid(), "00000000-0000-4000-8000-000000000000"],
    ["optional unwraps", z.string().optional(), "e2e-fixture"],
    ["default unwraps", z.number().default(42), 1],
  ])("%s", (_name, schema, expected) => {
    expect(generateZodFixture(schema)).toBe(expected);
  });

  test("unsupported types throw", () => {
    expect(() => generateZodFixture(z.object({}))).toThrow(/not supported yet/);
    expect(() => generateZodFixture(z.array(z.string()))).toThrow(/not supported yet/);
  });

  test("pipe (select-with-default, same shape schema-builder's z.preprocess produces) unwraps to the underlying type's fixture", () => {
    const enumSchema = z.enum(["a", "b"]);
    const pipe = z.preprocess((value) => (value === "" ? "a" : value), enumSchema);
    expect(pipe._def.type).toBe("pipe");
    expect(generateZodFixture(pipe)).toBe("a");
  });
});
