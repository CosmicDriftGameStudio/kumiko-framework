// A configEdit screen of switches only stores each flip at once and offers Undo.

import { describe, expect, test } from "bun:test";
import { configScreen, setCommand, showConfig } from "./_config-edit-stage.tsx";
import { click, screen, waitFor } from "./test-utils.tsx";

const flag = { type: "boolean" } as const;

describe("configEdit with switches only", () => {
  test("stores a flip without a Save button", async () => {
    const view = await showConfig(configScreen({ digest: flag }), { stored: { digest: false } });
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
    await click(screen.getByRole("switch"));
    await waitFor(() => expect(view.saves).toEqual([[setCommand("digest", true)]]));
  });

  test("a screen with a text field keeps its Save button", async () => {
    await showConfig(configScreen({ digest: flag, name: { type: "text" } }), {
      stored: { digest: false, name: "" },
    });
    screen.getByTestId("render-edit-submit");
    expect(screen.queryByText("Changes are saved right away.")).toBeNull();
  });
});
