import type { DevicesData, TestAnswer } from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  dispatcherErrorText,
  useDispatcher,
  useLocale,
  useNav,
  useQuery,
  useTranslation,
} from "../../index.ts";
import { NativeBanner } from "../banner.tsx";
import { NativeButton } from "../button.tsx";
import { onDeviceReported } from "../push.tsx";
import { useSystemControls } from "../system-controls.ts";
import { useNativeToast } from "../toast.tsx";
import {
  currentDeviceOf,
  NOTIFICATION_SETTINGS_SCREEN_ID,
  openQuestionOf,
  PUSH_HANDLER_ANSWER_TEST,
  PUSH_QUERY_MY_DEVICES,
  START_TEST_PARAM,
} from "./model.ts";
import { openAppNotificationSettings } from "./open-app-settings.ts";
import { platformOf } from "./parts.tsx";
import { testTimeText } from "./settings-text.ts";
import { TestOutcomeCard, TestQuestionCard } from "./test-question-card.tsx";

const GOOD_NEWS_MS = 5000;

type Permission = "unknown" | "granted" | "denied";

/** Tests whose question was answered or left behind; a restart may ask again, the server keeps it open until answered. */
const askedAt = new Set<string>();

/**
 * Notice for the home screen. After the person refused: a red card with the way to the system settings. Back
 * with permission after that: a green card, once, with the test alarm. "Refused" is only known from the server
 * row of this device: the app reports "denied" after the system dialog was answered, never while it is open
 * or was not asked yet, where the OS also says "not granted". Also asks a test question
 * that another own device started and this device has not answered yet.
 */
export function NotificationHomeNotice({
  hasAlarms = false,
}: {
  /** The app has alarms: the cards then say "alarms" and promise waking the person. */
  readonly hasAlarms?: boolean;
}): ReactNode {
  const t = useTranslation();
  const { push } = useSystemControls();
  const nav = useNav();
  const variant = hasAlarms ? "alarm" : "notice";
  const platform = platformOf();
  const deniedText = [
    t(`kumiko.native.notifications.denied.${variant}.lead`),
    t(`kumiko.native.notifications.denied.hint.${platform}`),
  ].join("\n");
  const [permission, setPermission] = useState<Permission>("unknown");
  const [wasDenied, setWasDenied] = useState(false);
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);
  const check = push?.isPermissionGranted;
  const devices = useQuery<DevicesData>(PUSH_QUERY_MY_DEVICES, {});
  const refusedOnServer =
    devices.data !== null && currentDeviceOf(devices.data.rows)?.notifications === "off_on_device";
  const refetchRef = useRef(devices.refetch);
  refetchRef.current = devices.refetch;

  useEffect(() => {
    if (check === undefined) return undefined;
    let alive = true;
    const read = (): void => {
      void check()
        .then((granted) => {
          if (alive) setPermission(granted ? "granted" : "denied");
        })
        .catch(() => {
          // The permission stays as it was; the next foreground reads it again.
        })
        .finally(() => {
          if (alive) void refetchRef.current();
        });
    };
    read();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") read();
    });
    // This device reports "off" or "on" at the same moment the app comes back, so the first read may be too early.
    const stopListening = onDeviceReported(() => void refetchRef.current());
    return () => {
      alive = false;
      subscription.remove();
      stopListening();
    };
  }, [check]);

  useEffect(() => {
    if (permission === "denied" && refusedOnServer) setWasDenied(true);
  }, [permission, refusedOnServer]);

  const openTest = (): void => {
    setWelcomeDismissed(true);
    nav.navigate(
      { screenId: NOTIFICATION_SETTINGS_SCREEN_ID },
      { searchParams: { [START_TEST_PARAM]: "1" } },
    );
  };
  return (
    <>
      <TestQuestion variant={variant} />
      {permission === "denied" && refusedOnServer ? (
        <NativeBanner
          padded
          actionsPlacement="below"
          variant="error"
          title={t(`kumiko.native.notifications.denied.${variant}.title`, {
            device: t(`kumiko.native.notifications.deviceWord.${platform}`),
          })}
          actions={
            <NativeButton variant="secondary" onClick={() => openAppNotificationSettings()}>
              {t("kumiko.native.notifications.openSettings")}
            </NativeButton>
          }
        >
          {deniedText}
        </NativeBanner>
      ) : null}
      {permission === "granted" && wasDenied && !welcomeDismissed ? (
        <NativeBanner
          padded
          actionsPlacement="below"
          variant="ok"
          title={t(`kumiko.native.notifications.allowed.${variant}.title`)}
          actions={
            <NativeButton variant="primary" onClick={openTest}>
              {t(`kumiko.native.notifications.allowed.${variant}.test`)}
            </NativeButton>
          }
        >
          {t(`kumiko.native.notifications.allowed.${variant}.lead`)}
        </NativeBanner>
      ) : null}
    </>
  );
}

function TestQuestion({ variant }: { readonly variant: "alarm" | "notice" }): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const toast = useNativeToast();
  const devices = useQuery<DevicesData>(PUSH_QUERY_MY_DEVICES, {});
  const [answeredKey, setAnsweredKey] = useState<string | null>(null);
  const [given, setGiven] = useState<TestAnswer | null>(null);
  const { haptic } = useSystemControls();
  const nav = useNav();
  const locale = useLocale().locale();
  useEffect(() => {
    if (given !== "rang") return undefined;
    const timer = setTimeout(() => setGiven(null), GOOD_NEWS_MS);
    return () => clearTimeout(timer);
  }, [given]);
  const submitting = useRef(false);
  const open = devices.data === null ? undefined : openQuestionOf(devices.data.rows);
  const testKey = open?.lastTest?.at ?? null;
  const shownKey = useRef<string | null>(null);
  // A question stays while the card is on screen; only leaving it (or answering) marks the test as asked.
  const done =
    testKey !== null &&
    (testKey === answeredKey || (testKey !== shownKey.current && askedAt.has(testKey)));
  if (!done && testKey !== null && open !== undefined) shownKey.current = testKey;
  useEffect(
    () => () => {
      if (shownKey.current !== null) askedAt.add(shownKey.current);
    },
    [],
  );
  // A question that came in meanwhile goes before the result of the last one.
  if (open === undefined || done || testKey === null) {
    if (given === null) return null;
    return (
      <TestOutcomeCard
        answer={given}
        onDismiss={() => setGiven(null)}
        onHelp={() => {
          setGiven(null);
          nav.navigate(
            { screenId: NOTIFICATION_SETTINGS_SCREEN_ID },
            { searchParams: { [START_TEST_PARAM]: given } },
          );
        }}
      />
    );
  }
  const answer = (result: TestAnswer): void => {
    if (submitting.current) return;
    submitting.current = true;
    void dispatcher
      .write(PUSH_HANDLER_ANSWER_TEST, { result })
      .then((written) => {
        if (written.isSuccess) {
          setAnsweredKey(testKey);
          setGiven(result);
          if (result === "rang") haptic?.("success");
          return;
        }
        toast({
          intent: "error",
          title: t("kumiko.native.notifications.answerFailed"),
          description: dispatcherErrorText(written.error, t),
        });
      })
      .finally(() => {
        submitting.current = false;
      });
  };
  return (
    <TestQuestionCard variant={variant} when={testTimeText(testKey, t, locale)} onAnswer={answer} />
  );
}
