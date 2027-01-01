// With a registry the projection follows write handlers and field access: no "New" the role would
// be refused, no form field it may not write.

import { describe, expect, test } from "bun:test";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField, from } from "../index.ts";
import { projectAppSchemaForRoles } from "../project-app-schema-for-roles.ts";
import { createRegistry } from "../registry.ts";
import { featureOf } from "./_schema-fixtures.ts";
import { editScreen, listScreen, screenOf, stubWrite, textEntity } from "./boot-fixtures.ts";

const text = { personal: false, reason: "test_fixture" } as const;
const BOTH = { access: { roles: ["Office", "Crew"] } };
const FIELDS = ["label", "owner", "rate", "note", "memo"];
const money = ["rate"];

const hours = defineFeature("hours", (r) => {
  const fields = {
    label: createTextField(text),
    owner: createTextField({ ...text, required: true, access: { write: ["Office"] } }),
    rate: createTextField({ ...text, access: { read: ["Office"], write: ["Office"] } }),
    note: createTextField({ ...text, access: { write: { Crew: "all", Office: "all" } } }),
    memo: createTextField({ ...text, access: { write: {} } }),
    own: createTextField({ ...text, access: { read: { Crew: from("user:id", "owner") } } }),
  };
  r.crud(createEntity({ name: "entry", table: "read_entries", fields }), {
    write: BOTH,
    read: BOTH,
  });
  r.entity(textEntity("rate", ["label"], "read_rates"));
  r.writeHandler(stubWrite("rate:create", { access: { roles: ["Office"] } }));
  r.screen(editScreen("entry-edit", "entry", FIELDS));
  const open = { kind: "navigate" as const, id: "open", label: "open", screen: "rates" };
  const sections = [
    { title: "main", fields: ["label"] },
    { title: "money", fields: money },
    { title: "grouped", groups: [{ title: "pay", fields: money }] },
    { title: "buttons", fields: money, actions: [open] },
  ];
  r.screen({ id: "entry-sections", type: "entityEdit", entity: "entry", layout: { sections } });
  r.screen(editScreen("rate-edit", "rate", ["label"]));
  r.screen(listScreen("rates", "rate", ["label"], { createScreen: "rate-edit" }));
  r.screen(listScreen("entries", "entry", ["label", { field: "rate" }, "own"]));
});

const registry = createRegistry([hours]);
const app = buildAppSchema(registry);
const screensFor = (role: string) =>
  featureOf(projectAppSchemaForRoles(app, [role], registry), "hours").screens;
const editFor = (role: string, id: string) => screenOf(screensFor(role), id, "entityEdit");

describe("projectAppSchemaForRoles with a registry", () => {
  const locked = { create: ["owner", "rate"], update: ["owner", "rate"] };
  test.each([
    ["Crew", ["label", "owner", "note", "memo"], locked],
    ["Office", FIELDS, undefined],
  ])("drops unreadable and locks read-only fields for %s", (role, visible, excluded) => {
    const screen = editFor(role, "entry-edit");
    expect(screen.layout.sections[0]).toMatchObject({ fields: visible });
    expect(screen.writeExcludedFields).toEqual(excluded);
  });

  test.each([
    ["Crew", ["main", "buttons"]],
    ["Office", ["main", "money", "grouped", "buttons"]],
  ])("removes sections emptied for %s unless they have buttons", (role, expected) => {
    const { sections } = editFor(role, "entry-sections").layout;
    expect(sections.map((s) => ("title" in s ? s.title : ""))).toEqual(expected);
  });

  // A row rule keeps the column: which rows show it is decided per row.
  test.each([
    ["Crew", ["label", "own"]],
    ["Office", ["label", { field: "rate" }]],
  ])("drops the list columns %s may read on no row", (role, columns) => {
    expect(screenOf(screensFor(role), "entries", "entityList").columns).toEqual(columns);
  });

  test.each([
    ["Crew", false, { createUnavailable: true }],
    ["Office", undefined, { createScreen: "rate-edit" }],
  ])("offers New only where the create handler accepts %s", (role, allowCreate, list) => {
    expect(editFor(role, "rate-edit").allowCreate).toBe(allowCreate);
    expect(editFor(role, "entry-edit").allowCreate).toBeUndefined();
    expect(screenOf(screensFor(role), "rates", "entityList")).toMatchObject(list);
  });
});
