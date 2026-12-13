import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, render } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NavigationContext } = await import("@react-navigation/native");
const { EdgeBackSwipe } = await import("../edge-back-swipe.tsx");

afterEach(cleanup);

test("a page with two handles stays limited to the edge when one of them goes", () => {
  const setOptions = mock((_options: { readonly gestureResponseDistance?: object }) => {});
  const navigation = { setOptions } as never;
  const pageWith = (handles: readonly string[]) => (
    <NavigationContext value={navigation}>
      {handles.map((key) => (
        <EdgeBackSwipe key={key} />
      ))}
    </NavigationContext>
  );
  const page = render(pageWith(["a", "b"]));
  page.rerender(pageWith(["b"]));
  expect(setOptions).toHaveBeenCalled();
  expect(setOptions.mock.lastCall).toEqual([{ gestureResponseDistance: { end: 80 } }]);
});

test("outside a navigation there is nothing to limit", () => {
  expect(render(<EdgeBackSwipe />).container.childElementCount).toBe(0);
});
