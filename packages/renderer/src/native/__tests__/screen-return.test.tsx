import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";
import { returnSubscriptionOf, ScreenReturnContext, useReloadOnReturn } from "../screen-return.ts";

afterEach(cleanup);

function ReloadOnReturn({ reload }: { readonly reload: () => Promise<unknown> }): null {
  useReloadOnReturn(reload);
  return null;
}

function createNavigation() {
  const listeners = new Map<string, () => void>();
  return {
    navigation: {
      addListener: (event: "focus" | "blur", listener: () => void) => {
        listeners.set(event, listener);
        return () => listeners.delete(event);
      },
    },
    emit: (event: "focus" | "blur") => listeners.get(event)?.(),
  };
}

describe("useReloadOnReturn", () => {
  test("a re-render with a new reload while the page is covered still reloads on return, with the new one", () => {
    const { navigation, emit } = createNavigation();
    const onReturn = returnSubscriptionOf(navigation);
    const first = mock(async () => {});
    const second = mock(async () => {});
    const tree = (reload: () => Promise<unknown>) => (
      <ScreenReturnContext value={onReturn}>
        <ReloadOnReturn reload={reload} />
      </ScreenReturnContext>
    );
    const view = render(tree(first));
    emit("focus");
    emit("blur");
    view.rerender(tree(second));
    emit("focus");

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  test("the first focus is an arrival and reloads nothing", () => {
    const { navigation, emit } = createNavigation();
    const reload = mock(async () => {});
    render(
      <ScreenReturnContext value={returnSubscriptionOf(navigation)}>
        <ReloadOnReturn reload={reload} />
      </ScreenReturnContext>,
    );
    emit("focus");
    expect(reload).not.toHaveBeenCalled();
  });
});
