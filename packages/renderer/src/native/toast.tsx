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
import { Pressable, StyleSheet, Text, type TextStyle, View, type ViewStyle } from "react-native";
import type { ToastIntent, ToastProps } from "../headless/contracts/index.ts";
import { fontFamilyStyle, type NativeColorField, radiusScale } from "./palette.ts";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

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

const NotifyContext = createContext<Notify>(() => {});

const timeoutScheduler: ToastScheduler = (run, delayMs) => {
  const handle = setTimeout(run, delayMs);
  return () => clearTimeout(handle);
};

type IntentColors = { readonly text: NativeColorField; readonly surface: NativeColorField };

const INTENT_COLORS: Record<ToastIntent, IntentColors> = {
  info: { text: "statusActive", surface: "statusActiveSurface" },
  success: { text: "statusOk", surface: "statusOkSurface" },
  warning: { text: "statusWarn", surface: "statusWarnSurface" },
  error: { text: "statusBad", surface: "statusBadSurface" },
};

const toastStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  const capsule: ViewStyle = {
    borderWidth: 1,
    borderRadius: radiusScale(colors.radius).xl * 2,
    paddingVertical: 10,
    paddingHorizontal: 18,
    gap: 2,
    maxWidth: "100%",
  };
  const byIntent = (intent: ToastIntent): { capsule: ViewStyle; text: TextStyle } => {
    const { text, surface } = INTENT_COLORS[intent];
    return {
      capsule: { ...capsule, backgroundColor: colors[surface], borderColor: colors[text] },
      text: { color: colors[text] },
    };
  };
  return {
    ...StyleSheet.create({
      title: { fontSize: 14, fontWeight: "600", ...font },
      description: { fontSize: 13, ...font },
    }),
    info: byIntent("info"),
    success: byIntent("success"),
    warning: byIntent("warning"),
    error: byIntent("error"),
  };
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
  const look = styles[intent];
  return (
    <Pressable
      testID="toast"
      role={intent === "error" ? "alert" : "status"}
      aria-live={intent === "error" ? "assertive" : "polite"}
      onPress={onDismiss}
      style={look.capsule}
    >
      <Text style={[styles.title, look.text]}>{title}</Text>
      {description === undefined ? null : (
        <Text style={[styles.description, look.text]}>{description}</Text>
      )}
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
  const [shown, setShown] = useState<Shown | undefined>(undefined);
  const nextId = useRef(0);
  const notify = useCallback<Notify>((toast) => {
    nextId.current += 1;
    setShown({ id: nextId.current, toast });
  }, []);
  const dismiss = useCallback(() => setShown(undefined), []);
  const shownId = shown?.id;
  useEffect(() => {
    if (shownId === undefined) return undefined;
    return schedule(dismiss, durationMs);
  }, [shownId, schedule, durationMs, dismiss]);
  const laneStyle = useMemo(() => [hostStyles.lane, { bottom: bottomInset + 16 }], [bottomInset]);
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
