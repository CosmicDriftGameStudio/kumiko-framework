import {
  useDispatcher,
  usePrimitives,
  useQuery,
  useReloadQueries,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { Stack, useToast } from "@cosmicdrift/kumiko-renderer/web";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useState } from "react";
import { formatDeviceLabel, parseUserAgent } from "../../sessions/web/index.ts";
import { AuthPasskeyErrorCodes, AuthPasskeyHandlers, AuthPasskeyQueries } from "./constants.ts";
import { isPasskeySupported, type PasskeyWriteClient, registerPasskey } from "./passkey-client.ts";

const CODE_LENGTH = 6;

type PanelStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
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

type ConfirmationFieldsProps = {
  readonly asks: Asks;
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
  values,
  onChange,
  mailCodeSent,
  busy,
  onSendCode,
}: ConfirmationFieldsProps): ReactNode {
  const t = useTranslation();
  const { Field, Input, Button, Banner, Text } = usePrimitives();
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
        <Field id="passkey-add-password" label={t("auth.passkey.add.password")} required>
          <Input
            kind="password"
            id="passkey-add-password"
            name="passkey-add-password"
            value={currentPassword}
            onChange={setCurrentPassword}
            disabled={busy}
            required
            autoComplete="current-password"
          />
        </Field>
      )}
      {asksMfa && (
        <Field id="passkey-add-mfa-code" label={t("auth.passkey.add.mfaCode")} required>
          <Input
            kind="code"
            length={CODE_LENGTH}
            id="passkey-add-mfa-code"
            name="passkey-add-mfa-code"
            value={mfaCode}
            onChange={setMfaCode}
            disabled={busy}
            required
            autoComplete="one-time-code"
          />
        </Field>
      )}
      {asksMailCode && !mailCodeSent && (
        <Button type="button" variant="secondary" disabled={busy} onClick={onSendCode}>
          {t("auth.passkey.add.sendCode")}
        </Button>
      )}
      {asksMailCode && mailCodeSent && (
        <>
          <Banner variant="info">{t("auth.passkey.add.codeSent")}</Banner>
          <Field id="passkey-add-email-code" label={t("auth.passkey.add.emailCode")} required>
            <Input
              kind="code"
              length={CODE_LENGTH}
              id="passkey-add-email-code"
              name="passkey-add-email-code"
              value={emailCode}
              onChange={setEmailCode}
              disabled={busy}
              required
              autoComplete="one-time-code"
            />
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

function isConfirmed(asks: Asks, loaded: boolean, entered: Entered): boolean {
  return (
    loaded &&
    (!asks.password || entered.currentPassword !== "") &&
    (!asks.mfa || entered.mfaCode.length === CODE_LENGTH) &&
    (!asks.mailCode ||
      (entered.emailRequestId !== null && entered.emailCode.length === CODE_LENGTH))
  );
}

async function requestMailCode(dispatcher: PasskeyWriteClient): Promise<string | null> {
  const sent = await dispatcher.write(AuthPasskeyHandlers.registerCodeRequest, {});
  return sent.isSuccess ? requestIdOf(sent.data) : null;
}

// Custom only because navigator.credentials has no declarative counterpart; list, rename and delete are declarative screens.
export function PasskeyAddPanel(): ReactNode {
  const t = useTranslation();
  const { Field, Input, Button, Banner, Card, Text } = usePrimitives();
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
  const [justAdded, setJustAdded] = useState(false);
  const asks = asksFor(confirmation.data);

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
    void (async () => {
      setStatus({ kind: "busy" });
      setJustAdded(false);
      const result = await registerPasskey(dispatcher, name.trim(), {
        currentPassword,
        mfaCode,
        ...(emailRequestId !== null && { emailRequestId, emailCode }),
      });
      if (result.kind === "success") {
        setName(defaultName);
        void reloadQueries(AuthPasskeyQueries.list);
        toast({ title: t("auth.passkey.add.success"), variant: "ok" });
        setJustAdded(true);
        setCurrentPassword("");
        setMfaCode("");
        setEmailRequestId(null);
        setEmailCode("");
      }
      setStatus(statusAfter(result));
    })();
  };

  const busy = status.kind === "busy";
  const confirmed = isConfirmed(asks, confirmation.data !== null, {
    currentPassword,
    mfaCode,
    emailRequestId,
    emailCode,
  });
  return (
    <Card slots={{ title: t("auth.passkey.add.title") }}>
      <Stack gap="md">
        {justAdded && <Banner variant="info">{t("auth.passkey.add.addedHint")}</Banner>}
        <Field
          id="passkey-add-name"
          label={t("auth.passkey.add.name")}
          description={<Text variant="muted">{t("auth.passkey.add.nameHint")}</Text>}
          required
        >
          <Input
            kind="text"
            id="passkey-add-name"
            name="passkey-add-name"
            value={name}
            onChange={setName}
            disabled={busy}
            required
          />
        </Field>
        <ConfirmationFields
          asks={asks}
          values={{ currentPassword, mfaCode, emailCode }}
          onChange={{ setCurrentPassword, setMfaCode, setEmailCode }}
          mailCodeSent={emailRequestId !== null}
          busy={busy}
          onSendCode={onSendCode}
        />
        {status.kind === "error" && <Banner variant="error">{t(status.messageKey)}</Banner>}
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            loading={busy}
            disabled={busy || name.trim() === "" || !confirmed || !isPasskeySupported()}
            onClick={onAdd}
          >
            {t("auth.passkey.add.submit")}
          </Button>
        </div>
      </Stack>
    </Card>
  );
}
