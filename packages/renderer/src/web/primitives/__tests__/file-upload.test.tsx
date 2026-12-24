import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { type ComponentProps, type ReactElement, useState } from "react";
import { createSessionEndedSignal, SessionEndedSignalProvider } from "../../../index.ts";
import { withFiles } from "../../__tests__/_file-meta-stage.tsx";
import { Input } from "../../__tests__/_primitives-helpers.tsx";
import { fireEvent, render, screen, waitFor } from "../../__tests__/test-utils.tsx";
import { FileUploadInput } from "../file-upload.tsx";
import { FilesDropzoneInput } from "../files-dropzone.tsx";

const noop = () => {};
const SCREEN = "rental:screen:upload";
const FILE_ID = "11111111-2222-4333-8444-555555555555";

type Reply = { readonly status: number; readonly body: Record<string, unknown> };
const stored = (id: string): Reply => ({ status: 201, body: { id } });
const refused = (status: number, error: string): Reply => ({ status, body: { error } });

let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;
/** Answers to the next uploads, in order; afterwards every upload succeeds. */
let replies: Reply[];

beforeEach(() => {
  replies = [];
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => {
    const { status, body } = replies.shift() ?? stored("uploaded");
    return Response.json(body, { status });
  }) as unknown as typeof fetch);
});

afterEach(() => {
  fetchSpy.mockRestore();
});

/** The form of the nth upload request. */
function postedForm(index: number): FormData {
  const body = fetchSpy.mock.calls[index]?.[1]?.body;
  if (!(body instanceof FormData)) throw new Error(`expected a FormData body in request ${index}`);
  return body;
}

function fileInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("file input missing");
  return input;
}

const pick = (...files: File[]) => fireEvent.change(fileInput(), { target: { files } });
const pdf = (name: string) => new File(["%PDF"], name, { type: "application/pdf" });

function folderFile(): File {
  const file = new File(["x"], "a.txt");
  Object.defineProperty(file, "webkitRelativePath", { value: "dir/a.txt" });
  return file;
}

type UploadProps = Partial<ComponentProps<typeof FileUploadInput>>;

const upload = (props: UploadProps = {}) => (
  <FileUploadInput kind="file" id="doc" value={null} onChange={noop} {...props} />
);
const actionFormUpload = upload({ uploadActionForm: SCREEN, fieldName: "doc" });

describe("FileUploadInput", () => {
  // alt="" makes the <img> presentational (no role), so query the DOM directly.
  test.each<[string, string | undefined, string]>([
    ["the named variant", "thumb", `/api/files/${FILE_ID}/variant/thumb`],
    ["the original without a variant", undefined, `/api/files/${FILE_ID}`],
  ])("the image preview loads %s", (_name, imageVariant, src) => {
    const { container } = render(upload({ kind: "image", value: FILE_ID, imageVariant }));
    expect(container.querySelector("img")?.getAttribute("src")).toBe(src);
  });

  test.each<["environment" | undefined, string | null]>([
    ["environment", "environment"],
    [undefined, null],
  ])("capture %s puts the attribute %s on the file input", (capture, attribute) => {
    render(upload({ kind: "image", capture }));
    expect(fileInput().getAttribute("capture")).toBe(attribute);
  });

  test("buttons and the attached hint use the locale strings", () => {
    render(upload({ value: FILE_ID }));
    expect(screen.queryAllByRole("button", { name: "Change" })).toHaveLength(1);
    expect(screen.queryAllByRole("button", { name: "Remove" })).toHaveLength(1);
    expect(screen.queryAllByText("File attached")).toHaveLength(1);
  });

  test("a server error code shows translated text, never the raw server string", async () => {
    const rawServerMessage = "file_too_large: 12 bytes exceeds the limit of 10";
    replies = [refused(413, rawServerMessage)];
    render(actionFormUpload);
    pick(new File(["x"], "a.txt"));
    await screen.findByText("File is too large");
    expect(screen.queryByText(rawServerMessage, { exact: false })).toBeNull();
  });

  describe("posted upload", () => {
    const text = new File(["x"], "a.txt", { type: "text/plain" });

    function pickFor(props: UploadProps, file = text) {
      const onChange = mock();
      render(upload({ onChange, entityType: "order", fieldName: "doc", ...props }));
      pick(file);
      return onChange;
    }

    test("carries entityId next to entityType and fieldName when the prop is set", async () => {
      const onChange = pickFor({ entityId: "rec-1" });
      await waitFor(() => expect(onChange.mock.calls).toEqual([["uploaded"]]));
      expect(postedForm(0).get("entityId")).toBe("rec-1");
      expect(postedForm(0).get("entityType")).toBe("order");
      expect(postedForm(0).get("fieldName")).toBe("doc");
    });

    test("carries no entityId part without the prop", async () => {
      const onChange = pickFor({});
      await waitFor(() => expect(onChange.mock.calls).toEqual([["uploaded"]]));
      expect(postedForm(0).has("entityId")).toBe(false);
      expect(postedForm(0).get("entityType")).toBe("order");
    });

    test("lifts the claim handle instead of the id when the server issued one", async () => {
      const handle = `${FILE_ID}.${"A".repeat(43)}`;
      replies = [{ status: 201, body: { id: FILE_ID, handle } }];
      const png = new File(["x"], "a.png", { type: "image/png" });
      const onChange = pickFor({ kind: "image" }, png);
      await waitFor(() => expect(onChange.mock.calls).toEqual([[handle]]));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
  });
});

describe("picking files without uploading them", () => {
  const picker = { id: "pick", name: "pick", value: null, onChange: noop, testId: "pick" };

  test("directory makes a folder picker that hands the files to onFilesPicked", () => {
    const onFilesPicked = mock();
    render(upload({ directory: true, onFilesPicked }));
    expect(fileInput().hasAttribute("webkitdirectory")).toBe(true);
    expect(fileInput().multiple).toBe(true);
    pick(folderFile());
    expect(onFilesPicked).toHaveBeenCalledTimes(1);
    expect(onFilesPicked.mock.calls[0]?.[0][0].webkitRelativePath).toBe("dir/a.txt");
  });

  test("without directory the input has no webkitdirectory", () => {
    render(upload());
    expect(fileInput().hasAttribute("webkitdirectory")).toBe(false);
  });

  test("Input kind=file with directory: labelled button, derived testIds, no upload", () => {
    const onFilesPicked = mock();
    render(
      <Input
        kind="file"
        {...picker}
        directory
        pickLabel="Choose folder"
        onFilesPicked={onFilesPicked}
      />,
    );
    screen.getByText("Choose folder");
    screen.getByTestId("pick-pick");
    expect(screen.getByTestId("pick-input")).toBe(fileInput());
    expect(fileInput().hasAttribute("webkitdirectory")).toBe(true);
    pick(folderFile());
    expect(onFilesPicked.mock.calls[0]?.[0][0].webkitRelativePath).toBe("dir/a.txt");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("Input kind=file with multiple hands every picked file over", () => {
    const names: string[][] = [];
    render(
      <Input
        kind="file"
        {...picker}
        multiple
        onFilesPicked={(files) => names.push(files.map((file) => file.name))}
      />,
    );
    expect(fileInput().multiple).toBe(true);
    expect(fileInput().hasAttribute("webkitdirectory")).toBe(false);
    pick(new File(["a"], "a.jpg"), new File(["b"], "b.jpg"));
    expect(names).toEqual([["a.jpg", "b.jpg"]]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("Input kind=image without multiple picks a single file", () => {
    const onFilesPicked = mock();
    render(<Input kind="image" {...picker} onFilesPicked={onFilesPicked} />);
    expect(fileInput().multiple).toBe(false);
    pick(new File(["a"], "a.jpg"));
    expect(onFilesPicked.mock.calls[0]?.[0]).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("multiple without onFilesPicked has no effect", () => {
    render(<Input kind="file" {...picker} multiple />);
    expect(fileInput().multiple).toBe(false);
  });
});

type ZoneProps = Partial<Omit<ComponentProps<typeof FilesDropzoneInput>, "value">> & {
  readonly initial?: readonly string[];
};

/** Holds the value like a form does; "Reset" clears it from outside the dropzone. */
function Zone({ initial = [], onChange, ...props }: ZoneProps): ReactElement {
  const [value, setValue] = useState(initial);
  return (
    <>
      <FilesDropzoneInput
        id="belege"
        testId="zone"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
        accept={["pdf", "png"]}
        uploadActionForm={SCREEN}
        fieldName="belege"
        {...props}
      />
      <button type="button" onClick={() => setValue([])}>
        Reset
      </button>
    </>
  );
}

describe("FilesDropzoneInput", () => {
  /** Mounts the dropzone; the mock records every reported value. */
  function mountZone(props: ZoneProps = {}) {
    const onChange = mock();
    render(<Zone {...props} onChange={onChange} />);
    return onChange;
  }

  function removeFirstRow(): void {
    const [first] = screen.getAllByTestId("zone-remove");
    if (first === undefined) throw new Error("no row to remove");
    fireEvent.click(first);
  }

  test("the size limit hint spaces number and unit; the file input carries the testId", () => {
    mountZone({ maxSize: "10MB" });
    expect(screen.queryAllByText(/up to 10 MB per file/)).toHaveLength(1);
    expect(screen.getByTestId("zone-input")).toBe(fileInput());
  });

  test("uploads to the actionForm screen, not an entityType, and collects every id", async () => {
    const onChange = mountZone();
    replies = [stored("id-a"), stored("id-b")];
    pick(pdf("a.pdf"), pdf("b.pdf"));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(["id-a", "id-b"]));
    const targets = [postedForm(0), postedForm(1)].map((form) => ({
      actionForm: form.get("actionForm"),
      fieldName: form.get("fieldName"),
      hasEntityType: form.has("entityType"),
    }));
    const expected = { actionForm: SCREEN, fieldName: "belege", hasEntityType: false };
    expect(targets).toEqual([expected, expected]);
  });

  test("removing a row drops its id from the value", async () => {
    const onChange = mountZone();
    replies = [stored("id-a"), stored("id-b")];
    pick(pdf("a.pdf"), pdf("b.pdf"));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(["id-a", "id-b"]));
    removeFirstRow();
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(["id-b"]));
    expect(screen.queryByText("a.pdf")).toBeNull();
  });

  test("files already in the value show a row that can be removed", async () => {
    const onChange = mountZone({ initial: ["id-old-1", "id-old-2"] });
    screen.getByText("id-old-1");
    expect(screen.getAllByTestId("zone-row")).toHaveLength(2);
    removeFirstRow();
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(["id-old-2"]));
    expect(screen.queryByText("id-old-1")).toBeNull();
  });

  test("an upload next to existing files adds one row, not a duplicate id row", async () => {
    const onChange = mountZone({ initial: ["id-old"] });
    replies = [stored("id-new")];
    pick(pdf("a.pdf"));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(["id-old", "id-new"]));
    await waitFor(() => expect(screen.getAllByTestId("zone-row")).toHaveLength(2));
  });

  test("an external reset clears the value and every row", async () => {
    const onChange = mountZone();
    pick(pdf("a.pdf"));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(["uploaded"]));
    screen.getByText("a.pdf");
    fireEvent.click(screen.getByText("Reset"));
    await waitFor(() => expect(screen.queryByText("a.pdf")).toBeNull());
  });

  test("a server error code shows translated text, not the server string, adds no id", async () => {
    const onChange = mountZone();
    replies = [refused(400, "file_too_large: 12 MB exceeds the 10 MB limit")];
    pick(pdf("huge.pdf"));
    await screen.findByText("File is too large");
    expect(screen.queryByText(/12 MB/)).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a file of the wrong type is refused on the client with the type message", async () => {
    mountZone();
    pick(new File(["x"], "Mietvertrag.docx"));
    await screen.findByText("File type not allowed");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("maxCount refuses further files", async () => {
    const onChange = mountZone({ maxCount: 1 });
    pick(pdf("a.pdf"), pdf("b.pdf"));
    await screen.findByText("At most 1 files");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(["uploaded"]));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  describe("existing FileRef ids", () => {
    const GONE_ID = "99999999-2222-4333-8444-555555555555";
    withFiles({ [FILE_ID]: { fileName: "Mietvertrag.pdf" } });

    test("a known file shows its name, not the id", async () => {
      mountZone({ initial: [FILE_ID] });
      await screen.findByText("Mietvertrag.pdf");
      expect(screen.queryByText(FILE_ID)).toBeNull();
    });

    test("a file the server has no meta for shows a text, not an endless placeholder", async () => {
      mountZone({ initial: [GONE_ID] });
      await screen.findByText("File no longer available");
      expect(screen.queryByText("…")).toBeNull();
    });
  });
});

describe.each([
  ["FileUploadInput", actionFormUpload],
  ["FilesDropzoneInput", <Zone key="zone" />],
])("%s and an ended session", (_name, input) => {
  const unauthenticated: Reply = {
    status: 401,
    body: { error: "unauthenticated: sign in to upload files", code: "unauthenticated" },
  };

  test.each<[string, Reply, number]>([
    ["401 unauthenticated notifies the signal", unauthenticated, 1],
    ["403 forbidden does not", refused(403, "forbidden: no access to this form"), 0],
  ])("%s", async (_reply, reply, notifications) => {
    const signal = createSessionEndedSignal();
    const onSessionEnded = mock();
    signal.subscribe(onSessionEnded);
    replies = [reply];
    render(<SessionEndedSignalProvider signal={signal}>{input}</SessionEndedSignalProvider>);
    pick(pdf("a.pdf"));
    await screen.findAllByText("Failed");
    expect(onSessionEnded).toHaveBeenCalledTimes(notifications);
  });
});
