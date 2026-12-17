import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useTranslation } from "../i18n.tsx";
import {
  clampSeconds,
  formatAudioDuration,
  jumpStepSeconds,
  secondsAtOffset,
} from "./audio-duration.ts";
import { EdgeBackSwipe } from "./edge-back-swipe.tsx";
import { FIELD_FONT_SIZE } from "./field-box-styles.ts";
import { useNativeFileServer } from "./file-server.ts";
import { fontFamilyStyle } from "./palette.ts";
import {
  type NativeAudioPlayer,
  type NativeAudioPlayerState,
  useSystemControls,
} from "./system-controls.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const BUTTON_SIZE = 36;
const TRIANGLE_HEIGHT = 14;
const TRIANGLE_WIDTH = 12;
const BAR_WIDTH = 4;
const BAR_HEIGHT = 14;
const TRACK_TOUCH_HEIGHT = 44;
const TRACK_PADDING = 8;
const TRACK_THICKNESS = 4;
const HANDLE_SIZE = 14;
const HELD_TOLERANCE_SECONDS = 1.5;
const HELD_TIMEOUT_MS = 1500;

const audioStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    button: {
      width: BUTTON_SIZE,
      height: BUTTON_SIZE,
      borderRadius: BUTTON_SIZE / 2,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    triangle: {
      width: 0,
      height: 0,
      marginLeft: 3,
      borderTopWidth: TRIANGLE_HEIGHT / 2,
      borderBottomWidth: TRIANGLE_HEIGHT / 2,
      borderLeftWidth: TRIANGLE_WIDTH,
      borderTopColor: "transparent",
      borderBottomColor: "transparent",
      borderLeftColor: colors.primaryForeground,
    },
    bars: { flexDirection: "row", gap: 3 },
    bar: {
      width: BAR_WIDTH,
      height: BAR_HEIGHT,
      borderRadius: 1,
      backgroundColor: colors.primaryForeground,
    },
    trackTouch: {
      minHeight: TRACK_TOUCH_HEIGHT,
      justifyContent: "center",
      paddingHorizontal: TRACK_PADDING,
    },
    trackLine: {
      height: TRACK_THICKNESS,
      borderRadius: TRACK_THICKNESS / 2,
      backgroundColor: colors.borderStrong,
    },
    trackFill: {
      position: "absolute",
      left: 0,
      top: 0,
      height: TRACK_THICKNESS,
      borderRadius: TRACK_THICKNESS / 2,
      backgroundColor: colors.mutedForeground,
    },
    trackHandle: {
      position: "absolute",
      top: (TRACK_THICKNESS - HANDLE_SIZE) / 2,
      width: HANDLE_SIZE,
      height: HANDLE_SIZE,
      marginLeft: -HANDLE_SIZE / 2,
      borderRadius: HANDLE_SIZE / 2,
      backgroundColor: colors.foreground,
    },
    trackTimes: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: TRACK_PADDING,
    },
    trackTime: {
      fontSize: FIELD_FONT_SIZE - 3,
      color: colors.mutedForeground,
      fontVariant: ["tabular-nums"],
      ...fontFamilyStyle(colors.fontFamily),
    },
    duration: {
      paddingHorizontal: 8,
      fontSize: FIELD_FONT_SIZE,
      color: colors.mutedForeground,
      fontVariant: ["tabular-nums"],
      ...fontFamilyStyle(colors.fontFamily),
    },
  }),
);

export type AudioPlayback = {
  readonly state: NativeAudioPlayerState;
  readonly toggle: () => void;
  /** Absent when the player cannot jump. */
  readonly seekTo: ((seconds: number) => void) | undefined;
};

const IDLE: NativeAudioPlayerState = { playing: false, durationSeconds: undefined };

/** Loads the file into a device player while the row is on screen; undefined without a binding, a URL or an audio file. */
export function useAudioPlayback(fileId: string, isAudio: boolean): AudioPlayback | undefined {
  const { createAudioPlayer } = useSystemControls();
  const fileServer = useNativeFileServer();
  const url = fileServer?.fileUrl(fileId);
  const [state, setState] = useState(IDLE);
  const [canSeek, setCanSeek] = useState(false);
  const playerRef = useRef<NativeAudioPlayer | undefined>(undefined);
  useEffect(() => {
    if (
      !isAudio ||
      createAudioPlayer === undefined ||
      fileServer === undefined ||
      url === undefined
    ) {
      return;
    }
    const player = createAudioPlayer({ url, headers: fileServer.headers() });
    playerRef.current = player;
    setCanSeek(player.seekTo !== undefined);
    const unsubscribe = player.subscribe(setState);
    return () => {
      unsubscribe();
      player.release();
      playerRef.current = undefined;
      setState(IDLE);
    };
  }, [isAudio, createAudioPlayer, fileServer, url]);
  if (!isAudio || createAudioPlayer === undefined || url === undefined) return undefined;
  return {
    state,
    toggle: () => {
      if (state.playing) playerRef.current?.pause();
      else playerRef.current?.play();
    },
    seekTo: canSeek ? (seconds) => playerRef.current?.seekTo?.(seconds) : undefined,
  };
}

export function AudioToggle({
  playback,
  testId,
}: {
  readonly playback: AudioPlayback;
  readonly testId: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(audioStyles);
  const t = useTranslation();
  const { playing } = playback.state;
  return (
    <Pressable
      role="button"
      testID={testId === undefined ? undefined : `${testId}-play`}
      accessibilityLabel={t(
        playing ? "kumiko.field.file-audio.pause" : "kumiko.field.file-audio.play",
      )}
      accessibilityState={{ selected: playing }}
      onPress={playback.toggle}
      style={styles.button}
    >
      {playing ? (
        <View style={styles.bars}>
          <View style={styles.bar} />
          <View style={styles.bar} />
        </View>
      ) : (
        <View style={styles.triangle} />
      )}
    </Pressable>
  );
}

/** The timeline replaces the single length once the length is known and the player can jump. */
export function hasAudioTrack(playback: AudioPlayback): boolean {
  return playback.state.durationSeconds !== undefined && playback.seekTo !== undefined;
}

type Scrub = {
  readonly shownSeconds: number;
  readonly onLayout: (event: LayoutChangeEvent) => void;
  readonly panHandlers: object;
  readonly jumpTo: (seconds: number) => void;
};

/** Drag follows the finger; the jump happens on release and the handle stays put until the player reports the new place. */
function useScrub(playback: AudioPlayback, durationSeconds: number): Scrub {
  const { positionSeconds = 0 } = playback.state;
  const [barWidth, setBarWidth] = useState(0);
  const [dragSeconds, setDragSeconds] = useState<number | undefined>(undefined);
  const [heldSeconds, setHeldSeconds] = useState<number | undefined>(undefined);
  const latest = useRef({ barWidth, durationSeconds, seekTo: playback.seekTo });
  latest.current = { barWidth, durationSeconds, seekTo: playback.seekTo };
  const startX = useRef(0);

  useEffect(() => {
    if (heldSeconds === undefined) return;
    if (Math.abs(positionSeconds - heldSeconds) <= HELD_TOLERANCE_SECONDS) {
      setHeldSeconds(undefined);
    }
  }, [heldSeconds, positionSeconds]);

  // Own effect: a position report must not restart the timer, or a jump the player never reports pins the handle while it plays.
  useEffect(() => {
    if (heldSeconds === undefined) return;
    const timer = setTimeout(() => setHeldSeconds(undefined), HELD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [heldSeconds]);

  const jumpTo = (seconds: number): void => {
    const target = clampSeconds(seconds, latest.current.durationSeconds);
    setHeldSeconds(target);
    latest.current.seekTo?.(target);
  };
  const jumpRef = useRef(jumpTo);
  jumpRef.current = jumpTo;

  const panHandlers = useMemo(() => {
    const secondsAt = (offsetX: number): number =>
      secondsAtOffset(
        offsetX - TRACK_PADDING,
        latest.current.barWidth - 2 * TRACK_PADDING,
        latest.current.durationSeconds,
      );
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      // Without this the page's scroll view takes over a sideways drag halfway.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        startX.current = event.nativeEvent.locationX;
        setDragSeconds(secondsAt(startX.current));
      },
      onPanResponderMove: (_event, drag) => setDragSeconds(secondsAt(startX.current + drag.dx)),
      onPanResponderRelease: (_event, drag) => {
        setDragSeconds(undefined);
        jumpRef.current(secondsAt(startX.current + drag.dx));
      },
      onPanResponderTerminate: () => setDragSeconds(undefined),
    }).panHandlers;
  }, []);

  return {
    shownSeconds: dragSeconds ?? heldSeconds ?? positionSeconds,
    onLayout: (event) => setBarWidth(event.nativeEvent.layout.width),
    panHandlers,
    jumpTo,
  };
}

/** A thin bar under the row with the time gone on the left and the time left on the right; tap or drag to jump. */
export function AudioTrack({
  playback,
  testId,
}: {
  readonly playback: AudioPlayback;
  readonly testId: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(audioStyles);
  const t = useTranslation();
  const { durationSeconds } = playback.state;
  const scrub = useScrub(playback, durationSeconds ?? 0);
  if (durationSeconds === undefined) return null;
  const shown = clampSeconds(scrub.shownSeconds, durationSeconds);
  const fraction = durationSeconds > 0 ? shown / durationSeconds : 0;
  const idFor = (part: string): string | undefined =>
    testId === undefined ? undefined : `${testId}-${part}`;
  const onAction = (event: AccessibilityActionEvent): void => {
    const step = jumpStepSeconds(durationSeconds);
    if (event.nativeEvent.actionName === "increment") scrub.jumpTo(shown + step);
    if (event.nativeEvent.actionName === "decrement") scrub.jumpTo(shown - step);
  };
  return (
    <View testID={idFor("track")}>
      <EdgeBackSwipe />
      <View
        {...scrub.panHandlers}
        onLayout={scrub.onLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={t("kumiko.field.file-audio.position")}
        accessibilityValue={{
          min: 0,
          max: Math.round(durationSeconds),
          now: Math.round(shown),
          text: t("kumiko.field.file-audio.position-value", {
            elapsed: formatAudioDuration(shown),
            total: formatAudioDuration(durationSeconds),
          }),
        }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={onAction}
        style={styles.trackTouch}
      >
        <View pointerEvents="none" style={styles.trackLine}>
          <View style={[styles.trackFill, { width: `${fraction * 100}%` }]} />
          <View style={[styles.trackHandle, { left: `${fraction * 100}%` }]} />
        </View>
      </View>
      <View style={styles.trackTimes} pointerEvents="none">
        <Text testID={idFor("elapsed")} style={styles.trackTime}>
          {formatAudioDuration(shown)}
        </Text>
        <Text testID={idFor("remaining")} style={styles.trackTime}>
          {`-${formatAudioDuration(durationSeconds - shown)}`}
        </Text>
      </View>
    </View>
  );
}

export function AudioDuration({
  playback,
  testId,
}: {
  readonly playback: AudioPlayback;
  readonly testId: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(audioStyles);
  const { playing, positionSeconds, durationSeconds } = playback.state;
  return (
    <Text testID={testId === undefined ? undefined : `${testId}-duration`} style={styles.duration}>
      {formatAudioDuration(playing ? (positionSeconds ?? durationSeconds) : durationSeconds)}
    </Text>
  );
}
