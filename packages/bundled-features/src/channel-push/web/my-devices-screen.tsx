import {
  useDispatcher,
  useLocale,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { Stack, StatusBadge, useToast } from "@cosmicdrift/kumiko-renderer/web";
import {
  agoText,
  type DeviceRow,
  type DevicesData,
  formatDate,
  formatTime,
  hasInstant,
  isToday,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { type ReactNode, useState } from "react";
import { PushDeviceHandlers, PushDeviceQueries } from "./constants.ts";
import { isActiveNow, isNewToday, splitBrowserName } from "./device-view.ts";

type Translate = ReturnType<typeof useTranslation>;

function deviceNameOf(row: DeviceRow, t: Translate): string {
  if (row.name !== null && row.name !== "") {
    const browser = row.kind === "browser" ? splitBrowserName(row.name) : null;
    return browser === null ? row.name : t("channel-push.devices.browserOnSystem", browser);
  }
  return row.kind === "browser"
    ? t("channel-push.devices.unnamedBrowser")
    : t("channel-push.devices.unnamedPhone");
}

function testResultOf(row: DeviceRow, t: Translate): string | null {
  const test = row.lastTest;
  if (test === null) return null;
  const result = (() => {
    if (test.answer === "rang") return t("channel-push.devices.testRang");
    if (test.answer === "silent") return t("channel-push.devices.testSilent");
    if (test.answer === "nothing") return t("channel-push.devices.testNothing");
    if (test.outcome === "rejected") return t("channel-push.devices.testRejected");
    if (test.outcome === "too_late") return t("channel-push.devices.testTooLate");
    return t("channel-push.devices.testOpen");
  })();
  return result;
}

function leadKeyOf(administrationCount: number): string {
  if (administrationCount <= 1) return "channel-push.devices.leadOne";
  return administrationCount === 2
    ? "channel-push.devices.leadTwo"
    : "channel-push.devices.leadMany";
}

const GRID = "md:grid md:grid-cols-[minmax(0,1fr)_14rem_7rem] md:items-center md:gap-x-4";

function offHintOf(row: DeviceRow, t: Translate, appName: string | undefined): string {
  if (row.platform !== "android" && row.platform !== "ios")
    return t("channel-push.devices.hintOff");
  const ios = row.platform === "ios";
  if (appName === undefined) {
    return t(ios ? "channel-push.devices.hintOffIos" : "channel-push.devices.hintOffAndroid");
  }
  return t(
    ios ? "channel-push.devices.hintOffIosNamed" : "channel-push.devices.hintOffAndroidNamed",
    { app: appName },
  );
}

function stateOf(
  row: DeviceRow,
  t: Translate,
  appName: string | undefined,
): { readonly tone: "ok" | "warn" | "muted"; readonly text: string; readonly hint: string | null } {
  const named = (plain: string, withName: string): string =>
    appName === undefined ? t(plain) : t(withName, { app: appName });
  switch (row.notifications) {
    case "on":
      return { tone: "ok", text: t("channel-push.devices.stateOn"), hint: null };
    case "off_on_device":
      return {
        tone: "warn",
        text: t("channel-push.devices.stateOff"),
        hint: offHintOf(row, t, appName),
      };
    case "unknown":
      return {
        tone: "muted",
        text: t("channel-push.devices.stateUnknown"),
        hint: named("channel-push.devices.hintUnknown", "channel-push.devices.hintUnknownNamed"),
      };
    case "not_available":
      return {
        tone: "muted",
        text: named("channel-push.devices.stateBrowser", "channel-push.devices.stateBrowserNamed"),
        hint: null,
      };
  }
}

function DeviceRowView({
  row,
  now,
  appName,
  onSignOut,
}: {
  readonly row: DeviceRow;
  readonly now: Temporal.Instant;
  readonly appName: string | undefined;
  readonly onSignOut: (row: DeviceRow) => void;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Button } = usePrimitives();
  const name = deviceNameOf(row, t);
  const newToday = isNewToday(row, now);
  const state = stateOf(row, t, appName);
  const test = testResultOf(row, t);

  const appLabel =
    appName === undefined
      ? t("channel-push.devices.kindApp")
      : t("channel-push.devices.kindAppNamed", { app: appName });
  const ago = hasInstant(row.lastActiveAt) ? agoText(row.lastActiveAt, now, t, locale) : "";
  const activity = isActiveNow(row, now)
    ? t("channel-push.devices.activeNow")
    : ago === ""
      ? null
      : t("channel-push.devices.lastActive", { ago });
  const signedIn = [
    row.current ? t("channel-push.devices.thisDevice") : null,
    row.kind === "phone_or_tablet" ? appLabel : null,
    isToday(row.signedInAt, now)
      ? t("channel-push.devices.signedInToday", { time: formatTime(row.signedInAt, locale) })
      : t("channel-push.devices.signedInSince", { date: formatDate(row.signedInAt, locale) }),
    activity,
  ].filter((part): part is string => part !== null);
  const parts = newToday ? [...signedIn, t("channel-push.devices.notYou")] : signedIn;

  return (
    <li className={`flex flex-col gap-2 border-b px-4 py-3 last:border-b-0 ${GRID}`}>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 font-medium">
          {name}
          {newToday && <StatusBadge tone="warn">{t("channel-push.devices.newToday")}</StatusBadge>}
        </div>
        <div className="text-sm text-muted-foreground">{parts.join(" · ")}</div>
        {state.hint !== null && <div className="text-sm text-muted-foreground">{state.hint}</div>}
        {test !== null && (
          <div className="text-sm text-muted-foreground">
            {t("channel-push.devices.lastTest", {
              when: formatDate(row.lastTest?.at ?? null, locale),
              result: test,
            })}
          </div>
        )}
      </div>
      <div>
        <span className="sr-only">{t("channel-push.devices.colNotifications")}: </span>
        <StatusBadge tone={state.tone}>{state.text}</StatusBadge>
      </div>
      <div>
        {!row.current && (
          <Button
            variant="secondary"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={() => onSignOut(row)}
          >
            {t("channel-push.devices.signOut")}
          </Button>
        )}
      </div>
    </li>
  );
}

export function MyDevicesScreen({ appName }: { readonly appName?: string }): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const { toast } = useToast();
  const { Button, Card, Dialog } = usePrimitives();
  const { data, error, refetch } = useQuery<DevicesData>(
    PushDeviceQueries.myDevices,
    {},
    {
      live: true,
    },
  );
  const [signingOut, setSigningOut] = useState<DeviceRow | null>(null);
  const [confirmOthers, setConfirmOthers] = useState(false);
  const now = Temporal.Now.instant();

  async function signOutOne(row: DeviceRow): Promise<void> {
    const result = await dispatcher.write(PushDeviceHandlers.signOutDevice, {
      sessionId: row.sessionId,
    });
    if (result.isSuccess) {
      toast({
        title: t("channel-push.devices.signOutDone", { name: deviceNameOf(row, t) }),
        variant: "ok",
      });
      await refetch();
    } else {
      toast({ title: t("channel-push.devices.signOutFailed"), variant: "bad" });
    }
  }

  async function signOutOthers(): Promise<void> {
    const result = await dispatcher.write<{ signedOut: number }>(
      PushDeviceHandlers.signOutOtherDevices,
      {},
    );
    if (!result.isSuccess) {
      toast({ title: t("channel-push.devices.signOutFailed"), variant: "bad" });
      return;
    }
    const count = result.data.signedOut;
    const title =
      count === 0
        ? t("channel-push.devices.signOutOthersNone")
        : count === 1
          ? t("channel-push.devices.signOutOthersDone.one")
          : t("channel-push.devices.signOutOthersDone.other", { count });
    toast({ title, variant: "ok" });
    await refetch();
  }

  if (data === null) {
    return error === null ? null : (
      <div role="alert" className="p-6">
        {t("channel-push.devices.loadFailed")}
      </div>
    );
  }
  const hasOthers = data.rows.some((row) => !row.current);

  return (
    <Stack className="max-w-4xl p-6">
      {error !== null && <div role="alert">{t("channel-push.devices.loadFailed")}</div>}
      <p className="text-muted-foreground">{t(leadKeyOf(data.administrationCount))}</p>
      {data.rows.length === 0 ? (
        <div>{t("channel-push.devices.empty")}</div>
      ) : (
        <Card options={{ padded: false, radius: "lg" }}>
          <div
            aria-hidden="true"
            className={`hidden border-b bg-muted/40 px-4 py-2 text-sm text-muted-foreground ${GRID}`}
          >
            <div>{t("channel-push.devices.colDevice")}</div>
            <div>{t("channel-push.devices.colNotifications")}</div>
            <div />
          </div>
          <ul>
            {data.rows.map((row) => (
              <DeviceRowView
                key={row.sessionId}
                row={row}
                now={now}
                appName={appName}
                onSignOut={setSigningOut}
              />
            ))}
          </ul>
        </Card>
      )}
      {hasOthers && (
        <Stack gap="sm">
          <div>
            <Button
              variant="secondary"
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirmOthers(true)}
            >
              {t("channel-push.devices.signOutOthers")}
            </Button>
          </div>
          <div className="text-sm text-muted-foreground">
            {t("channel-push.devices.signOutOthersNote")}
          </div>
        </Stack>
      )}
      {signingOut !== null && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSigningOut(null);
          }}
          title={t("channel-push.devices.signOutTitle", { name: deviceNameOf(signingOut, t) })}
          description={t("channel-push.devices.signOutBody")}
          confirmLabel={t("channel-push.devices.signOut")}
          cancelLabel={t("channel-push.devices.cancel")}
          variant="danger"
          onConfirm={() => signOutOne(signingOut)}
        />
      )}
      <Dialog
        open={confirmOthers}
        onOpenChange={setConfirmOthers}
        title={t("channel-push.devices.signOutOthersTitle")}
        description={t("channel-push.devices.signOutOthersBody")}
        confirmLabel={t("channel-push.devices.signOut")}
        cancelLabel={t("channel-push.devices.cancel")}
        variant="danger"
        onConfirm={signOutOthers}
      />
    </Stack>
  );
}
