// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { TRANSCRIBE_POLICY_QN, TRANSCRIBE_QN } from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import { formatElapsed } from "../use-elapsed-seconds.ts";
import { VoiceCaptureScreen } from "../voice-capture-screen.tsx";

const TRANSLATIONS = translationsByLocaleFromKeys({ ...AI_AGENT_I18N });

function englishText(key: string): string {
  const text = AI_AGENT_I18N[key]?.en;
  if (text === undefined) throw new Error(`no English text for ${key}`);
  return text;
}

class MediaRecorderStub {
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  readonly mimeType = "audio/webm";
  start(): void {}
  stop(): void {
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])]) });
    this.onstop?.();
  }
}

function installMicrophone(getUserMedia: () => Promise<unknown>): void {
  Object.defineProperty(globalThis, "MediaRecorder", {
    value: MediaRecorderStub,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis.navigator, "mediaDevices", {
    value: { getUserMedia },
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(globalThis, "MediaRecorder");
  Reflect.deleteProperty(globalThis.navigator, "mediaDevices");
});

function renderScreen(options: {
  readonly policyEnabled: boolean;
  /** Holds the policy answer back until it resolves. */
  readonly policyGate?: Promise<void>;
  readonly transcript?: string;
  /** Holds the transcription answer back until it resolves. */
  readonly writeGate?: Promise<void>;
  readonly open?: boolean;
  readonly onCancel?: () => void;
  readonly onTranscript?: (text: string) => void;
}) {
  const dispatcher = {
    write: async (type: string) => {
      await options.writeGate;
      return type === TRANSCRIBE_QN
        ? { isSuccess: true, data: { text: options.transcript ?? "" } }
        : { isSuccess: true, data: {} };
    },
    query: async (type: string) => {
      if (type !== TRANSCRIBE_POLICY_QN) return { isSuccess: true, data: {} };
      await options.policyGate;
      return { isSuccess: true, data: { enabled: options.policyEnabled, streaming: false } };
    },
  } as unknown as Dispatcher;
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations, TRANSLATIONS]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
  return render(
    <VoiceCaptureScreen
      open={options.open ?? true}
      title="Sprechen"
      hint="Loslassen zum Senden."
      onCancel={options.onCancel ?? mock()}
      onTranscript={options.onTranscript ?? mock()}
    />,
    { wrapper },
  );
}

describe("formatElapsed", () => {
  test("formats seconds as m:ss", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(14)).toBe("0:14");
    expect(formatElapsed(125)).toBe("2:05");
  });
});

describe("VoiceCaptureScreen", () => {
  test("renders nothing while closed", () => {
    renderScreen({ policyEnabled: true, open: false });
    expect(screen.queryByTestId("ai-agent-voice-capture")).toBeNull();
  });

  test("shows the given title and hint and cancels through the button, the close icon and Escape", async () => {
    installMicrophone(async () => ({ getTracks: () => [] }));
    const onCancel = mock();
    renderScreen({ policyEnabled: true, onCancel });

    const dialog = await screen.findByRole("dialog", { name: "Sprechen" });
    expect(dialog.textContent).toContain("Loslassen zum Senden.");
    fireEvent.click(screen.getByTestId("ai-agent-voice-capture-cancel"));
    fireEvent.click(screen.getByTestId("ai-agent-voice-capture-close"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(3);
  });

  test("without a transcription provider the screen says so instead of staying silent", async () => {
    installMicrophone(async () => ({ getTracks: () => [] }));
    renderScreen({ policyEnabled: false });

    await screen.findByTestId("ai-agent-voice-capture-error");
    expect((screen.getByTestId("ai-agent-voice-capture-mic") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  test("no error text while the policy is still loading", async () => {
    installMicrophone(async () => ({ getTracks: () => [] }));
    let openGate: () => void = () => {};
    const policyGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    renderScreen({ policyEnabled: true, policyGate });

    await screen.findByTestId("ai-agent-voice-capture");
    expect(screen.queryByTestId("ai-agent-voice-capture-error")).toBeNull();
    openGate();
    await waitFor(() =>
      expect((screen.getByTestId("ai-agent-voice-capture-mic") as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    expect(screen.queryByTestId("ai-agent-voice-capture-error")).toBeNull();
  });

  test("a denied microphone shows an error text", async () => {
    installMicrophone(async () => {
      throw new Error("denied");
    });
    const onTranscript = mock();
    renderScreen({ policyEnabled: true, onTranscript });

    await waitFor(() =>
      expect((screen.getByTestId("ai-agent-voice-capture-mic") as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByTestId("ai-agent-voice-capture-mic"));

    const error = await screen.findByTestId("ai-agent-voice-capture-error");
    expect(error.textContent).toBe(englishText("ai-agent:ui.voiceFailed"));
    expect(onTranscript).not.toHaveBeenCalled();
  });

  test("records on press, transcribes on stop and hands the text over", async () => {
    installMicrophone(async () => ({ getTracks: () => [] }));
    const onTranscript = mock();
    renderScreen({ policyEnabled: true, transcript: "Wasserhahn tropft", onTranscript });

    await waitFor(() =>
      expect((screen.getByTestId("ai-agent-voice-capture-mic") as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByTestId("ai-agent-voice-capture-mic"));
    await waitFor(() =>
      expect(screen.getByTestId("ai-agent-voice-capture-mic").getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
    fireEvent.click(screen.getByTestId("ai-agent-voice-capture-mic"));

    await waitFor(() => expect(onTranscript).toHaveBeenCalledWith("Wasserhahn tropft"));
  });

  test("an empty transcript shows an error instead of silently dropping the take", async () => {
    installMicrophone(async () => ({ getTracks: () => [] }));
    const onTranscript = mock();
    renderScreen({ policyEnabled: true, transcript: "  ", onTranscript });

    await waitFor(() =>
      expect((screen.getByTestId("ai-agent-voice-capture-mic") as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByTestId("ai-agent-voice-capture-mic"));
    await waitFor(() =>
      expect(screen.getByTestId("ai-agent-voice-capture-mic").getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
    fireEvent.click(screen.getByTestId("ai-agent-voice-capture-mic"));

    await screen.findByTestId("ai-agent-voice-capture-error");
    expect(onTranscript).not.toHaveBeenCalled();
  });

  test("cancelling while the take is transcribed delivers nothing", async () => {
    installMicrophone(async () => ({ getTracks: () => [] }));
    const onTranscript = mock();
    let openGate: () => void = () => {};
    const writeGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    renderScreen({ policyEnabled: true, transcript: "Wasserhahn tropft", writeGate, onTranscript });
    const micButton = () => screen.getByTestId("ai-agent-voice-capture-mic") as HTMLButtonElement;

    await waitFor(() => expect(micButton().disabled).toBe(false));
    fireEvent.click(micButton());
    await waitFor(() => expect(micButton().getAttribute("aria-pressed")).toBe("true"));
    fireEvent.click(micButton());
    await screen.findByTestId("ai-agent-voice-capture-pending");
    fireEvent.click(screen.getByTestId("ai-agent-voice-capture-cancel"));
    openGate();

    await waitFor(() => expect(screen.queryByTestId("ai-agent-voice-capture-pending")).toBeNull());
    expect(onTranscript).not.toHaveBeenCalled();
  });

  test("takes the focus when it opens", async () => {
    renderScreen({ policyEnabled: true });
    const dialog = await screen.findByRole("dialog", { name: "Sprechen" });
    expect(document.activeElement).toBe(dialog);
  });
});
