import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { formatAudioDuration } from "./audio-duration.ts";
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
};

const IDLE: NativeAudioPlayerState = { playing: false, durationSeconds: undefined };

/** Loads the file into a device player while the row is on screen; undefined without a binding, a URL or an audio file. */
export function useAudioPlayback(fileId: string, isAudio: boolean): AudioPlayback | undefined {
  const { createAudioPlayer } = useSystemControls();
  const fileServer = useNativeFileServer();
  const url = fileServer?.fileUrl(fileId);
  const [state, setState] = useState(IDLE);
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
