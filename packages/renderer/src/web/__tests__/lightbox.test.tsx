import { expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { defaultPrimitives } from "../primitives/index.tsx";
import { click, render, screen } from "./test-utils.tsx";

const { Lightbox } = defaultPrimitives;
type LightboxProps = ComponentProps<typeof Lightbox>;

const GALLERY = [
  { src: "/a.png", alt: "First" },
  { src: "/b.png", alt: "Second" },
  { src: "/c.png", alt: "Third" },
];

function showSingle(props: Partial<LightboxProps> = {}) {
  const single = { open: true, onOpenChange: () => {}, src: "/demo.png", alt: "Preview" };
  render(<Lightbox testId="lb" {...single} {...props} />);
}
function showGallery(index: number, props: Partial<LightboxProps> = {}) {
  const onIndexChange = mock();
  const gallery = { open: true, onOpenChange: () => {}, images: GALLERY, index, onIndexChange };
  render(<Lightbox {...gallery} {...props} />);
  return onIndexChange;
}
const shownImage = () => {
  const image = screen.getByRole<HTMLImageElement>("img");
  return [image.alt, image.getAttribute("src")];
};

test("open shows the image, closed nothing", () => {
  showSingle({ open: false });
  expect(screen.queryByTestId("lb")).toBeNull();
  showSingle();
  expect(screen.getByTestId("lb").contains(screen.getByRole("img"))).toBe(true);
  expect(shownImage()).toEqual(["Preview", "/demo.png"]);
});

test("the close button reports onOpenChange(false)", async () => {
  const onOpenChange = mock();
  showSingle({ onOpenChange });
  await click(screen.getByLabelText("Close"));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

// An index past the end is clamped.
test.each([
  [1, ["Second", "/b.png"], "2 / 3"],
  [9, ["Third", "/c.png"], "3 / 3"],
])("a gallery at index %i shows image and position", (index, image, position) => {
  showGallery(index);
  expect(shownImage()).toEqual(image);
  expect(screen.queryByText(position)).not.toBeNull();
});

test.each([
  ["Next image", "{ArrowRight}", 0, 1],
  ["Next image", "{ArrowRight}", 2, 0],
  ["Previous image", "{ArrowLeft}", 0, 2],
])("%s and %s go from %i to %i", async (button, key, start, expected) => {
  const onIndexChange = showGallery(start);
  await click(screen.getByLabelText(button));
  await userEvent.keyboard(key);
  expect(onIndexChange.mock.calls).toEqual([[expected], [expected]]);
});

test("a gallery of one has neither navigation nor position", () => {
  showGallery(0, { images: GALLERY.slice(0, 1) });
  expect(screen.queryByLabelText("Next image")).toBeNull();
  expect(screen.queryByLabelText("Previous image")).toBeNull();
  expect(screen.queryByText("1 / 1")).toBeNull();
});

test("showPosition=false hides the position but keeps the navigation", () => {
  showGallery(0, { showPosition: false });
  expect(screen.queryByText("1 / 3")).toBeNull();
  expect(screen.queryByLabelText("Next image")).not.toBeNull();
});

test.each([
  ["single image", showSingle],
  ["gallery", (props: Partial<LightboxProps>) => showGallery(1, props)],
])("actions of a %s render beside it and receive clicks", async (_name, showWith) => {
  const onDownload = mock();
  showWith({
    actions: (
      <button type="button" onClick={onDownload}>
        Download
      </button>
    ),
  });
  await click(screen.getByRole("button", { name: "Download" }));
  expect(onDownload).toHaveBeenCalledTimes(1);
});
