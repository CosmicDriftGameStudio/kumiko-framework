import {
  useDispatcher,
  useOnKeyChange,
  usePrimitives,
  useQuery,
  useReloadQueries,
  useTranslation,
  useUnsavedInputSource,
} from "@cosmicdrift/kumiko-renderer";
import { Stack, useToast } from "@cosmicdrift/kumiko-renderer/web";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useState } from "react";
import { AuthNotice, CODE_FIELD_WIDTH_CLASS } from "../../auth-email-password/web/index.ts";
import { formatDeviceLabel, parseUserAgent } from "../../sessions/web/index.ts";
import { AuthPasskeyErrorCodes, AuthPasskeyHandlers, AuthPasskeyQueries } from "./constants.ts";
import { registerPasskey } from "./passkey-client.ts";

const CODE_LENGTH = 6;

const FAILURE_TEXT: Readonly<Record<string, string>> = {
  passkey_unsupported: "auth.passkey.add.unsupported",
  [AuthPasskeyErrorCodes.reauthRequired]: "auth.passkey.errors.reauthRequired",
  [AuthPasskeyErrorCodes.emailNotVerified]: "auth.passkey.errors.emailNotVerified",
  [AuthPasskeyErrorCodes.codeInvalid]: "auth.passkey.errors.codeInvalid",
};

const FIELD_IDS = {
  name: "passkey-add-name",
  currentPassword: "passkey-add-password",
  mfaCode: "passkey-add-mfa-code",
  emailCode: "passkey-add-email-code",
} as const;

type FieldKey = keyof typeof FIELD_IDS;

// In the order of the form: the first incomplete one gets the focus.
const FIELD_KEYS: readonly FieldKey[] = ["name", "currentPassword", "mfaCode", "emailCode"];

type PanelStatus =
  | { readonly kind: "idle" | "busy" | "registering" }
  | { readonly kind: "error"; readonly messageKey: string };

type Confirmation = {
  readonly password: boolean;
  readonly mfa: boolean;
  readonly mailCode: boolean;
};

export function suggestPasskeyName(userAgent: string | null): string | null {
  return formatDeviceLabel(parseUserAgent(userAgent));
}

function confirmationHintKey(asks: Confirmation): string | null {
  if (asks.password && asks.mailCode) return "auth.passkey.add.confirmPasswordMail";
  if (asks.password && asks.mfa) return "auth.passkey.add.confirmPasswordMfa";
  if (asks.password) return "auth.passkey.add.confirmPassword";
  if (asks.mailCode) return "auth.passkey.add.confirmMail";
  if (asks.mfa) return "auth.passkey.add.confirmMfa";
  return null;
}

// Field -> i18n key of what was missing there at the last click on "add".
type MissingInput = Partial<Record<FieldKey, string>>;

function missingInput(
  asks: Confirmation,
  { name, currentPassword, mfaCode, emailCode }: Readonly<Record<FieldKey, string>>,
  mailCodeSent: boolean,
): MissingInput {
  return {
    ...(name.trim() === "" && { name: "auth.passkey.add.fieldRequired" }),
    ...(asks.password &&
      currentPassword === "" && { currentPassword: "auth.passkey.add.fieldRequired" }),
    ...(asks.mfa &&
      mfaCode.length !== CODE_LENGTH && { mfaCode: "auth.passkey.add.codeIncomplete" }),
    ...(asks.mailCode &&
      mailCodeSent &&
      emailCode.length !== CODE_LENGTH && { emailCode: "auth.passkey.add.codeIncomplete" }),
  };
}

// Open for an account without passkeys, folded once there are some.
function useAddFormOpen() {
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
  const asks = confirmation.data ?? { password: false, mfa: false, mailCode: false };
  const addForm = useAddFormOpen();

  const userAgent = typeof navigator === "undefined" ? null : navigator.userAgent;
  const untouched: Record<FieldKey, string> = {
    name: suggestPasskeyName(userAgent) ?? t("auth.passkey.add.defaultName"),
    currentPassword: "",
    mfaCode: "",
    emailCode: "",
  };
  const [values, setValues] = useState(untouched);
  const [emailRequestId, setEmailRequestId] = useState<string | null>(null);
  const [status, setStatus] = useState<PanelStatus>({ kind: "idle" });
  const [missing, setMissing] = useState<MissingInput>({});
  // Typed secrets would be lost silently when the folding row or the screen closes.
  useUnsavedInputSource(
    () => values.currentPassword !== "" || values.mfaCode !== "" || values.emailCode !== "",
  );

  const sendCode = async (): Promise<void> => {
    setStatus({ kind: "busy" });
    const sent = await dispatcher.write(AuthPasskeyHandlers.registerCodeRequest, {});
    const requestId = sent.isSuccess ? propertyOf(sent.data, "requestId") : undefined;
    if (typeof requestId !== "string") {
      setStatus({ kind: "error", messageKey: "auth.passkey.add.failed" });
      return;
    }
    setEmailRequestId(requestId);
    setStatus({ kind: "idle" });
  };

  const add = async (): Promise<void> => {
    const { name, ...proof } = values;
    const stillMissing = missingInput(asks, values, emailRequestId !== null);
    const firstMissing = FIELD_KEYS.find((key) => stillMissing[key] !== undefined);
    if (firstMissing !== undefined) {
      setMissing(stillMissing);
      document.getElementById(FIELD_IDS[firstMissing])?.focus();
      return;
    }
    if (asks.mailCode && emailRequestId === null) {
      setStatus({ kind: "error", messageKey: "auth.passkey.add.codeNotSent" });
      return;
    }
    setStatus({ kind: "registering" });
    const result = await registerPasskey(dispatcher, name.trim(), {
      ...proof,
      ...(emailRequestId !== null && { emailRequestId }),
    });
    if (result.kind === "failure") {
      const messageKey = FAILURE_TEXT[result.error.reason] ?? "auth.passkey.add.failed";
      setStatus({ kind: "error", messageKey });
      return;
    }
    setStatus({ kind: "idle" });
    if (result.kind === "cancelled") return;
    void reloadQueries(AuthPasskeyQueries.list);
    void reloadQueries(AuthPasskeyQueries.status);
    toast({
      title: t("auth.passkey.add.success"),
      description: t("auth.passkey.add.addedHint"),
      variant: "ok",
    });
    addForm.setOpen(false);
    setValues(untouched);
    setEmailRequestId(null);
  };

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

  const registering = status.kind === "registering";
  const busy = status.kind === "busy" || registering;
  const hintKey = confirmationHintKey(asks);

  const fieldProps = (key: FieldKey) => {
    const id = FIELD_IDS[key];
    const i18nKey = missing[key];
    return {
      id,
      required: true,
      issues: i18nKey === undefined ? undefined : [{ path: id, code: "incomplete", i18nKey }],
    };
  };
  const inputProps = (key: FieldKey) => ({
    id: FIELD_IDS[key],
    name: FIELD_IDS[key],
    value: values[key],
    onChange: (value: string) => {
      setMissing({});
      setValues((current) => ({ ...current, [key]: value }));
    },
    hasError: missing[key] !== undefined,
    required: true,
  });
  const codeField = (key: "mfaCode" | "emailCode", label: string) => (
    <Field {...fieldProps(key)} label={label}>
      <div className={CODE_FIELD_WIDTH_CLASS}>
        <Input kind="code" length={CODE_LENGTH} {...inputProps(key)} disabled={busy} />
      </div>
    </Field>
  );

  return (
    <Card slots={{ title: t("auth.passkey.add.title") }}>
      <Stack gap="md">
        <Field
          {...fieldProps("name")}
          label={t("auth.passkey.add.name")}
          appendixPlacement="below-control"
          fieldAppendix={<Text variant="muted">{t("auth.passkey.add.nameHelp")}</Text>}
        >
          <Input kind="text" {...inputProps("name")} placeholder={t("auth.passkey.add.nameHint")} />
        </Field>
        {hintKey !== null && <Text variant="muted">{t(hintKey)}</Text>}
        {asks.password && (
          <Field {...fieldProps("currentPassword")} label={t("auth.passkey.add.password")}>
            <Input
              kind="password"
              {...inputProps("currentPassword")}
              disabled={busy}
              autoComplete="current-password"
            />
          </Field>
        )}
        {asks.mfa && codeField("mfaCode", t("auth.passkey.add.mfaCode"))}
        {asks.mailCode && emailRequestId === null && (
          <div className="flex">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => void sendCode()}
            >
              {t("auth.passkey.add.sendCode")}
            </Button>
          </div>
        )}
        {asks.mailCode && emailRequestId !== null && (
          <>
            <AuthNotice tone="info">{t("auth.passkey.add.codeSent")}</AuthNotice>
            {codeField("emailCode", t("auth.passkey.add.emailCode"))}
          </>
        )}
        {status.kind === "error" && <AuthNotice tone="error">{t(status.messageKey)}</AuthNotice>}
        <div className="flex items-center justify-end gap-3">
          <Text variant="muted">
            {t(registering ? "auth.passkey.add.deviceHint" : "auth.passkey.add.nextHint")}
          </Text>
          <Button
            type="button"
            loading={busy}
            disabled={busy || confirmation.loading}
            onClick={() => void add()}
          >
            {t("auth.passkey.add.submit")}
          </Button>
        </div>
      </Stack>
    </Card>
  );
}
