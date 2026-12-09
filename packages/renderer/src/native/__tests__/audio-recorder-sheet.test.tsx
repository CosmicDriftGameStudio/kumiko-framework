import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { AudioRecorderSheet } = await import("../audio-recorder-sheet.tsx");
type Recording = import("../system-controls.ts").NativeAudioRecording;

afterEach(cleanup);

function fakeRecording(): Recording & { readonly cancel: ReturnType<typeof mock> } {
  return {
    level: () => 0.5,
    stop: mock(async () => ({ uri: "file:///a.m4a", name: "a.m4a" })),
    cancel: mock(async () => {}),
  };
}

describe("audio recorder sheet", () => {
  test("a parent that hides the sheet without onClose still releases the microphone", async () => {
    const user = userEvent.setup();
    const recording = fakeRecording();
    const onClose = mock(() => {});
    const element = (visible: boolean) => (
      <AudioRecorderSheet
        visible={visible}
        startRecording={async () => recording}
        onDone={() => {}}
        onClose={onClose}
      />
    );
    const { rerender } = render(element(true));
    const button = await screen.findByTestId("audio-recorder-button");
    await user.click(button);
    await waitFor(() => expect(button.getAttribute("aria-label")).toBe("Stop recording"));
    rerender(element(false));
    await waitFor(() => expect(recording.cancel).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
  });
});
