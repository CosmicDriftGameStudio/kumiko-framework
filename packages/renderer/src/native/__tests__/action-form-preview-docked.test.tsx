// preview.placement "docked": the panel leaves the scrolling fields and stands below them.

import { afterEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { previewSlotProps } from "../../app/action-form-preview.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeForm } = await import("../form.tsx");

afterEach(cleanup);

function formWith(children: ReactNode) {
  return (
    <PrimitivesProvider value={createNativePrimitives()}>
      <NativeForm onSubmit={() => {}}>{children}</NativeForm>
    </PrimitivesProvider>
  );
}

describe("a docked preview", () => {
  const slots = previewSlotProps({ query: "q", placement: "docked" }, () => (
    <span>Two items will be grouped</span>
  ));

  test("is drawn in the dock below the fields", () => {
    render(formWith(slots.belowSections?.({})));
    expect(screen.getByTestId("form-dock").textContent).toBe("Two items will be grouped");
  });

  test("leaves no dock behind once it is gone", () => {
    const view = render(formWith(slots.belowSections?.({})));
    view.rerender(formWith(null));
    expect(screen.queryByTestId("form-dock")).toBeNull();
  });
});
