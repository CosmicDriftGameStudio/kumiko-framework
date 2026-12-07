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

function fakeServer(): FileServer {
  return {
    upload: mock(async (file: DeviceFile) => `id-${file.name}`),
    fileUrl: (fileId) => `https://srv.test/api/files/${fileId}`,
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

const pickDocuments = async (): Promise<readonly DeviceFile[]> => [];

describe("audio file field", () => {
  test("offers recording next to choosing a file", () => {
    render(
      <Harness
        controls={{ pickDocuments, startAudioRecording: async () => fakeRecording() }}
        server={fakeServer()}
        accept={["m4a"]}
        onChange={() => {}}
      />,
    );
    screen.getByText("Record audio");
    screen.getByText("Choose file");
  });

  test("recording and pressing Done uploads the recorded file", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    const recording = fakeRecording();
    const startAudioRecording = mock(async () => recording);
    const onChange = mock((_next: string | null) => {});
    render(
      <Harness
        controls={{ pickDocuments, startAudioRecording }}
        server={server}
        accept={["m4a"]}
        onChange={onChange}
      />,
    );
    await user.click(screen.getByTestId("f-record"));
    expect(startAudioRecording).not.toHaveBeenCalled();
    await user.click(await screen.findByTestId("audio-recorder-button"));
    await waitFor(() => expect(startAudioRecording).toHaveBeenCalledTimes(1));
    const done = await screen.findByTestId("audio-recorder-done");
    await waitFor(() => expect(done.getAttribute("aria-disabled")).not.toBe("true"));
    await user.click(done);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("id-aufnahme-1.m4a"));
    expect(recording.stop).toHaveBeenCalledTimes(1);
    expect(recording.cancel).not.toHaveBeenCalled();
    expect(server.upload).toHaveBeenCalledTimes(1);
    await finishModalCloseAnimation();
    expect(screen.queryByTestId("audio-recorder")).toBeNull();
  });

  test("closing the recorder cancels the recording and uploads nothing", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    const recording = fakeRecording();
    const onChange = mock((_next: string | null) => {});
    render(
      <Harness
        controls={{ pickDocuments, startAudioRecording: async () => recording }}
        server={server}
        accept={["m4a"]}
        onChange={onChange}
      />,
    );
    await user.click(screen.getByTestId("f-record"));
    await user.click(await screen.findByTestId("audio-recorder-button"));
    await waitFor(() =>
      expect(screen.getByTestId("audio-recorder-button").getAttribute("aria-label")).toBe(
        "Stop recording",
      ),
    );
    await user.click(screen.getByRole("button", { name: /close/i }));
    await waitFor(() => expect(recording.cancel).toHaveBeenCalledTimes(1));
    expect(recording.stop).not.toHaveBeenCalled();
    expect(server.upload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a denied microphone says so in the sheet and records nothing", async () => {
    const user = userEvent.setup();
    const server = fakeServer();
    render(
      <Harness
        controls={{ pickDocuments, startAudioRecording: async () => undefined }}
        server={server}
        accept={["m4a"]}
        onChange={() => {}}
      />,
    );
    await user.click(screen.getByTestId("f-record"));
    await user.click(await screen.findByTestId("audio-recorder-button"));
    await screen.findByTestId("audio-recorder-denied");
    expect(server.upload).not.toHaveBeenCalled();
  });

  test("without a recording binding only the file picker is offered", () => {
    render(
      <Harness
        controls={{ pickDocuments }}
        server={fakeServer()}
        accept={["m4a"]}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByText("Record audio")).toBeNull();
    screen.getByTestId("f-add");
  });

  test("a field that does not accept audio shows no record option", () => {
    render(
      <Harness
        controls={{ pickDocuments, startAudioRecording: async () => fakeRecording() }}
        server={fakeServer()}
        accept={["pdf"]}
        onChange={() => {}}
      />,
    );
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
