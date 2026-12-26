import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { BackHandler, Platform } from "react-native";
import { useLocale, useTranslation } from "../index.ts";
import { type AppLink, openableLinks, SignInLinks } from "./app-links.tsx";
import { deviceUserAgentHeader } from "./device-user-agent.ts";
import type { EmailRequestFlow } from "./email-request.ts";
import { EmailRequestPage } from "./email-request-page.tsx";
import type { NativeSession } from "./native-session.ts";
import { signIn, signInMessage, withTypedEmail } from "./sign-in.ts";
import { MfaCodePage, MfaSetupRequiredPage } from "./sign-in-mfa-pages.tsx";
import {
  LinkButton,
  PromptLink,
  SignInCellButton,
  SignInFields,
  SignInFrame,
  SignInTextField,
  SubmitButton,
  useIsBrandedSignIn,
  useIsSystemSignIn,
} from "./sign-in-parts.tsx";

type Step =
  | { readonly kind: "password" }
  | { readonly kind: "mfa-code"; readonly challengeToken: string }
  | { readonly kind: "mfa-setup" }
  | {
      readonly kind: "email-request";
      readonly flow: EmailRequestFlow;
      /** Opened without passing the sign-in, so the way back is the page before it. */
      readonly direct: boolean;
    };

/** Which account paths the sign-in offers; each needs its server route mounted, so all are off unless the app turns them on. */
export type SignInAccountActions = {
  readonly signUp?: boolean;
  readonly resetPassword?: boolean;
  readonly unlockAccount?: boolean;
  /** "Change password" on the account page; the mailed reset implies the password feature, so it shows the row too. */
  readonly changePassword?: boolean;
  /** Sign-up page shows the unticked "tips and offers by email" switch; needs the server's `signupConsent` option. */
  readonly marketingConsent?: boolean;
};

const NO_ACCOUNT_ACTIONS: SignInAccountActions = {};

const PASSWORD_STEP: Step = { kind: "password" };

/** The ways out below the sign-in button; the branded look shows the password link at its field instead. */
function AccountPaths({
  actions,
  forgotPassword,
  onOpen,
}: {
  readonly actions: SignInAccountActions;
  readonly forgotPassword: ComponentProps<typeof LinkButton> | undefined;
  readonly onOpen: (flow: EmailRequestFlow) => void;
}): ReactNode {
  const t = useTranslation();
  const branded = useIsBrandedSignIn();
  const signUp = {
    testId: "login-sign-up",
    label: t("kumiko.native.signIn.signUp"),
    onPress: () => onOpen("sign-up"),
  };
  return (
    <>
      {!branded && forgotPassword !== undefined && <LinkButton {...forgotPassword} />}
      {actions.signUp === true && !branded && <LinkButton {...signUp} />}
      {actions.signUp === true && branded && (
        <PromptLink {...signUp} prompt={t("kumiko.native.signIn.noAccount")} />
      )}
    </>
  );
}

function noticeOf(state: {
  readonly sessionExpired: boolean;
  readonly passwordChanged: boolean;
  readonly branded: boolean;
}): { readonly testId: string; readonly key: string } | undefined {
  if (state.sessionExpired) {
    return { testId: "login-session-expired", key: "kumiko.native.session-expired" };
  }
  if (state.passwordChanged) {
    return { testId: "login-password-changed", key: "kumiko.native.changePassword.success" };
  }
  // Android has no card, so the sentence would only repeat the title above it.
  return state.branded && Platform.OS !== "android"
    ? { testId: "login-intro", key: "kumiko.native.signIn.intro" }
    : undefined;
}

function initialSignInStep(startOnSignUp: boolean, signUpEnabled: boolean): Step {
  return startOnSignUp && signUpEnabled
    ? { kind: "email-request", flow: "sign-up", direct: true }
    : PASSWORD_STEP;
}

function emailRequestBackProps(
  step: Step,
  onBack: (() => void) | undefined,
  restart: () => void,
): { readonly onBack: () => void; readonly arrowLabelKey?: string } {
  const backToHome = step.kind === "email-request" && step.direct ? onBack : undefined;
  return backToHome === undefined
    ? { onBack: restart }
    : { onBack: backToHome, arrowLabelKey: "kumiko.actions.back" };
}

// A sign-up opened straight from the home screen goes back home; any other sub-step goes back to the password step.
function backKeyTarget(
  step: Step,
  onBack: (() => void) | undefined,
  restart: () => void,
): (() => void) | undefined {
  if (step.kind === "password") return onBack;
  if (step.kind === "email-request" && step.direct) return onBack ?? restart;
  return restart;
}

type ForgotPasswordAction = ComponentProps<typeof SignInCellButton>;

function inlineForgotPasswordOf(
  inline: boolean,
  action: ForgotPasswordAction | undefined,
): { readonly labelAction?: ForgotPasswordAction } {
  return inline && action !== undefined ? { labelAction: action } : {};
}

function ForgotPasswordCell({
  system,
  action,
}: {
  readonly system: boolean;
  readonly action: ForgotPasswordAction | undefined;
}): ReactNode {
  return system && action !== undefined ? <SignInCellButton {...action} /> : null;
}

// The sign-in sits outside a NativeForm, so it uses the platform text input directly.
export function SignInPage({
  serverUrl,
  webUrl = serverUrl,
  appName,
  sessionExpired = false,
  passwordChanged = false,
  accountActions = NO_ACCOUNT_ACTIONS,
  links,
  onBack,
  startOnSignUp = false,
  onSignedIn,
}: {
  readonly serverUrl: string;
  /** Where "set up on the web" leads when the server demands a second factor the account lacks. Default: `serverUrl`. */
  readonly webUrl?: string;
  readonly appName?: string | undefined;
  /** The last session ended because the server refused its token, not because the user left. */
  readonly sessionExpired?: boolean;
  /** The last session ended because its password was changed. */
  readonly passwordChanged?: boolean;
  /** Sign-up, password reset and unlock links under the sign-in. Default: none. */
  readonly accountActions?: SignInAccountActions;
  /** Legal and help pages shown small under the sign-in; only https addresses. */
  readonly links?: readonly AppLink[];
  /** Set when the app shows a page of its own without a session: an arrow at the top leads back to it. */
  readonly onBack?: () => void;
  /** Opens on the sign-up page; ignored unless `accountActions.signUp` is on. */
  readonly startOnSignUp?: boolean;
  readonly onSignedIn: (session: NativeSession) => void;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const branded = useIsBrandedSignIn();
  const systemSignIn = useIsSystemSignIn();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [locked, setLocked] = useState(false);
  const [wrongCredentials, setWrongCredentials] = useState(false);
  const [step, setStep] = useState<Step>(() =>
    initialSignInStep(startOnSignUp, accountActions.signUp === true),
  );

  // A ref, because the keyboard's return key can fire twice before `busy` re-renders.
  const submitting = useRef(false);
  const incomplete = email.trim() === "" || password === "";

  const submit = async (): Promise<void> => {
    if (submitting.current || incomplete) return;
    submitting.current = true;
    setBusy(true);
    setError(undefined);
    setLocked(false);
    setWrongCredentials(false);
    const outcome = await signIn({
      serverUrl,
      email,
      password,
      locale,
      headers: deviceUserAgentHeader(),
    });
    if (outcome.kind === "signed-in") {
      onSignedIn(outcome.session);
      return;
    }
    submitting.current = false;
    setBusy(false);
    if (outcome.kind === "mfa-required" || outcome.kind === "mfa-setup-required") {
      // The password has done its job; keep it out of memory while the second step is open.
      setPassword("");
    }
    if (outcome.kind === "mfa-required") {
      setStep({ kind: "mfa-code", challengeToken: outcome.challengeToken });
    } else if (outcome.kind === "mfa-setup-required") {
      setStep({ kind: "mfa-setup" });
    } else {
      setLocked(outcome.kind === "account-locked");
      setWrongCredentials(outcome.kind === "wrong-credentials");
      setError(signInMessage(outcome, t));
    }
  };

  const restart = (): void => {
    setPassword("");
    setError(undefined);
    setLocked(false);
    setWrongCredentials(false);
    setStep(PASSWORD_STEP);
  };

  // The back key does what the link on the page does; with no link it leaves the app as usual.
  const onBackKey = backKeyTarget(step, onBack, restart);
  const backKeyRef = useRef(onBackKey);
  backKeyRef.current = onBackKey;
  useEffect(() => {
    // skip: only Android has a system back key
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (backKeyRef.current === undefined) return false;
      backKeyRef.current();
      return true;
    });
    return () => subscription.remove();
  }, []);

  if (step.kind === "mfa-code") {
    return (
      <MfaCodePage
        serverUrl={serverUrl}
        challengeToken={step.challengeToken}
        onSignedIn={(session) => onSignedIn(withTypedEmail(session, email))}
        onRestart={restart}
      />
    );
  }
  if (step.kind === "mfa-setup")
    return <MfaSetupRequiredPage webUrl={webUrl} onRestart={restart} />;
  if (step.kind === "email-request") {
    return (
      <EmailRequestPage
        serverUrl={serverUrl}
        flow={step.flow}
        initialEmail={email.trim()}
        links={openableLinks(links)}
        offerMarketingConsent={accountActions.marketingConsent === true}
        onSignIn={restart}
        {...emailRequestBackProps(step, onBack, restart)}
      />
    );
  }
  const openRequest = (flow: EmailRequestFlow): void =>
    setStep({ kind: "email-request", flow, direct: false });
  const forgotPasswordAction =
    accountActions.resetPassword === true
      ? {
          testId: "login-forgot-password",
          label: t("kumiko.native.signIn.forgotPassword"),
          onPress: () => openRequest("reset-password"),
        }
      : undefined;
  // The brand already names the app, so the title is the page's own.
  const title = branded
    ? t("kumiko.native.signIn.title")
    : (appName ?? t("kumiko.native.signIn.title"));
  const notice = noticeOf({ sessionExpired, passwordChanged, branded });

  return (
    <SignInFrame
      title={title}
      notice={notice === undefined ? undefined : { testId: notice.testId, text: t(notice.key) }}
      footer={<SignInLinks links={openableLinks(links)} />}
      error={error}
      errorAction={
        accountActions.unlockAccount === true && locked
          ? {
              testId: "login-unlock-account",
              label: t("kumiko.native.signIn.unlockAccount"),
              onPress: () => openRequest("unlock-account"),
            }
          : undefined
      }
      back={
        onBack === undefined
          ? undefined
          : { testId: "login-back", label: t("kumiko.actions.back"), onPress: onBack }
      }
    >
      <SignInFields>
        <SignInTextField
          testID="login-email"
          invalid={wrongCredentials}
          label={t("kumiko.native.signIn.email")}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="username"
          autoComplete="email"
        />
        <SignInTextField
          testID="login-password"
          invalid={wrongCredentials}
          label={t("kumiko.native.signIn.password")}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          textContentType="password"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={() => void submit()}
          {...inlineForgotPasswordOf(branded && !systemSignIn, forgotPasswordAction)}
        />
      </SignInFields>
      <SubmitButton
        testId="login-submit"
        label={t("kumiko.native.signIn.submit")}
        disabled={incomplete}
        busy={busy}
        onPress={() => void submit()}
      />
      <ForgotPasswordCell system={systemSignIn} action={forgotPasswordAction} />
      <AccountPaths
        actions={accountActions}
        forgotPassword={forgotPasswordAction}
        onOpen={openRequest}
      />
    </SignInFrame>
  );
}
