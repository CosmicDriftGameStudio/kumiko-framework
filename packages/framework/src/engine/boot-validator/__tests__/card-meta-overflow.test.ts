import { describe, expect, test } from "bun:test";
import type { ListColumnSpec } from "@cosmicdrift/kumiko-types/screen";
import { defineFeature } from "../../define-feature.ts";
import {
  createEntity,
  createImageField,
  createSelectField,
  createTextField,
} from "../../factories.ts";
import { collectCardMetaOverflow, validateCardMetaOverflow } from "../card-meta-overflow.ts";
import { type Loose, screenFrom } from "./_screen-fixtures.ts";

const text = createTextField({ personal: false, reason: "test_fixture" });
const photo = createImageField();
const state = createSelectField({ options: ["open", "done"], required: true });
const entity = createEntity({
  name: "item",
  fields: { name: text, a: text, b: text, c: text, d: text, photo, state },
});
const shop = (name: string, screen: Loose) =>
  defineFeature(name, (r) => {
    r.entity(entity);
    r.screen(screenFrom(screen));
  });
const list = (...columns: ListColumnSpec[]) =>
  shop("cards", { id: "item-list", type: "entityList", entity: "item", columns });

const FIVE = ["t", "a", "b", "c", "d"];
const rows = { id: "rows", type: "projectionList", query: "other:query:rows:list", columns: FIVE };
const children = {
  id: "children",
  kind: "relatedList",
  title: "Children",
  query: "cards:query:child:list",
  columns: FIVE,
};
const detail = (layout: Loose) =>
  shop("cards", { id: "item-detail", type: "projectionDetail", query: "cards:query:item", layout });

const inline = (field: string) => ({ field, narrowInline: true }) as const;
const overflow = { feature: "cards", screen: "item-list", count: 4, fields: ["a", "b", "c", "d"] };

describe("meta lines of a phone card", () => {
  test.each<[string, ReturnType<typeof shop>]>([
    ["3 meta columns", list("name", "a", "b", "c")],
    ["an image column, it is the card preview", list("photo", "name", "a", "b", "c")],
    [
      "consecutive narrowInline columns, the card draws them as one line",
      list("name", "a", inline("b"), inline("c"), "d"),
    ],
    [
      "a cardAbove column, it stands above the title",
      list("name", "a", "b", "c", { field: "d", cardAbove: true }),
    ],
    [
      "the status select and a hideOnNarrow column",
      list("name", "state", "a", "b", "c", { field: "d", hideOnNarrow: true }),
    ],
    [
      "a hidden column, it starts out of the card",
      list("name", "a", "b", "c", { field: "d", hidden: true }),
    ],
    [
      "the status select of the entity that a relatedList names",
      detail({
        sections: [{ ...children, entity: "item", columns: ["name", "state", "a", "b", "c"] }],
      }),
    ],
  ])("3 lines are fine: %s", (_name, feature) => {
    expect(collectCardMetaOverflow([feature])).toEqual([]);
  });

  test.each<[string, ReturnType<typeof shop>, Loose]>([
    ["title and 4 meta columns", list("name", "a", "b", "c", "d"), {}],
    ["an image column does not count", list("name", "photo", "a", "b", "c", "d"), {}],
    [
      "narrowInline columns split by another column",
      list("name", inline("a"), "b", inline("c"), "d"),
      {},
    ],
    [
      "a select column that is the title is no status",
      list("state", "name", "a", "b", "c"),
      { fields: ["name", "a", "b", "c"] },
    ],
    ["a projectionList, every column is text", shop("cards", rows), { screen: "rows" }],
    [
      "an expandableRow, with its title",
      shop("cards", {
        id: "item-list",
        type: "entityList",
        entity: "item",
        columns: ["name"],
        expandableRow: { ...children, title: "Posts" },
      }),
      { location: 'expandableRow "Posts"' },
    ],
    [
      "a relatedList in a tab, with the tab",
      detail({ mode: "tabs", sections: [{ id: "main", title: "Main", fields: ["x"] }, children] }),
      { screen: "item-detail", location: 'tab "children" section "Children"' },
    ],
  ])("4 lines are reported: %s", (_name, feature, difference) => {
    expect(collectCardMetaOverflow([feature])).toEqual([{ ...overflow, ...difference }]);
  });

  test("validateCardMetaOverflow throws one error with every violation", () => {
    const features = [list("name", "a", "b", "c", "d"), shop("other", rows)];
    expect(() => validateCardMetaOverflow(features)).toThrow(
      /Feature "cards" screen "item-list": 4 meta lines from the columns a, b, c, d[\s\S]*Feature "other" screen "rows": 4 meta lines[\s\S]*hideOnNarrow/,
    );
    expect(() => validateCardMetaOverflow([list("name", "a", "b", "c")])).not.toThrow();
  });
});
