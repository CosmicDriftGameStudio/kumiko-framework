import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NavigationContext } = await import("@react-navigation/native");
const { EdgeBackSwipe } = await import("../edge-back-swipe.tsx");

afterEach(cleanup);

test("going back is limited to the edge only while the page shows something to drag sideways", () => {
  const setOptions = mock((_options: { readonly gestureResponseDistance?: object }) => {});
  const page = render(
    <NavigationContext value={{ setOptions } as never}>
      <EdgeBackSwipe />
    </NavigationContext>,
  );
  expect(setOptions.mock.calls).toEqual([[{ gestureResponseDistance: { end: 80 } }]]);
  page.unmount();
  expect(setOptions.mock.lastCall).toEqual([{ gestureResponseDistance: undefined }]);
});

test("outside a navigation there is nothing to limit", () => {
  expect(render(<EdgeBackSwipe />).container.childElementCount).toBe(0);
});
