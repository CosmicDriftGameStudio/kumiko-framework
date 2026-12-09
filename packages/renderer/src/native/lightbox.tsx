import { type ReactNode, useEffect, useMemo, useRef } from "react";
import {
  FlatList,
  Image,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "../i18n.tsx";
import type { LightboxImage, LightboxProps } from "../primitives.tsx";

const MAX_ZOOM_SCALE = 4;
const DISMISS_DRAG_PX = 100;
const DRAG_START_PX = 12;
const CONTROL_SIZE = 44;
const OVERLAY_CONTROL = "rgba(255,255,255,0.18)";
const OVERLAY_TEXT = "#ffffff";

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000000" },
  page: { alignItems: "center", justifyContent: "center" },
  topBar: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
  },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
  control: {
    minWidth: CONTROL_SIZE,
    height: CONTROL_SIZE,
    paddingHorizontal: 14,
    borderRadius: CONTROL_SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: OVERLAY_CONTROL,
  },
  controlText: { color: OVERLAY_TEXT, fontSize: 17 },
  step: { position: "absolute", top: "50%", marginTop: -CONTROL_SIZE / 2 },
  stepBack: { left: 12 },
  stepForward: { right: 12 },
  position: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
  },
  positionText: { color: OVERLAY_TEXT, fontSize: 13 },
});

function clampedIndex(requested: number, total: number): number {
  return Math.min(Math.max(requested, 0), total - 1);
}

export function NativeLightbox(props: LightboxProps): ReactNode {
  const { open, onOpenChange, testId, actions, showPosition = true } = props;
  const t = useTranslation();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const listRef = useRef<FlatList<LightboxImage>>(null);

  const images: readonly LightboxImage[] = useMemo(
    () => ("images" in props ? props.images : [{ src: props.src, alt: props.alt }]),
    [props],
  );
  const onIndexChange = "images" in props ? props.onIndexChange : undefined;
  const total = images.length;
  // Clamped so a stale index after the image set shrinks never shows nothing.
  const index = clampedIndex("images" in props ? props.index : 0, total);

  // The app owns the index, so a change from outside (the step buttons) scrolls the pager along.
  useEffect(() => {
    if (open && total > 0)
      listRef.current?.scrollToOffset({ offset: width * index, animated: true });
  }, [open, index, total, width]);

  const dismissPan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, drag) =>
          drag.dy > DRAG_START_PX && drag.dy > Math.abs(drag.dx) * 1.5,
        onPanResponderRelease: (_event, drag) => {
          if (drag.dy > DISMISS_DRAG_PX) onOpenChange(false);
        },
      }),
    [onOpenChange],
  );

  const current = images[index];
  if (current === undefined) return null;
  const canNavigate = onIndexChange !== undefined && total > 1;
  const goTo = (target: number): void => onIndexChange?.((target + total) % total);

  return (
    <Modal
      visible={open}
      transparent={false}
      animationType="fade"
      presentationStyle="fullScreen"
      onRequestClose={() => onOpenChange(false)}
    >
      <View style={styles.root} testID={testId} {...dismissPan.panHandlers}>
        <FlatList
          ref={listRef}
          data={images}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          keyExtractor={(image, position) => `${position}-${image.src}`}
          initialScrollIndex={index}
          getItemLayout={(_data, position) => ({
            length: width,
            offset: width * position,
            index: position,
          })}
          onMomentumScrollEnd={(event) => {
            const settled = clampedIndex(
              Math.round(event.nativeEvent.contentOffset.x / width),
              total,
            );
            if (settled !== index) onIndexChange?.(settled);
          }}
          renderItem={({ item }) => (
            // Pinch zoom comes from the iOS scroll view; Android shows the image unzoomed.
            <ScrollView
              style={{ width, height }}
              contentContainerStyle={[styles.page, { width, height }]}
              maximumZoomScale={MAX_ZOOM_SCALE}
              minimumZoomScale={1}
              centerContent
              showsHorizontalScrollIndicator={false}
              showsVerticalScrollIndicator={false}
            >
              <Image
                source={{ uri: item.src }}
                accessibilityLabel={item.alt}
                resizeMode="contain"
                style={{ width, height }}
              />
            </ScrollView>
          )}
        />
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <View style={styles.actions}>{actions}</View>
          <Pressable
            role="button"
            aria-label={t("kumiko.dialog.close")}
            testID={testId === undefined ? undefined : `${testId}-close`}
            onPress={() => onOpenChange(false)}
            style={styles.control}
          >
            <Text style={styles.controlText}>✕</Text>
          </Pressable>
        </View>
        {canNavigate && (
          <>
            <Pressable
              role="button"
              aria-label={t("kumiko.lightbox.previous")}
              onPress={() => goTo(index - 1)}
              style={[styles.control, styles.step, styles.stepBack]}
            >
              <Text style={styles.controlText}>‹</Text>
            </Pressable>
            <Pressable
              role="button"
              aria-label={t("kumiko.lightbox.next")}
              onPress={() => goTo(index + 1)}
              style={[styles.control, styles.step, styles.stepForward]}
            >
              <Text style={styles.controlText}>›</Text>
            </Pressable>
            {showPosition && (
              <View style={[styles.position, { bottom: insets.bottom + 16 }]}>
                <Text style={styles.positionText}>
                  {t("kumiko.lightbox.position", { current: index + 1, total })}
                </Text>
              </View>
            )}
          </>
        )}
      </View>
    </Modal>
  );
}
