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

// Subjects that name the app when the mail has an app name.
const APP_SUBJECT_TRANSLATION_KEYS: ReadonlySet<string> = new Set(["reset", "initialPassword"]);
// Mails that say which account they are about.
const ACCOUNT_LINE_TRANSLATION_KEYS: ReadonlySet<string> = new Set([
  "reset",
  "unlock",
  "emailChanged",
]);

function subjectWithAppKey(kind: AuthMailKind): string | undefined {
  const { translationKey } = AUTH_MAIL_KINDS[kind];
  return APP_SUBJECT_TRANSLATION_KEYS.has(translationKey)
    ? `auth.mail.${translationKey}.subjectApp`
    : undefined;
}

function footerNoteKey(kind: AuthMailKind): string | undefined {
  return `auth.mail.${AUTH_MAIL_KINDS[kind].translationKey}.footer`;
}

// Mails that open with a heading before the greeting.
const HEADED_TRANSLATION_KEYS: ReadonlySet<string> = new Set(["activation"]);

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
  accountEmail: templateVariable.text(),
};

export const UNLOCK_MAIL_VARIABLES: TemplateVariables = {
  ...AUTH_MAIL_VARIABLES,
  lockDuration: templateVariable.text(),
};

// accountEmail and changedAt stay optional: stored templates and own senders do without them.
export const NOTICE_MAIL_VARIABLES: TemplateVariables = {
  appName: templateVariable.text(),
  accountEmail: templateVariable.text(),
  changedAt: templateVariable.text(),
};

export const SIGNUP_ACTIVATION_MAIL_VARIABLES: TemplateVariables = {
  ...AUTH_MAIL_VARIABLES,
  consentNote: templateVariable.text(),
};

export const INVITE_MAIL_VARIABLES: TemplateVariables = {
  ...AUTH_MAIL_VARIABLES,
  // Neither is required: stored templates name the bare role, the shipped one the whole sentence.
  role: templateVariable.text(),
  // Whole sentences, chosen at dispatch time from what is known about the sender and the role.
  inviteIntro: templateVariable.text(),
  roleExplanation: templateVariable.text(),
};

// Translation placeholder -> template variable. The markers survive HTML
// escaping, so only the translated text is escaped, never the placeholders.
const PLACEHOLDER_VARIABLES: Readonly<Record<string, string>> = {
  app: "appName",
  duration: "validFor",
  when: "validUntil",
  role: "role",
  url: "actionUrl",
  email: "accountEmail",
  changedAt: "changedAt",
  lockDuration: "lockDuration",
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

function accountLine(locale: string, translationKey: string): readonly string[] {
  if (!ACCOUNT_LINE_TRANSLATION_KEYS.has(translationKey)) return [];
  // The change notice goes to the address the account no longer has.
  const key =
    translationKey === "emailChanged" ? "auth.mail.emailChanged.account" : "auth.mail.account";
  return [`<p data-if="accountEmail">${translatedHtml(locale, key)}</p>`];
}

function mailBody(locale: string, translationKey: string, introPart = "intro"): string {
  const html = (part: string) => translatedHtml(locale, `auth.mail.${translationKey}.${part}`);
  const intro =
    translationKey === "invite"
      ? [
          `<p><span data-variable="inviteIntro"></span></p>`,
          `<p data-if="roleExplanation"><span data-variable="roleExplanation"></span></p>`,
        ]
      : [`<p>${html(introPart)}</p>`];
  return [
    ...(HEADED_TRANSLATION_KEYS.has(translationKey) ? [`<h1>${html("subject")}</h1>`] : []),
    `<p>${html("greeting")}</p>`,
    ...(translationKey === "initialPassword"
      ? [`<p data-if="appName">${html("appLine")}</p>`]
      : []),
    ...intro,
    ...accountLine(locale, translationKey),
    `<p><a data-button href="{{actionUrl}}">${html("button")}</a></p>`,
    `<p>${translatedHtml(locale, "auth.mail.linkFallback")}</p>`,
    `<p><a href="{{actionUrl}}"><span data-variable="actionUrl"></span></a></p>`,
    `<p>${html("expiry")}</p>`,
    ...(translationKey === "activation"
      ? [`<p><span data-variable="consentNote"></span></p>`]
      : []),
    ...(translationKey === "unlock" ? [`<p data-if="lockDuration">${html("lockEnds")}</p>`] : []),
    `<p>${html("ignore")}</p>`,
  ].join("");
}

// A mail that only informs: it carries no link, so there is nothing to imitate or to click.
function noticeMailBody(locale: string, translationKey: string): string {
  const html = (part: string) => translatedHtml(locale, `auth.mail.${translationKey}.${part}`);
  return [
    `<p>${html("greeting")}</p>`,
    `<p>${html("intro")}</p>`,
    ...accountLine(locale, translationKey),
    `<p data-if="changedAt">${html("when")}</p>`,
    `<p>${html("ignore")}</p>`,
  ].join("");
}

export const authMailLocalizedTemplate = mailLocaleTemplates.localizedTemplate;
