import {
  type ComponentType,
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState, type AppStateStatus, Keyboard, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "../index.ts";
import { fontFamilyStyle } from "./palette.ts";
import { LinkButton, SignInFrame, SubmitButton } from "./sign-in-parts.tsx";
import type { NativeBiometrics } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { useNativeTheme } from "./theme.tsx";

/** True while the cover or the lock page is up; whatever opens by itself waits, or it would lie above the lock. */
export const AppLockedContext = createContext(false);

let lockEngagements = 0;
// Also a question that opens while the lock page is already up must not confirm.
let lockPageUp = false;

/**
 * The system draws its own question (`Alert`) in a window above the lock page and it cannot be closed
 * from JS. The wrapped button does nothing while the lock page is up or once it has engaged since this
 * call, so nothing is confirmed without unlocking; a mere cover (short absence) does not count.
 */
export function untilLocked<A extends unknown[]>(
  run: (...args: A) => void,
  onSkipped?: () => void,
): (...args: A) => void {
  const engagementsAtCreation = lockEngagements;
  return (...args) => {
    if (!lockPageUp && lockEngagements === engagementsAtCreation) run(...args);
    else onSkipped?.();
  };
}

export type AppLockOption = {
  /** Time in the background after which returning asks for Face ID, fingerprint or the device passcode. */
  readonly afterSeconds: number;
};

export type LockClockReading = { readonly monotonicMs: number; readonly wallMs: number };
export type LockClock = () => LockClockReading;

// A monotonic clock may pause while the device sleeps and the wall clock can be set back; the
// larger of both never lets a long absence pass unnoticed.
const systemLockClock: LockClock = () => ({
  monotonicMs: performance.now(),
  wallMs: Date.now(),
});

function elapsedMsBetween(from: LockClockReading, to: LockClockReading): number {
  return Math.max(to.monotonicMs - from.monotonicMs, to.wallMs - from.wallMs);
}

export type AppStateSubscribe = (listener: (state: AppStateStatus) => void) => () => void;

const subscribeSystemAppState: AppStateSubscribe = (listener) => {
  const subscription = AppState.addEventListener("change", listener);
  return () => subscription.remove();
};

export type AppLockProps = {
  readonly biometrics: NativeBiometrics;
  readonly afterSeconds: number;
  /** Locked from the start: a session restored at cold start, never one just signed in. */
  readonly lockedAtStart: boolean;
  readonly appName?: string;
  /** The sign-in brand; the iPhone system look centres it on the lock page. */
  readonly brand?: ReactNode;
  readonly onSignOut: () => void;
  /** Biometrics and passcode are gone: the password has to be entered again. */
  readonly onUnavailable: () => void;
  /** A layer above everything the system presents; without it cover and lock page are a view over the screen. */
  readonly Overlay?: ComponentType<{ readonly children: ReactNode }>;
  readonly clock?: LockClock;
  readonly subscribeAppState?: AppStateSubscribe;
  readonly children: ReactNode;
};

function LockPage({
  appName,
  brand,
  cancelled,
  busy,
  onUnlock,
  onSignOut,
}: {
  readonly appName: string | undefined;
  readonly brand: ReactNode;
  readonly cancelled: boolean;
  readonly busy: boolean;
  readonly onUnlock: () => void;
  readonly onSignOut: () => void;
}): ReactNode {
  const t = useTranslation();
  const theme = useNativeTheme();
  const insets = useSafeAreaInsets();
  if (isSystemLook(theme)) {
    // Like a bank app's lock: brand centred, one capsule, the way out always small at the bottom.
    return (
      <View
        style={[
          lockStyles.systemPage,
          { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16 },
        ]}
      >
        <View style={lockStyles.systemCentre}>
          {brand ?? (
            <Text
              accessibilityRole="header"
              style={[
                lockStyles.systemName,
                { color: theme.foreground },
                fontFamilyStyle(theme.headingFontFamily ?? theme.fontFamily),
              ]}
            >
              {appName ?? t("kumiko.native.appLock.title")}
            </Text>
          )}
          {cancelled ? (
            <Text
              testID="app-lock-cancelled"
              style={[lockStyles.systemNotice, { color: theme.mutedForeground }]}
            >
              {t("kumiko.native.appLock.cancelled")}
            </Text>
          ) : null}
          <SubmitButton
            testId="app-lock-unlock"
            label={t("kumiko.native.appLock.unlock")}
            disabled={false}
            busy={busy}
            onPress={onUnlock}
          />
        </View>
        <LinkButton
          testId="app-lock-sign-out"
          label={t("kumiko.native.appLock.signOut")}
          onPress={onSignOut}
          quiet
        />
      </View>
    );
  }
  return (
    <SignInFrame
      title={appName ?? t("kumiko.native.appLock.title")}
      notice={
        cancelled
          ? { testId: "app-lock-cancelled", text: t("kumiko.native.appLock.cancelled") }
          : undefined
      }
      error={undefined}
    >
      <SubmitButton
        testId="app-lock-unlock"
        label={t("kumiko.native.appLock.unlock")}
        disabled={false}
        busy={busy}
        onPress={onUnlock}
      />
      {cancelled ? (
        <LinkButton
          testId="app-lock-sign-out"
          label={t("kumiko.native.appLock.signOut")}
          onPress={onSignOut}
        />
      ) : null}
    </SignInFrame>
  );
}

/**
 * Keeps the app mounted under an opaque cover while it is not in the foreground, and under a lock
 * page after `afterSeconds` away until biometrics confirm. Half-written input and navigation from a
 * notification tap stay underneath and show after unlocking.
 */
export function AppLock(props: AppLockProps): ReactNode {
  const { biometrics, afterSeconds, onUnavailable } = props;
  const clock = props.clock ?? systemLockClock;
  const subscribeAppState = props.subscribeAppState ?? subscribeSystemAppState;
  const { background } = useNativeTheme();
  const t = useTranslation();
  const [locked, setLocked] = useState(props.lockedAtStart);
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    lockPageUp = locked;
    return () => {
      lockPageUp = false;
    };
  }, [locked]);
  const [cancelled, setCancelled] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const authenticatingRef = useRef(false);
  const leftAt = useRef<LockClockReading | undefined>(undefined);
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;
  const reason = t("kumiko.native.appLock.reason");

  const unlock = useCallback(async () => {
    // skip: a prompt is already open
    if (authenticatingRef.current) return;
    authenticatingRef.current = true;
    setAuthenticating(true);
    let result: Awaited<ReturnType<NativeBiometrics["authenticate"]>>;
    try {
      result = await biometrics.authenticate(reason);
    } catch {
      result = "cancelled";
    }
    authenticatingRef.current = false;
    setAuthenticating(false);
    if (result === "success") {
      setLocked(false);
      setCancelled(false);
    } else if (result === "cancelled") {
      setCancelled(true);
    } else {
      onUnavailableRef.current();
    }
  }, [biometrics, reason]);

  useEffect(
    () =>
      subscribeAppState((state) => {
        // The system prompt itself sends the app to inactive and back; that is no absence.
        if (authenticatingRef.current) return;
        if (state !== "active") {
          leftAt.current ??= clockRef.current();
          setCovered(true);
          return;
        }
        const left = leftAt.current;
        leftAt.current = undefined;
        if (
          left !== undefined &&
          elapsedMsBetween(left, clockRef.current()) >= afterSeconds * 1000
        ) {
          lockEngagements += 1;
          setCancelled(false);
          setLocked(true);
        }
        setCovered(false);
      }),
    [subscribeAppState, afterSeconds],
  );

  // The prompt starts by itself once per lock; after a cancel only the button starts it again.
  useEffect(() => {
    if (locked && !covered && !cancelled) void unlock();
  }, [locked, covered, cancelled, unlock]);

  const hidden = locked || covered;

  // The keyboard lives in a window of its own, above even the overlay.
  useEffect(() => {
    if (hidden) Keyboard.dismiss();
  }, [hidden]);

  const Overlay = props.Overlay ?? Fragment;
  return (
    <View style={styles.fill}>
      <View
        style={styles.fill}
        aria-hidden={hidden}
        importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
        pointerEvents={hidden ? "none" : "auto"}
      >
        <AppLockedContext value={hidden}>{props.children}</AppLockedContext>
      </View>
      {hidden ? (
        <Overlay>
          <View
            testID={locked ? "app-lock" : "app-cover"}
            style={[StyleSheet.absoluteFill, { backgroundColor: background }]}
          >
            {locked && !covered ? (
              <LockPage
                appName={props.appName}
                brand={props.brand}
                cancelled={cancelled}
                busy={authenticating}
                onUnlock={() => void unlock()}
                onSignOut={props.onSignOut}
              />
            ) : null}
          </View>
        </Overlay>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });

const lockStyles = StyleSheet.create({
  systemPage: { flex: 1, paddingHorizontal: 24, alignItems: "stretch" },
  systemCentre: { flex: 1, justifyContent: "center", alignItems: "center", gap: 28 },
  systemName: { fontSize: 28, fontWeight: "700" },
  systemNotice: { fontSize: 14, lineHeight: 20, textAlign: "center" },
});
