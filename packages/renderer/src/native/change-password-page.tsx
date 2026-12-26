import { NavigationContext } from "@react-navigation/native";
import { type ComponentProps, type ReactNode, useContext, useRef, useState } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import type { DispatcherError } from "../headless/index.ts";
import { useTranslation } from "../index.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import { shellStyles } from "./shell-styles.ts";
import {
  BrandedCard,
  BrandedLookScope,
  FrameMessages,
  LinkButton,
  SignInFields,
  SignInTextField,
  SubmitButton,
} from "./sign-in-parts.tsx";
import { useThemedStyles } from "./theme.tsx";

const CHANGE_PASSWORD_WRITE = "auth-email-password:write:change-password";
const INVALID_CREDENTIALS_REASON = "invalid_credentials";
const INVALID_CREDENTIALS_I18N_KEY = "auth.errors.invalidCredentials";
const RATE_LIMITED_CODE = "rate_limited";
const VALIDATION_ERROR_CODE = "validation_error";
const COMMON_PASSWORD_ISSUE_CODE = "custom";
const NEW_PASSWORD_PATH = "newPassword";
export const MIN_PASSWORD_LENGTH = 8;

const styles = StyleSheet.create({
  content: { padding: 20, gap: 12 },
  fields: { gap: 16 },
  notice: { fontSize: 14 },
});

/** The branded card of the sign-in; on Android the plain fields and button of every other page. */
function PasswordForm({ children, ...messages }: ComponentProps<typeof BrandedCard>): ReactNode {
  if (Platform.OS === "android") {
    return (
      <View style={styles.fields}>
        <FrameMessages
          notice={messages.notice}
          error={messages.error}
          noticeStyle={styles.notice}
        />
        {children}
      </View>
    );
  }
  return (
    <BrandedLookScope>
      <BrandedCard {...messages}>{children}</BrandedCard>
    </BrandedLookScope>
  );
}

/** The translation key of what went wrong, so the user learns what to change. */
export function changePasswordErrorKey(error: DispatcherError): string {
  if (error.code === RATE_LIMITED_CODE) return "kumiko.native.signIn.rateLimited";
  if (
    error.details?.["reason"] === INVALID_CREDENTIALS_REASON ||
    error.i18nKey === INVALID_CREDENTIALS_I18N_KEY
  ) {
    return "kumiko.native.changePassword.wrongCurrent";
  }
  const issues = error.details?.fields ?? [];
  if (
    error.code === VALIDATION_ERROR_CODE &&
    issues.some(
      (issue) => issue.path === NEW_PASSWORD_PATH && issue.code === COMMON_PASSWORD_ISSUE_CODE,
    )
  ) {
    return "kumiko.native.changePassword.tooCommon";
  }
  return "kumiko.native.emailRequest.unexpected";
}

const FIELD_OF_ERROR: Readonly<Record<string, "current" | "new" | "repeat">> = {
  "kumiko.native.changePassword.wrongCurrent": "current",
  "kumiko.native.changePassword.tooShort": "new",
  "kumiko.native.changePassword.tooCommon": "new",
  "kumiko.native.changePassword.mismatch": "repeat",
};

/** Changes the password of the signed-in account in place: the current one proves it is the owner. */
export function ChangePasswordPage({
  onDone,
  onForgotPassword,
  onBack,
}: {
  /** The password was changed; the server has ended every session of the account, this one included. */
  readonly onDone: () => void;
  /** "Forgot password?" next to the current password; absent when the app has no mailed reset. */
  readonly onForgotPassword?: (() => void) | undefined;
  readonly onBack: () => void;
}): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const shell = useThemedStyles(shellStyles);
  // The header's back arrow (guarded in the account page) leads back, so no link is needed; an account page at the stack's root has no arrow.
  const navigation = useContext(NavigationContext);
  const hasHeaderBack =
    useContext(ScreenHeaderContext)?.setTitle !== undefined && navigation?.canGoBack() === true;
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [repeatedPassword, setRepeatedPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | undefined>(undefined);
  const invalidField = errorKey === undefined ? undefined : FIELD_OF_ERROR[errorKey];
  // A ref, because the keyboard's return key can fire twice before `busy` re-renders.
  const submitting = useRef(false);
  const incomplete = currentPassword === "" || newPassword === "" || repeatedPassword === "";

  const submit = async (): Promise<void> => {
    if (submitting.current || incomplete) return;
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setErrorKey("kumiko.native.changePassword.tooShort");
      return;
    }
    if (newPassword !== repeatedPassword) {
      setErrorKey("kumiko.native.changePassword.mismatch");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setErrorKey(undefined);
    try {
      const result = await dispatcher.write(CHANGE_PASSWORD_WRITE, {
        oldPassword: currentPassword,
        newPassword,
      });
      if (result.isSuccess) {
        setCurrentPassword("");
        setNewPassword("");
        setRepeatedPassword("");
        onDone();
        return;
      }
      setErrorKey(changePasswordErrorKey(result.error));
    } catch {
      setErrorKey("kumiko.native.emailRequest.unexpected");
    }
    submitting.current = false;
    setBusy(false);
  };

  return (
    <ScrollView
      testID="change-password-page"
      style={shell.fill}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="automatic"
    >
      <PasswordForm
        title={t("kumiko.native.account.changePassword")}
        notice={{
          testId: "change-password-intro",
          text: t("kumiko.native.changePassword.intro"),
        }}
        error={errorKey === undefined ? undefined : t(errorKey, { count: MIN_PASSWORD_LENGTH })}
      >
        <SignInFields>
          <SignInTextField
            testID="change-password-current"
            invalid={invalidField === "current"}
            label={t("kumiko.native.changePassword.current")}
            value={currentPassword}
            onChangeText={setCurrentPassword}
            secureTextEntry
            textContentType="password"
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect={false}
            labelAction={
              onForgotPassword === undefined
                ? undefined
                : {
                    testId: "change-password-forgot",
                    label: t("kumiko.native.signIn.forgotPassword"),
                    onPress: onForgotPassword,
                  }
            }
          />
          <SignInTextField
            testID="change-password-new"
            invalid={invalidField === "new"}
            label={t("kumiko.native.changePassword.new")}
            hint={t("kumiko.native.changePassword.hint", { count: MIN_PASSWORD_LENGTH })}
            value={newPassword}
            onChangeText={setNewPassword}
            secureTextEntry
            textContentType="newPassword"
            autoComplete="new-password"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <SignInTextField
            testID="change-password-repeat"
            invalid={invalidField === "repeat"}
            label={t("kumiko.native.changePassword.repeat")}
            value={repeatedPassword}
            onChangeText={setRepeatedPassword}
            secureTextEntry
            textContentType="newPassword"
            autoComplete="new-password"
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={() => void submit()}
          />
        </SignInFields>
        <SubmitButton
          testId="change-password-submit"
          label={t("kumiko.native.account.changePassword")}
          disabled={incomplete}
          busy={busy}
          onPress={() => void submit()}
        />
      </PasswordForm>
      {hasHeaderBack ? null : (
        <View>
          <LinkButton
            testId="change-password-back"
            label={t("kumiko.native.emailRequest.backToAccount")}
            onPress={onBack}
          />
        </View>
      )}
    </ScrollView>
  );
}
