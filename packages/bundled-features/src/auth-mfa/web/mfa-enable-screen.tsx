// Turning on the authenticator app for a signed-in account, as one calm page of three steps.
// Same calls as the declarative screen of the same id; an app opts in through `adaptSchema`.

import {
  dispatcherErrorText,
  useDispatcher,
  usePageHeaderSlotAvailable,
  usePrimitives,
  useSubmit,
  useTranslation,
  useUnsavedInputSource,
} from "@cosmicdrift/kumiko-renderer";
import { cn, PageSection } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import { AuthMfaErrorCodes, AuthMfaHandlers, MFA_CODE_LENGTH } from "./constants.ts";

type Enrollment = {
  readonly setupToken: string;
  readonly otpauthUri: string;
  readonly totpSecret: string;
  readonly recoveryCodes: readonly string[];
};

function Step({
  number,
  title,
  active,
  children,
}: {
  readonly number: number;
  readonly title: string;
  readonly active: boolean;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <li className={cn("flex flex-col gap-4 p-5", active && number === 2 && "bg-muted")}>
      <h2
        className={cn(
          "flex items-center gap-3 font-semibold text-base",
          !active && "text-muted-foreground",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full text-sm",
            active ? "bg-foreground text-background" : "border border-input",
          )}
        >
          {number}
        </span>
        {title}
      </h2>
      {children}
    </li>
  );
}

export function MfaEnableScreen(): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const { Banner, Button, Card, CopyButton, Field, Form, Input, PageHeader, SecretReveal, Text } =
    usePrimitives();
  const headerSlot = usePageHeaderSlotAvailable();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState("");
  const [saved, setSaved] = useState(false);
  const [done, setDone] = useState(false);
  const { submitting, error, submit } = useSubmit<string>(t("auth.mfa.errors.setupFailed"));
  // The codes are shown once: leaving before they are saved asks first.
  useUnsavedInputSource(() => enrollment !== null && !done);

  const start = () =>
    submit(async () => {
      const result = await dispatcher.write<Enrollment>(AuthMfaHandlers.enableStart, {});
      if (!result.isSuccess) return dispatcherErrorText(result.error, t);
      setEnrollment(result.data);
      return null;
    });

  const confirm = (setupToken: string) =>
    submit(async () => {
      const result = await dispatcher.write(AuthMfaHandlers.enableConfirm, { setupToken, code });
      if (!result.isSuccess) {
        setCode("");
        // This setup can never succeed again: back to step one for fresh codes.
        if (result.error.details?.["reason"] === AuthMfaErrorCodes.invalidSetupToken) {
          setEnrollment(null);
          setSaved(false);
        }
        return dispatcherErrorText(result.error, t);
      }
      setDone(true);
      return null;
    });

  const title = t("screen:auth-mfa-enable.title");
  const header =
    PageHeader !== undefined && headerSlot ? (
      <PageHeader title={title} />
    ) : (
      <h1 className="font-semibold text-xl">{title}</h1>
    );

  if (done) {
    return (
      <PageSection maxWidth="4xl" className="mx-0" testId="mfa-enable">
        <div className="flex flex-col gap-5">
          {header}
          <Banner variant="ok" testId="mfa-enable-done">
            {t("auth.mfa.enable.done")}
          </Banner>
        </div>
      </PageSection>
    );
  }

  const recoveryCodes = enrollment?.recoveryCodes.join("\n") ?? "";
  const canConfirm = saved && code.length === MFA_CODE_LENGTH;
  return (
    <PageSection maxWidth="4xl" className="mx-0" testId="mfa-enable">
      <Form
        chromeless
        onSubmit={(event) => {
          event?.preventDefault();
          if (enrollment === null) void start();
          else if (canConfirm) void confirm(enrollment.setupToken);
        }}
      >
        <div className="flex flex-col gap-5">
          {header}
          <Text variant="muted">{t("auth.mfa.enable.intro")}</Text>
          {error !== null && (
            <Banner variant="error" testId="mfa-enable-error">
              {error}
            </Banner>
          )}
          <Card options={{ flat: true, padded: false, radius: "lg" }}>
            <ol className="divide-y">
              <Step number={1} title={t("auth.mfa.enable.appTitle")} active>
                <Text>{t("auth.mfa.enable.appHint")}</Text>
                {enrollment === null && (
                  <div>
                    <Button type="submit" loading={submitting} disabled={submitting}>
                      {t("auth.mfa.enable.start")}
                    </Button>
                  </div>
                )}
              </Step>
              <Step
                number={2}
                title={t("auth.mfa.enable.connectTitle")}
                active={enrollment !== null}
              >
                {enrollment !== null && (
                  <div className="grid items-start gap-6 sm:grid-cols-[auto_minmax(0,1fr)]">
                    <div className="justify-self-center rounded-lg border bg-white p-4 text-black">
                      <SecretReveal
                        values={[
                          {
                            label: t("auth.mfa.enable.scanTitle"),
                            value: enrollment.otpauthUri,
                            qr: true,
                            copyable: false,
                            multiline: false,
                          },
                        ]}
                        copyLabel={t("kumiko.secretMint.copy")}
                        copiedLabel={t("kumiko.copy.copied")}
                        testId="mfa-enable-qr"
                      />
                    </div>
                    <div className="flex min-w-0 flex-col gap-4">
                      <Text>{t("auth.mfa.enable.connectHint")}</Text>
                      <Field id="mfa-enable-code" label={t("auth.mfa.enable.code")} required>
                        <Input
                          kind="code"
                          length={MFA_CODE_LENGTH}
                          id="mfa-enable-code"
                          name="code"
                          value={code}
                          onChange={setCode}
                          disabled={submitting}
                          hasError={error !== null}
                        />
                      </Field>
                      <div className="flex flex-col items-start gap-2">
                        <Text variant="muted">{t("auth.mfa.enable.noScan")}</Text>
                        <code className="break-all rounded bg-popover px-3 py-2 font-mono text-sm">
                          {enrollment.totpSecret}
                        </code>
                        <CopyButton
                          text={enrollment.totpSecret}
                          label={t("auth.mfa.enable.copyKey")}
                          copiedLabel={t("kumiko.copy.copied")}
                          variant="secondary"
                          testId="mfa-enable-copy-key"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </Step>
              <Step number={3} title={t("auth.mfa.enable.saveTitle")} active={enrollment !== null}>
                {enrollment !== null && (
                  <>
                    <Text>{t("auth.mfa.enable.recoveryHint")}</Text>
                    <ul className="grid gap-x-6 gap-y-1 rounded-md bg-muted p-4 font-mono text-sm sm:grid-cols-2">
                      {enrollment.recoveryCodes.map((recoveryCode) => (
                        <li key={recoveryCode}>{recoveryCode}</li>
                      ))}
                    </ul>
                    <div>
                      <CopyButton
                        text={recoveryCodes}
                        label={t("auth.mfa.enable.copyRecoveryCodes")}
                        copiedLabel={t("kumiko.copy.copied")}
                        variant="secondary"
                        testId="mfa-enable-copy-recovery"
                      />
                    </div>
                    <Field id="mfa-enable-saved" label={t("auth.mfa.enable.acknowledge")}>
                      <Input
                        kind="boolean"
                        id="mfa-enable-saved"
                        name="saved"
                        value={saved}
                        onChange={setSaved}
                      />
                    </Field>
                    <div className="flex justify-end">
                      <Button
                        type="submit"
                        loading={submitting}
                        disabled={submitting || !canConfirm}
                        testId="mfa-enable-submit"
                      >
                        {t("auth.mfa.enable.submit")}
                      </Button>
                    </div>
                  </>
                )}
              </Step>
            </ol>
          </Card>
        </div>
      </Form>
    </PageSection>
  );
}
