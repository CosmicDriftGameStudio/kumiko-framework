import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

await import("../test-setup/react-native-web-alias.ts");
mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });
const { SignInBrandProvider, SignInFrame, TWO_PANE_MIN_WIDTH, WIDE_WINDOW_MIN_WIDTH } =
  await import("../sign-in-parts.tsx");
const { Dimensions, Text } = await import("react-native");

let dimensionsSpy: { readonly mockRestore: () => void } | undefined;
afterEach(() => {
  cleanup();
  dimensionsSpy?.mockRestore();
});

function setWindowWidth(width: number): void {
  dimensionsSpy?.mockRestore();
  // react-native-web refuses Dimensions.set; useWindowDimensions reads get("window").
  dimensionsSpy = spyOn(Dimensions, "get").mockReturnValue({
    width,
    height: 800,
    scale: 2,
    fontScale: 1,
  });
}

function renderFrame(): void {
  render(
    <SignInBrandProvider brand={<Text>Brand</Text>} aside={<Text>Aside</Text>}>
      <SignInFrame title="Sign in" error={undefined}>
        <Text>Card body</Text>
      </SignInFrame>
    </SignInBrandProvider>,
  );
}

describe("branded sign-in on wide windows", () => {
  test("a phone width renders no aside", () => {
    setWindowWidth(390);
    renderFrame();
    expect(screen.queryByTestId("sign-in-aside")).toBeNull();
    screen.getByText("Card body");
  });

  test("a tablet width from the two-pane threshold shows the aside beside the card", () => {
    setWindowWidth(1180);
    renderFrame();
    screen.getByTestId("sign-in-aside");
    screen.getByText("Aside");
    screen.getByText("Brand");
    screen.getByText("Card body");
  });

  test("a mid width keeps one column without the aside", () => {
    setWindowWidth(820);
    expect(820).toBeGreaterThanOrEqual(WIDE_WINDOW_MIN_WIDTH);
    expect(820).toBeLessThan(TWO_PANE_MIN_WIDTH);
    renderFrame();
    expect(screen.queryByTestId("sign-in-aside")).toBeNull();
    screen.getByText("Card body");
  });
});
