import { afterEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { act, cleanup, render, screen, waitFor } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeFileValueList } = await import("../file-display.tsx");
const { NativeFileServerContext } = await import("../file-server.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { formatAudioDuration } = await import("../audio-duration.ts");
type Controls = import("../system-controls.ts").NativeSystemControls;
type FileServer = import("../file-server.ts").NativeFileServer;
type PlayerState = import("../system-controls.ts").NativeAudioPlayerState;
type Player = import("../system-controls.ts").NativeAudioPlayer;

afterEach(cleanup);

const AUTH_HEADERS = { Authorization: "Bearer secret" };

function serverFor(fileName: string, mimeType: string): FileServer {
  return {
    upload: async () => "unused",
    fileUrl: (fileId) => `https://srv.test/api/files/${fileId}`,
    headers: () => AUTH_HEADERS,
    serverUrl: () => undefined,
    fileMeta: async () => ({ fileName, mimeType }),
  };
}

type FakePlayer = Player & { emit: (state: PlayerState) => void };

function fakePlayer(initial: PlayerState): FakePlayer {
  let listener: ((state: PlayerState) => void) | undefined;
  return {
    play: mock(() => {}),
    pause: mock(() => {}),
    release: mock(() => {}),
    subscribe: (next) => {
      listener = next;
      next(initial);
      return () => {
        listener = undefined;
      };
    },
    emit: (state) => listener?.(state),
  };
}

// The button is on screen one effect before the player exists; only the player knows the length.
async function findReadyPlayButton(): Promise<HTMLElement> {
  await waitFor(() =>
    expect(screen.getByTestId("files-a1-duration").textContent).not.toBe(
      formatAudioDuration(undefined),
    ),
  );
  return screen.getByTestId("files-a1-play");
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

describe("formatAudioDuration", () => {
  test("reads as m:ss", () => {
    expect(formatAudioDuration(0)).toBe("0:00");
    expect(formatAudioDuration(7.4)).toBe("0:07");
    expect(formatAudioDuration(65)).toBe("1:05");
    expect(formatAudioDuration(754)).toBe("12:34");
  });

  test("an unknown length reads as a dash", () => {
    expect(formatAudioDuration(undefined)).toBe("–");
    expect(formatAudioDuration(Number.NaN)).toBe("–");
  });
});

describe("audio in a file row", () => {
  test("an audio file shows a play button and its length; the player gets the token URL", async () => {
    const player = fakePlayer({ playing: false, durationSeconds: 83 });
    const createAudioPlayer = mock(() => player);
    render(
      <Wrapped controls={{ createAudioPlayer }} server={serverFor("memo.m4a", "audio/mp4")}>
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await findReadyPlayButton();
    expect(screen.getByTestId("files-a1-duration").textContent).toBe("1:23");
    expect(createAudioPlayer).toHaveBeenCalledWith({
      url: "https://srv.test/api/files/a1",
      headers: AUTH_HEADERS,
    });
  });

  test("the button plays, then pauses once the player reports playing", async () => {
    const user = userEvent.setup();
    const player = fakePlayer({ playing: false, durationSeconds: 10 });
    render(
      <Wrapped
        controls={{ createAudioPlayer: () => player }}
        server={serverFor("memo.m4a", "audio/mp4")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await user.click(await findReadyPlayButton());
    expect(player.play).toHaveBeenCalledTimes(1);
    act(() => player.emit({ playing: true, durationSeconds: 10 }));
    await user.click(screen.getByTestId("files-a1-play"));
    expect(player.pause).toHaveBeenCalledTimes(1);
  });

  test("while it plays the row counts the seconds, afterwards it shows the length again", async () => {
    const player = fakePlayer({ playing: false, durationSeconds: 14 });
    render(
      <Wrapped
        controls={{ createAudioPlayer: () => player }}
        server={serverFor("memo.m4a", "audio/mp4")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await findReadyPlayButton();
    act(() => player.emit({ playing: true, durationSeconds: 14, positionSeconds: 5 }));
    expect(screen.getByTestId("files-a1-duration").textContent).toBe("0:05");
    act(() => player.emit({ playing: false, durationSeconds: 14, positionSeconds: 0 }));
    expect(screen.getByTestId("files-a1-duration").textContent).toBe("0:14");
  });

  test("a file recognised by its audio MIME type gets the button too", async () => {
    render(
      <Wrapped
        controls={{ createAudioPlayer: () => fakePlayer({ playing: false, durationSeconds: 3 }) }}
        server={serverFor("recording", "audio/mpeg")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await screen.findByTestId("files-a1-play");
  });

  test("the player is released when the row goes away", async () => {
    const player = fakePlayer({ playing: false, durationSeconds: 3 });
    const view = render(
      <Wrapped
        controls={{ createAudioPlayer: () => player }}
        server={serverFor("memo.m4a", "audio/mp4")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await findReadyPlayButton();
    view.unmount();
    expect(player.release).toHaveBeenCalledTimes(1);
  });

  test("a document gets no play button", async () => {
    const createAudioPlayer = mock(() => fakePlayer({ playing: false, durationSeconds: 3 }));
    render(
      <Wrapped controls={{ createAudioPlayer }} server={serverFor("a.pdf", "application/pdf")}>
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await screen.findByText("a.pdf");
    expect(screen.queryByTestId("files-a1-play")).toBeNull();
    expect(createAudioPlayer).not.toHaveBeenCalled();
  });

  test("without a binding the audio file has no button", async () => {
    render(
      <Wrapped controls={{}} server={serverFor("memo.m4a", "audio/mp4")}>
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await screen.findByText("memo.m4a");
    expect(screen.queryByTestId("files-a1-play")).toBeNull();
    expect(screen.queryByTestId("files-a1-duration")).toBeNull();
  });
});
