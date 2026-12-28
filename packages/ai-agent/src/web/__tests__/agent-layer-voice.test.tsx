// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { afterEach, beforeEach, describe, expect, jest, mock, setSystemTime, test } from "bun:test";
import { AiFoundationI18nKeys } from "@cosmicdrift/kumiko-ai-foundation/web";
import type { WriteResult } from "@cosmicdrift/kumiko-renderer/headless";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  SPEAK_QN,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
  TRANSCRIBE_QN,
  TRANSCRIPTION_QUOTA_EXHAUSTED_REASON,
} from "../../constants.ts";
import { SILENCE_STOP_MS } from "../../lib/hands-free.ts";
import type { AgentTurn } from "../../types.ts";
import { AGENT_REASONS } from "../../types.ts";
import { AUTO_SEND_DELAY_MS } from "../agent-panel-body.tsx";
import { AgentPromptBar } from "../agent-prompt-bar.tsx";
import { HANDS_FREE_ANSWER_TIMEOUT_MS, useHandsFree } from "../use-hands-free.ts";
import { HOLD_TO_TALK_MS } from "../use-push-to-talk.ts";
import { VoiceCaptureScreen } from "../voice-capture-screen.tsx";
import {
  ASSISTANT_TEXT_TURN,
  englishText,
  installVoiceStubs,
  latestRecorder,
  makeDispatcher,
  openDrawerAndSend,
  removeVoiceStubs,
  renderAgentTree,
  resetBrowserStorage,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

describe("AgentLayer — push-to-talk", () => {
  beforeEach(installVoiceStubs);
  afterEach(removeVoiceStubs);

  test("the voice button is an icon button with no visible label, but keeps an accessible name through every state", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    const voiceButton = within(layer).getByTestId("ai-agent-voice");

    // Icon-only button (kumiko-framework's "mic"/"circle-stop" icons)
    // — no visible text, accessible name via aria-label.
    expect(voiceButton.textContent).toBe("");
    expect(voiceButton.getAttribute("aria-label")).toBe(englishText("ai-agent:ui.voiceToggle"));
    expect(voiceButton.getAttribute("title")).toBe(englishText("ai-agent:ui.voiceStart"));
    expect(voiceButton.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(voiceButton);
    await waitFor(() => {
      expect(latestRecorder()).not.toBeNull();
    });
    // A toggle with aria-pressed keeps its name; only the title follows the state.
    const recordingButton = within(layer).getByTestId("ai-agent-voice");
    expect(recordingButton.getAttribute("aria-label")).toBe(englishText("ai-agent:ui.voiceToggle"));
    expect(recordingButton.getAttribute("aria-pressed")).toBe("true");
    expect(recordingButton.getAttribute("title")).toBe(englishText("ai-agent:ui.voiceStop"));
  });

  test("transcript lands editable in the input and no turn is sent", async () => {
    const { dispatcher, streamCalls, writeCalls } = makeDispatcher({
      writeResult: { isSuccess: true, data: { text: "cancel the acme contract" } },
    });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));

    await waitFor(() => {
      expect(latestRecorder()).not.toBeNull();
    });
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));

    const input = within(layer).getByRole("textbox") as HTMLInputElement;
    await waitFor(() => {
      expect(input.value).toBe("cancel the acme contract");
    });

    expect(writeCalls).toHaveLength(1);
    expect(writeCalls[0]?.type).toBe(TRANSCRIBE_QN);
    const payload = writeCalls[0]?.payload as { mimeType: string; audio: string };
    expect(payload.mimeType).toBe("audio/webm;codecs=opus");
    expect(payload.audio.length).toBeGreaterThan(0);

    // Transcribing must never start a turn.
    expect(streamCalls).toHaveLength(0);

    // Still editable, and sending it stays the user's explicit act.
    fireEvent.change(input, { target: { value: "cancel the acme contract now" } });
    expect(input.value).toBe("cancel the acme contract now");
    expect(streamCalls).toHaveLength(0);
  });

  test("a failed transcription surfaces an error and leaves the input untouched", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({
      writeResult: {
        isSuccess: false,
        error: { code: "unprocessable", message: "nope", details: {} },
      } as WriteResult,
    });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
    await waitFor(() => {
      expect(latestRecorder()).not.toBeNull();
    });
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));

    await within(layer).findByTestId("ai-agent-voice-error");
    expect((within(layer).getByRole("textbox") as HTMLInputElement).value).toBe("");
    expect(streamCalls).toHaveLength(0);
  });

  test("a used-up transcription budget says so instead of a generic failure", async () => {
    const { dispatcher } = makeDispatcher({
      writeResult: {
        isSuccess: false,
        error: {
          code: "cap_exceeded",
          httpStatus: 429,
          i18nKey: AiFoundationI18nKeys.transcriptionBudgetExceeded,
          message: "cap exceeded",
        },
      },
    });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
    await waitFor(() => {
      expect(latestRecorder()).not.toBeNull();
    });
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));

    const quota = await within(layer).findByTestId("ai-agent-voice-quota");
    expect(quota.textContent).toBe(englishText(AGENT_REASONS.transcriptionQuotaExhausted));
    expect(within(layer).queryByTestId("ai-agent-voice-error")).toBeNull();
  });

  test("without MediaRecorder support the voice button is not rendered", async () => {
    removeVoiceStubs();
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    expect(within(layer).queryByTestId("ai-agent-voice")).toBeNull();
  });

  test("the mic is hidden while the tenant has no transcribe provider", async () => {
    const { dispatcher, queryCalls } = makeDispatcher({ transcribeEnabled: false });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await waitFor(() => {
      expect(queryCalls.some((call) => call.type === TRANSCRIBE_POLICY_QN)).toBe(true);
    });
    expect(within(layer).queryByTestId("ai-agent-voice")).toBeNull();
  });

  async function openPanelWithMic(options: Parameters<typeof makeDispatcher>[0]) {
    const made = makeDispatcher(options);
    renderAgentTree(made.dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByTestId("ai-agent-voice");
    return { ...made, layer };
  }

  test("Space held outside an input records, release transcribes; the keydown is only claimed when handled", async () => {
    const { layer } = await openPanelWithMic({
      writeResult: { isSuccess: true, data: { text: "hallo welt" } },
    });

    expect(fireEvent.keyDown(document.body, { code: "Space" })).toBe(false);
    await waitFor(() => {
      expect(latestRecorder()).not.toBeNull();
    });
    // OS key repeat while held must not restart anything, but is claimed so the page does not scroll.
    expect(fireEvent.keyDown(document.body, { code: "Space", repeat: true })).toBe(false);
    fireEvent.keyUp(document.body, { code: "Space" });

    await waitFor(() => {
      expect((within(layer).getByRole("textbox") as HTMLTextAreaElement).value).toBe("hallo welt");
    });
  });

  test("Space is ignored in the message input, on buttons, with modifiers, and while the panel is minimized", async () => {
    const { layer } = await openPanelWithMic({});
    const input = within(layer).getByRole("textbox");

    expect(fireEvent.keyDown(input, { code: "Space" })).toBe(true);
    expect(fireEvent.keyDown(within(layer).getByTestId("ai-agent-send"), { code: "Space" })).toBe(
      true,
    );
    expect(fireEvent.keyDown(document.body, { code: "Space", ctrlKey: true })).toBe(true);
    expect(latestRecorder()).toBeNull();

    fireEvent.click(within(layer).getByTestId("ai-agent-minimize"));
    expect(fireEvent.keyDown(document.body, { code: "Space" })).toBe(true);
    expect(latestRecorder()).toBeNull();
  });

  test("holding the mic button records, releasing transcribes and swallows the trailing click", async () => {
    jest.useFakeTimers();
    try {
      const { layer } = await openPanelWithMic({
        writeResult: { isSuccess: true, data: { text: "gehalten" } },
      });
      const mic = within(layer).getByTestId("ai-agent-voice");

      fireEvent.pointerDown(mic);
      jest.advanceTimersByTime(HOLD_TO_TALK_MS);
      await waitFor(() => {
        expect(latestRecorder()).not.toBeNull();
      });
      fireEvent.pointerUp(mic);
      fireEvent.click(mic);

      await waitFor(() => {
        expect((within(layer).getByRole("textbox") as HTMLTextAreaElement).value).toBe("gehalten");
      });
      // The click after the hold must not have started a second take.
      expect(within(layer).getByTestId("ai-agent-voice").getAttribute("title")).toBe(
        englishText("ai-agent:ui.voiceStart"),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  test("a hold without a trailing click does not swallow the next tap", async () => {
    jest.useFakeTimers();
    try {
      const { layer } = await openPanelWithMic({
        writeResult: { isSuccess: true, data: { text: "gehalten" } },
      });
      const mic = () => within(layer).getByTestId("ai-agent-voice");

      fireEvent.pointerDown(mic());
      jest.advanceTimersByTime(HOLD_TO_TALK_MS);
      await waitFor(() => {
        expect(latestRecorder()).not.toBeNull();
      });
      const heldRecorder = latestRecorder();
      // A button disabled between release and click never gets the click event.
      fireEvent.pointerUp(mic());
      await waitFor(() => {
        expect((within(layer).getByRole("textbox") as HTMLTextAreaElement).value).toBe("gehalten");
      });

      fireEvent.pointerDown(mic());
      fireEvent.pointerUp(mic());
      fireEvent.click(mic());
      await waitFor(() => {
        expect(latestRecorder()).not.toBe(heldRecorder);
      });
    } finally {
      jest.useRealTimers();
    }
  });

  test("the prompt bar shows the auto-send hint and lets the user cancel it", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({
      sendAfterDictation: true,
      writeResult: { isSuccess: true, data: { text: "sag hallo" } },
    });
    renderAgentTree(dispatcher, [], {
      extra: <AgentPromptBar suggestions={[]} placeholder="Ask about this unit" />,
    });
    const bar = screen.getByTestId("ai-agent-prompt-bar");
    const mic = () =>
      within(bar).getByRole("button", { name: englishText("ai-agent:ui.voiceToggle") });
    await waitFor(mic);

    fireEvent.click(mic());
    await waitFor(() => {
      expect(latestRecorder()).not.toBeNull();
    });
    fireEvent.click(mic());

    fireEvent.click(await within(bar).findByTestId("ai-agent-autosend-cancel"));
    expect(within(bar).queryByTestId("ai-agent-autosend-cancel")).toBeNull();
    expect(streamCalls).toHaveLength(0);
  });

  test("the level meter shows while recording and the audio context closes on stop", async () => {
    const closed: boolean[] = [];
    const originalAudioContext = globalThis.AudioContext;
    class AudioContextStub {
      createAnalyser() {
        return {
          fftSize: 0,
          getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0.5),
        };
      }
      createMediaStreamSource() {
        return { connect: () => {} };
      }
      async close() {
        closed.push(true);
      }
    }
    globalThis.AudioContext = AudioContextStub as unknown as typeof AudioContext; // @cast-boundary test stub of Web Audio
    try {
      const { layer } = await openPanelWithMic({
        writeResult: { isSuccess: true, data: { text: "x" } },
      });
      expect(within(layer).queryByTestId("ai-agent-voice-level")).toBeNull();

      fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
      const meter = await within(layer).findByTestId("ai-agent-voice-level");
      await waitFor(() => {
        expect(Number(meter.getAttribute("aria-valuenow"))).toBe(90);
      });

      fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
      await waitFor(() => {
        expect(within(layer).queryByTestId("ai-agent-voice-level")).toBeNull();
      });
      expect(closed).toEqual([true]);
    } finally {
      globalThis.AudioContext = originalAudioContext;
    }
  });

  describe("hands-free", () => {
    let level = 0;
    let levelFramesRead = 0;
    const originalAudioContext = globalThis.AudioContext;
    const originalAudio = globalThis.Audio;
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    async function waitForLevelFrames(count: number): Promise<void> {
      const target = levelFramesRead + count;
      await waitFor(() => {
        expect(levelFramesRead).toBeGreaterThanOrEqual(target);
      });
    }

    const answer: AgentTurn = {
      id: "turn-hf-1",
      conversationId: "conv-hf",
      seq: 1,
      role: "assistant",
      kind: "text",
      payload: { kind: "text", text: "Gern geschehen." },
    };

    beforeEach(() => {
      level = 0;
      levelFramesRead = 0;
      class AudioContextStub {
        createAnalyser() {
          return {
            fftSize: 0,
            getFloatTimeDomainData: (samples: Float32Array) => {
              levelFramesRead++;
              return samples.fill(level);
            },
          };
        }
        createMediaStreamSource() {
          return { connect: () => {} };
        }
        async close() {}
      }
      class InstantAudio {
        src = "";
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        pause(): void {}
        async play(): Promise<void> {
          queueMicrotask(() => this.onended?.());
        }
      }
      globalThis.AudioContext = AudioContextStub as unknown as typeof AudioContext; // @cast-boundary test stub of Web Audio
      globalThis.Audio = InstantAudio as unknown as typeof Audio; // @cast-boundary test stub of the browser Audio element
      URL.createObjectURL = () => "blob:hands-free";
      URL.revokeObjectURL = () => {};
    });
    afterEach(() => {
      setSystemTime();
      globalThis.AudioContext = originalAudioContext;
      globalThis.Audio = originalAudio;
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
    });

    test.each([
      { handsFree: false, speechEnabled: true, transcribeEnabled: true },
      { handsFree: true, speechEnabled: false, transcribeEnabled: true },
    ])("the button needs the setting and both providers (%o)", async (options) => {
      const { unmount } = render(<span />);
      unmount();
      const made = makeDispatcher(options);
      const view = renderAgentTree(made.dispatcher);
      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      await waitFor(() => {
        expect(made.queryCalls.some((call) => call.type === SPEECH_POLICY_QN)).toBe(true);
      });
      // The policy answer renders asynchronously; give it time before asserting the button stays absent.
      await sleep(20);
      expect(within(layer).queryByTestId("ai-agent-hands-free")).toBeNull();
      view.unmount();
    });

    test("one round: listen, pause ends the take, transcript is sent, the answer is read aloud, listening resumes", async () => {
      const { layer, streamCalls, writeCalls } = await openPanelWithMic({
        handsFree: true,
        speechEnabled: true,
        streamScripts: [[answer]],
        writeResult: {
          isSuccess: true,
          data: { text: "danke dir", audio: "AQID", mimeType: "audio/mpeg" },
        },
      });
      const button = await within(layer).findByTestId("ai-agent-hands-free");
      expect(button.getAttribute("aria-pressed")).toBe("false");

      level = 0.5;
      fireEvent.click(button);
      const firstRecorder = await waitFor(() => {
        expect(latestRecorder()).not.toBeNull();
        return latestRecorder();
      });
      expect(within(layer).getByTestId("ai-agent-hands-free-state").textContent).toBe(
        englishText("ai-agent:ui.handsFree.listening"),
      );
      expect(button.getAttribute("aria-pressed")).toBe("true");

      // Speech, then quiet: the first quiet frame starts the pause clock, a later one past the limit stops.
      await waitForLevelFrames(2);
      level = 0;
      await waitForLevelFrames(2);
      setSystemTime(new Date(Date.now() + SILENCE_STOP_MS + 100));

      await waitFor(() => {
        expect(streamCalls).toHaveLength(1);
      });
      expect((streamCalls[0]?.payload as { prompt?: string } | undefined)?.prompt).toBe(
        "danke dir",
      );
      await waitFor(() => {
        expect(writeCalls.some((call) => call.type === SPEAK_QN)).toBe(true);
      });
      // Playback ended: a fresh recorder means the mic is open again.
      await waitFor(() => {
        expect(latestRecorder()).not.toBe(firstRecorder);
        expect(within(layer).getByTestId("ai-agent-hands-free-state").textContent).toBe(
          englishText("ai-agent:ui.handsFree.listening"),
        );
      });

      fireEvent.click(button);
      await waitFor(() => {
        expect(within(layer).queryByTestId("ai-agent-hands-free-state")).toBeNull();
      });
      expect(button.getAttribute("aria-pressed")).toBe("false");
    });

    test("an answer with nothing to read aloud reopens the mic right away", async () => {
      const codeOnly: AgentTurn = {
        ...answer,
        payload: { kind: "text", text: "```\nconst total = 1;\n```" },
      };
      const { layer, streamCalls, writeCalls } = await openPanelWithMic({
        handsFree: true,
        speechEnabled: true,
        streamScripts: [[codeOnly]],
        writeResult: { isSuccess: true, data: { text: "zeig code" } },
      });
      level = 0.5;
      fireEvent.click(await within(layer).findByTestId("ai-agent-hands-free"));
      const firstRecorder = await waitFor(() => {
        expect(latestRecorder()).not.toBeNull();
        return latestRecorder();
      });
      await waitForLevelFrames(2);
      level = 0;
      await waitForLevelFrames(2);
      setSystemTime(new Date(Date.now() + SILENCE_STOP_MS + 100));

      await waitFor(() => {
        expect(streamCalls).toHaveLength(1);
      });
      await waitFor(() => {
        expect(latestRecorder()).not.toBe(firstRecorder);
        expect(within(layer).getByTestId("ai-agent-hands-free-state").textContent).toBe(
          englishText("ai-agent:ui.handsFree.listening"),
        );
      });
      expect(writeCalls.some((call) => call.type === SPEAK_QN)).toBe(false);
    });

    test("switching hands-free on after a failed take starts a new one", () => {
      const start = mock(() => {});
      const { result } = renderHook(() =>
        useHandsFree({
          available: true,
          owner: null,
          recorder: {
            start,
            stop: () => {},
            cancel: () => {},
            recording: false,
            pending: false,
            failed: true,
            quotaExhausted: false,
          },
          streaming: false,
          streamFailed: false,
          streamDone: false,
          turnCount: 0,
          sendText: async () => {},
          lastAnswer: () => null,
          speech: { toggle: () => {}, stop: () => {} },
        }),
      );
      act(() => result.current.toggle());
      expect(start).toHaveBeenCalledTimes(1);
    });

    test("a transcript cancels a take that was started while it was transcribing", () => {
      const cancel = mock(() => {});
      const { result } = renderHook(() =>
        useHandsFree({
          available: true,
          owner: null,
          recorder: {
            start: () => {},
            stop: () => {},
            cancel,
            recording: true,
            pending: false,
            failed: false,
            quotaExhausted: false,
          },
          streaming: false,
          streamFailed: false,
          streamDone: false,
          turnCount: 0,
          sendText: async () => {},
          lastAnswer: () => null,
          speech: { toggle: () => {}, stop: () => {} },
        }),
      );
      act(() => result.current.toggle());
      act(() => {
        result.current.onTranscript("hallo");
      });
      expect(cancel).toHaveBeenCalledTimes(1);
    });

    test("while hands-free runs, Space does not start push-to-talk and the mic button is disabled", async () => {
      const { layer } = await openPanelWithMic({ handsFree: true, speechEnabled: true });
      fireEvent.click(await within(layer).findByTestId("ai-agent-hands-free"));
      const handsFreeRecorder = await waitFor(() => {
        expect(latestRecorder()).not.toBeNull();
        return latestRecorder();
      });

      expect(fireEvent.keyDown(document.body, { code: "Space" })).toBe(true);
      expect((within(layer).getByTestId("ai-agent-voice") as HTMLButtonElement).disabled).toBe(
        true,
      );
      expect(latestRecorder()).toBe(handsFreeRecorder);
    });

    test("a turn that ends without an answer shows a failed badge instead of listening on silently, and the button retries", async () => {
      const { layer, streamCalls } = await openPanelWithMic({
        handsFree: true,
        speechEnabled: true,
        streamScripts: [[]],
        writeResult: { isSuccess: true, data: { text: "hallo" } },
      });
      const button = await within(layer).findByTestId("ai-agent-hands-free");
      level = 0.5;
      fireEvent.click(button);
      await waitFor(() => {
        expect(latestRecorder()).not.toBeNull();
      });
      await waitForLevelFrames(2);
      level = 0;
      await waitForLevelFrames(2);
      setSystemTime(new Date(Date.now() + SILENCE_STOP_MS + 100));

      await waitFor(() => {
        expect(streamCalls).toHaveLength(1);
      });
      await waitFor(() => {
        expect(within(layer).getByTestId("ai-agent-hands-free-state").textContent).toBe(
          englishText("ai-agent:ui.handsFree.failed"),
        );
      });
      const failedRecorder = latestRecorder();

      // failed does not open the mic on its own; the button starts a new round.
      await sleep(60);
      expect(latestRecorder()).toBe(failedRecorder);
      level = 0;
      fireEvent.click(button);
      await waitFor(() => {
        expect(within(layer).getByTestId("ai-agent-hands-free-state").textContent).toBe(
          englishText("ai-agent:ui.handsFree.listening"),
        );
      });
    });

    describe("answer timeout", () => {
      // waitFor advances the fake clock a little while the test waits for the send, so boundaries get slack.
      const SLACK_MS = 5_000;
      const secondAnswer: AgentTurn = { ...answer, id: "turn-hf-2", seq: 2 };
      const stateText = (layer: HTMLElement) =>
        within(layer).getByTestId("ai-agent-hands-free-state").textContent;

      async function waitForHangingAnswer(streamGate: Promise<void>, turns: readonly AgentTurn[]) {
        const made = await openPanelWithMic({
          handsFree: true,
          speechEnabled: true,
          streamScripts: [turns],
          streamGate,
          writeResult: { isSuccess: true, data: { text: "hallo" } },
        });
        const button = await within(made.layer).findByTestId("ai-agent-hands-free");
        level = 0.5;
        fireEvent.click(button);
        await waitFor(() => {
          expect(latestRecorder()).not.toBeNull();
        });
        await waitForLevelFrames(2);
        level = 0;
        await waitForLevelFrames(2);
        jest.useFakeTimers();
        setSystemTime(new Date(Date.now() + SILENCE_STOP_MS + 100));
        await waitFor(() => {
          expect(made.streamCalls).toHaveLength(1);
        });
        return made;
      }
      const advance = (ms: number) =>
        act(async () => {
          jest.advanceTimersByTime(ms);
          for (let tick = 0; tick < 20; tick++) await Promise.resolve();
        });

      test("no progress for the whole window ends waiting with the failed badge", async () => {
        try {
          const { layer } = await waitForHangingAnswer(new Promise<void>(() => {}), []);
          await advance(HANDS_FREE_ANSWER_TIMEOUT_MS - SLACK_MS);
          expect(stateText(layer)).not.toBe(englishText("ai-agent:ui.handsFree.failed"));
          await advance(2 * SLACK_MS);
          expect(stateText(layer)).toBe(englishText("ai-agent:ui.handsFree.failed"));
        } finally {
          jest.useRealTimers();
        }
      });

      test("a new turn shortly before the deadline restarts the window", async () => {
        try {
          let openGate: () => void = () => {};
          const gate = new Promise<void>((resolve) => {
            openGate = resolve;
          });
          const { layer } = await waitForHangingAnswer(gate, [answer, secondAnswer]);
          await advance(HANDS_FREE_ANSWER_TIMEOUT_MS - SLACK_MS);
          openGate();
          await advance(0);
          await advance(HANDS_FREE_ANSWER_TIMEOUT_MS - SLACK_MS);
          expect(stateText(layer)).not.toBe(englishText("ai-agent:ui.handsFree.failed"));
          await advance(2 * SLACK_MS);
          expect(stateText(layer)).toBe(englishText("ai-agent:ui.handsFree.failed"));
        } finally {
          jest.useRealTimers();
        }
      });
    });

    test("Escape stops the mode and releases the mic", async () => {
      const { layer } = await openPanelWithMic({ handsFree: true, speechEnabled: true });
      fireEvent.click(await within(layer).findByTestId("ai-agent-hands-free"));
      await within(layer).findByTestId("ai-agent-hands-free-state");

      fireEvent.keyDown(document.body, { key: "Escape" });
      await waitFor(() => {
        expect(within(layer).queryByTestId("ai-agent-hands-free-state")).toBeNull();
      });
    });
  });

  describe("send after dictation", () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    // The transcript is held back until fake timers are installed, so the
    // auto-send timer is created on the controlled clock and no waitFor poll
    // advances it.
    async function dictate(options: Parameters<typeof makeDispatcher>[0]) {
      let releaseTranscript: () => void = () => {};
      const writeGate = new Promise<void>((resolve) => {
        releaseTranscript = resolve;
      });
      const made = await openPanelWithMic({
        writeResult: { isSuccess: true, data: { text: "sag hallo" } },
        writeGate,
        ...options,
      });
      fireEvent.click(within(made.layer).getByTestId("ai-agent-voice"));
      await waitFor(() => {
        expect(latestRecorder()).not.toBeNull();
      });
      fireEvent.click(within(made.layer).getByTestId("ai-agent-voice"));
      await waitFor(() => {
        expect(made.writeCalls).toHaveLength(1);
      });
      jest.useFakeTimers();
      await act(async () => {
        releaseTranscript();
        for (let tick = 0; tick < 20; tick++) await Promise.resolve();
      });
      return made;
    }

    test("off by default: the transcript stays unsent and no hint appears", async () => {
      const { layer, streamCalls } = await dictate({});
      expect((within(layer).getByRole("textbox") as HTMLTextAreaElement).value).toBe("sag hallo");
      act(() => {
        jest.advanceTimersByTime(AUTO_SEND_DELAY_MS * 2);
      });
      expect(within(layer).queryByTestId("ai-agent-autosend-cancel")).toBeNull();
      expect(streamCalls).toHaveLength(0);
    });

    test("on: shows the hint, then sends after the delay", async () => {
      const { layer, streamCalls } = await dictate({ sendAfterDictation: true });
      within(layer).getByTestId("ai-agent-autosend-cancel");
      act(() => {
        jest.advanceTimersByTime(AUTO_SEND_DELAY_MS - 1);
      });
      expect(streamCalls).toHaveLength(0);
      await act(async () => {
        jest.advanceTimersByTime(1);
        for (let tick = 0; tick < 20; tick++) await Promise.resolve();
      });
      expect(streamCalls).toHaveLength(1);
      expect((streamCalls[0]?.payload as { prompt?: string } | undefined)?.prompt).toBe(
        "sag hallo",
      );
    });

    test("cancel keeps the text and never sends", async () => {
      const { layer, streamCalls } = await dictate({ sendAfterDictation: true });
      fireEvent.click(within(layer).getByTestId("ai-agent-autosend-cancel"));
      act(() => {
        jest.advanceTimersByTime(AUTO_SEND_DELAY_MS * 2);
      });
      expect(streamCalls).toHaveLength(0);
      expect(within(layer).queryByTestId("ai-agent-autosend-cancel")).toBeNull();
      expect((within(layer).getByRole("textbox") as HTMLTextAreaElement).value).toBe("sag hallo");
    });

    test("typing stops the timer and keeps the edited text", async () => {
      const { layer, streamCalls } = await dictate({ sendAfterDictation: true });
      within(layer).getByTestId("ai-agent-autosend-cancel");
      const input = within(layer).getByRole("textbox") as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: "sag hallo zusammen" } });
      act(() => {
        jest.advanceTimersByTime(AUTO_SEND_DELAY_MS * 2);
      });
      expect(streamCalls).toHaveLength(0);
      expect(input.value).toBe("sag hallo zusammen");
    });
  });
});

class FakeAudio {
  static played: string[] = [];
  src = "";
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  pause(): void {}
  async play(): Promise<void> {
    FakeAudio.played.push(this.src);
    queueMicrotask(() => this.onended?.());
  }
}

const SPEAK_OK: WriteResult = { isSuccess: true, data: { audio: "AQID", mimeType: "audio/mpeg" } };

describe("AgentLayer — read aloud", () => {
  const originalAudio = globalThis.Audio;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;
  let revokedUrls: string[] = [];

  beforeEach(() => {
    FakeAudio.played = [];
    revokedUrls = [];
    let counter = 0;
    globalThis.Audio = FakeAudio as unknown as typeof Audio; // @cast-boundary test stub of the browser Audio element
    URL.createObjectURL = () => `blob:speak-${++counter}`;
    URL.revokeObjectURL = (url: string) => {
      revokedUrls.push(url);
    };
  });
  afterEach(() => {
    globalThis.Audio = originalAudio;
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
  });

  async function openWithAnswer(dispatcherOptions: Parameters<typeof makeDispatcher>[0]) {
    const made = makeDispatcher({ streamScripts: [[ASSISTANT_TEXT_TURN]], ...dispatcherOptions });
    renderAgentTree(made.dispatcher);
    const layer = await openDrawerAndSend("erkläre");
    const button = await within(layer).findByTestId(`ai-agent-speak-${ASSISTANT_TEXT_TURN.id}`);
    return { ...made, layer, button };
  }

  test("without a speech provider the answer has no read-aloud button", async () => {
    const made = makeDispatcher({ streamScripts: [[ASSISTANT_TEXT_TURN]] });
    renderAgentTree(made.dispatcher);
    const layer = await openDrawerAndSend("erkläre");

    await within(layer).findByText(/Bitte lesen/);
    expect(within(layer).queryByTestId(`ai-agent-speak-${ASSISTANT_TEXT_TURN.id}`)).toBeNull();
  });

  test("clicking sends the answer as plain text, plays the audio and returns to the idle label", async () => {
    const { layer, button, writeCalls } = await openWithAnswer({
      speechEnabled: true,
      writeResult: SPEAK_OK,
    });

    fireEvent.click(button);

    await waitFor(() => {
      expect(FakeAudio.played).toEqual(["blob:speak-1"]);
    });
    const speakCalls = writeCalls.filter((call) => call.type === SPEAK_QN);
    expect(speakCalls).toHaveLength(1);
    expect(speakCalls[0]?.payload).toEqual({ text: "Das ist wichtig. Bitte lesen." });
    await waitFor(() => {
      expect(button.textContent).toBe(englishText("ai-agent:ui.speakStart"));
    });
    expect(revokedUrls).toContain("blob:speak-1");
    expect(within(layer).queryByTestId("ai-agent-speak-error")).toBeNull();
  });

  test("stopping while the audio is still loading cancels playback and frees the blob", async () => {
    let release: () => void = () => {};
    const writeGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { button } = await openWithAnswer({
      speechEnabled: true,
      writeResult: SPEAK_OK,
      writeGate,
    });

    fireEvent.click(button);
    await waitFor(() => {
      expect(button.textContent).toBe(englishText("ai-agent:ui.speakStop"));
    });
    fireEvent.click(button);
    expect(button.textContent).toBe(englishText("ai-agent:ui.speakStart"));
    release();

    await waitFor(() => {
      expect(revokedUrls).toContain("blob:speak-1");
    });
    expect(FakeAudio.played).toEqual([]);
  });

  test("a failed speak call surfaces the error badge", async () => {
    const { layer, button } = await openWithAnswer({
      speechEnabled: true,
      writeResult: {
        isSuccess: false,
        error: { code: "unprocessable", message: "nope", details: {} },
      } as WriteResult,
    });

    fireEvent.click(button);

    await within(layer).findByTestId("ai-agent-speak-error");
    expect(FakeAudio.played).toEqual([]);
  });
});

describe("AgentLayer — voice recorder unmount", () => {
  afterEach(removeVoiceStubs);

  test("closing the panel mid-recording releases the mic without uploading the abandoned audio", async () => {
    installVoiceStubs();
    const { dispatcher, writeCalls } = makeDispatcher({});
    const view = renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
    await waitFor(() => {
      expect(latestRecorder()).not.toBeNull();
    });

    view.unmount();
    await act(async () => {
      await Promise.resolve();
    });

    expect(writeCalls.filter((call) => call.type === TRANSCRIBE_QN)).toHaveLength(0);
  });

  test("minimizing mid-recording keeps the take: it is transcribed into the draft that survives the remount", async () => {
    installVoiceStubs();
    const { dispatcher, writeCalls } = makeDispatcher({
      writeResult: { isSuccess: true, data: { text: "kept across minimize" } },
    });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
    await waitFor(() => {
      expect(latestRecorder()).not.toBeNull();
    });

    fireEvent.click(within(layer).getByTestId("ai-agent-minimize"));
    await screen.findByTestId("ai-agent-bubble");
    await waitFor(() => {
      expect(writeCalls.filter((call) => call.type === TRANSCRIBE_QN)).toHaveLength(1);
    });

    fireEvent.click(screen.getByTestId("ai-agent-bubble"));
    const restored = await screen.findByTestId("ai-agent-layer");
    await waitFor(() => {
      expect((within(restored).getByRole("textbox") as HTMLTextAreaElement).value).toBe(
        "kept across minimize",
      );
    });
  });

  test("closing the window mid-recording drops the take without a transcribe write", async () => {
    installVoiceStubs();
    const { dispatcher, writeCalls } = makeDispatcher({
      writeResult: { isSuccess: true, data: { text: "must not appear" } },
    });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
    await waitFor(() => {
      expect(latestRecorder()).not.toBeNull();
    });

    fireEvent.click(within(layer).getByTestId("ai-agent-close"));
    await waitFor(() => {
      expect(screen.queryByTestId("ai-agent-layer")).toBeNull();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(writeCalls.filter((call) => call.type === TRANSCRIBE_QN)).toHaveLength(0);
  });

  test("unmounting while the mic is still opening stops its tracks and never records", async () => {
    installVoiceStubs();
    let releaseMic: () => void = () => {};
    const micGate = new Promise<void>((resolve) => {
      releaseMic = resolve;
    });
    const stoppedTracks: string[] = [];
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      value: {
        getUserMedia: async () => {
          await micGate;
          return { getTracks: () => [{ stop: () => stoppedTracks.push("track") }] };
        },
      },
      configurable: true,
      writable: true,
    });
    const { dispatcher, writeCalls } = makeDispatcher({});
    const view = renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
    view.unmount();

    releaseMic();
    await waitFor(() => {
      expect(stoppedTracks).toHaveLength(1);
    });
    expect(latestRecorder()).toBeNull();
    expect(writeCalls.filter((call) => call.type === TRANSCRIBE_QN)).toHaveLength(0);
  });
});

describe("AgentLayer — live dictation quota", () => {
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const sockets: LiveSocketStub[] = [];
  let loadWorklet: () => Promise<void> = async () => {};

  class LiveSocketStub {
    static readonly OPEN = 1;
    readonly readyState = 1;
    onmessage: ((message: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    constructor() {
      sockets.push(this);
    }
    send(): void {}
    close(): void {}
  }

  function stubGlobal(name: string, value: unknown): void {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }

  beforeEach(() => {
    sockets.length = 0;
    loadWorklet = async () => {};
    installVoiceStubs();
    stubGlobal("WebSocket", LiveSocketStub);
    stubGlobal(
      "AudioContext",
      class {
        audioWorklet = { addModule: () => loadWorklet() };
        createMediaStreamSource() {
          return { connect: () => {} };
        }
        createAnalyser() {
          return { fftSize: 0, getFloatTimeDomainData: () => {} };
        }
        async resume() {}
        async close() {}
      },
    );
    stubGlobal(
      "AudioWorkletNode",
      class {
        port = { onmessage: null, postMessage: () => {} };
        disconnect() {}
      },
    );
    originals.set("createObjectURL", Object.getOwnPropertyDescriptor(URL, "createObjectURL"));
    originals.set("revokeObjectURL", Object.getOwnPropertyDescriptor(URL, "revokeObjectURL"));
    Object.defineProperty(URL, "createObjectURL", { value: () => "blob:stub", configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: () => {}, configurable: true });
  });

  afterEach(() => {
    for (const [name, descriptor] of originals) {
      const target = name.endsWith("ObjectURL") ? URL : globalThis;
      if (descriptor === undefined) Reflect.deleteProperty(target, name);
      else Object.defineProperty(target, name, descriptor);
    }
    originals.clear();
    removeVoiceStubs();
  });

  function serverSends(socket: LiveSocketStub, event: Record<string, unknown>): void {
    act(() => {
      socket.onmessage?.({ data: JSON.stringify(event) });
    });
  }

  test("the voice screen marks words of a broken-off dictation as interrupted", async () => {
    const { dispatcher } = makeDispatcher({ transcribeStreaming: true });
    const onTranscript = mock();
    renderAgentTree(dispatcher, [], {
      extra: (
        <VoiceCaptureScreen
          open
          title="Speak"
          hint=""
          onCancel={mock()}
          onTranscript={onTranscript}
        />
      ),
    });
    const mic = await screen.findByTestId<HTMLButtonElement>("ai-agent-voice-capture-mic");
    await waitFor(() => expect(mic.disabled).toBe(false));
    fireEvent.click(mic);
    await waitFor(() => expect(sockets).toHaveLength(1));
    const socket = sockets[0] as LiveSocketStub;
    serverSends(socket, { type: "ready" });
    serverSends(socket, { type: "partial", text: "cancel the acme contract" });
    act(() => socket.onclose?.());
    expect(onTranscript.mock.calls).toEqual([["cancel the acme contract", { interrupted: true }]]);
  });

  test.each([
    [
      "the server reports an error",
      (socket: LiveSocketStub) => serverSends(socket, { type: "error", reason: "providerFailed" }),
    ],
    ["the connection closes", (socket: LiveSocketStub) => act(() => socket.onclose?.())],
  ])("words already recognised reach the input when %s", async (_case, breakOff) => {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      value: { getUserMedia: async () => ({ getTracks: () => [] }) },
      configurable: true,
      writable: true,
    });
    const { dispatcher } = makeDispatcher({ transcribeStreaming: true, sendAfterDictation: true });
    renderAgentTree(dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(await within(layer).findByTestId("ai-agent-voice"));
    await waitFor(() => {
      expect(sockets).toHaveLength(1);
    });
    const socket = sockets[0] as LiveSocketStub;
    serverSends(socket, { type: "ready" });
    serverSends(socket, { type: "partial", text: "cancel the acme contract" });
    breakOff(socket);

    await waitFor(() => {
      expect((within(layer).getByRole("textbox") as HTMLTextAreaElement).value).toBe(
        "cancel the acme contract",
      );
    });
    // Half a sentence may say the opposite, so it waits for the user even with auto-send on.
    expect(within(layer).queryByTestId("ai-agent-autosend-cancel")).toBeNull();
  });

  test("closing the panel while the mic is still opening releases it and opens no connection", async () => {
    let finishLoading: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      finishLoading = resolve;
    });
    const loading = mock(() => gate);
    loadWorklet = loading;
    const stopTrack = mock(() => {});
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }) },
      configurable: true,
      writable: true,
    });
    const { dispatcher } = makeDispatcher({ transcribeStreaming: true });
    const view = renderAgentTree(dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    fireEvent.click(await within(layer).findByTestId("ai-agent-voice"));
    await waitFor(() => {
      expect(loading).toHaveBeenCalled();
    });

    view.unmount();
    await act(async () => {
      finishLoading();
      await sleep(0);
    });

    expect(stopTrack).toHaveBeenCalled();
    expect(sockets).toHaveLength(0);
  });

  test("a quota error on the live socket shows the quota badge, no generic error, and the next take reopens the live path instead of the recorder", async () => {
    const { dispatcher } = makeDispatcher({ transcribeStreaming: true });
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");
    await within(layer).findByTestId("ai-agent-voice");
    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
    await waitFor(() => {
      expect(sockets).toHaveLength(1);
    });

    serverSends(sockets[0] as LiveSocketStub, { type: "ready" });
    serverSends(sockets[0] as LiveSocketStub, {
      type: "error",
      reason: TRANSCRIPTION_QUOTA_EXHAUSTED_REASON,
    });

    await within(layer).findByTestId("ai-agent-voice-quota");
    expect(within(layer).queryByTestId("ai-agent-voice-error")).toBeNull();
    expect(latestRecorder()).toBeNull();

    fireEvent.click(within(layer).getByTestId("ai-agent-voice"));
    await waitFor(() => {
      expect(sockets).toHaveLength(2);
    });
    expect(latestRecorder()).toBeNull();
  });
});
