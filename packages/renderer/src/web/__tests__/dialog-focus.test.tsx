import { expect, test } from "bun:test";
import { DefaultDialog } from "../primitives/dialog.tsx";
import { render, screen, waitFor } from "./test-utils.tsx";

test("a dialog with a button before its text field puts the cursor into the field", async () => {
  render(
    <DefaultDialog open onOpenChange={() => {}} title="Log call" onConfirm={() => {}}>
      <button type="button">Tomorrow</button>
      <textarea aria-label="Note" />
    </DefaultDialog>,
  );
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Note")));
});
