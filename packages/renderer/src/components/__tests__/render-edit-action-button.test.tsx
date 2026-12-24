import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ErrorNotice } from "../../app/error-reference.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { RenderEditActionButton } from "../render-edit-action-button.tsx";
import type { RenderEditAction } from "../render-edit-types.ts";
import { settle, TestButton, TestDialog } from "./_render-edit-stage.tsx";

/** Draws the button of the action `go` ("Go") and counts how often it ran. */
function showAction(
  action: Partial<RenderEditAction> = {},
  place: { readonly iconOnly?: boolean; readonly hideIcon?: boolean } = {},
) {
  const errors: (ErrorNotice | null)[] = [];
  let presses = 0;
  const onPress = () => {
    presses += 1;
  };
  render(
    <PrimitivesProvider value={createStubPrimitives({ FillContainer: (box) => box.children })}>
      <RenderEditActionButton
        action={{ id: "go", label: "Go", onPress, ...action }}
        {...place}
        Button={TestButton}
        Dialog={TestDialog}
        onError={(notice) => errors.push(notice)}
      />
    </PrimitivesProvider>,
  );
  return { errors, presses: () => presses };
}

const button = () => screen.getByTestId("render-edit-action-go");
const dialogPart = (part: "" | "-description" | "-confirm" | "-cancel" = "") =>
  screen.queryByTestId(`render-edit-action-go-dialog${part}`);
const press = (target: HTMLElement | null) =>
  settle(() => {
    if (target === null) throw new Error("nothing to press");
    fireEvent.click(target);
  });

describe("look", () => {
  test.each<[string, Partial<RenderEditAction>, string]>([
    ["no display is secondary", {}, "secondary"],
    ["display link", { display: "link" }, "link"],
    ["a style wins over display link", { display: "link", style: "danger" }, "danger"],
  ])("variant: %s", (_name, action, variant) => {
    showAction(action);
    expect(button().dataset["variant"]).toBe(variant);
  });

  const icon = "archive" as const;
  const iconButton = { text: "", icon, size: "icon", name: "Go", title: "Go" };
  const textButton = { text: "Go", size: "md", name: null };

  test.each([
    ["iconOnly names the button for screen readers", { icon }, { iconOnly: true }, iconButton],
    ["iconOnly without an icon keeps the text", {}, { iconOnly: true }, textButton],
    ["the icon sits next to the text", { icon }, {}, { ...textButton, icon }],
    ["hideIcon drops the icon of a text button", { icon }, { hideIcon: true }, textButton],
    ["hideIcon spares an icon button", { icon }, { hideIcon: true, iconOnly: true }, iconButton],
  ])("icon: %s", (_name, action, place, expected) => {
    showAction(action, place);
    expect(button().textContent).toBe(expected.text);
    expect(button().dataset["size"]).toBe(expected.size);
    expect(button().dataset["icon"]).toBe("icon" in expected ? expected.icon : undefined);
    expect(button().getAttribute("aria-label")).toBe(expected.name);
    expect(button().title).toBe("title" in expected ? expected.title : "");
  });
});

describe("running", () => {
  // confirmRequired: false is what navigate and drawer actions set: their form is the confirmation.
  test.each<[string, Partial<RenderEditAction>]>([
    ["a plain action", {}],
    ["a danger action with confirmRequired: false", { style: "danger", confirmRequired: false }],
  ])("%s runs at once, without a dialog", async (_name, action) => {
    const { presses } = showAction(action);
    await press(button());
    expect(dialogPart()).toBeNull();
    expect(presses()).toBe(1);
  });

  test("a confirm text opens the dialog: cancel runs nothing, confirm runs and closes", async () => {
    const { presses } = showAction({ confirm: "Really archive?", confirmLabel: "Yes, archive" });
    await press(button());
    expect(dialogPart("-description")?.textContent).toBe("Really archive?");
    expect(dialogPart("-confirm")?.textContent).toBe("Yes, archive");

    await press(dialogPart("-cancel"));
    expect(dialogPart()).toBeNull();
    expect(presses()).toBe(0);

    await press(button());
    await press(dialogPart("-confirm"));
    expect(presses()).toBe(1);
    expect(dialogPart()).toBeNull();
  });

  test("a danger action asks even without a confirm text", async () => {
    const { presses } = showAction({ style: "danger" });
    await press(button());
    expect(dialogPart()?.dataset["variant"]).toBe("danger");
    expect(dialogPart("-description")).toBeNull();
    expect(dialogPart("-confirm")?.textContent).toBe("Go");
    expect(presses()).toBe(0);
    await press(dialogPart("-confirm"));
    expect(presses()).toBe(1);
  });

  test("a failure clears the old error first and is then reported", async () => {
    const onPress = () => Promise.reject(new Error("action exploded"));
    const { errors } = showAction({ onPress });
    await press(button());
    expect(errors).toEqual([null, { message: "action exploded" }]);
  });

  test("the button is loading until the action is done", async () => {
    let finish = () => {};
    const onPress = () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      });
    showAction({ onPress });
    await press(button());
    expect(button().dataset["loading"]).toBe("true");
    await settle(finish);
    expect(button().dataset["loading"]).toBe("false");
  });
});
