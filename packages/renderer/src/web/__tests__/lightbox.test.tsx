import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen } from "./test-utils.tsx";

const { Lightbox } = defaultPrimitives;

const GALLERY = [
  { src: "/a.png", alt: "First" },
  { src: "/b.png", alt: "Second" },
  { src: "/c.png", alt: "Third" },
];
const PAIR = GALLERY.slice(0, 2);

function renderSingle(props: {
  readonly open?: boolean;
  readonly alt?: string;
  readonly testId?: string;
  readonly onOpenChange?: (open: boolean) => void;
  readonly actions?: ReactNode;
}): void {
  render(<Lightbox open onOpenChange={() => undefined} src="/demo.png" alt="Preview" {...props} />);
}

function renderGallery(
  index: number,
  props: {
    readonly images?: typeof GALLERY;
    readonly actions?: ReactNode;
    readonly showPosition?: boolean;
  } = {},
) {
  const onIndexChange = mock();
  render(
    <Lightbox
      open
      onOpenChange={() => undefined}
      images={GALLERY}
      index={index}
      onIndexChange={onIndexChange}
      testId="lb-nav"
      {...props}
    />,
  );
  return onIndexChange;
}

describe("Lightbox", () => {
  test("open=true renders image with src and alt", () => {
    renderSingle({ alt: "Product screenshot", testId: "lb" });
    const img = screen.getByRole("img", { name: "Product screenshot" });
    expect(img.getAttribute("src")).toBe("/demo.png");
    screen.getByTestId("lb");
  });

  test("open=false renders nothing", () => {
    renderSingle({ open: false, alt: "Hidden", testId: "lb-hidden" });
    expect(screen.queryByTestId("lb-hidden")).toBeNull();
  });

  test("close button calls onOpenChange(false)", async () => {
    const user = userEvent.setup();
    const onOpenChange = mock();
    renderSingle({ onOpenChange, testId: "lb-close" });
    await user.click(screen.getByLabelText("Close"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("Lightbox navigation", () => {
  test("shows the current image and a position counter", () => {
    renderGallery(1);
    expect(screen.getByRole("img", { name: "Second" }).getAttribute("src")).toBe("/b.png");
    screen.getByText("2 / 3");
  });

  test.each<[string, number, string, number]>([
    ["next click advances the index", 0, "Next image", 1],
    ["previous at the first image wraps to the last", 0, "Previous image", 2],
    ["next at the last image wraps to the first", 2, "Next image", 0],
  ])("%s", async (_name, start, button, expected) => {
    const onIndexChange = renderGallery(start);
    await userEvent.setup().click(screen.getByLabelText(button));
    expect(onIndexChange).toHaveBeenCalledWith(expected);
  });

  test("ArrowRight and ArrowLeft navigate like the buttons", async () => {
    const user = userEvent.setup();
    const onIndexChange = renderGallery(0);
    await user.keyboard("{ArrowRight}");
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
    await user.keyboard("{ArrowLeft}");
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
  });

  test("an out-of-range index is clamped when rendering", () => {
    renderGallery(9);
    screen.getByRole("img", { name: "Third" });
  });

  test("a single image shows no navigation", () => {
    renderGallery(0, { images: GALLERY.slice(0, 1) });
    expect(screen.queryByLabelText("Next image")).toBeNull();
    expect(screen.queryByLabelText("Previous image")).toBeNull();
    expect(screen.queryByText("1 / 1")).toBeNull();
  });
});

describe("Lightbox actions and position", () => {
  test("actions render next to the image and receive clicks", async () => {
    const onDownload = mock();
    renderGallery(1, {
      images: PAIR,
      actions: (
        <button type="button" onClick={() => onDownload(PAIR[1]?.src)}>
          Download
        </button>
      ),
    });
    await userEvent.setup().click(screen.getByRole("button", { name: "Download" }));
    expect(onDownload).toHaveBeenCalledWith("/b.png");
  });

  test("the single-image form takes actions too", () => {
    renderSingle({ actions: <a href="/demo.png">Download</a> });
    screen.getByRole("link", { name: "Download" });
  });

  test("showPosition={false} hides the counter but keeps the navigation", () => {
    renderGallery(0, { images: PAIR, showPosition: false });
    expect(screen.queryByText("1 / 2")).toBeNull();
    screen.getByLabelText("Next image");
  });
});
