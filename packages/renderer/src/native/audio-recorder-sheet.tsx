import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { NativeSheet } from "./sheet.tsx";
import { SheetHeaderContext } from "./sheet-header-context.ts";
import type { NativeAudioRecording } from "./system-controls.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const TICK_MS = 80;
const METER_BARS = 32;
const METER_MAX_HEIGHT = 56;
const METER_MIN_HEIGHT = 3;
const BUTTON_SIZE = 72;
const RING_WIDTH = 4;
const INNER_SIZE = BUTTON_SIZE - 2 * (RING_WIDTH + 4);
const SQUARE_SIZE = 28;

const recorderStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    body: { alignItems: "center", gap: 28, paddingVertical: 24 },
    time: {
      fontSize: 56,
      fontWeight: "200",
      fontVariant: ["tabular-nums"],
      color: colors.foreground,
      ...font,
    },
    meter: { flexDirection: "row", alignItems: "center", gap: 3, height: METER_MAX_HEIGHT },
    bar: { width: 3, borderRadius: 2, backgroundColor: colors.mutedForeground },
    ring: {
      width: BUTTON_SIZE,
      height: BUTTON_SIZE,
      borderRadius: BUTTON_SIZE / 2,
      borderWidth: RING_WIDTH,
      borderColor: colors.foreground,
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
    doneButton: {
      minHeight: 44,
      paddingHorizontal: 24,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primary,
    },
    doneText: { fontSize: 17, color: colors.primaryForeground, ...font },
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
type MeterBar = { readonly id: number; readonly level: number };

const silentBars = (): readonly MeterBar[] =>
  Array.from({ length: METER_BARS }, (_, id) => ({ id, level: 0 }));

function RecorderBody({
  phase,
  elapsedMs,
  levels,
  denied,
  onToggle,
  onDone,
}: {
  readonly phase: Phase;
  readonly elapsedMs: number;
  readonly levels: readonly MeterBar[];
  readonly denied: boolean;
  readonly onToggle: () => void;
  readonly onDone: () => void;
}): ReactNode {
  const styles = useThemedStyles(recorderStyles);
  const t = useTranslation();
  const header = useContext(SheetHeaderContext);
  const doneLabel = t("kumiko.actions.done");
  const recording = phase === "recording";
  const latestDone = useRef(onDone);
  latestDone.current = onDone;
  // The system sheet shows "Done" in its bar; the drawn sheet has no bar slot, so it is drawn below.
  useEffect(() => {
    header?.set({
      label: doneLabel,
      disabled: !recording,
      loading: false,
      onPress: () => latestDone.current(),
    });
    return () => header?.set(null);
  }, [header, doneLabel, recording]);
  return (
    <View style={styles.body}>
      <Text style={styles.time} testID="audio-recorder-time">
        {formatElapsed(elapsedMs)}
      </Text>
      <View style={styles.meter} testID="audio-recorder-meter">
        {levels.map(({ id, level }) => (
          <View
            key={id}
            style={[
              styles.bar,
              { height: METER_MIN_HEIGHT + level * (METER_MAX_HEIGHT - METER_MIN_HEIGHT) },
            ]}
          />
        ))}
      </View>
      {denied ? (
        <Text style={styles.denied} testID="audio-recorder-denied">
          {t("kumiko.field.audio-recorder.microphone-denied")}
        </Text>
      ) : null}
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
      {header === undefined ? (
        <Pressable
          role="button"
          testID="audio-recorder-done"
          disabled={!recording}
          onPress={onDone}
          style={[styles.doneButton, !recording && { opacity: 0.4 }]}
        >
          <Text style={styles.doneText}>{doneLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * The recorder sheet: the round record button starts, the same button as a square stops. "Done" hands
 * the running recording to `onDone` (which stops and uploads it), closing the sheet any other way cancels.
 */
export function AudioRecorderSheet({
  visible,
  startRecording,
  onDone,
  onClose,
}: {
  readonly visible: boolean;
  readonly startRecording: () => Promise<NativeAudioRecording | undefined>;
  readonly onDone: (recording: NativeAudioRecording) => void;
  readonly onClose: () => void;
}): ReactNode {
  const t = useTranslation();
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<readonly MeterBar[]>(silentBars);
  const [denied, setDenied] = useState(false);
  const recordingRef = useRef<NativeAudioRecording | undefined>(undefined);
  const startedAt = useRef(0);
  const nextBarId = useRef(METER_BARS);
  // Bumped whenever the sheet closes, so a start that resolves later can tell it was abandoned.
  const sheetEpoch = useRef(0);

  const reset = (): void => {
    recordingRef.current = undefined;
    setPhase("idle");
    setElapsedMs(0);
    setLevels(silentBars());
    setDenied(false);
  };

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
    if (!visible) sheetEpoch.current += 1;
  }, [visible]);

  const start = async (): Promise<void> => {
    const openingEpoch = sheetEpoch.current;
    setPhase("starting");
    let recording: NativeAudioRecording | undefined;
    try {
      recording = await startRecording();
    } catch (cause) {
      if (sheetEpoch.current === openingEpoch) setPhase("idle");
      throw cause;
    }
    // Closed or unmounted while the microphone was starting: nobody would ever stop this recording.
    if (sheetEpoch.current !== openingEpoch) {
      void recording?.cancel().catch(() => {});
      return;
    }
    if (recording === undefined) {
      setPhase("idle");
      setDenied(true);
      return;
    }
    recordingRef.current = recording;
    startedAt.current = Date.now();
    setDenied(false);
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
    >
      <RecorderBody
        phase={phase}
        elapsedMs={elapsedMs}
        levels={levels}
        denied={denied}
        onToggle={() => {
          if (phase === "recording") finish();
          else if (phase === "idle") void start();
        }}
        onDone={finish}
      />
    </NativeSheet>
  );
}
