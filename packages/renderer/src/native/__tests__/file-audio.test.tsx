import { afterEach, describe, expect, jest, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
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

function renderFiles(controls: Controls, fileName = "memo.m4a", mimeType = "audio/mp4") {
  return render(
    <SystemControlsContext value={controls}>
      <NativeFileServerContext value={serverFor(fileName, mimeType)}>
        <NativeFileValueList fileIds={["a1"]} testId="files" />
      </NativeFileServerContext>
    </SystemControlsContext>,
  );
}

const renderPlayer = (player: Player) => renderFiles({ createAudioPlayer: () => player });

const textOf = (testId: string) => screen.getByTestId(testId).textContent;
const elapsed = () => textOf("files-a1-elapsed");
const remaining = () => textOf("files-a1-remaining");
const absent = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();
const timeline = () => screen.getByRole("slider", { name: "Position" });

const at = (x: number) => ({ clientX: x, pageX: x, clientY: 5, pageY: 5, identifier: 1 });
// Halfway along the usable bar: 8 px padding plus 100 of 200 px.
const MIDDLE = 108;

const touchStart = (slider: HTMLElement, x: number) =>
  fireEvent.touchStart(slider, { touches: [at(x)], changedTouches: [at(x)], timeStamp: 1 });
const touchMove = (slider: HTMLElement, x: number) =>
  fireEvent.touchMove(slider, { touches: [at(x)], changedTouches: [at(x)], timeStamp: 2 });
const touchEnd = (slider: HTMLElement, x: number, timeStamp = 2) =>
  fireEvent.touchEnd(slider, { touches: [], changedTouches: [at(x)], timeStamp });

function tapMiddle(slider: HTMLElement): void {
  touchStart(slider, MIDDLE);
  touchEnd(slider, MIDDLE);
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
    renderFiles({ createAudioPlayer });
    await findReadyPlayButton();
    expect(elapsed()).toBe("0:00");
    expect(remaining()).toBe("-1:23");
    absent("files-a1-duration");
    expect(createAudioPlayer).toHaveBeenCalledWith({
      url: "https://srv.test/api/files/a1",
      headers: AUTH_HEADERS,
    });
  });

  test("the button plays, then pauses once the player reports playing", async () => {
    const user = userEvent.setup();
    const player = fakePlayer({ playing: false, durationSeconds: 10 });
    renderPlayer(player);
    await user.click(await findReadyPlayButton());
    expect(player.play).toHaveBeenCalledTimes(1);
    act(() => player.emit({ playing: true, durationSeconds: 10 }));
    await user.click(screen.getByTestId("files-a1-play"));
    expect(player.pause).toHaveBeenCalledTimes(1);
  });

  test("a length that is not known yet shows the single dash and no timeline", async () => {
    const player = fakePlayer({ playing: false, durationSeconds: undefined });
    renderPlayer(player);
    await waitFor(() => expect(player.subscribe).toHaveBeenCalled());
    expect(textOf("files-a1-duration")).toBe("–");
    absent("files-a1-track");
  });

  test("while it plays the timeline counts the time gone and the time left", async () => {
    const player = fakePlayer({ playing: false, durationSeconds: 14 });
    renderPlayer(player);
    await findReadyPlayButton();
    act(() => player.emit({ playing: true, durationSeconds: 14, positionSeconds: 5 }));
    expect(elapsed()).toBe("0:05");
    expect(remaining()).toBe("-0:09");
    act(() => player.emit({ playing: false, durationSeconds: 14, positionSeconds: 0 }));
    expect(elapsed()).toBe("0:00");
    expect(remaining()).toBe("-0:14");
  });

  test("a paused recording shows where it stands", async () => {
    renderPlayer(fakePlayer({ playing: false, durationSeconds: 14, positionSeconds: 5 }));
    await findReadyPlayButton();
    expect(elapsed()).toBe("0:05");
    expect(screen.getByRole("slider").getAttribute("aria-label")).toBe("Position");
  });

  test("tapping the timeline jumps there and the handle stays until the player reports the place", async () => {
    measureTimelineAs(BAR_WIDTH);
    const player = fakePlayer({ playing: true, durationSeconds: 100, positionSeconds: 10 });
    const report = (positionSeconds: number) =>
      act(() => player.emit({ playing: true, durationSeconds: 100, positionSeconds }));
    renderPlayer(player);
    await findReadyPlayButton();
    tapMiddle(timeline());
    expect(player.seekTo).toHaveBeenCalledWith(50);
    expect(elapsed()).toBe("0:50");
    // A report from before the jump arrives late: the handle must not jump back.
    report(10.3);
    expect(elapsed()).toBe("0:50");
    report(50.2);
    expect(elapsed()).toBe("0:50");
    report(60);
    expect(elapsed()).toBe("1:00");
  });

  test("a jump the player never reports releases the handle even while position reports keep coming", async () => {
    measureTimelineAs(BAR_WIDTH);
    const player = fakePlayer({ playing: true, durationSeconds: 100, positionSeconds: 10 });
    renderPlayer(player);
    await findReadyPlayButton();
    const slider = timeline();
    jest.useFakeTimers();
    try {
      tapMiddle(slider);
      expect(elapsed()).toBe("0:50");
      for (const positionSeconds of [10.5, 11, 11.5, 12, 12.5]) {
        act(() => {
          player.emit({ playing: true, durationSeconds: 100, positionSeconds });
          jest.advanceTimersByTime(500);
        });
      }
      expect(elapsed()).toBe("0:13");
    } finally {
      jest.useRealTimers();
    }
  });

  test("a player that cannot jump shows its length instead of a timeline", async () => {
    const { seekTo: _seekTo, ...player } = fakePlayer({ playing: false, durationSeconds: 100 });
    renderPlayer(player);
    await screen.findByText("1:40");
    absent("files-a1-track");
  });

  test("dragging the handle moves the time gone with the finger and jumps on release", async () => {
    measureTimelineAs(BAR_WIDTH);
    const player = fakePlayer({ playing: false, durationSeconds: 100, positionSeconds: 0 });
    renderPlayer(player);
    await findReadyPlayButton();
    const slider = timeline();
    touchStart(slider, 8);
    touchMove(slider, 158);
    expect(elapsed()).toBe("1:15");
    expect(remaining()).toBe("-0:25");
    expect(player.seekTo).not.toHaveBeenCalled();
    touchEnd(slider, 158, 3);
    expect(player.seekTo).toHaveBeenCalledWith(75);
    expect(elapsed()).toBe("1:15");
    act(() => player.emit({ playing: false, durationSeconds: 100, positionSeconds: 75 }));
    expect(elapsed()).toBe("1:15");
  });

  test("a file recognised by its audio MIME type gets the button too", async () => {
    const player = fakePlayer({ playing: false, durationSeconds: 3 });
    renderFiles({ createAudioPlayer: () => player }, "recording", "audio/mpeg");
    await screen.findByTestId("files-a1-play");
  });

  test("the player is released when the row goes away", async () => {
    const player = fakePlayer({ playing: false, durationSeconds: 3 });
    const view = renderPlayer(player);
    await findReadyPlayButton();
    view.unmount();
    expect(player.release).toHaveBeenCalledTimes(1);
  });

  test("a document gets no play button", async () => {
    const createAudioPlayer = mock(() => fakePlayer({ playing: false, durationSeconds: 3 }));
    renderFiles({ createAudioPlayer }, "a.pdf", "application/pdf");
    await screen.findByText("a.pdf");
    absent("files-a1-play");
    expect(createAudioPlayer).not.toHaveBeenCalled();
  });

  test("without a binding the audio file has no button", async () => {
    renderFiles({});
    await screen.findByText("memo.m4a");
    absent("files-a1-play");
    absent("files-a1-duration");
  });
});
