import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeInput } = await import("../input.tsx");
const { NativeFileServerContext } = await import("../file-server.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { formatElapsed } = await import("../audio-recorder-sheet.tsx");
const { finishModalCloseAnimation } = await import("./modal-animation.ts");
type Controls = import("../system-controls.ts").NativeSystemControls;
type FileServer = import("../file-server.ts").NativeFileServer;
type DeviceFile = import("../system-controls.ts").DeviceFile;
type Recording = import("../system-controls.ts").NativeAudioRecording;

afterEach(cleanup);

const RECORDED: DeviceFile = {
  uri: "file:///aufnahme.m4a",
  name: "aufnahme-1.m4a",
  mimeType: "audio/mp4",
};

function fakeServer(): FileServer & { readonly upload: ReturnType<typeof mock> } {
  return {
    upload: mock(async (file: DeviceFile) => `id-${file.name}`),
    fileUrl: (fileId) => `https://srv.test/api/files/${fileId}`,
    serverUrl: (path) => `https://srv.test${path}`,
    headers: () => ({}),
    fileMeta: async (fileId) => ({ fileName: `${fileId}`, mimeType: "audio/mp4" }),
  };
}

function fakeRecording(): Recording & {
  readonly stop: ReturnType<typeof mock>;
  readonly cancel: ReturnType<typeof mock>;
} {
  return {
    level: () => 0.5,
    stop: mock(async () => RECORDED),
    cancel: mock(async () => {}),
  };
}

function Harness({
  controls,
  server,
  accept,
  onChange,
}: {
  readonly controls: Controls;
  readonly server: FileServer;
  readonly accept: readonly string[];
  readonly onChange: (next: string | null) => void;
}): ReactNode {
  const [value, setValue] = useState<string | null>(null);
  return (
    <SystemControlsContext value={controls}>
      <NativeFileServerContext value={server}>
        <NativeInput
          kind="file"
          id="f"
          name="f"
          value={value}
          accept={accept}
          onChange={(next) => {
            setValue(next);
            onChange(next);
          }}
        />
      </NativeFileServerContext>
    </SystemControlsContext>
  );
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const pickDocuments = async (): Promise<readonly DeviceFile[]> => [];

/** Renders the m4a file field; `recording` is what a started recorder hands back. */
function renderField({
  startAudioRecording,
  accept = ["m4a"],
}: {
  readonly startAudioRecording?: Controls["startAudioRecording"];
  readonly accept?: readonly string[];
} = {}) {
  const server = fakeServer();
  const onChange = mock((_next: string | null) => {});
  render(
    <Harness
      controls={{ pickDocuments, ...(startAudioRecording && { startAudioRecording }) }}
      server={server}
      accept={accept}
      onChange={onChange}
    />,
  );
  return { server, onChange };
}

/** Opens the recorder sheet and taps its record button once. */
async function startRecorder(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByTestId("f-record"));
  const button = await screen.findByTestId("audio-recorder-button");
  await user.click(button);
  return button;
}

const closeSheet = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: /close/i }));

const isRecording = (button: HTMLElement) =>
  waitFor(() => expect(button.getAttribute("aria-label")).toBe("Stop recording"));

const startFresh = async () => fakeRecording();

describe("audio file field", () => {
  test("offers recording next to choosing a file", () => {
    renderField({ startAudioRecording: startFresh });
    screen.getByText("Record audio");
    screen.getByText("Choose file");
  });

  test("the second tap on the record button stops, uploads the recorded file and shows it with the audio symbol", async () => {
    const user = userEvent.setup();
    const recording = fakeRecording();
    const startAudioRecording = mock(async () => recording);
    const { server, onChange } = renderField({ startAudioRecording });
    await user.click(screen.getByTestId("f-record"));
    expect(startAudioRecording).not.toHaveBeenCalled();
    const button = await screen.findByTestId("audio-recorder-button");
    await user.click(button);
    await isRecording(button);
    expect(screen.queryByTestId("audio-recorder-done")).toBeNull();
    expect(screen.queryByText("Done")).toBeNull();
    await user.click(button);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(recording.stop).toHaveBeenCalledTimes(1);
    expect(recording.cancel).not.toHaveBeenCalled();
    expect(server.upload).toHaveBeenCalledTimes(1);
    const uploaded = server.upload.mock.calls[0]?.[0] as DeviceFile;
    expect(uploaded.name.startsWith("Recording ")).toBe(true);
    expect(uploaded.name.endsWith(".m4a")).toBe(true);
    expect(uploaded.name).not.toMatch(/[:/]/);
    expect(uploaded.uri).toBe(RECORDED.uri);
    await screen.findByText("∿");
    expect(screen.queryByText("▤")).toBeNull();
    await finishModalCloseAnimation();
    expect(screen.queryByTestId("audio-recorder")).toBeNull();
  });

  test("closing the recorder cancels the recording and uploads nothing", async () => {
    const user = userEvent.setup();
    const recording = fakeRecording();
    const { server, onChange } = renderField({ startAudioRecording: async () => recording });
    await isRecording(await startRecorder(user));
    await closeSheet(user);
    await waitFor(() => expect(recording.cancel).toHaveBeenCalledTimes(1));
    expect(recording.stop).not.toHaveBeenCalled();
    expect(server.upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a second tap while the microphone is still starting starts no second recording", async () => {
    // The button is disabled while starting; the second tap is forced through to prove nothing starts.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const pending = deferred<Recording>();
    const startAudioRecording = mock(() => pending.promise);
    renderField({ startAudioRecording });
    const button = await startRecorder(user);
    await waitFor(() => expect(startAudioRecording).toHaveBeenCalledTimes(1));
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await user.click(button);
    expect(startAudioRecording).toHaveBeenCalledTimes(1);
    pending.resolve(fakeRecording());
    await isRecording(button);
    expect(startAudioRecording).toHaveBeenCalledTimes(1);
  });

  test("closing the sheet while the microphone is starting cancels the recording that resolves afterwards", async () => {
    const user = userEvent.setup();
    const pending = deferred<Recording>();
    const recording = fakeRecording();
    renderField({ startAudioRecording: () => pending.promise });
    await startRecorder(user);
    await closeSheet(user);
    expect(recording.cancel).not.toHaveBeenCalled();
    pending.resolve(recording);
    await waitFor(() => expect(recording.cancel).toHaveBeenCalledTimes(1));
    expect(recording.stop).not.toHaveBeenCalled();
  });

  test.each<[string, NonNullable<Controls["startAudioRecording"]>, string]>([
    [
      "a denied microphone says so in the sheet and records nothing",
      async () => undefined,
      "audio-recorder-denied",
    ],
    [
      "a recorder that fails to start shows a message in the sheet and is not rethrown",
      async () => {
        throw new Error("audio session busy");
      },
      "audio-recorder-failed",
    ],
  ])("%s", async (_name, startAudioRecording, message) => {
    const user = userEvent.setup();
    const { server } = renderField({ startAudioRecording });
    await startRecorder(user);
    await screen.findByTestId(message);
    expect(server.upload).not.toHaveBeenCalled();
  });

  test.each<[string, Controls["startAudioRecording"], readonly string[]]>([
    ["without a recording binding only the file picker is offered", undefined, ["m4a"]],
    [
      "a field that accepts only mp3 offers no recording, since the recording is m4a",
      startFresh,
      ["mp3"],
    ],
    ["a field that does not accept audio shows no record option", startFresh, ["pdf"]],
  ])("%s", (_name, startAudioRecording, accept) => {
    renderField({ startAudioRecording, accept });
    expect(screen.queryByText("Record audio")).toBeNull();
    screen.getByTestId("f-add");
  });
});

describe("formatElapsed", () => {
  test("counts minutes, seconds and hundredths", () => {
    expect(formatElapsed(0)).toBe("00:00,00");
    expect(formatElapsed(61_230)).toBe("01:01,23");
  });
});
