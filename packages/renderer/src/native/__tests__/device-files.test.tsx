import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { FileUploadFailedError } from "../../file-upload.ts";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeInput } = await import("../input.tsx");
const { NativeFileValueList, NativePhotoGrid } = await import("../file-display.tsx");
const { NativeToastHost } = await import("../toast.tsx");
const { NativeFileServerContext } = await import("../file-server.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
type Controls = import("../system-controls.ts").NativeSystemControls;
type FileServer = import("../file-server.ts").NativeFileServer;
type DeviceFile = import("../system-controls.ts").DeviceFile;

afterEach(cleanup);

const AUTH_HEADERS = { Authorization: "Bearer secret" };

function fakeServer(overrides: Partial<FileServer> = {}): FileServer {
  return {
    upload: mock(async (file: DeviceFile) => `id-${file.name}`),
    fileUrl: (fileId, variant) =>
      `https://srv.test/api/files/${fileId}${variant === undefined ? "" : `/variant/${variant}`}`,
    serverUrl: (path) => `https://srv.test${path}`,
    headers: () => AUTH_HEADERS,
    fileMeta: async (fileId) => ({ fileName: `${fileId}.pdf`, mimeType: "application/pdf" }),
    ...overrides,
  };
}

function Wrapped({
  controls,
  server,
  children,
}: {
  readonly controls: Controls;
  readonly server: FileServer;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <SystemControlsContext value={controls}>
      <NativeFileServerContext value={server}>{children}</NativeFileServerContext>
    </SystemControlsContext>
  );
}

function FileHarness({
  kind,
  onChange,
  initial = null,
  extra,
}: {
  readonly kind: "file" | "image";
  readonly onChange: (next: string | null) => void;
  readonly initial?: string | null;
  readonly extra?: {
    readonly capture?: "environment" | "user";
    readonly imageVariant?: string;
    readonly accept?: readonly string[];
    readonly maxSize?: string;
  };
}): ReactNode {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <NativeInput
      kind={kind}
      id="f"
      name="f"
      value={value}
      {...extra}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

const StandInMenu: NonNullable<Controls["Menu"]> = ({ actions, onPick, children }) => (
  <div>
    {children}
    {actions.map((action) => (
      <button type="button" key={action.id} onClick={() => onPick(action.id)}>
        {`menu ${action.title}`}
      </button>
    ))}
  </div>
);

const PDF: DeviceFile = { uri: "file:///a.pdf", name: "a.pdf", mimeType: "application/pdf" };

const JPG: DeviceFile = { uri: "file:///p.jpg", name: "p.jpg", mimeType: "image/jpeg" };

type PickOptions = { readonly source: "camera" | "library" };
const imagePicker = (picked?: DeviceFile) => mock(async (_options: PickOptions) => picked);
const picking = (...files: DeviceFile[]): Controls => ({ pickDocuments: async () => files });

type HarnessProps = Omit<Parameters<typeof FileHarness>[0], "kind" | "onChange">;

function renderIn(controls: Controls, node: ReactNode, server: FileServer = fakeServer()) {
  return render(
    <Wrapped controls={controls} server={server}>
      {node}
    </Wrapped>,
  );
}

function renderField(
  kind: "file" | "image",
  controls: Controls,
  options: HarnessProps & { readonly server?: FileServer } = {},
) {
  const { server = fakeServer(), ...props } = options;
  const onChange = mock((_next: string | null) => {});
  const view = renderIn(
    controls,
    <FileHarness kind={kind} onChange={onChange} {...props} />,
    server,
  );
  return { server, onChange, user: userEvent.setup(), view };
}

const uploadErrors = async (field: string) =>
  (await screen.findByTestId(`${field}-upload-errors`)).textContent;
const click = (testId: string) => userEvent.setup().click(screen.getByTestId(testId));
const gone = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();
const noButton = () => expect(screen.queryByRole("button")).toBeNull();

function deferredUpload() {
  const upload = { finish: (_id: string) => {} };
  const server = fakeServer({
    upload: () =>
      new Promise<string>((resolve) => {
        upload.finish = resolve;
      }),
  });
  return { upload, server };
}

describe("file input", () => {
  test("a picked file is uploaded, its name shows, and removing clears the value", async () => {
    const { server, onChange } = renderField("file", picking(PDF));
    gone("f-file");
    await click("f-add");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("id-a.pdf"));
    expect(server.upload).toHaveBeenCalledWith(PDF, {
      entityType: undefined,
      entityId: undefined,
      fieldName: undefined,
      actionForm: undefined,
    });
    await screen.findByText("a.pdf");
    gone("f-add");
    await click("f-file-remove");
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText("a.pdf")).toBeNull();
    screen.getByTestId("f-add");
  });

  test("cancelling the picker uploads nothing and changes nothing", async () => {
    const { server, onChange } = renderField("file", picking());
    await click("f-add");
    expect(server.upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a file over the field's maxSize is refused with its name and the limit and never sent", async () => {
    const big: DeviceFile = { ...PDF, size: 11 * 1024 * 1024 };
    const { server, onChange } = renderField("file", picking(big), { extra: { maxSize: "10MB" } });
    await click("f-add");
    expect(await uploadErrors("f")).toBe(`${PDF.name}: File is too large (up to 10 MB per file)`);
    expect(server.upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a file that does not match accept is refused and never sent", async () => {
    const png: DeviceFile = { uri: "file:///a.png", name: "a.png", mimeType: "image/png" };
    const { server } = renderField("file", picking(png), { extra: { accept: ["pdf"] } });
    await click("f-add");
    expect(await uploadErrors("f")).toBe("a.png: File type not allowed");
    expect(server.upload).not.toHaveBeenCalled();
  });

  test("a 413 from the server reads as too large, with the limit", async () => {
    const server = fakeServer({
      upload: async () => {
        throw new FileUploadFailedError("upload failed (413)", false, 413);
      },
    });
    renderField("file", picking(PDF), { server, extra: { maxSize: "10MB" } });
    await click("f-add");
    expect(await uploadErrors("f")).toBe("File is too large (up to 10 MB per file)");
  });

  test("a refused upload shows the server's reason at the field and keeps the value", async () => {
    const server = fakeServer({
      upload: async () => {
        throw new FileUploadFailedError("file_too_large: 12 MB", true, 413);
      },
    });
    const { onChange } = renderField("file", picking(PDF), { server });
    await click("f-add");
    expect(await uploadErrors("f")).toBe("File is too large");
    expect(onChange).not.toHaveBeenCalled();
    gone("f-add-uploading");
  });

  test("a spinner replaces the plus while the upload runs", async () => {
    const { upload, server } = deferredUpload();
    renderField("file", picking(PDF), { server });
    await click("f-add");
    await screen.findByTestId("f-add-uploading");
    upload.finish("id-a.pdf");
    await screen.findByTestId("f-file");
    gone("f-add-uploading");
  });

  test("without a picker binding the stored file shows its name and no control", async () => {
    renderField("file", {}, { initial: "stored" });
    await screen.findByText("stored.pdf");
    noButton();
    gone("f-file-remove");
  });

  test("without a file server the stored file is read-only and no add control shows", () => {
    render(
      <SystemControlsContext value={picking(PDF)}>
        <FileHarness kind="file" onChange={() => {}} />
      </SystemControlsContext>,
    );
    gone("f-add");
  });

  test("a pick-only file input is left to the gap report, nothing is uploaded", () => {
    renderIn(
      picking(PDF),
      <NativeInput
        kind="file"
        id="f"
        name="f"
        value={null}
        onChange={() => {}}
        onFilesPicked={() => {}}
      />,
    );
    noButton();
  });
});

describe("image input", () => {
  test("a photo from the library is uploaded and previewed with the auth header", async () => {
    const headers = mock(() => AUTH_HEADERS);
    const pickImage = imagePicker(JPG);
    const { onChange, view } = renderField(
      "image",
      { pickImage },
      { server: fakeServer({ headers }), extra: { imageVariant: "thumb" } },
    );
    await click("f-library");
    expect(pickImage).toHaveBeenCalledWith({ source: "library" });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("id-p.jpg"));
    await waitFor(() =>
      expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
        "https://srv.test/api/files/id-p.jpg/variant/thumb",
      ),
    );
    expect(headers).toHaveBeenCalled();
  });

  test("a photo that does not match accept is refused and never sent", async () => {
    const { server, onChange } = renderField(
      "image",
      { pickImage: imagePicker(JPG) },
      { extra: { accept: ["png"] } },
    );
    await click("f-library");
    expect(await uploadErrors("f")).toBe("p.jpg: File type not allowed");
    expect(server.upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("without a file server the stored photo is read-only and no add control shows", () => {
    render(
      <SystemControlsContext value={{ pickImage: async () => undefined, Menu: StandInMenu }}>
        <FileHarness kind="image" onChange={() => {}} />
      </SystemControlsContext>,
    );
    gone("f-add");
    noButton();
  });

  test("while a photo uploads the system menu is gone, so no second pick can start", async () => {
    const { upload, server } = deferredUpload();
    const pickImage = imagePicker(JPG);
    renderField("image", { pickImage, Menu: StandInMenu }, { server });
    await userEvent.setup().click(screen.getByRole("button", { name: "menu Choose photo" }));
    await screen.findByTestId("f-add-uploading");
    expect(screen.queryByRole("button", { name: "menu Choose photo" })).toBeNull();
    expect(pickImage).toHaveBeenCalledTimes(1);
    upload.finish("id-p.jpg");
    await screen.findByTestId("f-file");
  });

  test("the camera is offered too", async () => {
    const pickImage = imagePicker();
    const extra = { capture: "environment" } as const;
    const { onChange } = renderField("image", { pickImage }, { extra });
    await click("f-camera");
    expect(pickImage).toHaveBeenCalledWith({ source: "camera" });
    expect(onChange).not.toHaveBeenCalled();
  });

  test("with a system menu one add row opens it with camera and library", async () => {
    const pickImage = imagePicker();
    renderField("image", { pickImage, Menu: StandInMenu });
    gone("f-camera");
    screen.getByTestId("f-add");
    await userEvent.setup().click(screen.getByRole("button", { name: "menu Take photo" }));
    expect(pickImage).toHaveBeenCalledWith({ source: "camera" });
  });
});

function DropzoneHarness({
  onChange,
  maxCount,
}: {
  readonly onChange: (next: readonly string[]) => void;
  readonly maxCount?: number;
}): ReactNode {
  const [value, setValue] = useState<readonly string[]>([]);
  return (
    <NativeInput
      kind="files-dropzone"
      id="d"
      name="d"
      value={value}
      maxCount={maxCount}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe("files dropzone input", () => {
  const A: DeviceFile = { uri: "file:///a", name: "a.pdf" };
  const B: DeviceFile = { uri: "file:///b", name: "b.pdf" };

  function renderDropzone(controls: Controls, maxCount?: number) {
    const onChange = mock((_next: readonly string[]) => {});
    renderIn(controls, <DropzoneHarness onChange={onChange} maxCount={maxCount} />);
    return onChange;
  }

  test("two picked files are uploaded in order and listed, each removable", async () => {
    const pickDocuments = mock(async (_options: { readonly multiple: boolean }) => [A, B]);
    const onChange = renderDropzone({ pickDocuments });
    await click("d-add");
    expect(pickDocuments).toHaveBeenCalledWith({ multiple: true });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(["id-a.pdf", "id-b.pdf"]));
    await screen.findByText("a.pdf");
    await screen.findByText("b.pdf");
    await click("d-file-id-a.pdf-remove");
    expect(onChange).toHaveBeenLastCalledWith(["id-b.pdf"]);
  });

  test("files beyond maxCount are refused with the limit shown", async () => {
    const onChange = renderDropzone(picking(A, B), 1);
    await click("d-add");
    expect(await uploadErrors("d")).toBe("At most 1 files");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(["id-a.pdf"]);
    gone("d-add");
  });
});

describe("file display", () => {
  const download = () => userEvent.setup().click(screen.getByRole("button", { name: /Download/ }));
  const imageSources = (container: HTMLElement) =>
    [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"));

  test("a stored file opens through the system with the auth headers", async () => {
    const openFile = mock(async (_file: { readonly url: string }) => {});
    renderIn({ openFile }, <NativeFileValueList fileIds={["f1"]} />);
    await screen.findByText("f1.pdf");
    await download();
    expect(openFile).toHaveBeenCalledWith({
      url: "https://srv.test/api/files/f1",
      headers: AUTH_HEADERS,
      name: "f1.pdf",
      mimeType: "application/pdf",
    });
  });

  test("a file that fails to open says so", async () => {
    const openFile = async (): Promise<void> => {
      throw new Error("offline");
    };
    render(
      <NativeToastHost>
        <Wrapped controls={{ openFile }} server={fakeServer()}>
          <NativeFileValueList fileIds={["f1"]} />
        </Wrapped>
      </NativeToastHost>,
    );
    await screen.findByText("f1.pdf");
    await download();
    await screen.findByText("Action failed");
    // Once in the row, once in the toast.
    expect(screen.getAllByText("f1.pdf")).toHaveLength(2);
  });

  test("without an open binding the names show and nothing is tappable", async () => {
    renderIn({}, <NativeFileValueList fileIds={["f1"]} />);
    await screen.findByText("f1.pdf");
    noButton();
  });

  test("the photo grid draws stored images from the server and linked ones from their url", () => {
    const tiles = [
      { id: "t1", imageId: "p1", title: "Front" },
      { id: "t2", imageUrl: "https://cdn.test/x.png", caption: "Linked" },
    ];
    const { container } = renderIn({}, <NativePhotoGrid tiles={tiles} />);
    expect(imageSources(container)).toEqual([
      "https://srv.test/api/files/p1",
      "https://cdn.test/x.png",
    ]);
    screen.getByText("Front");
    screen.getByText("Linked");
  });

  test("a same-origin image path resolves against the server, without a server it is dropped", () => {
    const tiles = [{ id: "t1", imageUrl: "/api/files/link/abc", caption: "Signed" }];
    const withServer = renderIn({}, <NativePhotoGrid tiles={tiles} />);
    expect(withServer.container.querySelector("img")?.getAttribute("src")).toBe(
      "https://srv.test/api/files/link/abc",
    );
    cleanup();
    const withoutServer = render(<NativePhotoGrid tiles={tiles} />);
    expect(withoutServer.container.querySelector("img")).toBeNull();
    screen.getByText("Signed");
  });
});
