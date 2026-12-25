import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocale, useTranslation } from "../index.ts";
import { type AppLink, SignInLinks, textWithLinks } from "./app-links.tsx";
import {
  type EmailRequestFlow,
  readSignupConsentLabelKey,
  requestByEmail,
} from "./email-request.ts";
import { SwitchControl } from "./notifications/parts.tsx";
import { rateLimitedText } from "./sign-in.ts";
import {
  LinkButton,
  PromptLink,
  SignInFields,
  SignInFrame,
  SignInTextField,
  SubmitButton,
  useIsBrandedSignIn,
} from "./sign-in-parts.tsx";
import { useNativeTheme } from "./theme.tsx";

const consentStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  labelTap: { flex: 1 },
  label: { fontSize: 15, lineHeight: 20 },
});

function MarketingConsentRow({
  labelKey,
  value,
  onChange,
  disabled,
}: {
  readonly labelKey: string;
  readonly value: boolean;
  readonly onChange: (value: boolean) => void;
  readonly disabled: boolean;
}): ReactNode {
  const t = useTranslation();
  const colors = useNativeTheme();
  const label = t(labelKey);
  return (
    <View style={consentStyles.row}>
      <Pressable
        accessible={false}
        disabled={disabled}
        onPress={() => onChange(!value)}
        style={consentStyles.labelTap}
      >
        <Text style={[consentStyles.label, { color: colors.foreground }]}>{label}</Text>
      </Pressable>
      <SwitchControl
        testID="email-request-marketing-consent"
        label={label}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
    </View>
  );
}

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

/** One page for sign-up, password reset and unlock: the address in, a mailed link out. The link opens the website. */
export function EmailRequestPage({
  serverUrl,
  flow,
  initialEmail,
  onBack,
  onSignIn = onBack,
  arrowLabelKey = "kumiko.native.emailRequest.back",
  backLabelKey,
  sentKey = "kumiko.native.emailRequest.sent",
  links = [],
  offerMarketingConsent = false,
}: {
  readonly serverUrl: string;
  readonly flow: EmailRequestFlow;
  /** The address already typed on the sign-in. */
  readonly initialEmail: string;
  readonly onBack: () => void;
  /** "Done" and "I already have an account" lead to the sign-in. Default: `onBack`. */
  readonly onSignIn?: () => void;
  /** Label of the arrow at the top; the default says it leads to the sign-in, so pass another when `onBack` leads elsewhere. */
  readonly arrowLabelKey?: string;
  /** Set under a screen header, which already holds an arrow: the way back is then a link with this text. Default: an arrow at the top. */
  readonly backLabelKey?: string;
  /** Text after sending; the default says the sign-in continues in the app, so pass another for a signed-in user. */
  readonly sentKey?: string;
  /** Legal pages under the form, already reduced to the ones the app may open. */
  readonly links?: readonly AppLink[];
  /** Sign-up only: shows the unticked "tips and offers by email" switch. Default: off. */
  readonly offerMarketingConsent?: boolean;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const branded = useIsBrandedSignIn();
  const colors = useNativeTheme();
  const [email, setEmail] = useState(initialEmail);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const wantsConsent = offerMarketingConsent && flow === "sign-up";
  // The switch appears once the server names its text: the page shows what the server stores as proof.
  const [consentLabelKey, setConsentLabelKey] = useState<string | undefined>(undefined);
  const showConsent = wantsConsent && consentLabelKey !== undefined;
  useEffect(() => {
    if (!wantsConsent) return;
    let current = true;
    void readSignupConsentLabelKey({ serverUrl }).then((key) => {
      if (current) setConsentLabelKey(key);
    });
    return () => {
      current = false;
    };
  }, [wantsConsent, serverUrl]);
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
    const outcome = await requestByEmail({
      serverUrl,
      flow,
      email: address,
      locale,
      ...(showConsent && { marketingConsent }),
    });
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
    label: t(backLabelKey ?? arrowLabelKey),
    onPress: onBack,
  };
  const backArrow = backLabelKey === undefined ? back : undefined;
  const backLink = backLabelKey === undefined ? null : <LinkButton {...back} />;

  // Under a screen header the plain look stays, whatever the sign-in wears.
  const brandedSent = branded && backLabelKey === undefined;

  if (sentTo !== undefined) {
    return (
      <SignInFrame
        title={brandedSent ? t("kumiko.native.emailRequest.sentTitle") : t(TEXT_KEYS[flow].title)}
        footer={<SignInLinks links={links} />}
        notice={{
          testId: "email-request-sent",
          text: t(sentKey, { email: sentTo }),
        }}
        error={error}
        back={backArrow}
      >
        {brandedSent && (
          <SubmitButton
            testId="email-request-done"
            label={t("kumiko.native.emailRequest.done")}
            disabled={false}
            busy={false}
            onPress={onSignIn}
          />
        )}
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
      notice={{
        testId: "email-request-intro",
        text: textWithLinks(t(TEXT_KEYS[flow].intro), links, t, colors.primary),
      }}
      error={error}
      back={backArrow}
      footer={<SignInLinks links={links} />}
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
      {wantsConsent && consentLabelKey !== undefined && (
        <MarketingConsentRow
          labelKey={consentLabelKey}
          value={marketingConsent}
          onChange={setMarketingConsent}
          disabled={busy}
        />
      )}
      <SubmitButton
        testId="email-request-submit"
        label={t("kumiko.native.emailRequest.submit")}
        disabled={incomplete}
        busy={busy}
        onPress={() => void send(email)}
      />
      {backLink}
      {brandedSent && flow === "sign-up" && (
        <PromptLink
          testId="email-request-have-account"
          prompt={t("kumiko.native.emailRequest.haveAccount")}
          label={t("kumiko.native.signIn.title")}
          onPress={onSignIn}
        />
      )}
    </SignInFrame>
  );
}
