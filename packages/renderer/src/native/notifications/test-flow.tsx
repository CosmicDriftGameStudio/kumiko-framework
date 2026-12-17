import {
  agoText,
  type DeviceRow,
  type DevicesData,
  type TestAnswer,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, ScrollView } from "react-native";
import {
  dispatcherErrorText,
  useDispatcher,
  useLocale,
  useNav,
  useQuery,
  useTranslation,
} from "../../index.ts";
import { NativeButton } from "../button.tsx";
import { ChoiceList } from "../choice-list.tsx";
import { Group, Row } from "../home-parts.tsx";
import { useNativeToast } from "../toast.tsx";
import { RequestHelpContext } from "./app-name.tsx";
import {
  ANSWERS,
  isRateLimited,
  MY_DEVICES_SCREEN_ID,
  PUSH_HANDLER_ANSWER_TEST,
  PUSH_HANDLER_SEND_TEST,
  PUSH_QUERY_MY_DEVICES,
  type SendTestDevice,
  type SendTestResult,
  type SkipReason,
} from "./model.ts";
import { openAppNotificationSettings } from "./open-app-settings.ts";
import { Actions, Note, PageTitle, PlainLine, platformOf, Step } from "./parts.tsx";
import { useDeviceName, useNameList } from "./settings-text.ts";

/** How long after the planned send the question comes up, so the push has had time to arrive. */
const QUESTION_DELAY_MS = 3000;
const UNAVAILABLE_CODE = "push_test_unavailable";

type Phase =
  | { readonly kind: "starting" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "waiting"; readonly plan: SendTestResult }
  | { readonly kind: "elsewhere"; readonly plan: SendTestResult }
  | { readonly kind: "asking"; readonly plan: SendTestResult }
  | { readonly kind: "declined"; readonly outcome: "rejected" | "too_late" }
  | { readonly kind: "answered"; readonly result: TestAnswer };

export function TestAlarmFlow({
  appName,
  hasAlarm,
  onDone,
  onChanged,
  answered,
}: {
  readonly appName: string | undefined;
  readonly hasAlarm: boolean;
  readonly onDone: () => void;
  readonly onChanged: () => void;
  /** The question was already answered elsewhere: opens on the help for that answer instead of starting a test. */
  readonly answered?: TestAnswer | undefined;
}): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const toast = useNativeToast();
  const [phase, setPhase] = useState<Phase>(
    answered === undefined ? { kind: "starting" } : { kind: "answered", result: answered },
  );
  const known = useQuery<DevicesData>(PUSH_QUERY_MY_DEVICES, {});
  const startedRef = useRef(answered !== undefined);
  const submittingRef = useRef(false);

  const start = useCallback(async (): Promise<void> => {
    setPhase({ kind: "starting" });
    const result = await dispatcher.write<SendTestResult>(PUSH_HANDLER_SEND_TEST, {});
    if (!result.isSuccess) {
      const message = isRateLimited(result.error)
        ? t("kumiko.native.notifications.tooMany")
        : result.error.code === UNAVAILABLE_CODE
          ? t("kumiko.native.notifications.unavailable")
          : dispatcherErrorText(result.error, t);
      setPhase({ kind: "failed", message });
      return;
    }
    setPhase({ kind: "waiting", plan: result.data });
    onChanged();
  }, [dispatcher, onChanged, t]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void start();
  }, [start]);

  const waitingPlan = phase.kind === "waiting" ? phase.plan : undefined;
  useEffect(() => {
    if (waitingPlan === undefined) return undefined;
    const plan = waitingPlan;
    const sendsAt = Temporal.Instant.from(plan.sendsAt).epochMilliseconds;
    let settled = false;
    const ask = async (): Promise<void> => {
      if (settled) return;
      settled = true;
      if (!plan.goesTo.some((device) => device.current)) {
        setPhase({ kind: "elsewhere", plan });
        return;
      }
      // The server knows by now whether Apple or Google took the push; "rejected" and "too late" are not a question.
      const fresh = await dispatcher.query<DevicesData>(PUSH_QUERY_MY_DEVICES, {});
      const own = fresh.isSuccess ? fresh.data.rows.find((row) => row.current) : undefined;
      const outcome = own?.lastTest?.outcome;
      if (outcome === "rejected" || outcome === "too_late") {
        setPhase({ kind: "declined", outcome });
        return;
      }
      setPhase({ kind: "asking", plan });
    };
    const timer = setTimeout(
      () => void ask(),
      Math.max(0, sendsAt + QUESTION_DELAY_MS - Date.now()),
    );
    // Locking the phone sends the app to the background; coming back after the send is the moment to ask.
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && Date.now() >= sendsAt) void ask();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [waitingPlan, dispatcher]);

  const answer = async (result: TestAnswer): Promise<void> => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    const written = await dispatcher.write(PUSH_HANDLER_ANSWER_TEST, { result }).finally(() => {
      submittingRef.current = false;
    });
    if (!written.isSuccess) {
      toast({
        intent: "error",
        title: t("kumiko.native.notifications.answerFailed"),
        description: dispatcherErrorText(written.error, t),
      });
      return;
    }
    onChanged();
    setPhase({ kind: "answered", result });
  };

  if (phase.kind === "starting") {
    return (
      <ActivityIndicator
        testID="notification-test-starting"
        accessibilityLabel={t("kumiko.native.notifications.loading")}
      />
    );
  }
  if (phase.kind === "failed") {
    return (
      <ScrollView testID="notification-test-failed" contentInsetAdjustmentBehavior="automatic">
        <PageTitle title={t("kumiko.native.notifications.failedTitle")} lead={phase.message} />
        <Actions>
          <NativeButton variant="primary" width="full" onClick={() => void start()}>
            {t("kumiko.native.notifications.repeat")}
          </NativeButton>
          <NativeButton variant="secondary" width="full" onClick={onDone}>
            {t("kumiko.native.notifications.back")}
          </NativeButton>
        </Actions>
      </ScrollView>
    );
  }
  if (phase.kind === "waiting" || phase.kind === "elsewhere") {
    return (
      <PlanView
        plan={phase.plan}
        known={known.data?.rows ?? []}
        hasAlarm={hasAlarm}
        over={phase.kind === "elsewhere"}
        onDone={onDone}
      />
    );
  }
  if (phase.kind === "asking") {
    return (
      <QuestionView
        plan={phase.plan}
        hasAlarm={hasAlarm}
        onAnswer={(result) => void answer(result)}
      />
    );
  }
  if (phase.kind === "declined") {
    return (
      <Outcome
        testID="notification-test-declined"
        title={t(`kumiko.native.notifications.declined.${phase.outcome}.title`)}
        lead={t(`kumiko.native.notifications.declined.${phase.outcome}.lead`, {
          provider: t(`kumiko.native.notifications.provider.${platformOf()}`),
        })}
        onRepeat={() => void start()}
        onDone={onDone}
      />
    );
  }
  return (
    <AnswerView
      result={phase.result}
      hasAlarm={hasAlarm}
      appName={appName}
      onRepeat={() => void start()}
      onDone={onDone}
    />
  );
}

function PlanView({
  plan,
  known,
  hasAlarm,
  over,
  onDone,
}: {
  readonly hasAlarm: boolean;
  readonly plan: SendTestResult;
  readonly known: readonly DeviceRow[];
  readonly over: boolean;
  readonly onDone: () => void;
}): ReactNode {
  const t = useTranslation();
  const nav = useNav();
  const nameOf = useDeviceName();
  const locale = useLocale().locale();
  const now = Temporal.Now.instant();
  const goes = plan.goesTo;
  const variant = hasAlarm ? "alarm" : "notice";
  const subtitleOf = (device: SendTestDevice): string => {
    if (device.current) return t("channel-push.devices.thisDevice");
    const row = known.find((candidate) => candidate.sessionId === device.sessionId);
    return row === undefined || row.lastActiveAt === null
      ? ""
      : t("channel-push.devices.lastActive", { ago: agoText(row.lastActiveAt, now, t, locale) });
  };
  // Browsers never ring, so they are no device the person has to do something about.
  const skipped = plan.notSent.filter((device) => device.reason !== "browser");
  const reasonOf = (reason: SkipReason): string =>
    reason === "permission_off" && hasAlarm
      ? t("kumiko.native.notifications.device.alarm.off")
      : t(`kumiko.native.notifications.reason.${reason}`);
  return (
    <ScrollView testID="notification-test-plan" contentInsetAdjustmentBehavior="automatic">
      <PageTitle
        title={
          goes.length === 0
            ? t("kumiko.native.notifications.plan.noneTitle")
            : over
              ? t("kumiko.native.notifications.plan.sentTitle")
              : t(`kumiko.native.notifications.plan.${variant}.title`, {
                  seconds: plan.delaySeconds,
                })
        }
        lead={
          goes.length === 0
            ? t("kumiko.native.notifications.plan.noneLead")
            : over
              ? t("kumiko.native.notifications.plan.sentLead")
              : t(`kumiko.native.notifications.plan.${variant}.lead`)
        }
      />
      {goes.length === 0 ? null : (
        <Group title={t("kumiko.native.notifications.plan.goesTo")}>
          {goes.map((device, index) => (
            <PlainLine
              key={device.sessionId}
              testID={`notification-test-goes-${device.sessionId}`}
              name={nameOf(device)}
              subtitle={subtitleOf(device)}
              ruled={index > 0}
            />
          ))}
        </Group>
      )}
      {skipped.length === 0 ? null : (
        <Group title={t("kumiko.native.notifications.plan.notGoesTo")}>
          {skipped.map((device, index) => (
            <Row
              key={device.sessionId}
              testID={`notification-test-skipped-${device.sessionId}`}
              label={nameOf(device)}
              hint={reasonOf(device.reason)}
              hintAttention
              hintNote={t("kumiko.native.notifications.plan.howToSwitchOn")}
              ruled={index > 0}
              onPress={() =>
                device.current
                  ? openAppNotificationSettings()
                  : nav.navigate({ screenId: MY_DEVICES_SCREEN_ID })
              }
            />
          ))}
        </Group>
      )}
      {over ? (
        <Actions>
          <NativeButton variant="secondary" width="full" onClick={onDone}>
            {t("kumiko.native.notifications.back")}
          </NativeButton>
        </Actions>
      ) : null}
    </ScrollView>
  );
}

function QuestionView({
  plan,
  hasAlarm,
  onAnswer,
}: {
  readonly plan: SendTestResult;
  readonly hasAlarm: boolean;
  readonly onAnswer: (result: TestAnswer) => void;
}): ReactNode {
  const t = useTranslation();
  const nameOf = useDeviceName();
  const own = plan.goesTo.find((device) => device.current);
  const others = plan.goesTo.filter((device) => !device.current).map(nameOf);
  const listed = useNameList()(others);
  const variant = hasAlarm ? "alarm" : "notice";
  const ownName =
    own?.name != null && own.name !== ""
      ? own.name
      : t(`kumiko.native.notifications.deviceWord.${platformOf()}`);
  return (
    <ScrollView testID="notification-test-question" contentInsetAdjustmentBehavior="automatic">
      <PageTitle
        title={t(`kumiko.native.notifications.question.${variant}.title`, { device: ownName })}
      />
      <Group title={undefined}>
        <ChoiceList
          options={ANSWERS.map((value) => ({
            value,
            label: t(`kumiko.native.notifications.answer.${variant}.${value}`),
          }))}
          isSelected={() => false}
          onPick={(option) => {
            const picked = ANSWERS.find((answer) => answer === option.value);
            if (picked !== undefined) onAnswer(picked);
          }}
        />
      </Group>
      {others.length === 0 ? null : (
        <Note testID="notification-test-question-others">
          {t(
            `kumiko.native.notifications.question.others.${variant}.${others.length === 1 ? "one" : "many"}`,
            { devices: listed },
          )}
        </Note>
      )}
    </ScrollView>
  );
}

function Outcome({
  testID,
  title,
  lead,
  onRepeat,
  onDone,
  children,
  after,
}: {
  readonly testID: string;
  readonly title: string;
  readonly lead?: string | undefined;
  readonly onRepeat?: (() => void) | undefined;
  /** Without it the page has no back button: the repeat button and the header lead away. */
  readonly onDone?: (() => void) | undefined;
  readonly children?: ReactNode;
  /** Under the buttons. */
  readonly after?: ReactNode;
}): ReactNode {
  const t = useTranslation();
  return (
    <ScrollView testID={testID} contentInsetAdjustmentBehavior="automatic">
      <PageTitle title={title} lead={lead} />
      {children}
      <Actions>
        {children === undefined ? null : (
          <NativeButton variant="secondary" width="full" onClick={openAppNotificationSettings}>
            {t("kumiko.native.notifications.openSettings")}
          </NativeButton>
        )}
        {onRepeat === undefined ? null : (
          <NativeButton variant="primary" width="full" onClick={onRepeat}>
            {t("kumiko.native.notifications.repeat")}
          </NativeButton>
        )}
        {onDone === undefined ? null : (
          <NativeButton variant="secondary" width="full" onClick={onDone}>
            {t("kumiko.native.notifications.back")}
          </NativeButton>
        )}
      </Actions>
      {after}
    </ScrollView>
  );
}

function HelpOffer({ provider }: { readonly provider: string }): ReactNode {
  const t = useTranslation();
  const onRequestHelp = useContext(RequestHelpContext);
  if (onRequestHelp === undefined) return null;
  return (
    <>
      <Note>{t("kumiko.native.notifications.help.lead", { provider })}</Note>
      <Group title={undefined}>
        <Row
          testID="notification-test-help"
          label={t("kumiko.native.notifications.help.row")}
          hint={t("kumiko.native.notifications.help.rowHint")}
          ruled={false}
          onPress={onRequestHelp}
        />
      </Group>
    </>
  );
}

function AnswerView({
  result,
  hasAlarm,
  appName,
  onRepeat,
  onDone,
}: {
  readonly result: TestAnswer;
  readonly hasAlarm: boolean;
  readonly appName: string | undefined;
  readonly onRepeat: () => void;
  readonly onDone: () => void;
}): ReactNode {
  const t = useTranslation();
  const platform = platformOf();
  const app = appName ?? t("kumiko.native.notifications.thisApp");
  const params = { app, provider: t(`kumiko.native.notifications.provider.${platform}`) };
  if (result === "rang") {
    return (
      <Outcome
        testID="notification-test-rang"
        title={t("kumiko.native.notifications.rang.title")}
        lead={t("kumiko.native.notifications.rang.lead")}
        onDone={onDone}
      />
    );
  }
  const steps = result === "silent" ? 2 : 3;
  return (
    <Outcome
      testID={`notification-test-${result}`}
      title={
        result === "silent"
          ? t(`kumiko.native.notifications.silent.${hasAlarm ? "alarm" : "notice"}.title`)
          : t("kumiko.native.notifications.nothing.title")
      }
      onRepeat={onRepeat}
      after={
        result === "silent" ? (
          <Note>{t(`kumiko.native.notifications.silent.${platform}.note`, params)}</Note>
        ) : (
          <HelpOffer provider={params.provider} />
        )
      }
    >
      <Group title={undefined}>
        {Array.from({ length: steps }, (_, index) => index + 1).map((number) => (
          <Step
            key={number}
            number={number}
            title={t(`kumiko.native.notifications.${result}.${platform}.step${number}.title`)}
            text={t(`kumiko.native.notifications.${result}.${platform}.step${number}.text`, params)}
          />
        ))}
      </Group>
    </Outcome>
  );
}
