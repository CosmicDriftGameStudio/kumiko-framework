import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ReactElement } from "react";
import type { ScaledSize } from "react-native";
import { act, cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

await import("../test-setup/react-native-web-alias.ts");
mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });
const { SignInBrandProvider, SignInFrame, STACKED_ASIDE_MIN_WIDTH, TWO_PANE_MIN_WIDTH } =
  await import("../sign-in-parts.tsx");
const { TextInput } = await import("react-native");
const { Dimensions, Text } = await import("react-native");

let dimensionsSpy: { readonly mockRestore: () => void } | undefined;
afterEach(() => {
  cleanup();
  dimensionsSpy?.mockRestore();
});

function setWindowWidth(width: number, height = 800): void {
  dimensionsSpy?.mockRestore();
  // react-native-web refuses Dimensions.set; useWindowDimensions reads get("window").
  dimensionsSpy = spyOn(Dimensions, "get").mockReturnValue({
    width,
    height,
    scale: 2,
    fontScale: 1,
  });
}

function frame(withAside = true): ReactElement {
  return (
    <SignInBrandProvider
      brand={<Text>Brand</Text>}
      {...(withAside && { aside: <Text>Aside</Text> })}
    >
      <SignInFrame
        title="Sign in"
        error={undefined}
        back={{ testId: "back", label: "Back", onPress: () => {} }}
      >
        <Text>Card body</Text>
        <TextInput testID="field" />
      </SignInFrame>
    </SignInBrandProvider>
  );
}

function renderFrame(withAside = true): void {
  render(frame(withAside));
}

describe("branded sign-in on wide windows", () => {
  test("a phone width renders no aside", () => {
    setWindowWidth(390);
    renderFrame();
    expect(screen.queryByTestId("sign-in-aside")).toBeNull();
    screen.getByText("Card body");
  });

  test("a tablet width from the two-pane threshold shows the aside beside the card", () => {
    setWindowWidth(TWO_PANE_MIN_WIDTH);
    renderFrame();
    screen.getByTestId("sign-in-aside");
    screen.getByText("Aside");
    screen.getByText("Brand");
    screen.getByText("Card body");
  });

  test("a width below the stacked threshold keeps one column without the aside", () => {
    setWindowWidth(STACKED_ASIDE_MIN_WIDTH - 1);
    renderFrame();
    expect(screen.queryByTestId("sign-in-aside")).toBeNull();
    screen.getByText("Card body");
  });

  test("a portrait tablet shows the form first and the aside below it in the same column", () => {
    setWindowWidth(820, 1180);
    renderFrame();
    const aside = screen.getByTestId("sign-in-aside");
    const card = screen.getByText("Card body");
    expect(aside.parentElement?.contains(card)).toBe(true);
    // Reading order (VoiceOver, tab order) must match what is drawn: the form comes first in the tree too.
    expect(getComputedStyle(aside.parentElement as HTMLElement).flexDirection).toBe("column");
    expect(card.compareDocumentPosition(aside) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(getComputedStyle(aside).width).toBe("100%");
  });

  test("a large tablet in portrait stacks the aside too, even above the two-pane width", () => {
    setWindowWidth(1032, 1376);
    renderFrame();
    const aside = screen.getByTestId("sign-in-aside");
    expect(getComputedStyle(aside.parentElement as HTMLElement).flexDirection).toBe("column");
  });

  test("a portrait tablet starts at the top, about 8 percent of the window height down", () => {
    setWindowWidth(820, 1180);
    renderFrame();
    const body = screen.getByTestId("sign-in-body");
    expect(getComputedStyle(body).justifyContent).not.toBe("center");
    expect(getComputedStyle(body).marginTop).toBe("94px");
    expect(getComputedStyle(body.parentElement as HTMLElement).paddingTop).toBe("8px");
  });

  test("a landscape tablet aligns both columns at the top edge", () => {
    setWindowWidth(1180);
    renderFrame();
    const row = screen.getByTestId("sign-in-aside").parentElement as HTMLElement;
    expect(getComputedStyle(row).flexDirection).toBe("row-reverse");
    expect(getComputedStyle(row).alignItems).toBe("flex-start");
  });

  test("a phone held sideways stays one column without the aside", () => {
    setWindowWidth(852, 393);
    renderFrame();
    expect(screen.queryByTestId("sign-in-aside")).toBeNull();
    screen.getByText("Card body");
  });

  test("a phone shows no aside even when the look has one", () => {
    setWindowWidth(390);
    renderFrame();
    expect(screen.queryByTestId("sign-in-aside")).toBeNull();
  });

  test("the back arrow stays above the centred body in the two-pane layout", () => {
    setWindowWidth(1180);
    renderFrame();
    expect(screen.getByTestId("sign-in-body").contains(screen.getByTestId("back"))).toBe(false);
  });

  test("on a wide window without an aside the body is a centered, growing block in a growing content box", () => {
    setWindowWidth(820);
    renderFrame(false);
    const body = screen.getByTestId("sign-in-body");
    expect(getComputedStyle(body).justifyContent).toBe("center");
    expect(getComputedStyle(body).flexGrow).toBe("1");
    expect(getComputedStyle(body.parentElement as HTMLElement).flexGrow).toBe("1");
  });

  test("on a phone width the body is not centered", () => {
    setWindowWidth(390);
    renderFrame();
    expect(getComputedStyle(screen.getByTestId("sign-in-body")).justifyContent).not.toBe("center");
  });

  test("a resize between one and two columns keeps the same input node", () => {
    setWindowWidth(820);
    const handlers: Array<(change: { window: ScaledSize }) => void> = [];
    const listen = spyOn(Dimensions, "addEventListener").mockImplementation((_type, handler) => {
      handlers.push((change) => handler(change));
      return { remove: () => {} };
    });
    try {
      render(frame());
      const before = screen.getByTestId("field");
      const window = { width: 1180, height: 800, scale: 2, fontScale: 1 };
      setWindowWidth(1180);
      act(() => {
        for (const handler of handlers) handler({ window });
      });
      screen.getByTestId("sign-in-aside");
      expect(screen.getByTestId("field")).toBe(before);
    } finally {
      listen.mockRestore();
    }
  });
});

describe("rotation", () => {
  test("rotating a tablet from portrait to landscape keeps the same input node", () => {
    setWindowWidth(820, 1180);
    const handlers: Array<(change: { window: ScaledSize }) => void> = [];
    const listen = spyOn(Dimensions, "addEventListener").mockImplementation((_type, handler) => {
      handlers.push((change) => handler(change));
      return { remove: () => {} };
    });
    try {
      render(frame());
      const before = screen.getByTestId("field");
      before.focus();
      expect(document.activeElement).toBe(before);
      setWindowWidth(1180, 820);
      act(() => {
        for (const handler of handlers) {
          handler({ window: { width: 1180, height: 820, scale: 2, fontScale: 1 } });
        }
      });
      const aside = screen.getByTestId("sign-in-aside");
      expect(getComputedStyle(aside.parentElement as HTMLElement).flexDirection).toBe(
        "row-reverse",
      );
      expect(screen.getByTestId("field")).toBe(before);
      expect(document.activeElement).toBe(before);
    } finally {
      listen.mockRestore();
    }
  });
});

describe("two-column widths", () => {
  test("the aside and the card get pixel widths that fill the window, not flex", () => {
    setWindowWidth(1180);
    renderFrame();
    const aside = screen.getByTestId("sign-in-aside");
    const main = screen.getByTestId("sign-in-main");
    expect(getComputedStyle(aside).width).toBe("440px");
    expect(getComputedStyle(main).width).toBe("560px");
  });

  test("below the capped width the panes split the window minus padding and gap", () => {
    setWindowWidth(1000);
    renderFrame();
    const aside = getComputedStyle(screen.getByTestId("sign-in-aside")).width;
    const main = getComputedStyle(screen.getByTestId("sign-in-main")).width;
    const body = screen.getByTestId("sign-in-body").parentElement as HTMLElement;
    expect(getComputedStyle(body).width).toBe("1000px");
    expect(Number.parseFloat(aside) + Number.parseFloat(main)).toBe(1000 - 2 * 20 - 48);
    expect(aside).toBe("401px");
    expect(main).toBe("511px");
  });

  test("one column is as wide as a narrow window", () => {
    setWindowWidth(400);
    renderFrame();
    const body = screen.getByTestId("sign-in-body").parentElement as HTMLElement;
    expect(getComputedStyle(body).width).toBe("400px");
  });

  test("one column is capped at the page width on a wide window without an aside", () => {
    setWindowWidth(900);
    renderFrame(false);
    const body = screen.getByTestId("sign-in-body").parentElement as HTMLElement;
    expect(getComputedStyle(body).width).toBe("560px");
  });
});
