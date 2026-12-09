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

describe("file input", () => {
  test("a picked file is uploaded, its name shows, and removing clears the value", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    const onChange = mock((_next: string | null) => {});
    const pickDocuments = mock(async () => [PDF]);
    render(
      <Wrapped controls={{ pickDocuments }} server={server}>
        <FileHarness kind="file" onChange={onChange} />
      </Wrapped>,
    );
    expect(screen.queryByTestId("f-file")).toBeNull();
    await user.click(screen.getByTestId("f-add"));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("id-a.pdf"));
    expect(server.upload).toHaveBeenCalledWith(PDF, {
      entityType: undefined,
      entityId: undefined,
      fieldName: undefined,
      actionForm: undefined,
    });
    await screen.findByText("a.pdf");
    expect(screen.queryByTestId("f-add")).toBeNull();
    await user.click(screen.getByTestId("f-file-remove"));
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText("a.pdf")).toBeNull();
    screen.getByTestId("f-add");
  });

  test("cancelling the picker uploads nothing and changes nothing", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    const onChange = mock((_next: string | null) => {});
    render(
      <Wrapped controls={{ pickDocuments: async () => [] }} server={server}>
        <FileHarness kind="file" onChange={onChange} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("f-add"));
    expect(server.upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a file over the field's maxSize is refused with its name and the limit and never sent", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    const onChange = mock((_next: string | null) => {});
    const big: DeviceFile = { ...PDF, size: 11 * 1024 * 1024 };
    render(
      <Wrapped controls={{ pickDocuments: async () => [big] }} server={server}>
        <FileHarness kind="file" onChange={onChange} extra={{ maxSize: "10MB" }} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("f-add"));
    expect((await screen.findByTestId("f-upload-errors")).textContent).toBe(
      `${PDF.name}: File is too large (up to 10 MB per file)`,
    );
    expect(server.upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a file that does not match accept is refused and never sent", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    const png: DeviceFile = { uri: "file:///a.png", name: "a.png", mimeType: "image/png" };
    render(
      <Wrapped controls={{ pickDocuments: async () => [png] }} server={server}>
        <FileHarness kind="file" onChange={() => {}} extra={{ accept: ["pdf"] }} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("f-add"));
    expect((await screen.findByTestId("f-upload-errors")).textContent).toBe(
      "a.png: File type not allowed",
    );
    expect(server.upload).not.toHaveBeenCalled();
  });

  test("a 413 from the server reads as too large, with the limit", async () => {
    const user = userEvent.setup();
    const server = fakeServer({
      upload: async () => {
        throw new FileUploadFailedError("upload failed (413)", false, 413);
      },
    });
    render(
      <Wrapped controls={{ pickDocuments: async () => [PDF] }} server={server}>
        <FileHarness kind="file" onChange={() => {}} extra={{ maxSize: "10MB" }} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("f-add"));
    expect((await screen.findByTestId("f-upload-errors")).textContent).toBe(
      "File is too large (up to 10 MB per file)",
    );
  });

  test("a refused upload shows the server's reason at the field and keeps the value", async () => {
    const user = userEvent.setup();
    const server = fakeServer({
      upload: async () => {
        throw new FileUploadFailedError("file_too_large: 12 MB", true, 413);
      },
    });
    const onChange = mock((_next: string | null) => {});
    render(
      <Wrapped controls={{ pickDocuments: async () => [PDF] }} server={server}>
        <FileHarness kind="file" onChange={onChange} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("f-add"));
    expect((await screen.findByTestId("f-upload-errors")).textContent).toBe("File is too large");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("f-add-uploading")).toBeNull();
  });

  test("a spinner replaces the plus while the upload runs", async () => {
    const user = userEvent.setup();
    let finish: (id: string) => void = () => {};
    const server = fakeServer({
      upload: () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    });
    render(
      <Wrapped controls={{ pickDocuments: async () => [PDF] }} server={server}>
        <FileHarness kind="file" onChange={() => {}} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("f-add"));
    await screen.findByTestId("f-add-uploading");
    finish("id-a.pdf");
    await screen.findByTestId("f-file");
    expect(screen.queryByTestId("f-add-uploading")).toBeNull();
  });

  test("without a picker binding the stored file shows its name and no control", async () => {
    render(
      <Wrapped controls={{}} server={fakeServer()}>
        <FileHarness kind="file" onChange={() => {}} initial="stored" />
      </Wrapped>,
    );
    await screen.findByText("stored.pdf");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByTestId("f-file-remove")).toBeNull();
  });

  test("without a file server the stored file is read-only and no add control shows", () => {
    render(
      <SystemControlsContext value={{ pickDocuments: async () => [PDF] }}>
        <FileHarness kind="file" onChange={() => {}} />
      </SystemControlsContext>,
    );
    expect(screen.queryByTestId("f-add")).toBeNull();
  });

  test("a pick-only file input is left to the gap report, nothing is uploaded", () => {
    render(
      <Wrapped controls={{ pickDocuments: async () => [PDF] }} server={fakeServer()}>
        <NativeInput
          kind="file"
          id="f"
          name="f"
          value={null}
          onChange={() => {}}
          onFilesPicked={() => {}}
        />
      </Wrapped>,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("image input", () => {
  test("a photo from the library is uploaded and previewed with the auth header", async () => {
    const user = userEvent.setup();
    const headers = mock(() => AUTH_HEADERS);
    const server = fakeServer({ headers });
    const onChange = mock((_next: string | null) => {});
    const pickImage = mock(async (_options: { readonly source: "camera" | "library" }) => ({
      uri: "file:///p.jpg",
      name: "p.jpg",
      mimeType: "image/jpeg",
    }));
    const { container } = render(
      <Wrapped controls={{ pickImage }} server={server}>
        <FileHarness kind="image" onChange={onChange} extra={{ imageVariant: "thumb" }} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("f-library"));
    expect(pickImage).toHaveBeenCalledWith({ source: "library" });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("id-p.jpg"));
    await waitFor(() =>
      expect(container.querySelector("img")?.getAttribute("src")).toBe(
        "https://srv.test/api/files/id-p.jpg/variant/thumb",
      ),
    );
    expect(headers).toHaveBeenCalled();
  });

  test("a photo that does not match accept is refused and never sent", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    const onChange = mock((_next: string | null) => {});
    const pickImage = mock(async (_options: { readonly source: "camera" | "library" }) => ({
      uri: "file:///p.jpg",
      name: "p.jpg",
      mimeType: "image/jpeg",
    }));
    render(
      <Wrapped controls={{ pickImage }} server={server}>
        <FileHarness kind="image" onChange={onChange} extra={{ accept: ["png"] }} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("f-library"));
    expect((await screen.findByTestId("f-upload-errors")).textContent).toBe(
      "p.jpg: File type not allowed",
    );
    expect(server.upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("without a file server the stored photo is read-only and no add control shows", () => {
    render(
      <SystemControlsContext value={{ pickImage: async () => undefined, Menu: StandInMenu }}>
        <FileHarness kind="image" onChange={() => {}} />
      </SystemControlsContext>,
    );
    expect(screen.queryByTestId("f-add")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("while a photo uploads the system menu is gone, so no second pick can start", async () => {
    const user = userEvent.setup();
    let finish: (id: string) => void = () => {};
    const server = fakeServer({
      upload: () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    });
    const pickImage = mock(async (_options: { readonly source: "camera" | "library" }) => ({
      uri: "file:///p.jpg",
      name: "p.jpg",
      mimeType: "image/jpeg",
    }));
    render(
      <Wrapped controls={{ pickImage, Menu: StandInMenu }} server={server}>
        <FileHarness kind="image" onChange={() => {}} />
      </Wrapped>,
    );
    await user.click(screen.getByRole("button", { name: "menu Choose photo" }));
    await screen.findByTestId("f-add-uploading");
    expect(screen.queryByRole("button", { name: "menu Choose photo" })).toBeNull();
    expect(pickImage).toHaveBeenCalledTimes(1);
    finish("id-p.jpg");
    await screen.findByTestId("f-file");
  });

  test("the camera is offered too", async () => {
    const user = userEvent.setup();
    const pickImage = mock(
      async (_options: { readonly source: "camera" | "library" }) => undefined,
    );
    const onChange = mock((_next: string | null) => {});
    render(
      <Wrapped controls={{ pickImage }} server={fakeServer()}>
        <FileHarness kind="image" onChange={onChange} extra={{ capture: "environment" }} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("f-camera"));
    expect(pickImage).toHaveBeenCalledWith({ source: "camera" });
    expect(onChange).not.toHaveBeenCalled();
  });

  test("with a system menu one add row opens it with camera and library", async () => {
    const user = userEvent.setup();
    const pickImage = mock(
      async (_options: { readonly source: "camera" | "library" }) => undefined,
    );
    render(
      <Wrapped controls={{ pickImage, Menu: StandInMenu }} server={fakeServer()}>
        <FileHarness kind="image" onChange={() => {}} />
      </Wrapped>,
    );
    expect(screen.queryByTestId("f-camera")).toBeNull();
    screen.getByTestId("f-add");
    await user.click(screen.getByRole("button", { name: "menu Take photo" }));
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

  test("two picked files are uploaded in order and listed, each removable", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: readonly string[]) => {});
    const pickDocuments = mock(async (_options: { readonly multiple: boolean }) => [A, B]);
    render(
      <Wrapped controls={{ pickDocuments }} server={fakeServer()}>
        <DropzoneHarness onChange={onChange} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("d-add"));
    expect(pickDocuments).toHaveBeenCalledWith({ multiple: true });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(["id-a.pdf", "id-b.pdf"]));
    await screen.findByText("a.pdf");
    await screen.findByText("b.pdf");
    await user.click(screen.getByTestId("d-file-id-a.pdf-remove"));
    expect(onChange).toHaveBeenLastCalledWith(["id-b.pdf"]);
  });

  test("files beyond maxCount are refused with the limit shown", async () => {
    const user = userEvent.setup();
    const onChange = mock((_next: readonly string[]) => {});
    render(
      <Wrapped controls={{ pickDocuments: async () => [A, B] }} server={fakeServer()}>
        <DropzoneHarness onChange={onChange} maxCount={1} />
      </Wrapped>,
    );
    await user.click(screen.getByTestId("d-add"));
    expect((await screen.findByTestId("d-upload-errors")).textContent).toBe("At most 1 files");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(["id-a.pdf"]);
    expect(screen.queryByTestId("d-add")).toBeNull();
  });
});

describe("file display", () => {
  test("a stored file opens through the system with the auth headers", async () => {
    const user = userEvent.setup();
    const openFile = mock(async (_file: { readonly url: string }) => {});
    render(
      <Wrapped controls={{ openFile }} server={fakeServer()}>
        <NativeFileValueList fileIds={["f1"]} />
      </Wrapped>,
    );
    await screen.findByText("f1.pdf");
    await user.click(screen.getByRole("button", { name: /Download/ }));
    expect(openFile).toHaveBeenCalledWith({
      url: "https://srv.test/api/files/f1",
      headers: AUTH_HEADERS,
      name: "f1.pdf",
      mimeType: "application/pdf",
    });
  });

  test("a file that fails to open says so", async () => {
    const user = userEvent.setup();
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
    await user.click(screen.getByRole("button", { name: /Download/ }));
    await screen.findByText("Action failed");
    // Once in the row, once in the toast.
    expect(screen.getAllByText("f1.pdf")).toHaveLength(2);
  });

  test("without an open binding the names show and nothing is tappable", async () => {
    render(
      <Wrapped controls={{}} server={fakeServer()}>
        <NativeFileValueList fileIds={["f1"]} />
      </Wrapped>,
    );
    await screen.findByText("f1.pdf");
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("the photo grid draws stored images from the server and linked ones from their url", () => {
    const { container } = render(
      <Wrapped controls={{}} server={fakeServer()}>
        <NativePhotoGrid
          tiles={[
            { id: "t1", imageId: "p1", title: "Front" },
            { id: "t2", imageUrl: "https://cdn.test/x.png", caption: "Linked" },
          ]}
        />
      </Wrapped>,
    );
    const sources = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(sources).toEqual(["https://srv.test/api/files/p1", "https://cdn.test/x.png"]);
    screen.getByText("Front");
    screen.getByText("Linked");
  });

  test("a same-origin image path resolves against the server, without a server it is dropped", () => {
    const tiles = [{ id: "t1", imageUrl: "/api/files/link/abc", caption: "Signed" }];
    const withServer = render(
      <Wrapped controls={{}} server={fakeServer()}>
        <NativePhotoGrid tiles={tiles} />
      </Wrapped>,
    );
    expect(withServer.container.querySelector("img")?.getAttribute("src")).toBe(
      "https://srv.test/api/files/link/abc",
    );
    cleanup();
    const withoutServer = render(<NativePhotoGrid tiles={tiles} />);
    expect(withoutServer.container.querySelector("img")).toBeNull();
    screen.getByText("Signed");
  });
});
