import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { fireEvent, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { PickedFile } from "../../../index.ts";
import { createSessionEndedSignal, SessionEndedSignalProvider } from "../../../index.ts";
import { render } from "../../__tests__/test-utils.tsx";
import { FileUploadInput } from "../file-upload.tsx";
import { defaultPrimitives } from "../index.tsx";

const { Input } = defaultPrimitives;
const noop = () => {};
const FILE_ID = "11111111-2222-4333-8444-555555555555";

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;

afterEach(() => {
  fetchSpy?.mockRestore();
});

function mockFetch(status: number, body: Record<string, unknown> | null = null) {
  fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(body === null ? null : JSON.stringify(body), { status }),
  );
  return fetchSpy;
}

type UploadProps = Partial<ComponentProps<typeof FileUploadInput>>;

function upload(props: UploadProps = {}) {
  return <FileUploadInput kind="file" id="doc" value={null} onChange={noop} {...props} />;
}

function fileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("file input missing");
  return input;
}

function inputElement(element: HTMLElement): HTMLInputElement {
  if (!(element instanceof HTMLInputElement)) throw new Error("expected an input element");
  return element;
}

const pick = (input: HTMLElement, ...files: File[]) =>
  fireEvent.change(input, { target: { files } });

function folderFile(): File {
  const file = new File(["x"], "a.txt");
  Object.defineProperty(file, "webkitRelativePath", { value: "dir/a.txt" });
  return file;
}

// alt="" makes the <img> presentational (no role), so query the DOM directly.
describe("FileUploadInput — image variant preview src", () => {
  test.each<[string, string | undefined, string]>([
    [
      "with imageVariant set, the <img> src requests the named variant",
      "thumb",
      `/api/files/${FILE_ID}/variant/thumb`,
    ],
    ["without imageVariant, the <img> src loads the original", undefined, `/api/files/${FILE_ID}`],
  ])("%s", (_name, imageVariant, src) => {
    const { container } = render(upload({ kind: "image", value: FILE_ID, imageVariant }));
    expect(container.querySelector("img")?.getAttribute("src")).toBe(src);
  });
});

describe("FileUploadInput — camera capture", () => {
  test.each<[string, "environment" | undefined, string | null]>([
    [
      "with capture set, the <input type=file> carries the capture attribute",
      "environment",
      "environment",
    ],
    ["without capture, the <input type=file> has no capture attribute", undefined, null],
  ])("%s", (_name, capture, attribute) => {
    const { container } = render(upload({ kind: "image", capture }));
    expect(fileInput(container).getAttribute("capture")).toBe(attribute);
  });
});

describe("FileUploadInput — directory mode", () => {
  test("directory sets webkitdirectory + multiple and hands the files to onFilesPicked", () => {
    const picked: File[][] = [];
    const { container } = render(
      upload({ directory: true, onFilesPicked: (files) => picked.push([...files]) }),
    );
    const input = fileInput(container);
    expect(input.hasAttribute("webkitdirectory")).toBe(true);
    expect(input.multiple).toBe(true);
    pick(input, folderFile());
    expect(picked).toHaveLength(1);
    expect(picked[0]?.[0]?.webkitRelativePath).toBe("dir/a.txt");
  });

  test("without directory the input has no webkitdirectory", () => {
    const { container } = render(upload());
    expect(fileInput(container).hasAttribute("webkitdirectory")).toBe(false);
  });
});

describe("Input kind=file — folder picker through the primitive", () => {
  test("directory + pickLabel + testId: labelled button, derived testIds, files delivered, no upload", () => {
    const picked: (readonly PickedFile[])[] = [];
    const spy = mockFetch(500);
    const { getByTestId, getByText } = render(
      <Input
        kind="file"
        id="folder"
        name="folder"
        value={null}
        onChange={noop}
        directory
        pickLabel="Choose folder"
        testId="studio-folder"
        onFilesPicked={(files) => picked.push(files)}
      />,
    );
    getByText("Choose folder");
    getByTestId("studio-folder-pick");
    const input = getByTestId("studio-folder-input");
    expect(input.hasAttribute("webkitdirectory")).toBe(true);
    pick(input, folderFile());
    expect(picked[0]?.[0]?.webkitRelativePath).toBe("dir/a.txt");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("Input kind=file — pick-only without directory", () => {
  test("onFilesPicked with multiple hands every picked file over and uploads nothing", () => {
    const picked: (readonly PickedFile[])[] = [];
    const spy = mockFetch(500);
    const { getByTestId } = render(
      <Input
        kind="file"
        id="gallery"
        name="gallery"
        value={null}
        onChange={noop}
        multiple
        testId="gallery"
        onFilesPicked={(files) => picked.push(files)}
      />,
    );
    const input = inputElement(getByTestId("gallery-input"));
    expect(input.multiple).toBe(true);
    expect(input.hasAttribute("webkitdirectory")).toBe(false);
    pick(input, new File(["a"], "a.jpg"), new File(["b"], "b.jpg"));
    expect(picked[0]?.map((f) => f.name)).toEqual(["a.jpg", "b.jpg"]);
    expect(spy).not.toHaveBeenCalled();
  });

  test("onFilesPicked without multiple picks a single file and uploads nothing", () => {
    const picked: (readonly PickedFile[])[] = [];
    const spy = mockFetch(500);
    const { getByTestId } = render(
      <Input
        kind="image"
        id="single"
        name="single"
        value={null}
        onChange={noop}
        testId="single"
        onFilesPicked={(files) => picked.push(files)}
      />,
    );
    const input = inputElement(getByTestId("single-input"));
    expect(input.multiple).toBe(false);
    pick(input, new File(["a"], "a.jpg"));
    expect(picked[0]?.length).toBe(1);
    expect(spy).not.toHaveBeenCalled();
  });

  test("multiple without onFilesPicked has no effect", () => {
    const { getByTestId } = render(
      <Input kind="file" id="m" name="m" value={null} onChange={noop} multiple testId="m" />,
    );
    expect(inputElement(getByTestId("m-input")).multiple).toBe(false);
  });
});

describe("FileUploadInput — translated labels", () => {
  test("buttons and the attached hint use the locale strings", () => {
    const { getByRole, getByText } = render(upload({ value: FILE_ID }));
    getByRole("button", { name: "Change" });
    getByRole("button", { name: "Remove" });
    getByText("File attached");
  });
});

describe("FileUploadInput — upload POST body", () => {
  function uploadFile(props: UploadProps, file: File) {
    const uploaded: (string | null)[] = [];
    const { container } = render(
      upload({
        onChange: (id) => uploaded.push(id),
        entityType: "order",
        fieldName: "doc",
        ...props,
      }),
    );
    pick(fileInput(container), file);
    return uploaded;
  }

  async function pickFileAndReadPostedBody(props: UploadProps): Promise<FormData> {
    const spy = mockFetch(200, { id: "new-file" });
    const uploaded = uploadFile(props, new File(["x"], "a.txt", { type: "text/plain" }));
    await waitFor(() => expect(uploaded).toEqual(["new-file"]));
    const body = spy.mock.calls[0]?.[1]?.body;
    if (!(body instanceof FormData)) throw new Error("expected a FormData body");
    return body;
  }

  test("posts entityId next to entityType/fieldName when the prop is set", async () => {
    const body = await pickFileAndReadPostedBody({ entityId: "rec-1" });
    expect(body.get("entityId")).toBe("rec-1");
    expect(body.get("entityType")).toBe("order");
    expect(body.get("fieldName")).toBe("doc");
  });

  test("posts no entityId part without the prop", async () => {
    const body = await pickFileAndReadPostedBody({});
    expect(body.has("entityId")).toBe(false);
    expect(body.get("entityType")).toBe("order");
  });

  test("lifts the claim handle instead of the id when the server issued one", async () => {
    const handle = `${FILE_ID}.${"A".repeat(43)}`;
    const spy = mockFetch(201, { id: FILE_ID, handle });
    const uploaded = uploadFile({ kind: "image" }, new File(["x"], "a.png", { type: "image/png" }));
    await waitFor(() => expect(uploaded).toEqual([handle]));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

const actionFormUpload = () =>
  upload({ uploadActionForm: "rental:screen:upload", fieldName: "doc" });

describe("FileUploadInput — upload failure", () => {
  test("shows the translated text for a server error code, never the raw server string", async () => {
    const rawServerMessage = "file_too_large: 12 bytes exceeds the limit of 10";
    mockFetch(413, { error: rawServerMessage });
    const { container, findByText, queryByText } = render(actionFormUpload());
    pick(fileInput(container), new File(["x"], "a.txt"));
    await findByText("File is too large");
    expect(queryByText(rawServerMessage, { exact: false })).toBeNull();
  });
});

describe("FileUploadInput — ended session", () => {
  test.each<[string, number, Record<string, unknown>, number]>([
    [
      "401 unauthenticated notifies the session-ended signal",
      401,
      { error: "unauthenticated: sign in to upload files", code: "unauthenticated" },
      1,
    ],
    ["403 forbidden does not", 403, { error: "forbidden: no access to this form" }, 0],
  ])("%s", async (_name, status, body, expected) => {
    mockFetch(status, body);
    const signal = createSessionEndedSignal();
    let notified = 0;
    signal.subscribe(() => {
      notified += 1;
    });
    const { container } = render(
      <SessionEndedSignalProvider signal={signal}>{actionFormUpload()}</SessionEndedSignalProvider>,
    );
    pick(fileInput(container), new File(["x"], "a.txt"));
    await waitFor(() => expect(container.querySelector("span.text-destructive")).not.toBeNull());
    expect(notified).toBe(expected);
  });
});
