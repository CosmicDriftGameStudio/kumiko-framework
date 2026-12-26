import {
  type ComponentRef,
  createContext,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated,
  type HostInstance,
  Pressable,
  type PressableProps,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from "react-native";
import { FIELD_FONT_SIZE } from "./field-box-styles.ts";
import type { FieldChrome } from "./field-context.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const OUTLINE_WIDTH = 1;
const OUTLINE_WIDTH_ACTIVE = 2;
const FIELD_HEIGHT = 56;
const FIELD_RADIUS = 4;
const SIDE_PADDING = 16;
const LABEL_FLOATED_SIZE = 12;
// Centres the resting label: an explicit line height, so the font's own metrics cannot move it.
const LABEL_REST_LINE = 24;
const LABEL_FLOATED_LINE = 16;
const LABEL_REST_TOP = (FIELD_HEIGHT - LABEL_REST_LINE) / 2 - OUTLINE_WIDTH;
/** How far a floated label stands above its field, so a scroll area must not start right at the field. */
export const FLOATED_LABEL_OVERHANG = 10;
const LABEL_FLOATED_TOP = -FLOATED_LABEL_OVERHANG;
const LABEL_SIDE = SIDE_PADDING - 4 - OUTLINE_WIDTH;
const LABEL_ANIMATION_MS = 150;

const outlinedStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    box: { minHeight: FIELD_HEIGHT, borderRadius: FIELD_RADIUS, justifyContent: "center" },
    content: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 14,
    },
    label: {
      position: "absolute",
      left: LABEL_SIDE,
      paddingHorizontal: 4,
      pointerEvents: "none",
      ...font,
    },
    labelFloated: { backgroundColor: colors.background },
  });
});

type OutlinedControl = {
  /** False while the label rests in the field: a placeholder would sit under it. */
  readonly floated: boolean;
  /** An input with an example text moves the label up, so the example can be read. */
  readonly onPlaceholder: (shown: boolean) => void;
  readonly onFocus: () => void;
  readonly onBlur: () => void;
};

const NO_OUTLINE: OutlinedControl = {
  floated: true,
  onPlaceholder: () => {},
  onFocus: () => {},
  onBlur: () => {},
};

const OutlinedControlContext = createContext<OutlinedControl>(NO_OUTLINE);

/** What a control inside an outlined field reports and reads: its focus, and whether the label has moved up. */
export function useOutlinedControl(): OutlinedControl {
  return useContext(OutlinedControlContext);
}

/** A TextInput that tells the outlined field around it about focus and about its placeholder. */
export function OutlineAwareTextInput({
  onFocus,
  onBlur,
  placeholder,
  ...rest
}: TextInputProps & { readonly ref?: Ref<ComponentRef<typeof TextInput>> }): ReactNode {
  const control = useOutlinedControl();
  const { onPlaceholder } = control;
  const hasPlaceholder = placeholder !== undefined && placeholder !== "";
  useEffect(() => onPlaceholder(hasPlaceholder), [onPlaceholder, hasPlaceholder]);
  return (
    <TextInput
      {...rest}
      placeholder={control.floated ? placeholder : undefined}
      onFocus={(event) => {
        control.onFocus();
        onFocus?.(event);
      }}
      onBlur={(event) => {
        control.onBlur();
        onBlur?.(event);
      }}
    />
  );
}

type OutlinedFieldProps = {
  readonly chrome: FieldChrome;
  readonly filled: boolean;
  readonly hasError?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly multiline?: boolean | undefined;
  /** Held up while something beside the field (a picker, a sheet) is open on it. */
  readonly active?: boolean | undefined;
  /** A prefix in front of the text leaves no room for a resting label. */
  readonly floatsAlways?: boolean | undefined;
  readonly onPress?: (() => void) | undefined;
  readonly pressRef?: RefObject<HostInstance | null> | undefined;
  readonly pressProps?: Omit<PressableProps, "style" | "children" | "onPress" | "disabled">;
  readonly children: ReactNode;
};

function useLabelProgress(floated: boolean): Animated.Value {
  const progress = useRef(new Animated.Value(floated ? 1 : 0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: floated ? 1 : 0,
      duration: LABEL_ANIMATION_MS,
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [floated, progress]);
  return progress;
}

function OutlinedLabel({
  chrome,
  floated,
  progress,
  color,
  requiredColor,
}: {
  readonly chrome: FieldChrome;
  readonly floated: boolean;
  readonly progress: Animated.Value;
  readonly color: string;
  readonly requiredColor: string;
}): ReactNode {
  const styles = useThemedStyles(outlinedStyles);
  return (
    <Animated.Text
      nativeID={chrome.labelId}
      testID={`${chrome.labelId}-outlined`}
      numberOfLines={1}
      style={[
        styles.label,
        floated ? styles.labelFloated : undefined,
        {
          color,
          lineHeight: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [LABEL_REST_LINE, LABEL_FLOATED_LINE],
          }),
          fontSize: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [FIELD_FONT_SIZE, LABEL_FLOATED_SIZE],
          }),
          top: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [LABEL_REST_TOP, LABEL_FLOATED_TOP],
          }),
        },
      ]}
    >
      {chrome.label}
      {chrome.required ? <Text style={{ color: requiredColor }}> *</Text> : null}
    </Animated.Text>
  );
}

/** A Material 3 outlined text field: the label sits in the box and moves onto the top edge once there is focus or a value. */
export function AndroidOutlinedField({
  chrome,
  filled,
  hasError,
  disabled,
  multiline,
  active,
  floatsAlways,
  onPress,
  pressRef,
  pressProps,
  children,
}: OutlinedFieldProps): ReactNode {
  const styles = useThemedStyles(outlinedStyles);
  const colors = useNativeTheme();
  const [focused, setFocused] = useState(false);
  const [hasPlaceholder, setHasPlaceholder] = useState(false);
  const locked = disabled === true;
  const highlighted = !locked && (focused || active === true);
  const floated = locked || filled || highlighted || hasPlaceholder || floatsAlways === true;
  const progress = useLabelProgress(floated);
  const control = useMemo<OutlinedControl>(
    () => ({
      floated,
      onPlaceholder: setHasPlaceholder,
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
    }),
    [floated],
  );
  const failed = chrome.hasError || hasError === true;
  // A value nobody can change is plain text: no frame, no required asterisk.
  let width = highlighted ? OUTLINE_WIDTH_ACTIVE : OUTLINE_WIDTH;
  if (locked) width = 0;
  let borderColor = colors.mutedForeground;
  if (failed) borderColor = colors.destructive;
  else if (highlighted) borderColor = colors.primary;
  let labelColor = colors.mutedForeground;
  if (failed) labelColor = colors.destructive;
  else if (highlighted) labelColor = colors.primary;
  const boxStyle = [
    styles.box,
    { borderWidth: width, borderColor, paddingHorizontal: SIDE_PADDING - width },
    multiline === true ? { justifyContent: "flex-start" as const } : undefined,
  ];
  const body = (
    <>
      <View style={styles.content}>{children}</View>
      <OutlinedLabel
        chrome={locked ? { ...chrome, required: false } : chrome}
        floated={floated}
        progress={progress}
        color={labelColor}
        requiredColor={colors.destructive}
      />
    </>
  );
  return (
    <OutlinedControlContext value={control}>
      {onPress === undefined ? (
        <View testID={`${chrome.labelId}-outline`} style={boxStyle}>
          {body}
        </View>
      ) : (
        <Pressable
          {...pressProps}
          testID={pressProps?.testID ?? `${chrome.labelId}-outline`}
          ref={pressRef}
          disabled={disabled === true}
          onPress={onPress}
          style={boxStyle}
        >
          {body}
        </Pressable>
      )}
    </OutlinedControlContext>
  );
}
