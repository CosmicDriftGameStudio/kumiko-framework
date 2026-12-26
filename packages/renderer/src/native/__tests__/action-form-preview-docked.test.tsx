// preview.placement "docked": the panel leaves the scrolling fields and stands below them.

import { afterEach, describe, expect, test } from "bun:test";
import { type ReactNode, useState } from "react";
import { previewSlotProps } from "../../app/action-form-preview.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeForm } = await import("../form.tsx");
const { DockArea, SheetDockContext } = await import("../form-dock.tsx");

afterEach(cleanup);

const primitives = createNativePrimitives();

function formWith(children: ReactNode) {
  return (
    <PrimitivesProvider value={primitives}>
      <NativeForm onSubmit={() => {}}>
        <primitives.Field id="name" label="Name">
          <span />
        </primitives.Field>
        {children}
      </NativeForm>
    </PrimitivesProvider>
  );
}

function Sheet({ children }: { readonly children: ReactNode }): ReactNode {
  const [docked, setDocked] = useState<ReactNode>(null);
  return (
    <>
      <div data-testid="sheet-scroll">
        <SheetDockContext value={setDocked}>{children}</SheetDockContext>
      </div>
      <DockArea>{docked}</DockArea>
    </>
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

  test("in a sheet, which scrolls the whole form, it stands below the sheet's content", () => {
    render(<Sheet>{formWith(slots.belowSections?.({}))}</Sheet>);
    const dock = screen.getByTestId("form-dock");
    expect(dock.textContent).toBe("Two items will be grouped");
    expect(screen.getByTestId("sheet-scroll").contains(dock)).toBe(false);
  });

  test("leaves no dock behind once it is gone", () => {
    const view = render(formWith(slots.belowSections?.({})));
    view.rerender(formWith(null));
    expect(screen.queryByTestId("form-dock")).toBeNull();
  });
});
