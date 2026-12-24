// Thumbnails, file names and the places that draw them: list cells, form fields, the upload input.

import { describe, expect, test } from "bun:test";
import type { ReactElement } from "react";
import { RenderField } from "../../index.ts";
import {
  clearFileMetaCache,
  FileDisplayCell,
  FileNameLink,
  FileThumbnail,
  fileOriginalUrl,
  fileVariantUrl,
  UrlThumbnail,
} from "../primitives/file-thumbnail.tsx";
import { FileUploadInput } from "../primitives/file-upload.tsx";
import { serveFiles, stubFetch, withFiles } from "./_file-meta-stage.tsx";
import { cellOf, mountList } from "./_render-list-stage.tsx";
import { fireEvent, render, screen, waitFor } from "./test-utils.tsx";

const ID = "aaaaaaaa-2222-4333-8444-555555555555";
const FALLBACK = "File attached";

withFiles({ [ID]: { fileName: "floorplan.pdf" } });

const image = () => document.querySelector("img");
const imageUrl = () => image()?.getAttribute("src");
function failImage(): void {
  const shown = image();
  if (shown === null) throw new Error("expected an image");
  fireEvent.error(shown);
}

describe("UrlThumbnail origin check", () => {
  const { origin } = window.location;

  test.each([`${origin}/api/files/1`, "/api/files/1", "https://cdn.example.com/a.png"])(
    "loads %s",
    (url) => {
      render(<UrlThumbnail url={url} className="size-8" />);
      expect(imageUrl()).toBe(url);
    },
  );

  test.each([`${origin}/api/admin/x`, "/api/admin/x", "//evil.com", "/\\evil.com"])(
    "does not request %s",
    (url) => {
      render(<UrlThumbnail url={url} className="size-8" />);
      expect(image()).toBeNull();
    },
  );
});

describe("FileThumbnail", () => {
  test("requests the variant first, then the original, then shows a placeholder", () => {
    render(<FileThumbnail fileId={ID} variant="thumb" />);
    expect(imageUrl()).toBe(`/api/files/${ID}/variant/thumb`);
    failImage();
    expect(imageUrl()).toBe(`/api/files/${ID}`);
    failImage();
    expect(image()).toBeNull();
    expect(document.querySelector("svg")).not.toBeNull();
  });

  test("without a variant loads the original, lazily, off the main thread and uncropped", () => {
    render(<FileThumbnail fileId={ID} />);
    expect(imageUrl()).toBe(`/api/files/${ID}`);
    expect(image()?.getAttribute("loading")).toBe("lazy");
    expect(image()?.getAttribute("decoding")).toBe("async");
    expect(image()?.className).toContain("object-contain");
    expect(image()?.className).not.toContain("rounded-full");
  });
});

describe("FileNameLink", () => {
  const nameLink = (fileId = ID) => <FileNameLink fileId={fileId} fallbackLabel={FALLBACK} />;

  test("shows the file name from the meta endpoint as a download link", async () => {
    render(nameLink());
    const link = await screen.findByText("floorplan.pdf");
    expect(link.getAttribute("href")).toBe(`/api/files/${ID}`);
  });

  test.each([
    ["the meta request fails", {}, 500],
    ["the answer leaves the id out", { files: [] }, 200],
  ])("keeps the fallback label when %s", async (_name, body, status) => {
    const requests = stubFetch(() => Response.json(body, { status }));
    render(nameLink());
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(screen.queryByText(FALLBACK)).not.toBeNull();
  });

  test("a cleared cache refetches instead of serving the previous session's name", async () => {
    const first = render(nameLink());
    await screen.findByText("floorplan.pdf");
    first.unmount();
    serveFiles({ [ID]: { fileName: "second-user.pdf" } });
    clearFileMetaCache();
    render(nameLink());
    expect((await screen.findByText("second-user.pdf")).tagName).toBe("A");
  });

  test("file names rendered in the same pass share one batched request", async () => {
    const ids = [1, 2, 3].map((digit) => `44444444-2222-4333-8444-55555555555${digit}`);
    const requests = serveFiles(
      Object.fromEntries(ids.map((id, index) => [id, { fileName: `batch-${index}.pdf` }])),
    );
    render(
      <div>
        {ids.map((id) => (
          <FileNameLink key={id} fileId={id} fallbackLabel={FALLBACK} />
        ))}
      </div>,
    );
    await screen.findByText("batch-2.pdf");
    expect(requests).toEqual([`/api/files/meta?ids=${ids.join(",")}`]);
  });
});

describe("FileDisplayCell", () => {
  const show = (value: unknown, display: { kind: "file" } | { kind: "image"; variant: string }) =>
    render(<FileDisplayCell value={value} display={display} fallbackLabel="File" />).container;

  test("an image list shows the first thumbnail and the remaining count", () => {
    const cell = show([ID, "b", "c"], { kind: "image", variant: "thumb" });
    expect(cell.querySelectorAll("img")).toHaveLength(1);
    expect(cell.textContent).toBe("+2");
  });

  test("an empty value renders nothing", () => {
    expect(show([], { kind: "file" }).textContent).toBe("");
  });

  test("a file name reads as a download: icon before the name and a download label", async () => {
    const cell = show(ID, { kind: "file" });
    const link = await screen.findByRole("link", { name: "Download: floorplan.pdf" });
    expect(link.getAttribute("title")).toBe("Download: floorplan.pdf");
    expect(link.querySelector("svg")).not.toBeNull();
    expect(cell.textContent).toBe("floorplan.pdf");
  });
});

describe("form fields never show the file id", () => {
  const readOnlyField = (type: string, value: unknown) => (
    <RenderField
      field={{
        field: "plan",
        label: "Plan",
        type,
        value,
        visible: true,
        readOnly: true,
        required: false,
      }}
      onChange={() => {}}
      valueDisplay="text"
    />
  );
  const upload = (kind: "image" | "file", disabled: boolean) => (
    <FileUploadInput kind={kind} id="a" value={ID} onChange={() => {}} disabled={disabled} />
  );

  test.each<[string, ReactElement]>([
    ["a read-only image field", readOnlyField("image", ID)],
    ["a disabled image upload", upload("image", true)],
  ])("%s shows the picture without any button", (_name, element) => {
    const { container } = render(element);
    expect(image()).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).not.toContain(ID);
  });

  test.each<[string, ReactElement]>([
    ["a read-only file list", readOnlyField("files", [ID])],
    ["a file upload", upload("file", false)],
  ])("%s shows the file name", async (_name, element) => {
    const { container } = render(element);
    await waitFor(() => expect(container.textContent).toContain("floorplan.pdf"));
    expect(container.textContent).not.toContain(ID);
  });
});

describe("list file columns", () => {
  test("an image column shrinks to a cropped 64px-high thumbnail of the first variant", async () => {
    mountList({
      fields: {
        name: { type: "text", sortable: false },
        photo: { type: "image", variants: { thumb: {} } },
      },
      columns: ["name", "photo"],
      rows: [{ id: "r1", name: "Flat", photo: ID }],
    });
    await waitFor(() => expect(imageUrl()).toBe(`/api/files/${ID}/variant/thumb`));
    expect(document.body.textContent).not.toContain(ID);
    const isShrunk = (testId: string) => screen.getByTestId(testId).classList.contains("w-px");
    const parts = ["column-photo", "cell-r1-photo", "column-name", "cell-r1-name"];
    expect(parts.map(isShrunk)).toEqual([true, true, false, false]);
    const classes = [...(image()?.classList ?? [])];
    expect(classes).toEqual(expect.arrayContaining(["h-16", "max-w-24", "object-cover"]));
    expect(classes).not.toContain("object-contain");
  });

  test("a { format: 'file' } column renders the file name", async () => {
    mountList({
      fields: { doc: { type: "text" } },
      columns: [{ field: "doc", renderer: { format: "file" } }],
      rows: [{ id: "r1", doc: ID }],
    });
    await waitFor(() => expect(cellOf("r1", "doc").textContent).toBe("floorplan.pdf"));
  });
});

describe("file URLs from untrusted values", () => {
  test("ids and variants are encoded path segments", () => {
    expect(fileOriginalUrl(ID)).toBe(`/api/files/${ID}`);
    expect(fileOriginalUrl("a?b")).toBe("/api/files/a%3Fb");
    expect(fileVariantUrl(ID, "thumb")).toBe(`/api/files/${ID}/variant/thumb`);
    expect(fileVariantUrl(ID, "../x")).toBe(`/api/files/${ID}/variant/..%2Fx`);
  });

  test.each(["../x", "a?b", "a#b"])("the non-uuid id %p gives a placeholder, no request", (bad) => {
    const requests = stubFetch(() => Response.json({}));
    const { container } = render(
      <div>
        <FileThumbnail fileId={bad} variant="thumb" />
        <FileNameLink fileId={bad} fallbackLabel="Attached" />
      </div>,
    );
    expect(container.querySelector("img, a")).toBeNull();
    expect(container.textContent).toContain("Attached");
    expect(requests).toEqual([]);
  });
});
