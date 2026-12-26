import { type ReactNode, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { FIELD_FONT_SIZE } from "./field-box-styles.ts";
import {
  AudioDuration,
  AudioToggle,
  AudioTrack,
  hasAudioTrack,
  useAudioPlayback,
} from "./file-audio.tsx";
import { type NativeFileServer, useNativeFileMeta, useNativeFileServer } from "./file-server.ts";
import { fontFamilyStyle } from "./palette.ts";
import { type DeviceFileToOpen, useSystemControls } from "./system-controls.ts";
import { ControlSymbol, DisclosureChevron } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { useNativeToast } from "./toast.tsx";
import { toneFill } from "./tone-fill.ts";

const MIN_TAP_SIZE = 44;
const THUMB_SIZE = 36;
const THUMB_RADIUS = 6;
const SYMBOL_SIZE = 22;
const ROW_GAP = 12;

const AUDIO_FILE_NAME = /\.(m4a|mp3|wav|aac)$/i;

function isAudioFile(name: string, mimeType: string | undefined): boolean {
  return AUDIO_FILE_NAME.test(name) || mimeType?.startsWith("audio/") === true;
}

/** Where the text of a row starts: after the leading symbol box and the gap. */
export const ROW_TEXT_INSET = THUMB_SIZE + ROW_GAP;

const fileRowStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", minHeight: MIN_TAP_SIZE },
    audioToggle: { marginRight: ROW_GAP },
    audioTrack: { marginLeft: THUMB_SIZE + ROW_GAP },
    opener: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: ROW_GAP,
      minHeight: MIN_TAP_SIZE,
    },
    thumb: {
      width: THUMB_SIZE,
      height: THUMB_SIZE,
      borderRadius: THUMB_RADIUS,
      backgroundColor: colors.secondary,
    },
    symbolBox: { width: THUMB_SIZE, alignItems: "center", justifyContent: "center" },
    name: { flex: 1, fontSize: FIELD_FONT_SIZE, color: colors.foreground, ...font },
    remove: {
      width: MIN_TAP_SIZE,
      height: MIN_TAP_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
  });
});

function FileThumb({
  fileId,
  variant,
}: {
  readonly fileId: string;
  readonly variant: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(fileRowStyles);
  const fileServer = useNativeFileServer();
  const [variantFailed, setVariantFailed] = useState(false);
  // A declared variant can 404 when the upload carried no field; the original always serves.
  const shownVariant = variantFailed ? undefined : variant;
  const uri = fileServer?.fileUrl(fileId, shownVariant);
  if (fileServer === undefined || uri === undefined) return <View style={styles.thumb} />;
  return (
    <Image
      key={`${fileId}:${shownVariant ?? ""}`}
      source={{
        uri,
        headers: fileServer.headers(),
      }}
      resizeMode="cover"
      style={styles.thumb}
      onError={() => setVariantFailed(true)}
    />
  );
}

export function deviceFileToOpen(
  fileServer: NativeFileServer,
  fileId: string,
  name: string,
  mimeType: string | undefined,
): DeviceFileToOpen | undefined {
  const url = fileServer.fileUrl(fileId);
  if (url === undefined) return undefined;
  return {
    url,
    headers: fileServer.headers(),
    name,
    ...(mimeType !== undefined && { mimeType }),
  };
}

export type FileOpener = { readonly open: () => void; readonly isOpening: boolean };

/**
 * Undefined when the app has no file server or system viewer, so the row is not tappable.
 * `siblings` are all files of the same field including this one, for a viewer that pages through them.
 */
export function useFileOpener(
  fileId: string,
  name: string,
  mimeType: string | undefined,
  siblings?: readonly DeviceFileToOpen[],
): FileOpener | undefined {
  const fileServer = useNativeFileServer();
  const file = fileServer && deviceFileToOpen(fileServer, fileId, name, mimeType);
  return useDeviceFileOpener(file, siblings);
}

export function useDeviceFileOpener(
  file: DeviceFileToOpen | undefined,
  siblings?: readonly DeviceFileToOpen[],
): FileOpener | undefined {
  const { openFile } = useSystemControls();
  const t = useTranslation();
  const toast = useNativeToast();
  const [isOpening, setIsOpening] = useState(false);
  // A ref, not the state: two taps in the same frame both see the stale state.
  const isOpeningRef = useRef(false);
  if (openFile === undefined || file === undefined) return undefined;
  const open = () => {
    if (isOpeningRef.current) return;
    isOpeningRef.current = true;
    setIsOpening(true);
    // The system sheet only opens after the download, which takes seconds on a slow link.
    void (siblings === undefined ? openFile(file) : openFile(file, { siblings }))
      .catch(() =>
        toast({ intent: "error", title: t("kumiko.rowAction.failed"), description: file.name }),
      )
      .finally(() => {
        isOpeningRef.current = false;
        setIsOpening(false);
      });
  };
  return { open, isOpening };
}

function FileLeading({
  fileId,
  imageVariant,
  showsThumb,
  hasPlayback,
  isAudio,
}: {
  readonly fileId: string;
  readonly imageVariant: string | undefined;
  readonly showsThumb: boolean;
  readonly hasPlayback: boolean;
  readonly isAudio: boolean;
}): ReactNode {
  const styles = useThemedStyles(fileRowStyles);
  const colors = useNativeTheme();
  if (showsThumb) return <FileThumb fileId={fileId} variant={imageVariant} />;
  if (hasPlayback) return null;
  return (
    <View style={styles.symbolBox}>
      <ControlSymbol
        name={isAudio ? "waveform" : "file"}
        size={SYMBOL_SIZE}
        color={colors.mutedForeground}
      />
    </View>
  );
}

function RowTrail({
  isOpening,
  showsChevron,
  testId,
}: {
  readonly isOpening: boolean;
  readonly showsChevron: boolean;
  readonly testId: string | undefined;
}): ReactNode {
  const colors = useNativeTheme();
  if (isOpening) {
    return (
      <ActivityIndicator
        size="small"
        color={colors.mutedForeground}
        testID={testId === undefined ? undefined : `${testId}-opening`}
      />
    );
  }
  return showsChevron ? <DisclosureChevron /> : null;
}

function FileOpenButton({
  name,
  opener,
  testId,
  showsChevron,
  children,
}: {
  readonly name: string;
  readonly opener: FileOpener | undefined;
  readonly testId: string | undefined;
  readonly showsChevron: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const t = useTranslation();
  const styles = useThemedStyles(fileRowStyles);
  const isOpening = opener?.isOpening === true;
  return (
    <Pressable
      role={opener === undefined ? undefined : "button"}
      disabled={opener === undefined}
      onPress={opener?.open}
      accessibilityState={{ busy: isOpening }}
      accessibilityLabel={
        opener === undefined ? undefined : `${t("kumiko.field.file-list.download")}: ${name}`
      }
      style={styles.opener}
    >
      {children}
      <Text numberOfLines={1} ellipsizeMode="tail" style={styles.name}>
        {name}
      </Text>
      <RowTrail
        isOpening={isOpening}
        showsChevron={showsChevron && opener !== undefined}
        testId={testId}
      />
    </Pressable>
  );
}

/** One stored file as a form row: symbol or thumbnail, name, then the remove control or a chevron. */
export function FileRow({
  fileId,
  knownName,
  testId,
  isImage = false,
  imageVariant,
  onRemove,
  showChevron = false,
}: {
  readonly fileId: string;
  readonly knownName?: string | undefined;
  readonly testId?: string | undefined;
  readonly isImage?: boolean;
  readonly imageVariant?: string | undefined;
  readonly onRemove?: (() => void) | undefined;
  readonly showChevron?: boolean;
}): ReactNode {
  const t = useTranslation();
  const styles = useThemedStyles(fileRowStyles);
  const colors = useNativeTheme();
  const meta = useNativeFileMeta(fileId);
  const name = knownName ?? meta?.fileName ?? t("kumiko.field.file-upload.attached");
  const isAudio = isAudioFile(name, meta?.mimeType);
  const playback = useAudioPlayback(fileId, isAudio);
  const opener = useFileOpener(fileId, name, meta?.mimeType);
  const showsThumb = isImage || meta?.mimeType?.startsWith("image/") === true;
  return (
    <View testID={testId}>
      <View style={styles.row}>
        {playback === undefined ? null : (
          <View style={styles.audioToggle}>
            <AudioToggle playback={playback} testId={testId} />
          </View>
        )}
        <FileOpenButton
          name={name}
          opener={opener}
          testId={testId}
          showsChevron={showChevron && !isAudio}
        >
          <FileLeading
            fileId={fileId}
            imageVariant={imageVariant}
            showsThumb={showsThumb}
            hasPlayback={playback !== undefined}
            isAudio={isAudio}
          />
        </FileOpenButton>
        {playback === undefined || hasAudioTrack(playback) ? null : (
          <AudioDuration playback={playback} testId={testId} />
        )}
        {onRemove === undefined ? null : (
          <Pressable
            role="button"
            testID={testId === undefined ? undefined : `${testId}-remove`}
            accessibilityLabel={t("kumiko.field.file-upload.remove")}
            onPress={onRemove}
            style={styles.remove}
          >
            <ControlSymbol name="x-circle-fill" size={SYMBOL_SIZE} color={colors.mutedForeground} />
          </Pressable>
        )}
      </View>
      {playback === undefined || !hasAudioTrack(playback) ? null : (
        <View style={styles.audioTrack}>
          <AudioTrack playback={playback} testId={testId} />
        </View>
      )}
    </View>
  );
}

/** The last row of a file field: a green plus and the label, no frame; a spinner replaces the plus while uploading. */
export function AddRow({
  label,
  busy,
  onPress,
  testId,
}: {
  readonly label: string;
  readonly busy: boolean;
  /** Absent when a system menu wraps the row and takes the tap. */
  readonly onPress?: (() => void) | undefined;
  readonly testId?: string | undefined;
}): ReactNode {
  const styles = useThemedStyles(fileRowStyles);
  const colors = useNativeTheme();
  return (
    <Pressable
      role="button"
      testID={testId}
      accessibilityLabel={label}
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={onPress}
      style={styles.opener}
    >
      <View style={styles.symbolBox}>
        {busy ? (
          <ActivityIndicator
            size="small"
            color={colors.mutedForeground}
            testID={testId === undefined ? undefined : `${testId}-uploading`}
          />
        ) : (
          <ControlSymbol
            name="plus-circle-fill"
            size={SYMBOL_SIZE}
            color={toneFill(colors, "ok")}
          />
        )}
      </View>
      <Text style={styles.name}>{label}</Text>
    </Pressable>
  );
}
