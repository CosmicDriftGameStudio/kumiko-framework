import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ContextType } from "react";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { NativeForm } = await import("../form.tsx");
const { NativeButton } = await import("../button.tsx");
const { NativeSheet } = await import("../sheet.tsx");
const { SheetHeaderContext } = await import("../sheet-header-context.ts");

afterEach(cleanup);

type MainAction = Parameters<NonNullable<ContextType<typeof SheetHeaderContext>>["set"]>[0];

function formWith(onSubmit: () => void, disabled = false) {
  return (
    <NativeForm
      onSubmit={onSubmit}
      actions={
        <NativeButton type="submit" testId="save" disabled={disabled}>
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

function recordingStore() {
  const calls: MainAction[] = [];
  return { calls, store: { set: (action: MainAction) => void calls.push(action) } };
}

describe("a form inside a sheet entry", () => {
  test("the main action goes to the header store with label, lock and handler, and is not drawn", () => {
    const { calls, store } = recordingStore();
    const onSubmit = mock(() => {});
    render(<SheetHeaderContext value={store}>{formWith(onSubmit, true)}</SheetHeaderContext>);
    const action = calls.at(-1);
    expect(action).toMatchObject({ label: "Öffnen", disabled: true, loading: false });
    expect(screen.queryByTestId("save")).toBeNull();
    action?.onPress();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test("the form cancel and the empty footer are not drawn", () => {
    const { store } = recordingStore();
    render(<SheetHeaderContext value={store}>{formWith(() => {})}</SheetHeaderContext>);
    expect(screen.queryByTestId("render-edit-cancel")).toBeNull();
    expect(screen.queryByTestId("form-footer")).toBeNull();
  });

  test("leaving the form empties the header", () => {
    const { calls, store } = recordingStore();
    const view = render(
      <SheetHeaderContext value={store}>{formWith(() => {})}</SheetHeaderContext>,
    );
    view.unmount();
    expect(calls.at(-1)).toBeNull();
  });

  test("actions with several submit buttons stay in the footer", () => {
    const { calls, store } = recordingStore();
    render(
      <SheetHeaderContext value={store}>
        <NativeForm
          onSubmit={() => {}}
          actions={
            <>
              <NativeButton type="submit" testId="save">
                Öffnen
              </NativeButton>
              <NativeButton type="submit" testId="more">
                Mehr
              </NativeButton>
            </>
          }
        >
          <span>Inhalt</span>
        </NativeForm>
      </SheetHeaderContext>,
    );
    expect(calls).toHaveLength(0);
    screen.getByTestId("save");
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

describe("a form in Android's drawn sheet", () => {
  const originalOs = Platform.OS;
  beforeEach(() => {
    Platform.OS = "android";
  });
  afterEach(() => {
    Platform.OS = originalOs;
  });

  test("has its main action in the sheet's bar, beside a cross that closes", async () => {
    const onSubmit = mock(() => {});
    const onClose = mock(() => {});
    render(
      <NativeSheet visible title="Neues Produkt" onClose={onClose}>
        {formWith(onSubmit)}
      </NativeSheet>,
    );
    expect(screen.queryByTestId("save")).toBeNull();
    expect(screen.queryByTestId("sheet-handle")).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Öffnen" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("keeps the grab bar where there is no cross to close it", () => {
    render(
      <NativeSheet visible title="Hinweis" onClose={() => {}}>
        {null}
      </NativeSheet>,
    );
    screen.getByTestId("sheet-handle");
  });
});
