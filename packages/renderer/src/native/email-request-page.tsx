import { type ReactNode, useRef, useState } from "react";
import { useLocale, useTranslation } from "../index.ts";
import { type AppLink, SignInLinks } from "./app-links.tsx";
import { type EmailRequestFlow, requestByEmail } from "./email-request.ts";
import { rateLimitedText } from "./sign-in.ts";
import {
  LinkButton,
  SignInFields,
  SignInFrame,
  SignInTextField,
  SubmitButton,
} from "./sign-in-parts.tsx";

const TEXT_KEYS: Readonly<Record<EmailRequestFlow, { title: string; intro: string }>> = {
  "sign-up": {
    title: "kumiko.native.emailRequest.signUp.title",
    intro: "kumiko.native.emailRequest.signUp.intro",
  },
  "reset-password": {
    title: "kumiko.native.emailRequest.resetPassword.title",
    intro: "kumiko.native.emailRequest.resetPassword.intro",
  },
  "unlock-account": {
    title: "kumiko.native.emailRequest.unlockAccount.title",
    intro: "kumiko.native.emailRequest.unlockAccount.intro",
  },
};

const NO_LINKS: readonly AppLink[] = [];

/** One page for sign-up, password reset and unlock: the address in, a mailed link out. The link opens the website. */
export function EmailRequestPage({
  serverUrl,
  flow,
  initialEmail,
  onBack,
  backLabelKey,
  links = NO_LINKS,
}: {
  readonly serverUrl: string;
  readonly flow: EmailRequestFlow;
  /** The address already typed on the sign-in. */
  readonly initialEmail: string;
  readonly onBack: () => void;
  /** Set under a screen header, which already holds an arrow: the way back is then a link with this text. Default: an arrow at the top. */
  readonly backLabelKey?: string;
  /** Legal pages under the form, already reduced to the ones the app may open. */
  readonly links?: readonly AppLink[];
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const [email, setEmail] = useState(initialEmail);
  const [sentTo, setSentTo] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  // A ref, because the keyboard's return key can fire twice before `busy` re-renders.
  const submitting = useRef(false);
  const incomplete = email.trim() === "";

  const send = async (address: string): Promise<void> => {
    if (submitting.current || address.trim() === "") return;
    submitting.current = true;
    setBusy(true);
    setError(undefined);
    const outcome = await requestByEmail({ serverUrl, flow, email: address, locale });
    submitting.current = false;
    setBusy(false);
    if (outcome.kind === "sent") {
      setSentTo(address.trim());
    } else if (outcome.kind === "rate-limited") {
      setError(rateLimitedText(outcome.retryAfterSeconds, t));
    } else {
      setError(t("kumiko.native.emailRequest.unexpected"));
    }
  };

  const back = {
    testId: "email-request-back",
    label: t(backLabelKey ?? "kumiko.native.emailRequest.back"),
    onPress: onBack,
  };
  const backArrow = backLabelKey === undefined ? back : undefined;
  const backLink = backLabelKey === undefined ? null : <LinkButton {...back} />;

  if (sentTo !== undefined) {
    return (
      <SignInFrame
        title={t(TEXT_KEYS[flow].title)}
        notice={{
          testId: "email-request-sent",
          text: t("kumiko.native.emailRequest.sent", { email: sentTo }),
        }}
        error={error}
        back={backArrow}
      >
        <LinkButton
          testId="email-request-resend"
          label={t("kumiko.native.emailRequest.resend")}
          onPress={() => void send(sentTo)}
        />
        {backLink}
      </SignInFrame>
    );
  }

  return (
    <SignInFrame
      title={t(TEXT_KEYS[flow].title)}
      notice={{ testId: "email-request-intro", text: t(TEXT_KEYS[flow].intro) }}
      error={error}
      back={backArrow}
    >
      <SignInFields>
        <SignInTextField
          testID="email-request-email"
          label={t("kumiko.native.signIn.email")}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          autoComplete="email"
          onSubmitEditing={() => void send(email)}
        />
      </SignInFields>
      <SubmitButton
        testId="email-request-submit"
        label={t("kumiko.native.emailRequest.submit")}
        disabled={incomplete}
        busy={busy}
        onPress={() => void send(email)}
      />
      {backLink}
      <SignInLinks links={links} />
    </SignInFrame>
  );
}
