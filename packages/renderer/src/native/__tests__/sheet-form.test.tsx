import { afterEach, describe, expect, mock, test } from "bun:test";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeForm } = await import("../form.tsx");
const { NativeButton } = await import("../button.tsx");
const { SheetHeaderRight } = await import("../sheet-header.tsx");
const { SheetHeaderContext, createSheetHeaderStore } = await import("../sheet-header-context.ts");

afterEach(cleanup);

function Header({ store }: { readonly store: ReturnType<typeof createSheetHeaderStore> }) {
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  return <SheetHeaderRight store={store} />;
}

function formWith(onSubmit: () => void) {
  return (
    <NativeForm
      onSubmit={onSubmit}
      actions={
        <NativeButton type="submit" testId="save">
          Öffnen
        </NativeButton>
      }
      secondaryActions={
        <NativeButton type="button" testId="render-edit-cancel">
          Abbrechen
        </NativeButton>
      }
    >
      <span>Inhalt</span>
    </NativeForm>
  );
}

describe("a form inside a sheet entry", () => {
  test("the main action moves into the header, still submits, and the form cancel is not drawn", async () => {
    const store = createSheetHeaderStore();
    const onSubmit = mock(() => {});
    render(
      <>
        <Header store={store} />
        <SheetHeaderContext value={store}>{formWith(onSubmit)}</SheetHeaderContext>
      </>,
    );
    expect(screen.getAllByRole("button", { name: "Öffnen" })).toHaveLength(1);
    expect(screen.queryByTestId("render-edit-cancel")).toBeNull();
    expect(screen.queryByTestId("form-footer")).toBeNull();
    await act(async () => {
      await userEvent.setup().click(screen.getByTestId("save"));
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test("leaving the form empties the header", () => {
    const store = createSheetHeaderStore();
    const view = render(
      <>
        <Header store={store} />
        <SheetHeaderContext value={store}>{formWith(() => {})}</SheetHeaderContext>
      </>,
    );
    expect(screen.queryByTestId("save")).not.toBeNull();
    view.rerender(<Header store={store} />);
    expect(screen.queryByTestId("save")).toBeNull();
  });
});

describe("a form outside a sheet entry", () => {
  test("keeps its actions and its cancel in the footer", () => {
    render(formWith(() => {}));
    screen.getByTestId("save");
    screen.getByTestId("render-edit-cancel");
    screen.getByTestId("form-footer");
  });
});
