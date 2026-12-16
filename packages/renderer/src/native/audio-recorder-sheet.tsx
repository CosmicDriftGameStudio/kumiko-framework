import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { NativeSheet } from "./sheet.tsx";
import type { NativeAudioRecording } from "./system-controls.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const TICK_MS = 80;
// Fills the width of an iPhone sheet like the Voice Memos waveform.
const METER_BARS = 56;
const METER_MAX_HEIGHT = 72;
// A silent bar is a dot on the centre line, as in the voice memos.
const METER_MIN_HEIGHT = 3;
const BAR_WIDTH = 3;
const BAR_GAP = 3;
const METER_WIDTH = METER_BARS * (BAR_WIDTH + BAR_GAP) - BAR_GAP;
const PLAYHEAD_WIDTH = 2;
const BUTTON_SIZE = 72;
const RING_WIDTH = 4;
const INNER_SIZE = BUTTON_SIZE - 2 * (RING_WIDTH + 4);
const SQUARE_SIZE = 28;

const recorderStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    body: { alignItems: "center", gap: 28, paddingVertical: 24 },
    time: {
      fontSize: 32,
      fontWeight: "400",
      fontVariant: ["tabular-nums"],
      color: colors.foreground,
      ...font,
    },
    meter: {
      flexDirection: "row",
      alignItems: "center",
      gap: BAR_GAP,
      width: METER_WIDTH,
      height: METER_MAX_HEIGHT,
    },
    centreLine: {
      position: "absolute",
      left: 0,
      right: 0,
      top: METER_MAX_HEIGHT / 2,
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.borderStrong,
    },
    bar: { width: BAR_WIDTH, borderRadius: BAR_WIDTH / 2, backgroundColor: colors.destructive },
    playhead: {
      position: "absolute",
      right: 0,
      top: 0,
      bottom: 0,
      width: PLAYHEAD_WIDTH,
      backgroundColor: colors.destructive,
    },
    ring: {
      width: BUTTON_SIZE,
      height: BUTTON_SIZE,
      borderRadius: BUTTON_SIZE / 2,
      borderWidth: RING_WIDTH,
      borderColor: colors.borderStrong,
      alignItems: "center",
      justifyContent: "center",
    },
    dot: {
      width: INNER_SIZE,
      height: INNER_SIZE,
      borderRadius: INNER_SIZE / 2,
      backgroundColor: colors.destructive,
    },
    square: {
      width: SQUARE_SIZE,
      height: SQUARE_SIZE,
      borderRadius: 6,
      backgroundColor: colors.destructive,
    },
    denied: { color: colors.destructive, textAlign: "center", ...font },
  });
});

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

/** mm:ss,zz as in the iOS voice memos. */
export function formatElapsed(ms: number): string {
  const hundredths = Math.floor(ms / 10) % 100;
  const seconds = Math.floor(ms / 1000) % 60;
  const minutes = Math.floor(ms / 60000);
  return `${pad(minutes, 2)}:${pad(seconds, 2)},${pad(hundredths, 2)}`;
}

type Phase = "idle" | "starting" | "recording";
type RecorderProblem = "denied" | "failed";
type MeterBar = { readonly id: number; readonly level: number };

const silentBars = (): readonly MeterBar[] =>
  Array.from({ length: METER_BARS }, (_, id) => ({ id, level: 0 }));

function RecorderBody({
  phase,
  elapsedMs,
  levels,
  problem,
  onToggle,
}: {
  readonly phase: Phase;
  readonly elapsedMs: number;
  readonly levels: readonly MeterBar[];
  readonly problem: RecorderProblem | undefined;
  readonly onToggle: () => void;
}): ReactNode {
  const styles = useThemedStyles(recorderStyles);
  const t = useTranslation();
  const recording = phase === "recording";
  return (
    <View style={styles.body}>
      <View style={styles.meter} testID="audio-recorder-meter">
        <View style={styles.centreLine} />
        {levels.map(({ id, level }) => (
          <View
            key={id}
            style={[
              styles.bar,
              { height: METER_MIN_HEIGHT + level * (METER_MAX_HEIGHT - METER_MIN_HEIGHT) },
            ]}
          />
        ))}
        <View style={styles.playhead} />
      </View>
      <Text style={styles.time} testID="audio-recorder-time">
        {formatElapsed(elapsedMs)}
      </Text>
      {problem === undefined ? null : (
        <Text style={styles.denied} testID={`audio-recorder-${problem}`}>
          {t(
            problem === "denied"
              ? "kumiko.field.audio-recorder.microphone-denied"
              : "kumiko.field.audio-recorder.start-failed",
          )}
        </Text>
      )}
      <Pressable
        role="button"
        testID="audio-recorder-button"
        accessibilityLabel={t(
          recording ? "kumiko.field.audio-recorder.stop" : "kumiko.field.audio-recorder.start",
        )}
        onPress={onToggle}
        disabled={phase === "starting"}
        style={[styles.ring, phase === "starting" && { opacity: 0.4 }]}
      >
        <View style={recording ? styles.square : styles.dot} />
      </Pressable>
    </View>
  );
}

export type AudioRecorderSheetProps = {
  readonly visible: boolean;
  readonly startRecording: () => Promise<NativeAudioRecording | undefined>;
  readonly onDone: (recording: NativeAudioRecording) => void;
  readonly onClose: () => void;
};

/**
 * The recorder sheet: the round record button starts, the same button as a square stops and hands the
 * recording to `onDone` (which stops and uploads it); closing the sheet cancels.
 */
export function AudioRecorderSheet({
  visible,
  startRecording,
  onDone,
  onClose,
}: AudioRecorderSheetProps): ReactNode {
  const t = useTranslation();
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<readonly MeterBar[]>(silentBars);
  const [problem, setProblem] = useState<RecorderProblem | undefined>(undefined);
  const recordingRef = useRef<NativeAudioRecording | undefined>(undefined);
  const startedAt = useRef(0);
  const nextBarId = useRef(METER_BARS);
  // Bumped whenever the sheet closes, so a start that resolves later can tell it was abandoned.
  const sheetEpoch = useRef(0);

  const reset = useCallback((): void => {
    recordingRef.current = undefined;
    setPhase("idle");
    setElapsedMs(0);
    setLevels(silentBars());
    setProblem(undefined);
  }, []);

  useEffect(() => {
    if (phase !== "recording") return;
    const timer = setInterval(() => {
      const recording = recordingRef.current;
      if (recording === undefined) return;
      setElapsedMs(Date.now() - startedAt.current);
      const level = Math.min(1, Math.max(0, recording.level()));
      setLevels((previous) => {
        nextBarId.current += 1;
        return [...previous.slice(1), { id: nextBarId.current, level }];
      });
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [phase]);

  // The parent hides the sheet by other means too (e.g. unmount): never leave the microphone open.
  useEffect(
    () => () => {
      sheetEpoch.current += 1;
      void recordingRef.current?.cancel().catch(() => {});
    },
    [],
  );
  useEffect(() => {
    if (visible) return;
    sheetEpoch.current += 1;
    const recording = recordingRef.current;
    if (recording === undefined) return;
    reset();
    void recording.cancel().catch(() => {});
  }, [visible, reset]);

  const start = async (): Promise<void> => {
    const openingEpoch = sheetEpoch.current;
    setPhase("starting");
    let recording: NativeAudioRecording | undefined;
    try {
      recording = await startRecording();
    } catch {
      if (sheetEpoch.current === openingEpoch) {
        setPhase("idle");
        setProblem("failed");
      }
      return;
    }
    // Closed or unmounted while the microphone was starting: nobody would ever stop this recording.
    if (sheetEpoch.current !== openingEpoch) {
      void recording?.cancel().catch(() => {});
      return;
    }
    if (recording === undefined) {
      setPhase("idle");
      setProblem("denied");
      return;
    }
    recordingRef.current = recording;
    startedAt.current = Date.now();
    setProblem(undefined);
    setPhase("recording");
  };
  const finish = (): void => {
    const recording = recordingRef.current;
    if (recording === undefined) return;
    reset();
    onDone(recording);
  };
  const cancel = (): void => {
    const recording = recordingRef.current;
    sheetEpoch.current += 1;
    reset();
    void recording?.cancel().catch(() => {});
    onClose();
  };

  return (
    <NativeSheet
      visible={visible}
      title={t("kumiko.field.audio-recorder.title")}
      onClose={cancel}
      testID="audio-recorder"
      compact
    >
      <RecorderBody
        phase={phase}
        elapsedMs={elapsedMs}
        levels={levels}
        problem={problem}
        onToggle={() => {
          if (phase === "recording") finish();
          else if (phase === "idle") void start();
        }}
      />
    </NativeSheet>
  );
}
