import type { ReactNode } from "react";
import { Image, type ImageSourcePropType, StyleSheet, Text, View } from "react-native";
import type { PhotoGridProps } from "../primitives-record-guidance.ts";
import type { FileValueListProps } from "../primitives-value-display-types.ts";
import { FileRow } from "./file-rows.tsx";
import { type NativeFileServer, useNativeFileServer } from "./file-server.ts";
import { RuledRows } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const fileDisplayStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const radius = radiusScale(colors.radius);
  return StyleSheet.create({
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
    tile: { flexBasis: "47%", flexGrow: 1, gap: 4 },
    imageBox: {
      aspectRatio: 4 / 3,
      borderRadius: radius.md,
      backgroundColor: colors.secondary,
      overflow: "hidden",
    },
    image: { width: "100%", height: "100%" },
    badge: {
      position: "absolute",
      top: 6,
      left: 6,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      backgroundColor: colors.card,
    },
    badgeText: { fontSize: 12, color: colors.foreground, ...font },
    caption: { fontSize: 13, color: colors.mutedForeground, ...font },
    title: { fontSize: 15, fontWeight: "600", color: colors.foreground, ...font },
    meta: { fontSize: 13, color: colors.mutedForeground, ...font },
    text: { fontSize: 13, fontStyle: "italic", color: colors.mutedForeground, ...font },
  });
});

export function NativeFileValueList({ fileIds, testId }: FileValueListProps): ReactNode {
  if (fileIds.length === 0) return null;
  return (
    <View testID={testId}>
      <RuledRows>
        {fileIds.map((fileId) => (
          <FileRow
            key={fileId}
            fileId={fileId}
            showChevron
            testId={testId === undefined ? undefined : `${testId}-${fileId}`}
          />
        ))}
      </RuledRows>
    </View>
  );
}

type Tile = PhotoGridProps["tiles"][number];

// A relative path has no origin on a device: it resolves against the file server, or is dropped.
function imageSourceOf(
  imageUrl: string | undefined,
  imageUri: string | undefined,
  fileServer: NativeFileServer | undefined,
): ImageSourcePropType | undefined {
  if (imageUri !== undefined && fileServer !== undefined) {
    return { uri: imageUri, headers: fileServer.headers() };
  }
  if (imageUrl === undefined) return undefined;
  if (!imageUrl.startsWith("/")) return { uri: imageUrl };
  const resolved = fileServer?.serverUrl(imageUrl);
  return resolved === undefined || fileServer === undefined
    ? undefined
    : { uri: resolved, headers: fileServer.headers() };
}

function TileImage({ tile }: { readonly tile: Tile }): ReactNode {
  const styles = useThemedStyles(fileDisplayStyles);
  const fileServer = useNativeFileServer();
  const imageUri = tile.imageId === undefined ? undefined : fileServer?.fileUrl(tile.imageId);
  const source = imageSourceOf(tile.imageUrl, imageUri, fileServer);
  return (
    <View style={styles.imageBox}>
      {source === undefined ? null : (
        <Image source={source} resizeMode="cover" style={styles.image} />
      )}
      {tile.badge === undefined ? null : (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{tile.badge}</Text>
        </View>
      )}
    </View>
  );
}

export function NativePhotoGrid({ tiles, testId }: PhotoGridProps): ReactNode {
  const styles = useThemedStyles(fileDisplayStyles);
  return (
    <View testID={testId} style={styles.grid}>
      {tiles.map((tile) => (
        <View key={tile.id} style={styles.tile}>
          <TileImage tile={tile} />
          {tile.caption === undefined ? null : <Text style={styles.caption}>{tile.caption}</Text>}
          {tile.title === undefined ? null : <Text style={styles.title}>{tile.title}</Text>}
          {tile.meta === undefined ? null : <Text style={styles.meta}>{tile.meta}</Text>}
          {tile.text === undefined ? null : <Text style={styles.text}>{tile.text}</Text>}
          {tile.actions}
        </View>
      ))}
    </View>
  );
}
