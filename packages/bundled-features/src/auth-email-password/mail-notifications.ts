import {
  QnTypes,
  qn,
  type TemplateVariables,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { mailT } from "@cosmicdrift/kumiko-framework/i18n";
import { escapeHtml, escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
import { createMailLocaleTemplates } from "../shared/index.ts";
import { AUTH_EMAIL_PASSWORD_FEATURE } from "./web/constants.ts";

export const AUTH_MAIL_KINDS = {
  passwordReset: { name: "password-reset", translationKey: "reset" },
  initialPassword: { name: "initial-password", translationKey: "initialPassword" },
  accountUnlock: { name: "account-unlock", translationKey: "unlock" },
  emailVerification: { name: "email-verification", translationKey: "verify" },
  emailChange: { name: "email-change", translationKey: "emailChange" },
  emailChanged: { name: "email-changed", translationKey: "emailChanged" },
  signupActivation: { name: "signup-activation", translationKey: "activation" },
  invite: { name: "invite", translationKey: "invite" },
  loginLink: { name: "login-link", translationKey: "loginLink" },
} as const;

export type AuthMailKind = keyof typeof AUTH_MAIL_KINDS;

type MagicLinkFlowOptions = Partial<
  Record<
    | "passwordReset"
    | "emailVerification"
    | "emailChange"
    | "signup"
    | "invite"
    | "accountUnlock"
    | "loginLink",
    unknown
  >
>;

export function sendsMagicLinkMail(flows: MagicLinkFlowOptions): boolean {
  return Boolean(
    flows.passwordReset ||
      flows.emailVerification ||
      flows.emailChange ||
      flows.signup ||
      flows.invite ||
      flows.accountUnlock ||
      flows.loginLink,
  );
}

function authMailType(kind: AuthMailKind): string {
  return qn(AUTH_EMAIL_PASSWORD_FEATURE, QnTypes.notify, AUTH_MAIL_KINDS[kind].name);
}

export const AuthMailNotificationTypes: Readonly<Record<AuthMailKind, string>> = {
  passwordReset: authMailType("passwordReset"),
  initialPassword: authMailType("initialPassword"),
  accountUnlock: authMailType("accountUnlock"),
  emailVerification: authMailType("emailVerification"),
  emailChange: authMailType("emailChange"),
  emailChanged: authMailType("emailChanged"),
  signupActivation: authMailType("signupActivation"),
  invite: authMailType("invite"),
  loginLink: authMailType("loginLink"),
};

function subjectKey(kind: AuthMailKind): string {
  return `auth.mail.${AUTH_MAIL_KINDS[kind].translationKey}.subject`;
}

const KINDS_WITH_APP_SUBJECT: ReadonlySet<AuthMailKind> = new Set([
  "passwordReset",
  "initialPassword",
]);

function subjectWithAppKey(kind: AuthMailKind): string | undefined {
  return KINDS_WITH_APP_SUBJECT.has(kind)
    ? `auth.mail.${AUTH_MAIL_KINDS[kind].translationKey}.subjectApp`
    : undefined;
}

function footerNoteKey(kind: AuthMailKind): string | undefined {
  return `auth.mail.${AUTH_MAIL_KINDS[kind].translationKey}.footer`;
}

// Mails that open with a heading before the greeting.
const HEADED_TRANSLATION_KEYS: ReadonlySet<string> = new Set(["activation"]);

// Mails that name the app in a line of their own, shown only when the mail has an app name.
const APP_LINE_TRANSLATION_KEYS: ReadonlySet<string> = new Set(["reset", "initialPassword"]);

const ALL_AUTH_MAIL_KINDS: readonly AuthMailKind[] = [
  "passwordReset",
  "initialPassword",
  "accountUnlock",
  "emailVerification",
  "emailChange",
  "emailChanged",
  "signupActivation",
  "invite",
  "loginLink",
];

const mailLocaleTemplates = createMailLocaleTemplates({
  kinds: ALL_AUTH_MAIL_KINDS,
  notificationTypes: AuthMailNotificationTypes,
  subjectKey,
  subjectWithAppKey,
  footerNoteKey,
  bodyFor: (kind, locale) =>
    kind === "emailChanged"
      ? noticeMailBody(locale, AUTH_MAIL_KINDS[kind].translationKey)
      : mailBody(locale, AUTH_MAIL_KINDS[kind].translationKey),
});

export const authMailTemplateLocale = mailLocaleTemplates.templateLocale;

// A passwordless app has no password to choose after the link, so the activation mail must not promise one.
const passwordlessActivationTemplates = createMailLocaleTemplates({
  kinds: ["signupActivation"],
  notificationTypes: { signupActivation: AuthMailNotificationTypes.signupActivation },
  subjectKey,
  footerNoteKey,
  bodyFor: (kind, locale) =>
    mailBody(locale, AUTH_MAIL_KINDS[kind].translationKey, "introPasswordless"),
});

export const passwordlessSignupActivationLocalizedTemplate =
  passwordlessActivationTemplates.localizedTemplate("signupActivation");

export const AUTH_MAIL_VARIABLES: TemplateVariables = {
  appName: templateVariable.text(),
  actionUrl: templateVariable.link({ required: true }),
  validFor: templateVariable.text({ required: true }),
  validUntil: templateVariable.text(),
};

export const NOTICE_MAIL_VARIABLES: TemplateVariables = {
  appName: templateVariable.text(),
};

export const SIGNUP_ACTIVATION_MAIL_VARIABLES: TemplateVariables = {
  ...AUTH_MAIL_VARIABLES,
  consentNote: templateVariable.text(),
};

export const INVITE_MAIL_VARIABLES: TemplateVariables = {
  ...AUTH_MAIL_VARIABLES,
  role: templateVariable.text({ required: true }),
};

// Translation placeholder -> template variable. The markers survive HTML
// escaping, so only the translated text is escaped, never the placeholders.
const PLACEHOLDER_VARIABLES: Readonly<Record<string, string>> = {
  app: "appName",
  duration: "validFor",
  when: "validUntil",
  role: "role",
  url: "actionUrl",
};
const MARKER_OPEN = "\uE000";
const MARKER_CLOSE = "\uE001";
const MARKER_PATTERN = new RegExp(`${MARKER_OPEN}(\\w+)${MARKER_CLOSE}`, "g");

function markers(): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.keys(PLACEHOLDER_VARIABLES).map((name) => [
      name,
      `${MARKER_OPEN}${name}${MARKER_CLOSE}`,
    ]),
  );
}

function translatedHtml(locale: string, key: string): string {
  return escapeHtml(mailT(locale, key, markers())).replace(MARKER_PATTERN, (_, name: string) => {
    const variable = PLACEHOLDER_VARIABLES[name];
    return variable === undefined
      ? ""
      : `<span data-variable="${escapeHtmlAttr(variable)}"></span>`;
  });
}

function mailBody(locale: string, translationKey: string, introPart = "intro"): string {
  const html = (part: string) => translatedHtml(locale, `auth.mail.${translationKey}.${part}`);
  return [
    ...(HEADED_TRANSLATION_KEYS.has(translationKey) ? [`<h1>${html("title")}</h1>`] : []),
    `<p>${html("greeting")}</p>`,
    ...(APP_LINE_TRANSLATION_KEYS.has(translationKey)
      ? [`<p data-if="appName">${html("appLine")}</p>`]
      : []),
    `<p>${html(introPart)}</p>`,
    `<p><a data-button href="{{actionUrl}}">${html("button")}</a></p>`,
    `<p>${translatedHtml(locale, "auth.mail.linkFallback")}</p>`,
    `<p><a href="{{actionUrl}}"><span data-variable="actionUrl"></span></a></p>`,
    `<p>${html("expiry")}</p>`,
    ...(translationKey === "activation"
      ? [`<p><span data-variable="consentNote"></span></p>`]
      : []),
    `<p>${html("ignore")}</p>`,
  ].join("");
}

// A mail that only informs: it carries no link, so there is nothing to imitate or to click.
function noticeMailBody(locale: string, translationKey: string): string {
  return ["greeting", "intro", "ignore"]
    .map((part) => `<p>${translatedHtml(locale, `auth.mail.${translationKey}.${part}`)}</p>`)
    .join("");
}

export const authMailLocalizedTemplate = mailLocaleTemplates.localizedTemplate;
