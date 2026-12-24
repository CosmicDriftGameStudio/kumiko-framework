import { expect, test } from "bun:test";
import { openTasks, press, taskList } from "./_kumiko-screen-helpers.tsx";
import { screen } from "./test-utils.tsx";

test.each([
  ["the dialog names its row", "Alpha GmbH"],
  ["markup in a row value is shown as text, not rendered", "Beta <b>AG</b>"],
])("row action confirm with row fields: %s", async (_name, title) => {
  const revoke = {
    kind: "writeHandler",
    id: "revoke",
    label: "actions.revoke",
    handler: "tasks:write:grant:revoke",
    style: "danger",
    confirm: { key: "confirm.revoke", params: { name: "title" } },
  } as const;
  await openTasks(taskList({ rowActions: [revoke] }), {
    data: {
      rows: [
        { id: "r1", title: "Other" },
        { id: "r2", title },
      ],
      nextCursor: null,
    },
    translations: { en: { "confirm.revoke": "Revoke access of {name}?" } },
  });
  await press("row-r2-action-revoke");
  const dialog = screen.getByTestId("row-r2-action-revoke-dialog");
  expect(dialog.textContent).toContain(`Revoke access of ${title}?`);
  expect(dialog.querySelector("b")).toBeNull();
});
