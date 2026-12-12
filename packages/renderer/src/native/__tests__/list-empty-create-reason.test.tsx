import { afterEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { RenderList } from "../../index.ts";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");

afterEach(cleanup);

const entity = {
  fields: { name: { type: "text", sortable: true } },
} as unknown as EntityDefinition;
const listScreen: EntityListScreenDefinition = {
  id: "order-list",
  type: "entityList",
  entity: "order",
  columns: ["name"],
};

describe("native list empty state", () => {
  test("a blocked create prints its reason once", () => {
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        <RenderList
          screen={listScreen}
          entity={entity}
          rows={[]}
          featureName="shop"
          onCreate={() => {}}
          createDisabledReason="Limit reached"
        />
      </PrimitivesProvider>,
    );
    expect(screen.getAllByText("Limit reached")).toHaveLength(1);
  });
});
