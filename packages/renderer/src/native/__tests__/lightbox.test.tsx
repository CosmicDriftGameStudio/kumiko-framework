import { afterEach, describe, expect, mock, test } from "bun:test";
import type { LightboxProps } from "../../primitives.tsx";
import { cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();

await import("../test-setup/react-native-web-alias.ts");
const { NativeLightbox } = await import("../lightbox.tsx");

afterEach(cleanup);

const IMAGES = [
  { src: "https://example.test/a.jpg", alt: "First" },
  { src: "https://example.test/b.jpg", alt: "Second" },
  { src: "https://example.test/c.jpg", alt: "Third" },
];

function renderLightbox(props: LightboxProps): void {
  render(<NativeLightbox {...props} />);
}

describe("Lightbox native", () => {
  test("a closed lightbox shows nothing", () => {
    renderLightbox({
      open: false,
      onOpenChange: () => {},
      testId: "box",
      src: "https://x.test/a.jpg",
      alt: "First",
    });
    expect(screen.queryByTestId("box")).toBeNull();
  });

  test("a single image has a close button and no stepping or counter", () => {
    const onOpenChange = mock((_open: boolean) => {});
    renderLightbox({
      open: true,
      onOpenChange,
      testId: "box",
      src: "https://x.test/a.jpg",
      alt: "First",
    });
    expect(screen.queryByRole("button", { name: "Next image" })).toBeNull();
    expect(screen.queryByText("1 / 1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test("a set shows the position and steps forward with wrap-around", () => {
    const onIndexChange = mock((_index: number) => {});
    renderLightbox({
      open: true,
      onOpenChange: () => {},
      testId: "box",
      images: IMAGES,
      index: 2,
      onIndexChange,
    });
    screen.getByText("3 / 3");
    fireEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(onIndexChange).toHaveBeenCalledWith(0);
    fireEvent.click(screen.getByRole("button", { name: "Previous image" }));
    expect(onIndexChange).toHaveBeenCalledWith(1);
  });

  test("showPosition false hides the counter but keeps stepping", () => {
    renderLightbox({
      open: true,
      onOpenChange: () => {},
      images: IMAGES,
      index: 0,
      onIndexChange: () => {},
      showPosition: false,
    });
    expect(screen.queryByText("1 / 3")).toBeNull();
    screen.getByRole("button", { name: "Next image" });
  });

  test("a stale index after the set shrinks is clamped to the last image", () => {
    renderLightbox({
      open: true,
      onOpenChange: () => {},
      images: IMAGES.slice(0, 2),
      index: 7,
      onIndexChange: () => {},
    });
    screen.getByText("2 / 2");
  });

  test("the actions of the shown image are rendered in the bar", () => {
    renderLightbox({
      open: true,
      onOpenChange: () => {},
      src: "https://x.test/a.jpg",
      alt: "First",
      actions: <span>Download</span>,
    });
    screen.getByText("Download");
  });
});
