// The edit widget of images/files fields: one tile per file with move and remove, and an add tile.

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { useState } from "react";
import type { EditFieldViewModel } from "../../headless/index.ts";
import { RenderField } from "../../index.ts";
import { fireEvent, render, screen, waitFor } from "./test-utils.tsx";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const C = "33333333-3333-3333-3333-333333333333";

type Props = Partial<EditFieldViewModel>;

function GalleryField({ props, onValue }: { props: Props; onValue: (value: unknown) => void }) {
  const [value, setValue] = useState<unknown>(props.value ?? []);
  const change = (next: unknown) => {
    setValue(next);
    onValue(next);
  };
  const field = {
    field: "gallery",
    label: "Gallery",
    type: "images",
    visible: true,
    readOnly: false,
    required: false,
    entityType: "order",
    fieldName: "gallery",
    ...props,
    value,
  };
  return <RenderField field={field} featureName="orders" onChange={change} />;
}

/** The returned list holds the emitted values. */
function showGallery(props: Props = {}): unknown[] {
  const emitted: unknown[] = [];
  render(<GalleryField props={props} onValue={(value) => emitted.push(value)} />);
  return emitted;
}

const tileImages = () =>
  [...document.querySelectorAll('[data-testid="kumiko-edit-gallery-file-list"] img')].map((img) =>
    img.getAttribute("src"),
  );
const addInput = () => document.querySelector<HTMLInputElement>("#kumiko-edit-gallery-add");
const removeSecond = () =>
  fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[1] as HTMLElement);
const moveButtons = (direction: "up" | "down") =>
  screen
    .queryAllByRole("button", { name: `Move file ${direction}` })
    .map((button) => button.dataset["testid"]);

describe("file list field", () => {
  test("empty: says so and offers one file input, no unsupported banner", () => {
    showGallery();
    expect(screen.queryByText("This field type can't be edited here yet.")).toBeNull();
    expect(screen.queryByText("No files yet.")).not.toBeNull();
    expect(document.querySelectorAll("input[type=file]")).toHaveLength(1);
  });

  test("shows one tile per id with the variant preview, ignoring entries that are no id", () => {
    showGallery({ value: [A, 7, null, "", B], imageVariant: "thumb" });
    expect(tileImages()).toEqual([
      `/api/files/${A}/variant/thumb`,
      `/api/files/${B}/variant/thumb`,
    ]);
  });

  test("files fields render file tiles without an image preview", () => {
    showGallery({ field: "docs", type: "files", value: [A] });
    expect(screen.queryByText("File attached")).not.toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });

  describe("upload", () => {
    const fetchSpy = spyOn(globalThis, "fetch");
    afterEach(() => fetchSpy.mockRestore());

    test("add appends the uploaded id and posts entityId, entityType and fieldName", async () => {
      fetchSpy.mockResolvedValue(Response.json({ id: C }));
      const emitted = showGallery({ value: [A], entityId: "rec-1" });
      const input = addInput();
      if (input === null) throw new Error("add tile missing");
      const file = new File(["x"], "c.png", { type: "image/png" });
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(emitted).toEqual([[A, C]]));
      const body = fetchSpy.mock.calls
        .map(([, init]) => init?.body)
        .find((sent) => sent instanceof FormData);
      expect(["entityId", "entityType", "fieldName"].map((name) => body?.get(name))).toStrictEqual([
        "rec-1",
        "order",
        "gallery",
      ]);
    });
  });

  test("remove drops that tile only", () => {
    const emitted = showGallery({ value: [A, B, C] });
    removeSecond();
    expect(emitted).toEqual([[A, C]]);
    expect(tileImages()).toEqual([`/api/files/${A}`, `/api/files/${C}`]);
  });

  test("a repeated id gets its own row: removing the second keeps the first", () => {
    const errorSpy = spyOn(console, "error");
    const emitted = showGallery({ value: [A, A] });
    removeSecond();
    const errors = [...errorSpy.mock.calls];
    errorSpy.mockRestore();
    expect(emitted).toEqual([[A]]);
    expect(tileImages()).toEqual([`/api/files/${A}`]);
    expect(errors).toEqual([]);
  });

  test("move up and down reorder; the first has no up, the last no down", () => {
    const emitted = showGallery({ value: [A, B, C] });
    const id = (move: string) => `kumiko-edit-gallery-${move}`;
    expect(moveButtons("up")).toStrictEqual([id("1-move-up"), id("2-move-up")]);
    expect(moveButtons("down")).toStrictEqual([id("0-move-down"), id("1-move-down")]);
    fireEvent.click(screen.getByTestId(id("2-move-up")));
    fireEvent.click(screen.getByTestId(id("0-move-down")));
    expect(emitted).toEqual([
      [A, C, B],
      [C, A, B],
    ]);
  });

  test.each<[string, Props, boolean, number]>([
    ["maxCount reached hides the add tile", { value: [A, B], maxCount: 2 }, false, 1],
    ["below maxCount it stays", { value: [A], maxCount: 2 }, true, 0],
    ["readOnly has no add tile and no buttons", { value: [A, B], readOnly: true }, false, 0],
  ])("%s", (_name, props, canAdd, movable) => {
    showGallery(props);
    expect(addInput() !== null).toBe(canAdd);
    expect(moveButtons("up")).toHaveLength(movable);
  });

  test("capture reaches the file input of the add tile", () => {
    showGallery({ capture: "environment" });
    expect(addInput()?.getAttribute("capture")).toBe("environment");
  });
});
