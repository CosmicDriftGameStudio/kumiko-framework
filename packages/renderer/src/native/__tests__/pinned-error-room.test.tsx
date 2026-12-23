import { afterEach, expect, mock, test } from "bun:test";
import type { LayoutChangeEvent, ScrollViewInstance } from "react-native";
import { cleanup, renderHook, waitFor } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { useScrollToFirstError } = await import("../scroll-to-first-error.ts");

afterEach(cleanup);

const frameAt = (top: number) => ({
  measureInWindow: (done: (x: number, y: number, width: number, height: number) => void) =>
    done(0, top, 390, 600),
});

const bannerLayout = (height: number) =>
  ({ nativeEvent: { layout: { height } } }) as LayoutChangeEvent; // @cast-boundary test-mock

function mountScrolledBy(offset: number) {
  const scrollTo = mock((_target: { y: number; animated: boolean }) => {});
  const { result, rerender } = renderHook(
    ({ shown }: { shown: boolean }) => useScrollToFirstError(undefined, shown),
    { initialProps: { shown: true } },
  );
  result.current.scrollRef.current = {
    ...frameAt(100),
    getInnerViewRef: () => frameAt(100 - offset),
    scrollTo,
  } as unknown as ScrollViewInstance; // @cast-boundary test-mock
  return {
    scrollTo,
    rerender,
    layout: (h: number) => result.current.onPinnedBannerLayout(bannerLayout(h)),
  };
}

test("the form moves up by the banner's height once, not again when the banner only moves", async () => {
  const { scrollTo, layout } = mountScrolledBy(200);

  layout(80);
  await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1));
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 280, animated: false });
  layout(80);
  layout(100);
  await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));

  expect(scrollTo).toHaveBeenLastCalledWith({ y: 220, animated: false });
});

test("a banner that comes back makes room again", async () => {
  const { scrollTo, rerender, layout } = mountScrolledBy(0);
  layout(80);
  await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1));

  rerender({ shown: false });
  rerender({ shown: true });
  layout(80);

  await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));
});
