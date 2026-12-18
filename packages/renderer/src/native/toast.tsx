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
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from "react-native";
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
  /** Android draws a toast with an action as a snackbar; elsewhere the capsule carries the action at its right edge. */
  readonly action?: { readonly label: string; readonly onPress: () => void };
  /** Runs once when the toast ends without its action being pressed (timeout, dismissal, replacement). */
  readonly onExpire?: () => void;
};

type NativeToastAction = { readonly label: string; readonly onPress: () => void };

type Notify = (toast: NativeToastRequest) => void;

/** Starts a timer and returns its cancel function. */
export type ToastScheduler = (run: () => void, delayMs: number) => () => void;

const DEFAULT_DURATION_MS = 4000;
// A snackbar with an action stays longer: the user has to read it and reach the action.
const ACTION_DURATION_MS = 8000;
const DEFAULT_BOTTOM_INSET = 0;
// Clears the system search field or tab bar that sits at the bottom of a page.
const BOTTOM_BAR_CLEARANCE = 60;

const NotifyContext = createContext<Notify>(() => {});
const ToastClearanceContext = createContext<number | undefined>(undefined);

const FAB_GAP_ABOVE_TOAST = 8;

/** Distance from the bottom edge above which something must sit to clear a toast of this height. */
export function toastClearanceOf(bottomInset: number, toastHeight: number): number {
  return bottomInset + BOTTOM_BAR_CLEARANCE + toastHeight + FAB_GAP_ABOVE_TOAST;
}

/** The bottom offset that clears the toast on screen; undefined without one. The floating action button steps up to it. */
export function useToastClearance(): number | undefined {
  return useContext(ToastClearanceContext);
}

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
    capsuleBody: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 10 },
    texts: { flexShrink: 1, gap: 2 },
    capsuleAction: { minHeight: 44, minWidth: 44, justifyContent: "center", paddingLeft: 8 },
    snackbar: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "stretch",
      gap: 12,
      minHeight: 48,
      borderRadius: 4,
      paddingVertical: 4,
      paddingLeft: 16,
      paddingRight: 8,
    },
    snackbarText: { flex: 1, fontSize: 14, color: colors.background, ...font },
    snackbarAction: { minHeight: 48, minWidth: 48, justifyContent: "center", paddingHorizontal: 8 },
    snackbarActionText: {
      fontSize: 14,
      fontWeight: "600",
      // The snackbar is inverted, so the accent is the surface tint, which contrasts with the dark (light page) or light (dark page) fill.
      color: colors.statusActiveSurface,
      ...font,
    },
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
export function NativeToast({
  intent,
  title,
  description,
  onDismiss,
  action,
}: ToastProps & { readonly action?: NativeToastAction | undefined }): ReactNode {
  const styles = useThemedStyles(toastStyles);
  const theme = useNativeTheme();
  const body = (
    <>
      <ControlSymbol name={INTENT_SYMBOL[intent]} size={20} color={toneFill(theme, intent)} />
      <View style={styles.texts}>
        <Text style={styles.title}>{title}</Text>
        {description === undefined ? null : <Text style={styles.description}>{description}</Text>}
      </View>
    </>
  );
  const liveRegion = {
    role: intent === "error" ? "alert" : "status",
    "aria-live": intent === "error" ? "assertive" : "polite",
  } as const;
  const capsuleStyle = [styles.capsule, { backgroundColor: theme.foreground }];
  if (action === undefined) {
    return (
      <Pressable testID="toast" {...liveRegion} onPress={onDismiss} style={capsuleStyle}>
        {body}
      </Pressable>
    );
  }
  // Siblings, not nested: iOS merges a Pressable's children into one VoiceOver element, which would hide the action.
  return (
    <View testID="toast" {...liveRegion} style={capsuleStyle}>
      <Pressable onPress={onDismiss} style={styles.capsuleBody}>
        {body}
      </Pressable>
      <Pressable
        role="button"
        testID="toast-action"
        accessibilityLabel={action.label}
        onPress={action.onPress}
        style={styles.capsuleAction}
      >
        <Text style={styles.snackbarActionText}>{action.label}</Text>
      </Pressable>
    </View>
  );
}

/** The Android snackbar: text at the left, the action at the right. */
function NativeSnackbar({
  title,
  actionLabel,
  onAction,
  onDismiss,
}: {
  readonly title: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
  readonly onDismiss: () => void;
}): ReactNode {
  const styles = useThemedStyles(toastStyles);
  const theme = useNativeTheme();
  return (
    <Pressable
      testID="snackbar"
      role="status"
      aria-live="polite"
      onPress={onDismiss}
      style={[styles.snackbar, { backgroundColor: theme.foreground }]}
    >
      <Text style={styles.snackbarText}>{title}</Text>
      <Pressable
        role="button"
        testID="snackbar-action"
        accessibilityLabel={actionLabel}
        onPress={onAction}
        style={styles.snackbarAction}
      >
        <Text style={styles.snackbarActionText}>{actionLabel}</Text>
      </Pressable>
    </Pressable>
  );
}

type Shown = { readonly id: number; readonly toast: NativeToastRequest };

/** Shows the latest toast above its children; a new one replaces the current one. */
export function NativeToastHost({
  children,
  bottomInset = DEFAULT_BOTTOM_INSET,
  durationMs = DEFAULT_DURATION_MS,
  actionDurationMs = ACTION_DURATION_MS,
  schedule = timeoutScheduler,
}: {
  readonly children: ReactNode;
  /** Safe-area inset at the bottom (points); the capsule sits above it. */
  readonly bottomInset?: number;
  readonly durationMs?: number;
  /** Lifetime of a toast with an action (Android snackbar, iOS capsule with the action at its edge). */
  readonly actionDurationMs?: number;
  readonly schedule?: ToastScheduler;
}): ReactNode {
  const { haptic } = useSystemControls();
  const [shown, setShown] = useState<Shown | undefined>(undefined);
  const [toastHeight, setToastHeight] = useState(0);
  const nextId = useRef(0);
  const pendingExpire = useRef<(() => void) | undefined>(undefined);
  const settle = useCallback((): void => {
    const run = pendingExpire.current;
    pendingExpire.current = undefined;
    run?.();
  }, []);
  useEffect(() => settle, [settle]);
  const notify = useCallback<Notify>(
    (toast) => {
      settle();
      pendingExpire.current = toast.onExpire;
      nextId.current += 1;
      setShown({ id: nextId.current, toast });
      if (toast.intent === "success") haptic?.("success");
      // aria-live reaches the screen reader on Android only; iOS needs the announcement.
      AccessibilityInfo.announceForAccessibility(
        toast.description === undefined ? toast.title : `${toast.title}. ${toast.description}`,
      );
    },
    [haptic, settle],
  );
  const dismiss = useCallback(() => {
    settle();
    setShown(undefined);
  }, [settle]);
  const pressAction = useCallback((press: () => void) => {
    pendingExpire.current = undefined;
    setShown(undefined);
    press();
  }, []);
  const shownId = shown?.id;
  const lifetimeMs = shown?.toast.action !== undefined ? actionDurationMs : durationMs;
  useEffect(() => {
    if (shownId === undefined) return undefined;
    return schedule(dismiss, lifetimeMs);
  }, [shownId, schedule, lifetimeMs, dismiss]);
  const laneStyle = useMemo(
    () => [hostStyles.lane, { bottom: bottomInset + BOTTOM_BAR_CLEARANCE }],
    [bottomInset],
  );
  return (
    <NotifyContext value={notify}>
      <ToastClearanceContext
        value={shown === undefined ? undefined : toastClearanceOf(bottomInset, toastHeight)}
      >
        <View style={hostStyles.fill}>
          {children}
          <View
            style={laneStyle}
            onLayout={(event) => setToastHeight(event.nativeEvent.layout.height)}
          >
            {shown === undefined ? null : Platform.OS === "android" &&
              shown.toast.action !== undefined ? (
              <NativeSnackbar
                title={shown.toast.title}
                actionLabel={shown.toast.action.label}
                onAction={() => pressAction(shown.toast.action?.onPress ?? dismiss)}
                onDismiss={dismiss}
              />
            ) : (
              <NativeToast
                {...shown.toast}
                action={
                  shown.toast.action === undefined
                    ? undefined
                    : {
                        label: shown.toast.action.label,
                        onPress: () => pressAction(shown.toast.action?.onPress ?? dismiss),
                      }
                }
                onDismiss={dismiss}
              />
            )}
          </View>
        </View>
      </ToastClearanceContext>
    </NotifyContext>
  );
}

/** Without a NativeToastHost above, the returned function does nothing. */
export function useNativeToast(): Notify {
  return useContext(NotifyContext);
}
