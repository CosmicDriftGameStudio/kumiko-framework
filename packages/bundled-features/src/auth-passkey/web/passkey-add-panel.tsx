import type { FieldIssue } from "@cosmicdrift/kumiko-framework/errors";
import {
  useDispatcher,
  useOnKeyChange,
  usePrimitives,
  useQuery,
  useReloadQueries,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { Stack, useToast } from "@cosmicdrift/kumiko-renderer/web";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useState } from "react";
import { AuthNotice, CODE_FIELD_WIDTH_CLASS } from "../../auth-email-password/web/index.ts";
import { formatDeviceLabel, parseUserAgent } from "../../sessions/web/index.ts";
import { AuthPasskeyErrorCodes, AuthPasskeyHandlers, AuthPasskeyQueries } from "./constants.ts";
import { type PasskeyWriteClient, registerPasskey } from "./passkey-client.ts";

const CODE_LENGTH = 6;

type PanelStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "registering" }
  | { readonly kind: "error"; readonly messageKey: string };

export function suggestPasskeyName(userAgent: string | null): string | null {
  return formatDeviceLabel(parseUserAgent(userAgent));
}

function currentUserAgent(): string | null {
  return typeof navigator === "undefined" ? null : navigator.userAgent;
}

function failureMessageKey(reason: string): string {
  switch (reason) {
    case "passkey_unsupported":
      return "auth.passkey.add.unsupported";
    case AuthPasskeyErrorCodes.reauthRequired:
      return "auth.passkey.errors.reauthRequired";
    case AuthPasskeyErrorCodes.emailNotVerified:
      return "auth.passkey.errors.emailNotVerified";
    case AuthPasskeyErrorCodes.codeInvalid:
      return "auth.passkey.errors.codeInvalid";
    default:
      return "auth.passkey.add.failed";
  }
}

type Confirmation = {
  readonly password: boolean;
  readonly mfa: boolean;
  readonly mailCode: boolean;
};

function statusAfter(result: Awaited<ReturnType<typeof registerPasskey>>): PanelStatus {
  if (result.kind === "cancelled" || result.kind === "success") return { kind: "idle" };
  return { kind: "error", messageKey: failureMessageKey(result.error.reason) };
}

function requestIdOf(data: unknown): string | null {
  const requestId = propertyOf(data, "requestId");
  return typeof requestId === "string" ? requestId : null;
}

const FIELD_IDS = {
  name: "passkey-add-name",
  password: "passkey-add-password",
  mfaCode: "passkey-add-mfa-code",
  emailCode: "passkey-add-email-code",
} as const;

type FieldId = (typeof FIELD_IDS)[keyof typeof FIELD_IDS];

// Field id -> i18n key of what is missing there.
type MissingInput = Partial<Record<FieldId, string>>;

function issuesOf(missing: MissingInput, id: FieldId): readonly FieldIssue[] | undefined {
  const i18nKey = missing[id];
  return i18nKey === undefined ? undefined : [{ path: id, code: "incomplete", i18nKey }];
}

type ConfirmationFieldsProps = {
  readonly asks: Asks;
  readonly missing: MissingInput;
  readonly values: {
    readonly currentPassword: string;
    readonly mfaCode: string;
    readonly emailCode: string;
  };
  readonly onChange: {
    readonly setCurrentPassword: (value: string) => void;
    readonly setMfaCode: (value: string) => void;
    readonly setEmailCode: (value: string) => void;
  };
  readonly mailCodeSent: boolean;
  readonly busy: boolean;
  readonly onSendCode: () => void;
};

function confirmationHintKey(asks: Asks): string | null {
  if (asks.password && asks.mailCode) return "auth.passkey.add.confirmPasswordMail";
  if (asks.password && asks.mfa) return "auth.passkey.add.confirmPasswordMfa";
  if (asks.password) return "auth.passkey.add.confirmPassword";
  if (asks.mailCode) return "auth.passkey.add.confirmMail";
  if (asks.mfa) return "auth.passkey.add.confirmMfa";
  return null;
}

function ConfirmationFields({
  asks,
  missing,
  values,
  onChange,
  mailCodeSent,
  busy,
  onSendCode,
}: ConfirmationFieldsProps): ReactNode {
  const t = useTranslation();
  const { Field, Input, Button, Text } = usePrimitives();
  const { currentPassword, mfaCode, emailCode } = values;
  const hintKey = confirmationHintKey(asks);
  const { setCurrentPassword, setMfaCode, setEmailCode } = onChange;
  const asksPassword = asks.password;
  const asksMfa = asks.mfa;
  const asksMailCode = asks.mailCode;
  return (
    <>
      {hintKey !== null && <Text variant="muted">{t(hintKey)}</Text>}
      {asksPassword && (
        <Field
          id={FIELD_IDS.password}
          label={t("auth.passkey.add.password")}
          required
          issues={issuesOf(missing, FIELD_IDS.password)}
        >
          <Input
            kind="password"
            id={FIELD_IDS.password}
            name={FIELD_IDS.password}
            hasError={missing[FIELD_IDS.password] !== undefined}
            value={currentPassword}
            onChange={setCurrentPassword}
            disabled={busy}
            required
            autoComplete="current-password"
          />
        </Field>
      )}
      {asksMfa && (
        <Field
          id={FIELD_IDS.mfaCode}
          label={t("auth.passkey.add.mfaCode")}
          required
          issues={issuesOf(missing, FIELD_IDS.mfaCode)}
        >
          <div className={CODE_FIELD_WIDTH_CLASS}>
            <Input
              kind="code"
              length={CODE_LENGTH}
              id={FIELD_IDS.mfaCode}
              name={FIELD_IDS.mfaCode}
              hasError={missing[FIELD_IDS.mfaCode] !== undefined}
              value={mfaCode}
              onChange={setMfaCode}
              disabled={busy}
              required
              autoComplete="one-time-code"
            />
          </div>
        </Field>
      )}
      {asksMailCode && !mailCodeSent && (
        <div className="flex">
          <Button type="button" variant="secondary" disabled={busy} onClick={onSendCode}>
            {t("auth.passkey.add.sendCode")}
          </Button>
        </div>
      )}
      {asksMailCode && mailCodeSent && (
        <>
          <AuthNotice tone="info">{t("auth.passkey.add.codeSent")}</AuthNotice>
          <Field
            id={FIELD_IDS.emailCode}
            label={t("auth.passkey.add.emailCode")}
            required
            issues={issuesOf(missing, FIELD_IDS.emailCode)}
          >
            <div className={CODE_FIELD_WIDTH_CLASS}>
              <Input
                kind="code"
                length={CODE_LENGTH}
                id={FIELD_IDS.emailCode}
                name={FIELD_IDS.emailCode}
                hasError={missing[FIELD_IDS.emailCode] !== undefined}
                value={emailCode}
                onChange={setEmailCode}
                disabled={busy}
                required
                autoComplete="one-time-code"
              />
            </div>
          </Field>
        </>
      )}
    </>
  );
}

type Asks = { readonly password: boolean; readonly mfa: boolean; readonly mailCode: boolean };

function asksFor(confirmation: Confirmation | null): Asks {
  return {
    password: confirmation?.password === true,
    mfa: confirmation?.mfa === true,
    mailCode: confirmation?.mailCode === true,
  };
}

type Entered = {
  readonly currentPassword: string;
  readonly mfaCode: string;
  readonly emailRequestId: string | null;
  readonly emailCode: string;
};

function missingInput(asks: Asks, name: string, entered: Entered): MissingInput {
  return {
    ...(name.trim() === "" && { [FIELD_IDS.name]: "auth.passkey.add.fieldRequired" }),
    ...(asks.password &&
      entered.currentPassword === "" && { [FIELD_IDS.password]: "auth.passkey.add.fieldRequired" }),
    ...(asks.mfa &&
      entered.mfaCode.length !== CODE_LENGTH && {
        [FIELD_IDS.mfaCode]: "auth.passkey.add.codeIncomplete",
      }),
    ...(asks.mailCode &&
      entered.emailRequestId !== null &&
      entered.emailCode.length !== CODE_LENGTH && {
        [FIELD_IDS.emailCode]: "auth.passkey.add.codeIncomplete",
      }),
  };
}

const FIELD_ORDER: readonly FieldId[] = [
  FIELD_IDS.name,
  FIELD_IDS.password,
  FIELD_IDS.mfaCode,
  FIELD_IDS.emailCode,
];

async function requestMailCode(dispatcher: PasskeyWriteClient): Promise<string | null> {
  const sent = await dispatcher.write(AuthPasskeyHandlers.registerCodeRequest, {});
  return sent.isSuccess ? requestIdOf(sent.data) : null;
}

// The form is open for an account without passkeys (also after the last one was deleted) and folds away once there are some.
function useAddFormOpen(): {
  readonly loaded: boolean;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
} {
  const list = useQuery<{ readonly rows: readonly unknown[] }>(AuthPasskeyQueries.list, {
    limit: 50,
  });
  const [chosen, setChosen] = useState<boolean | null>(null);
  const hasPasskeys = (list.data?.rows.length ?? 0) > 0;
  // Deleting the last passkey brings the open form back even after the user folded it.
  useOnKeyChange(
    hasPasskeys,
    (has) => {
      if (!has) setChosen(null);
    },
    { initial: "skip" },
  );
  return {
    loaded: list.data !== null || list.error !== null,
    open: chosen ?? !hasPasskeys,
    setOpen: setChosen,
  };
}

// Custom only because navigator.credentials has no declarative counterpart; list, rename and delete are declarative screens.
export function PasskeyAddPanel(): ReactNode {
  const t = useTranslation();
  const { Field, Input, Button, Card, Text } = usePrimitives();
  const dispatcher = useDispatcher();
  const { toast } = useToast();
  const reloadQueries = useReloadQueries();
  const confirmation = useQuery<Confirmation>(AuthPasskeyQueries.registerConfirmation, {});
  const defaultName = suggestPasskeyName(currentUserAgent()) ?? t("auth.passkey.add.defaultName");
  const [name, setName] = useState(defaultName);
  const [currentPassword, setCurrentPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [emailRequestId, setEmailRequestId] = useState<string | null>(null);
  const [emailCode, setEmailCode] = useState("");
  const [status, setStatus] = useState<PanelStatus>({ kind: "idle" });
  const addForm = useAddFormOpen();
  const asks = asksFor(confirmation.data);
  const [missing, setMissing] = useState<MissingInput>({});
  const clearingMissing =
    <Value,>(setter: (value: Value) => void) =>
    (value: Value): void => {
      setMissing({});
      setter(value);
    };

  const onSendCode = (): void => {
    void (async () => {
      setStatus({ kind: "busy" });
      const requestId = await requestMailCode(dispatcher);
      setEmailRequestId(requestId);
      setStatus(
        requestId === null
          ? { kind: "error", messageKey: "auth.passkey.add.failed" }
          : { kind: "idle" },
      );
    })();
  };

  const onAdd = (): void => {
    const stillMissing = missingInput(asks, name, {
      currentPassword,
      mfaCode,
      emailRequestId,
      emailCode,
    });
    const firstMissing = FIELD_ORDER.find((id) => stillMissing[id] !== undefined);
    if (firstMissing !== undefined) {
      setMissing(stillMissing);
      document.getElementById(firstMissing)?.focus();
      return;
    }
    if (asks.mailCode && emailRequestId === null) {
      setStatus({ kind: "error", messageKey: "auth.passkey.add.codeNotSent" });
      return;
    }
    void (async () => {
      setStatus({ kind: "registering" });
      const result = await registerPasskey(dispatcher, name.trim(), {
        currentPassword,
        mfaCode,
        ...(emailRequestId !== null && { emailRequestId, emailCode }),
      });
      if (result.kind === "success") {
        setName(defaultName);
        void reloadQueries(AuthPasskeyQueries.list);
        toast({
          title: t("auth.passkey.add.success"),
          description: t("auth.passkey.add.addedHint"),
          variant: "ok",
        });
        addForm.setOpen(false);
        setCurrentPassword("");
        setMfaCode("");
        setEmailRequestId(null);
        setEmailCode("");
      }
      setStatus(statusAfter(result));
    })();
  };

  const registering = status.kind === "registering";
  const busy = status.kind === "busy" || registering;
  const waiting = busy || confirmation.loading;
  if (!addForm.loaded) return null;
  if (!addForm.open) {
    return (
      <div className="flex">
        <Button type="button" variant="secondary" onClick={() => addForm.setOpen(true)}>
          {t("auth.passkey.add.another")}
        </Button>
      </div>
    );
  }
  return (
    <Card slots={{ title: t("auth.passkey.add.title") }}>
      <Stack gap="md">
        <Field
          id="passkey-add-name"
          label={t("auth.passkey.add.name")}
          required
          appendixPlacement="below-control"
          fieldAppendix={<Text variant="muted">{t("auth.passkey.add.nameHelp")}</Text>}
          issues={issuesOf(missing, FIELD_IDS.name)}
        >
          <Input
            kind="text"
            id={FIELD_IDS.name}
            name={FIELD_IDS.name}
            placeholder={t("auth.passkey.add.nameHint")}
            hasError={missing[FIELD_IDS.name] !== undefined}
            value={name}
            onChange={clearingMissing(setName)}
            required
          />
        </Field>
        <ConfirmationFields
          asks={asks}
          missing={missing}
          values={{ currentPassword, mfaCode, emailCode }}
          onChange={{
            setCurrentPassword: clearingMissing(setCurrentPassword),
            setMfaCode: clearingMissing(setMfaCode),
            setEmailCode: clearingMissing(setEmailCode),
          }}
          mailCodeSent={emailRequestId !== null}
          busy={busy}
          onSendCode={onSendCode}
        />
        {status.kind === "error" && <AuthNotice tone="error">{t(status.messageKey)}</AuthNotice>}
        <div className="flex items-center justify-end gap-3">
          <Text variant="muted">
            {t(registering ? "auth.passkey.add.deviceHint" : "auth.passkey.add.nextHint")}
          </Text>
          <Button type="button" loading={busy} disabled={waiting} onClick={onAdd}>
            {t("auth.passkey.add.submit")}
          </Button>
        </div>
      </Stack>
    </Card>
  );
}
