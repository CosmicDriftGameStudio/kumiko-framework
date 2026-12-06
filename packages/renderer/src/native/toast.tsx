import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from "react-native";
import type { ToastIntent, ToastProps } from "../headless/contracts/index.ts";
import { fontFamilyStyle } from "./palette.ts";
import { useSystemControls } from "./system-controls.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";
import { toneFill } from "./tone-colors.ts";

export type NativeToastRequest = {
  readonly intent: ToastIntent;
  readonly title: string;
  readonly description?: string;
};

type Notify = (toast: NativeToastRequest) => void;

/** Starts a timer and returns its cancel function. */
export type ToastScheduler = (run: () => void, delayMs: number) => () => void;

const DEFAULT_DURATION_MS = 4000;
const DEFAULT_BOTTOM_INSET = 0;
// Clears the system search field or tab bar that sits at the bottom of a page.
const BOTTOM_BAR_CLEARANCE = 60;

const NotifyContext = createContext<Notify>(() => {});

const timeoutScheduler: ToastScheduler = (run, delayMs) => {
  const handle = setTimeout(run, delayMs);
  return () => clearTimeout(handle);
};

const INTENT_SYMBOL: Readonly<Record<ToastIntent, string>> = {
  info: "info",
  success: "check-circle",
  warning: "alert-triangle",
  error: "x-circle",
};

// The capsule inverts the page (dark on a light page), like a system notice; the symbol carries the intent.
const toastStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    capsule: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 48,
      borderRadius: 24,
      paddingVertical: 12,
      paddingHorizontal: 20,
      maxWidth: "100%",
    },
    texts: { flexShrink: 1, gap: 2 },
    title: { fontSize: 15, fontWeight: "600", color: colors.background, ...font },
    description: { fontSize: 13, color: colors.background, ...font },
  });
});

const hostStyles = StyleSheet.create({
  fill: { flex: 1 },
  lane: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "center",
    pointerEvents: "box-none",
  },
});

/** The toast capsule: the native binding of the `Toast` contract. */
export function NativeToast({ intent, title, description, onDismiss }: ToastProps): ReactNode {
  const styles = useThemedStyles(toastStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      testID="toast"
      role={intent === "error" ? "alert" : "status"}
      aria-live={intent === "error" ? "assertive" : "polite"}
      onPress={onDismiss}
      style={[styles.capsule, { backgroundColor: theme.foreground }]}
    >
      <ControlSymbol name={INTENT_SYMBOL[intent]} size={20} color={toneFill(theme, intent)} />
      <View style={styles.texts}>
        <Text style={styles.title}>{title}</Text>
        {description === undefined ? null : <Text style={styles.description}>{description}</Text>}
      </View>
    </Pressable>
  );
}

type Shown = { readonly id: number; readonly toast: NativeToastRequest };

/** Shows the latest toast above its children; a new one replaces the current one. */
export function NativeToastHost({
  children,
  bottomInset = DEFAULT_BOTTOM_INSET,
  durationMs = DEFAULT_DURATION_MS,
  schedule = timeoutScheduler,
}: {
  readonly children: ReactNode;
  /** Safe-area inset at the bottom (points); the capsule sits above it. */
  readonly bottomInset?: number;
  readonly durationMs?: number;
  readonly schedule?: ToastScheduler;
}): ReactNode {
  const { haptic } = useSystemControls();
  const [shown, setShown] = useState<Shown | undefined>(undefined);
  const nextId = useRef(0);
  const notify = useCallback<Notify>(
    (toast) => {
      nextId.current += 1;
      setShown({ id: nextId.current, toast });
      if (toast.intent === "success") haptic?.("success");
      // aria-live reaches the screen reader on Android only; iOS needs the announcement.
      AccessibilityInfo.announceForAccessibility(
        toast.description === undefined ? toast.title : `${toast.title}. ${toast.description}`,
      );
    },
    [haptic],
  );
  const dismiss = useCallback(() => setShown(undefined), []);
  const shownId = shown?.id;
  useEffect(() => {
    if (shownId === undefined) return undefined;
    return schedule(dismiss, durationMs);
  }, [shownId, schedule, durationMs, dismiss]);
  const laneStyle = useMemo(
    () => [hostStyles.lane, { bottom: bottomInset + BOTTOM_BAR_CLEARANCE }],
    [bottomInset],
  );
  return (
    <NotifyContext value={notify}>
      <View style={hostStyles.fill}>
        {children}
        <View style={laneStyle}>
          {shown === undefined ? null : <NativeToast {...shown.toast} onDismiss={dismiss} />}
        </View>
      </View>
    </NotifyContext>
  );
}

/** Without a NativeToastHost above, the returned function does nothing. */
export function useNativeToast(): Notify {
  return useContext(NotifyContext);
}
