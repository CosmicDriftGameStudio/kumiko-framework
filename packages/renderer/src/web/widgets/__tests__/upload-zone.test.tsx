// UploadZone and FilePickButton: picked and dropped files, upload states, image resize.
import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import type { TrackFormUpload } from "../../../components/form-pending-uploads.tsx";
import { fireEvent, render, screen, waitFor } from "../../__tests__/test-utils.tsx";
import { FilePickButton } from "../file-pick-button.tsx";
import { UploadZone } from "../upload-zone.tsx";
import { pick, stubsRestoredAfterEach } from "./_widget-stage.tsx";

const stubProperty = stubsRestoredAfterEach();

type ZoneProps = Partial<ComponentProps<typeof UploadZone>>;

function renderZone(props: ZoneProps = {}) {
  const onUpload = mock(async (_uploaded: File) => {});
  render(<UploadZone title="Datei hochladen" onUpload={onUpload} testId="zone" {...props} />);
  return { onUpload, input: screen.getByTestId("zone-input") };
}

const drop = (file: File) =>
  fireEvent.drop(screen.getByTestId("zone-dropzone"), { dataTransfer: { files: [file] } });

const pdf = (name: string) => new File(["hi"], name, { type: "application/pdf" });

describe("UploadZone picking", () => {
  test("uploads a file and displays the done status", async () => {
    const { onUpload, input } = renderZone();
    const file = pdf("report.pdf");
    pick(input, file);
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
    expect(onUpload).toHaveBeenCalledWith(file);
    await screen.findByText("report.pdf");
    await screen.findByText("Uploaded");
  });

  test("shows the error message when onUpload throws", async () => {
    const onUpload = async () => {
      throw new Error("too_large");
    };
    pick(renderZone({ onUpload }).input, pdf("huge.pdf"));
    await screen.findByText("too_large");
    screen.getByText("Failed");
  });

  test("a non-Error throw shows the translated fallback, not the raw token", async () => {
    const onUpload = async () => {
      throw "upload_failed";
    };
    pick(renderZone({ onUpload }).input, pdf("huge.pdf"));
    // The sr-only status label and the visible error line both read "Failed".
    await waitFor(() => expect(screen.getAllByText("Failed").length).toBeGreaterThan(0));
    expect(screen.queryByText("upload_failed")).toBeNull();
  });

  test("multiple=false accepts only the first file", async () => {
    const { onUpload, input } = renderZone({ multiple: false });
    const first = new File(["a"], "a.pdf");
    pick(input, first, new File(["b"], "b.pdf"));
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
    expect(onUpload).toHaveBeenCalledWith(first);
  });

  test("resets the input after the upload batch", async () => {
    const { onUpload, input } = renderZone();
    // happy-dom never writes a value here, so only a spy on the setter proves the reset.
    const setValue = mock((_value: string) => {});
    Object.defineProperty(input, "value", { set: setValue, get: () => "", configurable: true });
    pick(input, new File(["a"], "a.pdf"));
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(setValue).toHaveBeenCalledWith(""));
  });

  test("several files get their own rows even without crypto.randomUUID", async () => {
    // randomUUID only exists in a secure context; a preview over plain HTTP in the LAN has none.
    stubProperty(crypto, "randomUUID", { value: undefined });
    const { onUpload, input } = renderZone();
    pick(input, new File(["a"], "a.pdf"), new File(["b"], "b.pdf"));
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(2));
    screen.getByText("a.pdf");
    screen.getByText("b.pdf");
    expect(screen.getAllByTestId("zone-row")).toHaveLength(2);
  });

  test("forwards capture to the file input", () => {
    const { input } = renderZone({ capture: "environment" });
    expect(input.getAttribute("capture")).toBe("environment");
  });
});

describe("UploadZone dropping", () => {
  test.each<[string, ZoneProps, File]>([
    ["without accept", {}, pdf("dropped.pdf")],
    ["matching accept", { accept: ["image/*"] }, new File(["hi"], "a.png", { type: "image/png" })],
  ])("a dropped file %s is uploaded", async (_case, props, file) => {
    const { onUpload } = renderZone(props);
    drop(file);
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
    expect(onUpload).toHaveBeenCalledWith(file);
  });

  test("a dropped file that does not match accept is rejected, not uploaded", async () => {
    const { onUpload } = renderZone({ accept: ["image/*"] });
    drop(pdf("dropped.pdf"));
    await screen.findByText("dropped.pdf");
    screen.getByText("File type not allowed");
    expect(onUpload).not.toHaveBeenCalled();
  });

  test("disabled prevents dropping", () => {
    const { onUpload } = renderZone({ disabled: true });
    drop(pdf("dropped.pdf"));
    expect(onUpload).not.toHaveBeenCalled();
  });

  test("dragging onto a child keeps the active state, leaving the zone resets it", () => {
    renderZone();
    const dropzone = screen.getByTestId("zone-dropzone");
    fireEvent.dragOver(dropzone, { dataTransfer: {} });
    expect(dropzone.className).toContain("border-primary");

    // happy-dom's DragEvent ignores `relatedTarget` in the init dict, so it is defined afterwards.
    const leaveTo = (relatedTarget: Element): void => {
      const event = new DragEvent("dragleave", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "relatedTarget", { value: relatedTarget, configurable: true });
      fireEvent(dropzone, event);
    };
    leaveTo(screen.getByText("Datei hochladen"));
    expect(dropzone.className).toContain("border-primary");
    leaveTo(document.body);
    expect(dropzone.className).not.toContain("border-primary");
  });
});

describe("UploadZone image resize", () => {
  class FakeOffscreenCanvas {
    getContext() {
      return { drawImage: () => {} };
    }
    convertToBlob() {
      return Promise.resolve(new Blob(["resized-bytes"], { type: "image/jpeg" }));
    }
  }

  test("tracking starts before the image resize finishes", async () => {
    stubProperty(globalThis, "OffscreenCanvas", { value: class {} });
    stubProperty(globalThis, "createImageBitmap", { value: () => new Promise(() => {}) });
    const trackedCalls = mock(() => {});
    const trackUpload: TrackFormUpload = (upload) => {
      trackedCalls();
      return upload();
    };
    const { onUpload, input } = renderZone({ trackUpload });
    pick(input, new File(["x"], "photo.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(trackedCalls).toHaveBeenCalledTimes(1));
    expect(onUpload).not.toHaveBeenCalled();
  });

  test("the resized image reaches onUpload, not the original file", async () => {
    stubProperty(globalThis, "OffscreenCanvas", { value: FakeOffscreenCanvas });
    stubProperty(globalThis, "createImageBitmap", {
      value: async () => ({ close: () => {}, height: 100, width: 100 }),
    });
    const { onUpload, input } = renderZone();
    // Far larger than the fake result: the re-encode is only taken when it is smaller.
    const file = new File(["x".repeat(2000)], "photo.jpg", { type: "image/jpeg" });
    pick(input, file);
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
    const [uploaded] = onUpload.mock.calls[0] ?? [];
    expect(uploaded?.size).toBe("resized-bytes".length);
    expect(uploaded?.size).not.toBe(file.size);
  });
});

describe("FilePickButton", () => {
  function renderButton(props: Partial<ComponentProps<typeof FilePickButton>> = {}) {
    const onFilesPicked = mock((_files: readonly File[]) => {});
    render(
      <FilePickButton onFilesPicked={onFilesPicked} testId="pick" {...props}>
        Choose
      </FilePickButton>,
    );
    return { onFilesPicked, input: screen.getByTestId("pick-input") };
  }

  test("accept and multiple reach the hidden input", () => {
    const { input } = renderButton({ accept: ["pdf", "text/csv"], multiple: true });
    expect(input.getAttribute("accept")).toBe(".pdf,text/csv");
    expect(input.hasAttribute("multiple")).toBe(true);
  });

  test("a picked file is handed to onFilesPicked", () => {
    const { onFilesPicked, input } = renderButton();
    const file = new File(["a"], "a.csv");
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFilesPicked).toHaveBeenCalledTimes(1);
    expect(onFilesPicked.mock.calls[0]?.[0]).toEqual([file]);
  });

  test("an empty selection does not call onFilesPicked", () => {
    const { onFilesPicked, input } = renderButton();
    fireEvent.change(input, { target: { files: [] } });
    expect(onFilesPicked).not.toHaveBeenCalled();
  });

  test("clicking the button clicks the hidden input", () => {
    const { input } = renderButton();
    const onInputClick = mock(() => {});
    input.addEventListener("click", onInputClick);
    fireEvent.click(screen.getByTestId("pick"));
    expect(onInputClick).toHaveBeenCalledTimes(1);
  });
});
