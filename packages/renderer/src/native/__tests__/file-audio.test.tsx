import { afterEach, describe, expect, jest, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeFileValueList } = await import("../file-display.tsx");
const { NativeFileServerContext } = await import("../file-server.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
const { formatAudioDuration } = await import("../audio-duration.ts");
type Controls = import("../system-controls.ts").NativeSystemControls;
type FileServer = import("../file-server.ts").NativeFileServer;
type PlayerState = import("../system-controls.ts").NativeAudioPlayerState;
type Player = import("../system-controls.ts").NativeAudioPlayer;

let restoreMeasuring = (): void => {};

afterEach(() => {
  cleanup();
  restoreMeasuring();
  restoreMeasuring = () => {};
});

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

type FakePlayer = Player & {
  readonly subscribe: ReturnType<typeof mock<Player["subscribe"]>>;
  emit: (state: PlayerState) => void;
};

function fakePlayer(initial: PlayerState): FakePlayer {
  let listener: ((state: PlayerState) => void) | undefined;
  return {
    play: mock(() => {}),
    pause: mock(() => {}),
    seekTo: mock((_seconds: number) => {}),
    release: mock(() => {}),
    subscribe: mock((next: (state: PlayerState) => void) => {
      listener = next;
      next(initial);
      return () => {
        listener = undefined;
      };
    }),
    emit: (state) => listener?.(state),
  };
}

// The button is on screen one effect before the player exists; only the player knows the length.
async function findReadyPlayButton(): Promise<HTMLElement> {
  await screen.findByTestId("files-a1-track");
  return screen.getByTestId("files-a1-play");
}

const BAR_WIDTH = 216;

// happy-dom lays nothing out: hand the timeline a width the way the layout observer would.
function measureTimelineAs(width: number): void {
  const layoutHandler = "__reactLayoutHandler";
  const observer = window.ResizeObserver.prototype;
  const original = observer.observe;
  observer.observe = function observe(target: Element): void {
    original.call(this, target);
    const onLayout = Reflect.get(target, layoutHandler);
    if (typeof onLayout === "function" && target.getAttribute("aria-label") === "Position") {
      onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 44 } } });
    }
  };
  restoreMeasuring = () => {
    observer.observe = original;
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

describe("formatAudioDuration", () => {
  test("reads as m:ss", () => {
    expect(formatAudioDuration(0)).toBe("0:00");
    expect(formatAudioDuration(7.4)).toBe("0:07");
    expect(formatAudioDuration(65)).toBe("1:05");
    expect(formatAudioDuration(754)).toBe("12:34");
  });

  test("from one hour on it reads as h:mm:ss", () => {
    expect(formatAudioDuration(3599)).toBe("59:59");
    expect(formatAudioDuration(3600)).toBe("1:00:00");
    expect(formatAudioDuration(3725)).toBe("1:02:05");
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
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("0:00");
    expect(screen.getByTestId("files-a1-remaining").textContent).toBe("-1:23");
    expect(screen.queryByTestId("files-a1-duration")).toBeNull();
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

  test("a length that is not known yet shows the single dash and no timeline", async () => {
    const player = fakePlayer({ playing: false, durationSeconds: undefined });
    render(
      <Wrapped
        controls={{ createAudioPlayer: () => player }}
        server={serverFor("memo.m4a", "audio/mp4")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await waitFor(() => expect(player.subscribe).toHaveBeenCalled());
    expect(screen.getByTestId("files-a1-duration").textContent).toBe("–");
    expect(screen.queryByTestId("files-a1-track")).toBeNull();
  });

  test("while it plays the timeline counts the time gone and the time left", async () => {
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
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("0:05");
    expect(screen.getByTestId("files-a1-remaining").textContent).toBe("-0:09");
    act(() => player.emit({ playing: false, durationSeconds: 14, positionSeconds: 0 }));
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("0:00");
    expect(screen.getByTestId("files-a1-remaining").textContent).toBe("-0:14");
  });

  test("a paused recording shows where it stands", async () => {
    const player = fakePlayer({ playing: false, durationSeconds: 14, positionSeconds: 5 });
    render(
      <Wrapped
        controls={{ createAudioPlayer: () => player }}
        server={serverFor("memo.m4a", "audio/mp4")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await findReadyPlayButton();
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("0:05");
    expect(screen.getByRole("slider").getAttribute("aria-label")).toBe("Position");
  });

  test("tapping the timeline jumps there and the handle stays until the player reports the place", async () => {
    measureTimelineAs(BAR_WIDTH);
    const player = fakePlayer({ playing: true, durationSeconds: 100, positionSeconds: 10 });
    render(
      <Wrapped
        controls={{ createAudioPlayer: () => player }}
        server={serverFor("memo.m4a", "audio/mp4")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await findReadyPlayButton();
    const slider = screen.getByRole("slider", { name: "Position" });
    // Halfway along the usable bar: 8 px padding plus 100 of 200 px.
    const point = { clientX: 108, pageX: 108, clientY: 5, pageY: 5, identifier: 1 };
    fireEvent.touchStart(slider, { touches: [point], changedTouches: [point], timeStamp: 1 });
    fireEvent.touchEnd(slider, { touches: [], changedTouches: [point], timeStamp: 2 });
    expect(player.seekTo).toHaveBeenCalledWith(50);
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("0:50");
    // A report from before the jump arrives late: the handle must not jump back.
    act(() => player.emit({ playing: true, durationSeconds: 100, positionSeconds: 10.3 }));
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("0:50");
    act(() => player.emit({ playing: true, durationSeconds: 100, positionSeconds: 50.2 }));
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("0:50");
    act(() => player.emit({ playing: true, durationSeconds: 100, positionSeconds: 60 }));
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("1:00");
  });

  test("a jump the player never reports releases the handle even while position reports keep coming", async () => {
    measureTimelineAs(BAR_WIDTH);
    const player = fakePlayer({ playing: true, durationSeconds: 100, positionSeconds: 10 });
    render(
      <Wrapped
        controls={{ createAudioPlayer: () => player }}
        server={serverFor("memo.m4a", "audio/mp4")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await findReadyPlayButton();
    const slider = screen.getByRole("slider", { name: "Position" });
    const point = { clientX: 108, pageX: 108, clientY: 5, pageY: 5, identifier: 1 };
    jest.useFakeTimers();
    try {
      fireEvent.touchStart(slider, { touches: [point], changedTouches: [point], timeStamp: 1 });
      fireEvent.touchEnd(slider, { touches: [], changedTouches: [point], timeStamp: 2 });
      expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("0:50");
      for (let reported = 10.5; reported <= 12; reported += 0.5) {
        act(() => {
          player.emit({ playing: true, durationSeconds: 100, positionSeconds: reported });
          jest.advanceTimersByTime(500);
        });
      }
      act(() => {
        player.emit({ playing: true, durationSeconds: 100, positionSeconds: 12.5 });
        jest.advanceTimersByTime(500);
      });
      expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("0:13");
    } finally {
      jest.useRealTimers();
    }
  });

  test("a player that cannot jump shows its length instead of a timeline", async () => {
    const { seekTo: _seekTo, ...player } = fakePlayer({ playing: false, durationSeconds: 100 });
    render(
      <Wrapped
        controls={{ createAudioPlayer: () => player }}
        server={serverFor("memo.m4a", "audio/mp4")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await screen.findByText("1:40");
    expect(screen.queryByTestId("files-a1-track")).toBeNull();
  });

  test("dragging the handle moves the time gone with the finger and jumps on release", async () => {
    measureTimelineAs(BAR_WIDTH);
    const player = fakePlayer({ playing: false, durationSeconds: 100, positionSeconds: 0 });
    render(
      <Wrapped
        controls={{ createAudioPlayer: () => player }}
        server={serverFor("memo.m4a", "audio/mp4")}
      >
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </Wrapped>,
    );
    await findReadyPlayButton();
    const slider = screen.getByRole("slider", { name: "Position" });
    const at = (x: number) => ({ clientX: x, pageX: x, clientY: 5, pageY: 5, identifier: 1 });
    fireEvent.touchStart(slider, { touches: [at(8)], changedTouches: [at(8)], timeStamp: 1 });
    fireEvent.touchMove(slider, { touches: [at(158)], changedTouches: [at(158)], timeStamp: 2 });
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("1:15");
    expect(screen.getByTestId("files-a1-remaining").textContent).toBe("-0:25");
    expect(player.seekTo).not.toHaveBeenCalled();
    fireEvent.touchEnd(slider, { touches: [], changedTouches: [at(158)], timeStamp: 3 });
    expect(player.seekTo).toHaveBeenCalledWith(75);
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("1:15");
    act(() => player.emit({ playing: false, durationSeconds: 100, positionSeconds: 75 }));
    expect(screen.getByTestId("files-a1-elapsed").textContent).toBe("1:15");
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
