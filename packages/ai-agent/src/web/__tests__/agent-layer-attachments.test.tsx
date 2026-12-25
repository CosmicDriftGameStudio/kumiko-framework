// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { afterEach, beforeEach, describe, expect, jest, mock, setSystemTime, test } from "bun:test";
import { documentExtractEntity } from "@cosmicdrift/kumiko-bundled-features/document-ingest-foundation";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AttachmentPolicy } from "../../attachments.ts";
import { ATTACH_QN, ATTACHMENT_STATUS_QN, INGEST_FAILURE_REASON } from "../../attachments.ts";
import { ATTACHMENT_READING_TIMEOUT_MS } from "../../lib/attachment-state.ts";
import { ATTACHMENT_STATUS_FALLBACK_POLL_MS } from "../use-agent-attachments.ts";
import {
  createLiveFeed,
  englishText,
  makeDispatcher,
  renderAgentTree,
  resetBrowserStorage,
  type StreamCall,
  UPLOADED_FILE_REF_ID,
  uploadedFileResponse,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

// Longer than the renderer's live-refetch coalescing window.
const LIVE_SIGNAL_SETTLE_MS = 1_000;

// A document-ingest-delivered attachment (e.g. .docx) must gate Send until
// its extract is ready — this pins the client-side half of that gate
// (attachment-store.ts/attachment-status query cover the server half).
describe("AgentLayer — document-ingest attachment gates Send while reading", () => {
  const DOCX_POLICY: AttachmentPolicy = {
    enabled: true,
    types: [
      {
        extension: "docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        maxBytes: 18 * 1024 * 1024,
        delivery: "ingest",
      },
    ],
    maxAttachmentsPerConversation: 10,
    maxBytesPerConversation: 18 * 1024 * 1024,
  };

  let originalFetch: typeof fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      mock(async () => uploadedFileResponse()),
      { preconnect: originalFetch.preconnect },
    );
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  async function uploadDocx(layer: HTMLElement): Promise<void> {
    fireEvent.click(within(layer).getByTestId("ai-agent-attach-toggle"));
    const input = await within(layer).findByTestId("ai-agent-attach-zone-input");
    const file = new File(["fake"], "resume.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    fireEvent.change(input);
  }

  test("Send stays disabled and a reading indicator shows right after an ingest upload completes", async () => {
    const attachmentRef = {
      id: "attach-docx-1",
      fileName: "resume.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 4321,
    };
    const { dispatcher } = makeDispatcher({
      attachmentPolicy: DOCX_POLICY,
      attachmentStatusEntries: [{ id: attachmentRef.id, delivery: "ingest", state: "reading" }],
      writeResult: { isSuccess: true, data: attachmentRef },
    });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await uploadDocx(layer);

    await waitFor(() => {
      expect(within(layer).getByTestId("ai-agent-attach-reading").textContent).toBe(
        englishText("ai-agent:ui.attachReading"),
      );
    });
    expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(true);
  });

  test("Send re-enables once the extract turns ready", async () => {
    const attachmentRef = {
      id: "attach-docx-2",
      fileName: "resume.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 4321,
    };
    const { dispatcher, writeCalls } = makeDispatcher({
      attachmentPolicy: DOCX_POLICY,
      attachmentStatusEntries: [{ id: attachmentRef.id, delivery: "ingest", state: "ready" }],
      writeResult: { isSuccess: true, data: attachmentRef },
    });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await uploadDocx(layer);

    // Waits for the upload itself to land first — otherwise the Send-enabled
    // check below would trivially pass on the pre-upload state (no
    // attachment yet at all) instead of on the actual ready transition.
    await waitFor(() => {
      expect(within(layer).getByTestId("ai-agent-attach-count").textContent).toBe("1");
    });
    await waitFor(() => {
      expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(
        false,
      );
      expect(within(layer).queryByTestId("ai-agent-attach-reading")).toBeNull();
    });
    const attachCall = writeCalls.find((call) => call.type === ATTACH_QN);
    expect(attachCall?.payload).toMatchObject({ fileRefId: UPLOADED_FILE_REF_ID });
  });

  const advanceClock = (ms: number) =>
    act(async () => {
      jest.advanceTimersByTime(ms);
      for (let tick = 0; tick < 20; tick++) await Promise.resolve();
    });

  const docxRef = (id: string) => ({
    id,
    fileName: "resume.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size: 4321,
  });

  test("a document extract signal refreshes the status, Send re-enables and an idle composer sends no requests", async () => {
    jest.useFakeTimers();
    try {
      const attachmentRef = docxRef("attach-docx-live");
      const { dispatcher, queryCalls } = makeDispatcher({
        attachmentPolicy: DOCX_POLICY,
        attachmentStatusEntries: (statusQueryNumber) => [
          {
            id: attachmentRef.id,
            delivery: "ingest",
            state: statusQueryNumber < 2 ? "reading" : "ready",
          },
        ],
        writeResult: { isSuccess: true, data: attachmentRef },
      });
      const statusQueryCount = (): number =>
        queryCalls.filter((call) => call.type === ATTACHMENT_STATUS_QN).length;
      const feed = createLiveFeed();
      renderAgentTree(
        dispatcher,
        [
          {
            featureName: "ai-agent",
            entities: {},
            screens: [],
            queryLiveEntities: { [ATTACHMENT_STATUS_QN]: [documentExtractEntity.name] },
          },
        ],
        { liveFeed: feed.subscribe },
      );

      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      await uploadDocx(layer);
      await waitFor(() => {
        within(layer).getByTestId("ai-agent-attach-reading");
      });
      expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(true);
      const queriesWhileReading = statusQueryCount();

      await advanceClock(LIVE_SIGNAL_SETTLE_MS * 10);
      expect(statusQueryCount()).toBe(queriesWhileReading);

      feed.emit(documentExtractEntity.name);
      await advanceClock(LIVE_SIGNAL_SETTLE_MS);

      await waitFor(() => {
        expect(within(layer).queryByTestId("ai-agent-attach-reading")).toBeNull();
        expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(
          false,
        );
      });
      const queriesWhenReady = statusQueryCount();
      expect(queriesWhenReady).toBe(queriesWhileReading + 1);

      await advanceClock(LIVE_SIGNAL_SETTLE_MS * 10);
      expect(statusQueryCount()).toBe(queriesWhenReady);
    } finally {
      jest.useRealTimers();
    }
  });

  test("a signal whose status request fails does not block Send for good: the fallback refresh frees it", async () => {
    jest.useFakeTimers();
    try {
      const attachmentRef = docxRef("attach-docx-fallback");
      const { dispatcher, queryCalls } = makeDispatcher({
        attachmentPolicy: DOCX_POLICY,
        attachmentStatusEntries: (statusQueryNumber) => {
          if (statusQueryNumber === 2) throw new Error("status request failed");
          return [
            {
              id: attachmentRef.id,
              delivery: "ingest",
              state: statusQueryNumber < 2 ? "reading" : "ready",
            },
          ];
        },
        writeResult: { isSuccess: true, data: attachmentRef },
      });
      const statusQueryCount = (): number =>
        queryCalls.filter((call) => call.type === ATTACHMENT_STATUS_QN).length;
      const feed = createLiveFeed();
      renderAgentTree(
        dispatcher,
        [
          {
            featureName: "ai-agent",
            entities: {},
            screens: [],
            queryLiveEntities: { [ATTACHMENT_STATUS_QN]: [documentExtractEntity.name] },
          },
        ],
        { liveFeed: feed.subscribe },
      );

      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      await uploadDocx(layer);
      await waitFor(() => {
        within(layer).getByTestId("ai-agent-attach-reading");
      });

      feed.emit(documentExtractEntity.name);
      await advanceClock(LIVE_SIGNAL_SETTLE_MS);
      expect(statusQueryCount()).toBe(2);
      expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(true);

      await advanceClock(ATTACHMENT_STATUS_FALLBACK_POLL_MS);

      await waitFor(() => {
        expect(within(layer).queryByTestId("ai-agent-attach-reading")).toBeNull();
        expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(
          false,
        );
      });
      const queriesWhenReady = statusQueryCount();
      await advanceClock(ATTACHMENT_STATUS_FALLBACK_POLL_MS * 2);
      expect(statusQueryCount()).toBe(queriesWhenReady);
    } finally {
      jest.useRealTimers();
    }
  });

  test("a status request that never answers still gets the timeout hint and a dismiss action without any input", async () => {
    jest.useFakeTimers();
    try {
      const attachmentRef = docxRef("attach-docx-hang");
      const { dispatcher, streamCalls } = makeDispatcher({
        attachmentPolicy: DOCX_POLICY,
        attachmentStatusHangs: true,
        writeResult: { isSuccess: true, data: attachmentRef },
        streamScripts: [[]],
      });
      renderAgentTree(dispatcher);

      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      await uploadDocx(layer);
      await waitFor(() => {
        within(layer).getByTestId("ai-agent-attach-reading");
      });
      expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(true);
      expect(within(layer).queryByTestId("ai-agent-attach-dismiss")).toBeNull();

      setSystemTime(new Date(Date.now() + ATTACHMENT_READING_TIMEOUT_MS + 1_000));
      await advanceClock(2_000);

      within(layer).getByTestId("ai-agent-attach-dismiss");
      within(layer).getByText(/taking unusually long/i);

      fireEvent.click(within(layer).getByTestId("ai-agent-attach-dismiss"));
      await waitFor(() => {
        expect(within(layer).queryByTestId("ai-agent-attach-reading")).toBeNull();
        expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(
          false,
        );
      });
      fireEvent.change(within(layer).getByRole("textbox"), {
        target: { value: "go on without the file" },
      });
      fireEvent.click(within(layer).getByTestId("ai-agent-send"));
      await waitFor(() => {
        expect(streamCalls).toHaveLength(1);
      });
      expect(
        ((streamCalls[0] as StreamCall).payload as { attachmentIds?: readonly string[] })
          .attachmentIds ?? [],
      ).not.toContain(attachmentRef.id);
    } finally {
      jest.useRealTimers();
      setSystemTime();
    }
  });

  test("a terminal ingest failure shows the localized failure copy, never the raw server tag, and blocks Send until dismissed", async () => {
    const attachmentRef = {
      id: "attach-docx-3",
      fileName: "resume.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 4321,
    };
    const { dispatcher, streamCalls } = makeDispatcher({
      attachmentPolicy: DOCX_POLICY,
      attachmentStatusEntries: [
        { id: attachmentRef.id, delivery: "ingest", state: "failed", error: INGEST_FAILURE_REASON },
      ],
      writeResult: { isSuccess: true, data: attachmentRef },
      streamScripts: [[]],
    });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await uploadDocx(layer);

    await within(layer).findByText(englishText("agent.attachment_ingest_failed"), {
      exact: false,
    });
    expect(within(layer).queryByText(new RegExp(INGEST_FAILURE_REASON))).toBeNull();
    // A failed ingest attachment must never reach `stream:turn` silently —
    // the server would reject the WHOLE turn (`attachmentIngestFailed`) for
    // it, so Send stays disabled until the user acts on the visible failure.
    expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(true);

    const input = within(layer).getByRole("textbox");
    fireEvent.change(input, { target: { value: "ignore the failed file" } });

    fireEvent.click(within(layer).getByTestId("ai-agent-attach-dismiss"));
    await waitFor(() => {
      expect(within(layer).queryByTestId("ai-agent-attach-read-failed")).toBeNull();
      expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(
        false,
      );
    });

    fireEvent.click(within(layer).getByTestId("ai-agent-send"));
    await waitFor(() => {
      expect(streamCalls).toHaveLength(1);
    });
    const call = streamCalls[0] as StreamCall;
    expect(
      (call.payload as { attachmentIds?: readonly string[] }).attachmentIds ?? [],
    ).not.toContain(attachmentRef.id);
  });
});

describe("AgentLayer — paste and drop attachments", () => {
  const PNG_POLICY: AttachmentPolicy = {
    enabled: true,
    types: [{ extension: "png", mimeType: "image/png", maxBytes: 1024 * 1024, delivery: "native" }],
    maxAttachmentsPerConversation: 10,
    maxBytesPerConversation: 10 * 1024 * 1024,
  };
  const PNG_REF = { id: "attach-png-1", fileName: "shot.png", mimeType: "image/png", size: 4 };

  let originalFetch: typeof fetch;
  let fetchMock: ReturnType<typeof mock>;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    fetchMock = mock(async () => uploadedFileResponse());
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  async function openBody(): Promise<HTMLElement> {
    const { dispatcher } = makeDispatcher({
      attachmentPolicy: PNG_POLICY,
      writeResult: { isSuccess: true, data: PNG_REF },
    });
    renderAgentTree(dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    // The attach toggle only renders once the policy query answered.
    await within(layer).findByTestId("ai-agent-attach-toggle");
    return layer;
  }

  function pasteEvent(items: readonly { kind: string; type: string; file: File | null }[]) {
    return {
      clipboardData: {
        items: items.map((item) => ({
          kind: item.kind,
          type: item.type,
          getAsFile: () => item.file,
        })),
      },
    };
  }

  test("pasting an image uploads it and swallows the paste", async () => {
    const layer = await openBody();
    const textarea = within(layer).getByRole("textbox");
    const file = new File(["png"], "shot.png", { type: "image/png" });

    const notPrevented = fireEvent.paste(
      textarea,
      pasteEvent([{ kind: "file", type: "image/png", file }]),
    );

    expect(notPrevented).toBe(false);
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(within(layer).getByTestId("ai-agent-attach-count").textContent).toBe("1");
    });
  });

  test("pasting text does not upload and is left alone", async () => {
    const layer = await openBody();
    const textarea = within(layer).getByRole("textbox");

    const notPrevented = fireEvent.paste(
      textarea,
      pasteEvent([{ kind: "string", type: "text/plain", file: null }]),
    );

    expect(notPrevented).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("dropping files shows the overlay, uploads accepted ones and reports the rest", async () => {
    const layer = await openBody();
    const body = within(layer).getByTestId("ai-agent-panel-body");
    const good = new File(["png"], "shot.png", { type: "image/png" });
    const bad = new File(["exe"], "tool.exe", { type: "application/x-msdownload" });

    fireEvent.dragEnter(body, { dataTransfer: { types: ["Files"], files: [] } });
    expect(within(layer).getByTestId("ai-agent-drop-overlay").textContent).toBe(
      englishText("ai-agent:ui.dropHint"),
    );

    fireEvent.drop(body, { dataTransfer: { types: ["Files"], files: [good, bad] } });

    expect(within(layer).queryByTestId("ai-agent-drop-overlay")).toBeNull();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const failed = await within(layer).findByTestId("ai-agent-attach-upload-failed");
    expect(failed.textContent).toContain("tool.exe");
  });

  test("dragging something that is not a file shows no overlay", async () => {
    const layer = await openBody();
    const body = within(layer).getByTestId("ai-agent-panel-body");

    fireEvent.dragEnter(body, { dataTransfer: { types: ["text/plain"], files: [] } });

    expect(within(layer).queryByTestId("ai-agent-drop-overlay")).toBeNull();
  });
});

describe("AgentLayer — camera", () => {
  const JPEG_POLICY: AttachmentPolicy = {
    enabled: true,
    types: [
      { extension: "jpg", mimeType: "image/jpeg", maxBytes: 1024 * 1024, delivery: "native" },
    ],
    maxAttachmentsPerConversation: 10,
    maxBytesPerConversation: 10 * 1024 * 1024,
  };
  const JPEG_REF = { id: "attach-jpg-1", fileName: "photo.jpg", mimeType: "image/jpeg", size: 1 };

  const originalFetch = globalThis.fetch;
  const originalMatchMedia = window.matchMedia;
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;
  const mediaDevicesDescriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  let fetchMock: ReturnType<typeof mock>;
  let stopSpies: ReturnType<typeof mock>[];
  let getUserMedia: ReturnType<typeof mock>;

  function stubViewport(narrow: boolean): void {
    window.matchMedia = ((query: string) => ({
      matches: narrow,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  }

  beforeEach(() => {
    stubViewport(false);
    fetchMock = mock(async () => uploadedFileResponse());
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    stopSpies = [mock(), mock()];
    getUserMedia = mock(async () => ({
      getTracks: () => stopSpies.map((stop) => ({ stop })),
    }));
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia },
      configurable: true,
    });
    HTMLCanvasElement.prototype.getContext = (() => ({
      fillRect: () => {},
      drawImage: () => {},
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = function toBlob(callback: BlobCallback) {
      callback(new Blob(["jpeg"], { type: "image/jpeg" }));
    };
    Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
      value: null,
      writable: true,
      configurable: true,
    });
    URL.createObjectURL = () => "blob:preview";
    URL.revokeObjectURL = () => {};
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.matchMedia = originalMatchMedia;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    if (mediaDevicesDescriptor) {
      Object.defineProperty(navigator, "mediaDevices", mediaDevicesDescriptor);
    } else {
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });

  async function openLayerWithPolicy(policy: AttachmentPolicy): Promise<HTMLElement> {
    const { dispatcher } = makeDispatcher({
      attachmentPolicy: policy,
      writeResult: { isSuccess: true, data: JPEG_REF },
    });
    renderAgentTree(dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    return screen.findByTestId("ai-agent-layer");
  }

  test("the camera button needs enabled attachments and JPEG among the accepted types", async () => {
    const layer = await openLayerWithPolicy({
      ...JPEG_POLICY,
      types: [{ extension: "png", mimeType: "image/png", maxBytes: 1, delivery: "native" }],
    });
    await within(layer).findByTestId("ai-agent-attach-toggle");
    expect(within(layer).queryByTestId("ai-agent-camera")).toBeNull();
  });

  test("opening starts the stream, cancelling stops every track", async () => {
    const layer = await openLayerWithPolicy(JPEG_POLICY);
    fireEvent.click(await within(layer).findByTestId("ai-agent-camera"));

    await within(layer).findByTestId("ai-agent-camera-shoot");
    expect(getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: "environment" },
      audio: false,
    });

    fireEvent.click(within(layer).getByTestId("ai-agent-camera-cancel"));

    expect(within(layer).queryByTestId("ai-agent-camera-view")).toBeNull();
    for (const stop of stopSpies) expect(stop).toHaveBeenCalled();
  });

  test("using the photo uploads a JPEG file and stops the stream", async () => {
    const layer = await openLayerWithPolicy(JPEG_POLICY);
    fireEvent.click(await within(layer).findByTestId("ai-agent-camera"));
    fireEvent.click(await within(layer).findByTestId("ai-agent-camera-shoot"));
    fireEvent.click(await within(layer).findByTestId("ai-agent-camera-use"));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = (fetchMock.mock.calls[0] as unknown as [string, { body: FormData }])[1].body;
    const uploaded = body.get("file") as File;
    expect(uploaded.type).toBe("image/jpeg");
    expect(uploaded.name).toMatch(/^photo-.*\.jpg$/);
    for (const stop of stopSpies) expect(stop).toHaveBeenCalled();
    expect(within(layer).queryByTestId("ai-agent-camera-view")).toBeNull();
  });

  test("a denied camera shows a visible error", async () => {
    getUserMedia.mockImplementation(async () => {
      throw new DOMException("denied", "NotAllowedError");
    });
    const layer = await openLayerWithPolicy(JPEG_POLICY);
    fireEvent.click(await within(layer).findByTestId("ai-agent-camera"));

    const cameraError = await within(layer).findByTestId("ai-agent-camera-error");
    expect(cameraError.textContent).toBe(englishText("ai-agent:ui.cameraError"));
  });

  test("a narrow viewport uses the native file input instead of the preview", async () => {
    stubViewport(true);
    const layer = await openLayerWithPolicy(JPEG_POLICY);
    fireEvent.click(await within(layer).findByTestId("ai-agent-camera"));

    const input = await within(layer).findByTestId("ai-agent-photo-zone-input");
    expect(input.getAttribute("capture")).toBe("environment");
    expect(within(layer).queryByTestId("ai-agent-camera-view")).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe("AgentLayer — Send waits for an upload in flight", () => {
  const PNG_POLICY: AttachmentPolicy = {
    enabled: true,
    types: [{ extension: "png", mimeType: "image/png", maxBytes: 1024, delivery: "native" }],
    maxAttachmentsPerConversation: 10,
    maxBytesPerConversation: 1024 * 1024,
  };
  let originalFetch: typeof fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      mock(async () => uploadedFileResponse()),
      { preconnect: originalFetch.preconnect },
    );
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("Send and Enter do nothing while the attach call is pending, and the attachment goes along once it lands", async () => {
    let releaseAttach: () => void = () => {};
    const writeGate = new Promise<void>((resolve) => {
      releaseAttach = resolve;
    });
    const { dispatcher, streamCalls } = makeDispatcher({
      attachmentPolicy: PNG_POLICY,
      streamScripts: [[]],
      writeGate,
      writeResult: {
        isSuccess: true,
        data: { id: "attach-png-1", fileName: "a.png", mimeType: "image/png", size: 4 },
      },
    });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-attach-toggle"));
    const zoneInput = await within(layer).findByTestId("ai-agent-attach-zone-input");
    Object.defineProperty(zoneInput, "files", {
      value: [new File(["x"], "a.png", { type: "image/png" })],
      configurable: true,
    });
    fireEvent.change(zoneInput);

    const input = within(layer).getByRole("textbox");
    fireEvent.change(input, { target: { value: "look" } });
    await waitFor(() => {
      expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(true);
    });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(streamCalls).toHaveLength(0);

    releaseAttach();
    await waitFor(() => {
      expect((within(layer).getByTestId("ai-agent-send") as HTMLButtonElement).disabled).toBe(
        false,
      );
    });
    fireEvent.click(within(layer).getByTestId("ai-agent-send"));
    await waitFor(() => expect(streamCalls).toHaveLength(1));
    expect(streamCalls[0]?.payload).toMatchObject({ attachmentIds: ["attach-png-1"] });
  });
});

describe("AgentLayer — pasted images are downscaled", () => {
  const PNG_POLICY: AttachmentPolicy = {
    enabled: true,
    types: [{ extension: "png", mimeType: "image/png", maxBytes: 1024 * 1024, delivery: "native" }],
    maxAttachmentsPerConversation: 10,
    maxBytesPerConversation: 10 * 1024 * 1024,
  };
  const originalFetch = globalThis.fetch;
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  let fetchMock: ReturnType<typeof mock>;

  beforeEach(() => {
    fetchMock = mock(async () => uploadedFileResponse());
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    Object.defineProperty(globalThis, "createImageBitmap", {
      value: async () => ({ width: 4000, height: 3000, close: () => {} }),
      configurable: true,
      writable: true,
    });
    HTMLCanvasElement.prototype.getContext = (() => ({
      fillRect: () => {},
      drawImage: () => {},
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = ((callback: BlobCallback) => {
      callback(new Blob(["small"], { type: "image/jpeg" }));
    }) as typeof HTMLCanvasElement.prototype.toBlob;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    Reflect.deleteProperty(globalThis, "createImageBitmap");
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
  });

  test("a pasted oversized image is re-encoded to JPEG before it is uploaded", async () => {
    const { dispatcher } = makeDispatcher({
      attachmentPolicy: PNG_POLICY,
      writeResult: {
        isSuccess: true,
        data: { id: "attach-big", fileName: "big.png", mimeType: "image/jpeg", size: 5 },
      },
    });
    renderAgentTree(dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByTestId("ai-agent-attach-toggle");

    const file = new File(["png"], "big.png", { type: "image/png" });
    fireEvent.paste(within(layer).getByRole("textbox"), {
      clipboardData: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => file }],
      },
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = (fetchMock.mock.calls[0] as unknown as [string, { body: FormData }])[1].body;
    expect((body.get("file") as File).type).toBe("image/jpeg");
  });
});
