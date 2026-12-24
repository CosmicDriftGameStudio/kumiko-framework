// A navigate action fills in the current record's id only when the target is an entityEdit of the
// SAME entity: that opens it for update, which is what the boot validator assumes when it exempts
// params from URL prefill. The target may live in another feature; other entities open a create
// form.

import { describe, expect, test } from "bun:test";
import type { RowActionNavigate } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  browser,
  editScreen,
  listScreen,
  press,
  pressAction,
  showScreen,
} from "./_screen-stage.tsx";

const rent = { id: "rent-1", version: 1, name: "April" };
const billing = {
  featureName: "billing",
  entities: {},
  screens: [
    editScreen({ id: "rent-billing-edit", fields: ["name"] }),
    editScreen({ id: "unit-create", entity: "unit", fields: ["name"] }),
  ],
};
const toSameEntity: RowActionNavigate = {
  kind: "navigate",
  id: "to-same",
  label: "same",
  screen: "rent-billing-edit",
};
const toOtherEntity = { ...toSameEntity, id: "to-other", screen: "unit-create" };

async function fromListRow(action: RowActionNavigate) {
  const data = { rows: [rent], nextCursor: null };
  showScreen(listScreen({ rowActions: [action] }), { data, appFeatures: [billing] });
  await press(`action-${rent.id}-${action.id}`);
}
async function fromEditForm(action: RowActionNavigate) {
  showScreen(editScreen({ fields: ["name"], actions: [action] }), {
    data: rent,
    entityId: rent.id,
    appFeatures: [billing],
  });
  await pressAction(action.id);
}

describe.each([
  ["a list row", fromListRow],
  ["an edit form", fromEditForm],
])("navigate action of %s", (_from, trigger) => {
  test("an edit screen of the same entity in another feature opens this record", async () => {
    await trigger(toSameEntity);
    expect(browser.navigations.map(({ target }) => target)).toEqual([
      { screenId: "rent-billing-edit", entityId: rent.id },
    ]);
  });

  test("an edit screen of another entity gets no id", async () => {
    await trigger(toOtherEntity);
    expect(browser.navigations.map(({ target }) => target)).toEqual([{ screenId: "unit-create" }]);
  });
});
