import { type NotifyFn, QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { mailT } from "@cosmicdrift/kumiko-framework/i18n";
import {
  buildLoginCodeMailBody,
  createMailLocaleTemplates,
  groupMailCode,
} from "../shared/index.ts";
import { type AuthMailLocale, tokenMailExpiry } from "./email-templates.ts";
import { AUTH_EMAIL_PASSWORD_FEATURE } from "./web/constants.ts";
import { isSafeReturnPath, RETURN_TO_QUERY_PARAM } from "./web/return-path.ts";

export const LOGIN_CODE_NOTIFICATION_NAME = "login-code";
export const LoginCodeNotificationType = qn(
  AUTH_EMAIL_PASSWORD_FEATURE,
  QnTypes.notify,
  LOGIN_CODE_NOTIFICATION_NAME,
);

const LOGIN_CODE_KIND = "loginCode";
const SUBJECT_KEY = "auth.mail.loginCode.subject";
const FOOTER_KEY = "auth.mail.loginCode.footer";

function bodyFor(locale: string): string {
  const text = (part: string) => mailT(locale, `auth.mail.loginCode.${part}`);
  return buildLoginCodeMailBody({
    title: text("title"),
    groupedCode: true,
    intro: text("intro"),
    expiry: text("expiry"),
    ignore: text("ignore"),
    account: mailT(locale, "mail.account", { email: "{accountEmail}" }),
    link: {
      text: text("linkText"),
      label: text("linkLabel"),
      fallback: mailT(locale, "auth.mail.linkFallback"),
    },
  });
}

const loginCodeTemplates = createMailLocaleTemplates({
  kinds: [LOGIN_CODE_KIND],
  notificationTypes: { [LOGIN_CODE_KIND]: LoginCodeNotificationType },
  subjectKey: () => SUBJECT_KEY,
  footerNoteKey: () => FOOTER_KEY,
  bodyFor: (_kind, locale) => bodyFor(locale),
  // The code leads the subject so it shows in the notification preview.
  subjectSlots: () => ({ code: "{{code}}" }),
});

export const loginCodeLocalizedTemplate = () =>
  loginCodeTemplates.localizedTemplate(LOGIN_CODE_KIND);

export type LoginCodeMailParams = {
  readonly email: string;
  readonly code: string;
  readonly requestId: string;
  readonly expiresAt: string;
  readonly issuedAt: string;
  readonly timeZone: string;
  readonly locale: AuthMailLocale;
  readonly appUrl?: string | ((locale: string) => string);
  readonly returnTo?: string;
};

function loginCodeLink(
  appUrl: string,
  params: Pick<LoginCodeMailParams, "requestId" | "code" | "returnTo">,
): string {
  const query = new URLSearchParams({ requestId: params.requestId });
  if (isSafeReturnPath(params.returnTo)) query.set(RETURN_TO_QUERY_PARAM, params.returnTo);
  const fragment = new URLSearchParams({ code: params.code });
  return `${appUrl}${appUrl.includes("?") ? "&" : "?"}${query.toString()}#${fragment.toString()}`;
}

export async function dispatchLoginCodeMail(
  notify: NotifyFn | undefined,
  params: LoginCodeMailParams,
): Promise<void> {
  if (!notify) {
    throw new InternalError({
      message: "request-login-code: ctx.notify unavailable — the delivery feature must be mounted",
    });
  }
  const locale = loginCodeTemplates.templateLocale(LoginCodeNotificationType, params.locale);
  const { validFor } = tokenMailExpiry(
    { expiresAt: params.expiresAt, issuedAt: params.issuedAt, timeZone: params.timeZone },
    locale,
  );
  const pageUrl = typeof params.appUrl === "function" ? params.appUrl(locale) : params.appUrl;
  await notify(LoginCodeNotificationType, {
    route: { email: params.email },
    data: {
      code: params.code,
      codeGrouped: groupMailCode(params.code),
      validFor,
      accountEmail: params.email,
      ...(pageUrl !== undefined && { actionUrl: loginCodeLink(pageUrl, params) }),
    },
    locale,
    priority: "critical",
  });
}
