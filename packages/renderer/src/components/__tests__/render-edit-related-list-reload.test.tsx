// A row action of a related list can change the host record, so RenderEdit reloads the host after
// the write unless the form holds unsaved input. Either way the list queries once per write.

import { expect, test } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { stubDispatcher } from "../../__tests__/stub-dispatcher.ts";
import { NavProvider } from "../../app/nav.tsx";
import type { CorePrimitives } from "../../primitives.tsx";
import { createStubNav } from "../../testing.ts";
import { RenderEdit, type RenderEditProps } from "../render-edit.tsx";
import {
  input,
  itemEntity,
  itemScreen,
  settle,
  showEdit,
  TestButton,
} from "./_render-edit-stage.tsx";

const UNDO = "items:write:undo";

const RowTable: CorePrimitives["DataTable"] = ({ rows, rowActions = [], rowStruck }) =>
  rows.map((row) => (
    <div key={row.id} data-testid={`row-${row.id}`} data-struck={rowStruck?.(row) === true}>
      {rowActions.map((action) => (
        <TestButton
          key={action.id}
          testId={`${action.id}-${row.id}`}
          onClick={() => void action.onTrigger(row)}
        >
          {action.label}
        </TestButton>
      ))}
    </div>
  ));

const screenWithPositions = itemScreen([
  { title: "Main", fields: ["name"] },
  {
    kind: "relatedList",
    title: "Positions",
    query: "items:query:positions:list",
    columns: [{ field: "name" }],
    struckWhen: { field: "name", eq: "Lost position" },
    rowActions: [{ id: "undo", label: "undo", handler: UNDO, payload: { pick: ["id"] } }],
  },
]);

/** Reloads like projectionDetail: a changed record bumps the refreshToken the lists watch. */
function Host({ onReload }: { readonly onReload: () => boolean }): ReactNode {
  const [refreshToken, setRefreshToken] = useState(0);
  const props: RenderEditProps<Record<string, unknown>> = {
    screen: screenWithPositions,
    entity: itemEntity,
    featureName: "items",
    entityId: "item-1",
    initial: { name: "" },
    refreshToken,
    onReload: () => {
      if (onReload()) setRefreshToken((token) => token + 1);
    },
  };
  return <RenderEdit {...props} />;
}

/** Mounts the host with two positions; `writeDone` holds every row write back. */
async function showHost(setup: { reloadChanges?: boolean; writeDone?: Promise<void> } = {}) {
  let listQueries = 0;
  let reloads = 0;
  const { dispatcher, writes } = stubDispatcher({
    write: async () => {
      await setup.writeDone;
      return { isSuccess: true, data: null };
    },
    query: () => {
      listQueries += 1;
      const rows = [
        { id: "r1", name: "Position" },
        { id: "r2", name: "Lost position" },
      ];
      return { isSuccess: true, data: { rows, nextCursor: null } };
    },
  });
  const onReload = () => {
    reloads += 1;
    return setup.reloadChanges ?? true;
  };
  showEdit({
    dispatcher,
    primitives: { DataTable: RowTable },
    frame: () => (
      <NavProvider value={createStubNav()}>
        <Host onReload={onReload} />
      </NavProvider>
    ),
  });
  await settle();
  expect(listQueries).toBe(1);
  return {
    undo: async () => {
      await settle(() => fireEvent.click(screen.getByTestId("undo-r1")));
      expect(writes.map((write) => write.type)).toEqual([UNDO]);
    },
    counts: () => ({ listQueries, reloads }),
  };
}

const typeName = (value: string) => fireEvent.change(input("name"), { target: { value } });

// A token that stays is a host whose reload failed or changed nothing.
test.each([
  ["reloads the host once", true],
  ["refetches the list even when the reload leaves the token", false],
])("a row write %s", async (_name, reloadChanges) => {
  const host = await showHost({ reloadChanges });
  await host.undo();
  expect(host.counts()).toEqual({ listQueries: 2, reloads: 1 });
});

test("unsaved input is kept: the host is not reloaded", async () => {
  const host = await showHost();
  typeName("draft");
  await host.undo();
  expect(host.counts()).toEqual({ listQueries: 2, reloads: 0 });
  expect(input("name").value).toBe("draft");
});

test("input typed while the row write runs is kept as well", async () => {
  let finishWrite = () => {};
  const writeDone = new Promise<void>((resolve) => {
    finishWrite = resolve;
  });
  const host = await showHost({ writeDone });
  await host.undo();
  typeName("typed");
  await settle(finishWrite);
  expect(host.counts()).toEqual({ listQueries: 2, reloads: 0 });
  expect(input("name").value).toBe("typed");
});

test("struckWhen strikes only the matching rows", async () => {
  await showHost();
  expect(screen.getByTestId("row-r2").dataset["struck"]).toBe("true");
  expect(screen.getByTestId("row-r1").dataset["struck"]).toBe("false");
});
