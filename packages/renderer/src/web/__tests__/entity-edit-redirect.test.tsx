// entityEdit had no post-save redirect (only actionForm did) — RenderEdit only exposed
// onSubmit/onCancel, unreachable from a declarative screen. This exercises the real
// create/update submit path through KumikoScreen → EntityEditCreateBody/UpdateForm, not
// just the type/boot-validator layer: a successful save calls nav.navigate(redirect)
// instead of the default "back to list", and without redirect the list navigation stays.
import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { NavTarget } from "../../index.ts";
import { fireEvent, mountScreen, screen, waitFor } from "./test-utils.tsx";

const textField = {
  type: "text" as const,
  allowPlaintext: "test fixture value, not personal data",
  required: false,
  searchable: false,
  sortable: false,
};

const listScreen: ScreenDefinition = {
  id: "product-list",
  type: "entityList",
  entity: "product",
  columns: ["name"],
};

type Shop = {
  definition: EntityEditScreenDefinition;
  entity: EntityDefinition;
  others: ScreenDefinition[];
};

function productShop(redirect?: string): Shop {
  return {
    definition: {
      id: "product-edit",
      type: "entityEdit",
      entity: "product",
      layout: { sections: [{ fields: ["name"] }] },
      ...(redirect !== undefined && { redirect }),
    },
    entity: { name: "product", fields: { name: textField } },
    others: [listScreen],
  };
}

// "product" stands in for a child record (a deposit movement's deposit, a protocol
// section's protocol): "parent-detail" is the redirect target and the child's own
// parentId field carries the parent id.
const parentRedirect: Shop = {
  definition: {
    id: "product-edit",
    type: "entityEdit",
    entity: "product",
    layout: { sections: [{ fields: ["name", "parentId"] }] },
    redirect: { screen: "parent-detail", idFrom: "parentId" },
    // Hand-built schema; production derives urlPrefillFields from declared navigate params.
    urlPrefillFields: ["parentId"],
  },
  entity: { name: "parent", fields: { name: textField, parentId: textField } },
  others: [
    {
      id: "parent-detail",
      type: "entityEdit",
      entity: "product",
      layout: { sections: [{ fields: ["name"] }] },
    },
    listScreen,
  ],
};

type Mount = {
  shop: Shop;
  // A record makes it an update of entity 42, otherwise the screen creates.
  record?: Record<string, unknown>;
  written?: Record<string, unknown>;
  searchParams?: Record<string, string>;
};

const existing = { id: "42", version: 1, name: "Existing" };

async function mountEdit({ shop, record, written, searchParams }: Mount): Promise<NavTarget[]> {
  const navigated: NavTarget[] = [];
  const entityId = record === undefined ? undefined : "42";
  mountScreen(shop.definition, {
    feature: { featureName: "shop", entities: { product: shop.entity }, screens: shop.others },
    appFeatures: [],
    ...(entityId !== undefined && { entityId }),
    nav: {
      route: { screenId: "shop:screen:product-edit", ...(entityId !== undefined && { entityId }) },
      navigate: (target) => navigated.push(target),
      ...(searchParams !== undefined && { searchParams }),
    },
    server: {
      ...(record !== undefined && { query: async () => ({ isSuccess: true, data: record }) }),
      ...(written !== undefined && { write: async () => ({ isSuccess: true, data: written }) }),
    },
  });
  await screen.findByTestId("field-name");
  return navigated;
}

function fillNameAndSubmit(): void {
  const nameInput = screen.getByTestId("field-name").querySelector("input") as HTMLInputElement;
  fireEvent.change(nameInput, { target: { value: "Widget" } });
  fireEvent.submit(screen.getByTestId("render-edit-form"));
}

// redirect may name a screen in ANOTHER feature via `<feature>:screen:<id>`; the renderer
// strips it to the short id because the router resolves bare short ids app-wide (nav.tsx).
const crossFeature = "statements:screen:statement-upload-list";
const toUploadList = { screenId: "statement-upload-list" };
const toParent = (entityId: string) => ({ screenId: "parent-detail", entityId });

describe("entityEdit redirect", () => {
  test.each<Mount & { name: string; expected: NavTarget }>([
    {
      name: "create: successful save with redirect set navigates there, not to the list",
      shop: productShop("product-detail"),
      expected: { screenId: "product-detail" },
    },
    {
      name: "create: successful save with redirect set carries the newly created entityId along",
      shop: productShop("product-detail"),
      written: { id: "new-99" },
      expected: { screenId: "product-detail", entityId: "new-99" },
    },
    {
      name: "create: no redirect set falls back to the entity's list screen",
      shop: productShop(),
      expected: { screenId: "product-list" },
    },
    {
      name: "create: redirect as fully-qualified cross-feature QN navigates via its short id",
      shop: productShop(crossFeature),
      expected: toUploadList,
    },
    {
      name: "update: successful save with redirect set navigates there, not to the list",
      shop: productShop("product-detail"),
      record: existing,
      expected: { screenId: "product-detail" },
    },
    // EntityEditUpdateForm has its own lastSegment(screen.redirect) call, separate from create.
    {
      name: "update: redirect as fully-qualified cross-feature QN navigates via its short id",
      shop: productShop(crossFeature),
      record: existing,
      expected: toUploadList,
    },
    {
      name: "update: no redirect set falls back to the entity's list screen",
      shop: productShop(),
      record: existing,
      expected: { screenId: "product-list" },
    },
    // The update handler reports only its own id (event-store-executor-write.ts).
    {
      name: "update: redirect object form with idFrom falls back to the loaded record when the payload lacks the field",
      shop: parentRedirect,
      record: { ...existing, parentId: "parent-1" },
      written: { id: "42" },
      expected: toParent("parent-1"),
    },
    {
      name: "update: redirect object form with idFrom prefers the payload value over the loaded record",
      shop: parentRedirect,
      record: { ...existing, parentId: "record-parent" },
      written: { id: "42", parentId: "payload-parent" },
      expected: toParent("payload-parent"),
    },
    {
      name: "update: redirect object form with idFrom prefers the saved projection over the pre-edit record",
      shop: parentRedirect,
      record: { ...existing, parentId: "old-parent" },
      written: { kind: "save", id: "42", data: { id: "42", parentId: "new-parent" } },
      expected: toParent("new-parent"),
    },
    {
      name: "create: redirect object form with idFrom reads the id from the write handler's payload",
      shop: parentRedirect,
      written: { id: "new-1", parentId: "parent-1" },
      expected: toParent("parent-1"),
    },
    // Create's payload nests the new record under `data` instead of exposing the parent FK
    // flatly, so the redirect falls back to the submitted values, like the update path.
    {
      name: "create: redirect object form with idFrom falls back to the submitted form values when the write payload lacks the field",
      shop: parentRedirect,
      written: { kind: "created", id: "new-1", data: { id: "new-1", parentId: "parent-1" } },
      searchParams: { parentId: "parent-1" },
      expected: toParent("parent-1"),
    },
    {
      name: "create: redirect object form with idFrom prefers the write handler's payload over the submitted form values",
      shop: parentRedirect,
      written: { id: "new-1", parentId: "payload-parent" },
      searchParams: { parentId: "form-parent" },
      expected: toParent("payload-parent"),
    },
  ])("$name", async ({ expected, ...options }) => {
    const navigated = await mountEdit(options);
    fillNameAndSubmit();
    await waitFor(() => expect(navigated).toEqual([expected]));
  });

  test("update: delete navigates to the list even with redirect set", async () => {
    const user = userEvent.setup();
    const navigated = await mountEdit({ shop: productShop("product-detail"), record: existing });

    // userEvent instead of fireEvent: the Radix dialog fires async state updates.
    await user.click(screen.getByTestId("render-edit-delete"));
    await user.click(screen.getByTestId("render-edit-delete-dialog-confirm"));

    await waitFor(() => expect(navigated).toEqual([{ screenId: "product-list" }]));
  });
});
