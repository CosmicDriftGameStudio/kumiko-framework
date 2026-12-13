import { type ReactNode, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import { deviceFileToOpen, FileRow, useFileOpener } from "./file-rows.tsx";
import { useNativeFileMeta, useNativeFileMetas, useNativeFileServer } from "./file-server.ts";
import { radiusScale } from "./palette.ts";
import { detailStyles } from "./row-detail.tsx";
import type { DeviceFileToOpen } from "./system-controls.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const PREVIEW_HEIGHT = 200;
// Full row width on a phone; across an iPad row the cropped picture would be a thin strip.
const PREVIEW_MAX_WIDTH = 360;

const previewStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    preview: {
      height: PREVIEW_HEIGHT,
      maxWidth: PREVIEW_MAX_WIDTH,
      borderRadius: radiusScale(colors.radius).lg,
      backgroundColor: colors.secondary,
      overflow: "hidden",
    },
    image: { width: "100%", height: "100%" },
  }),
);

/** A file field of a detail page: its label, then one tappable file row per file. */
export function FileFieldRow({
  label,
  fileIds,
  testId,
}: {
  readonly label: string;
  readonly fileIds: readonly string[];
  readonly testId: string;
}): ReactNode {
  const base = useThemedStyles(detailStyles);
  return (
    <View testID={testId} style={[base.row, base.fileEntry]}>
      <Text style={base.label}>{label}</Text>
      {fileIds.map((fileId) => (
        <FileRow key={fileId} fileId={fileId} showChevron testId={`${testId}-file-${fileId}`} />
      ))}
    </View>
  );
}

function ImagePreview({
  fileId,
  variant,
  siblings,
  testId,
}: {
  readonly fileId: string;
  readonly variant: string | undefined;
  readonly siblings: readonly DeviceFileToOpen[] | undefined;
  readonly testId: string;
}): ReactNode {
  const styles = useThemedStyles(previewStyles);
  const t = useTranslation();
  const fileServer = useNativeFileServer();
  const meta = useNativeFileMeta(fileId);
  const name = meta?.fileName ?? t("kumiko.field.file-upload.attached");
  const opener = useFileOpener(fileId, name, meta?.mimeType, siblings);
  const [variantFailed, setVariantFailed] = useState(false);
  // A declared variant can 404 when the upload carried no field; the original always serves.
  const shownVariant = variantFailed ? undefined : variant;
  const uri = fileServer?.fileUrl(fileId, shownVariant);
  return (
    <Pressable
      role={opener === undefined ? "img" : "button"}
      testID={testId}
      disabled={opener === undefined}
      onPress={opener?.open}
      accessibilityLabel={
        opener === undefined ? name : `${t("kumiko.field.file-list.download")}: ${name}`
      }
      style={styles.preview}
    >
      {fileServer === undefined || uri === undefined ? null : (
        <Image
          key={`${fileId}:${shownVariant ?? ""}`}
          source={{ uri, headers: fileServer.headers() }}
          resizeMode="cover"
          style={styles.image}
          onError={() => setVariantFailed(true)}
        />
      )}
    </Pressable>
  );
}

/** Every image of the field as a file to open, in order; undefined while a lookup runs or for a single image. */
function useImageSiblings(fileIds: readonly string[]): readonly DeviceFileToOpen[] | undefined {
  const fileServer = useNativeFileServer();
  const t = useTranslation();
  const metas = useNativeFileMetas(fileIds);
  if (fileServer === undefined || metas === undefined || fileIds.length < 2) return undefined;
  const files = fileIds.map((fileId) => {
    const meta = metas.get(fileId);
    const name = meta?.fileName ?? t("kumiko.field.file-upload.attached");
    return deviceFileToOpen(fileServer, fileId, name, meta?.mimeType);
  });
  return files.filter((file) => file !== undefined);
}

/** An image field of a detail page: its label, then a preview per image; a tap opens the picture. */
export function ImageFieldRow({
  label,
  fileIds,
  variant,
  testId,
}: {
  readonly label: string;
  readonly fileIds: readonly string[];
  readonly variant: string | undefined;
  readonly testId: string;
}): ReactNode {
  const base = useThemedStyles(detailStyles);
  const siblings = useImageSiblings(fileIds);
  return (
    <View testID={testId} style={[base.row, base.fileEntry]}>
      <Text style={base.label}>{label}</Text>
      {fileIds.map((fileId) => (
        <ImagePreview
          key={fileId}
          fileId={fileId}
          variant={variant}
          siblings={siblings}
          testId={`${testId}-image-${fileId}`}
        />
      ))}
    </View>
  );
}
