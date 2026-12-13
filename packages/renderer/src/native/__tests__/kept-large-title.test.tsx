import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createRef, type ReactNode } from "react";
import { act, cleanup, render } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Platform } = await import("react-native");
const { PageTransitionsContext, useKeptLargeTitle } = await import("../kept-large-title.ts");

type Transition = (event: { readonly data: { readonly closing: boolean } }) => void;

const platformBefore = Platform.OS;
beforeEach(() => {
  Platform.OS = "ios";
});
afterEach(() => {
  Platform.OS = platformBefore;
  cleanup();
});

type ListRef = Parameters<typeof useKeptLargeTitle>[0];

function List({
  listRef,
  onReady,
}: {
  readonly listRef: ListRef;
  readonly onReady: (handler: ReturnType<typeof useKeptLargeTitle>) => void;
}): ReactNode {
  onReady(useKeptLargeTitle(listRef));
  return null;
}

function openList() {
  const listeners = new Map<string, Transition>();
  const transitions = {
    addListener: (event: string, listener: Transition) => {
      listeners.set(event, listener);
      return () => {
        listeners.delete(event);
      };
    },
  };
  const scrollTo = mock((_options: { readonly y: number; readonly animated: boolean }) => {});
  const listRef = createRef<{ getScrollResponder: () => { scrollTo: typeof scrollTo } }>();
  listRef.current = { getScrollResponder: () => ({ scrollTo }) };
  let remember: ReturnType<typeof useKeptLargeTitle> | undefined;
  render(
    <PageTransitionsContext value={transitions}>
      <List
        listRef={listRef}
        onReady={(handler) => {
          remember = handler;
        }}
      />
    </PageTransitionsContext>,
  );
  return {
    scrollTo,
    scrolledTo: (y: number) => remember?.({ nativeEvent: { contentOffset: { y } } } as never),
    emit: (event: "transitionStart" | "transitionEnd", closing: boolean) =>
      act(() => listeners.get(event)?.({ data: { closing } })),
  };
}

test("a list left with its large title open shows it again after the page above closed", () => {
  const list = openList();
  list.scrolledTo(-168);
  list.emit("transitionStart", true);
  list.emit("transitionEnd", true);
  list.emit("transitionStart", false);
  // The system's own jump past the title, reported while the page is coming back.
  list.scrolledTo(-116);
  list.emit("transitionEnd", false);
  expect(list.scrollTo.mock.calls).toEqual([
    [{ y: -168, animated: false }],
    [{ y: -168, animated: false }],
  ]);
});

test("a list left further down is not moved", () => {
  const list = openList();
  list.scrolledTo(420);
  list.emit("transitionStart", true);
  list.emit("transitionStart", false);
  list.emit("transitionEnd", false);
  expect(list.scrollTo).not.toHaveBeenCalled();
});

test("the position of an earlier visit is not used for the next one", () => {
  const list = openList();
  list.scrolledTo(-168);
  list.emit("transitionStart", true);
  list.emit("transitionStart", false);
  list.emit("transitionEnd", false);
  list.scrollTo.mockClear();
  list.scrolledTo(300);
  list.emit("transitionStart", true);
  list.emit("transitionStart", false);
  list.emit("transitionEnd", false);
  expect(list.scrollTo).not.toHaveBeenCalled();
});
