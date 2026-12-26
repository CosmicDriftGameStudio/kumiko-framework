import {
  type NotificationLocalizedTemplate,
  type TemplateVariables,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  formatMailWhen,
  mailButton,
  mailHeading,
  mailParagraph,
  mailParagraphWithLink,
} from "../shared/index.ts";
import { HELPDESK_KIND, type HelpdeskKind } from "./web/constants.ts";

export type HelpdeskMailLocale = "en" | "de";

const QUOTE_MAX_CHARS = 280;

function languageOf(locale: string | undefined): string {
  return (locale ?? "").split("-")[0]?.toLowerCase() ?? "";
}

export function resolveHelpdeskMailLocale(locale: string | undefined): HelpdeskMailLocale {
  return languageOf(locale) === "de" ? "de" : "en";
}

export function truncateText(text: string, maxChars: number): string {
  const chars = [...text];
  return chars.length <= maxChars
    ? text
    : `${chars
        .slice(0, maxChars - 1)
        .join("")
        .trimEnd()}…`;
}

const KIND_LABELS: Readonly<Record<HelpdeskMailLocale, Readonly<Record<HelpdeskKind, string>>>> = {
  en: {
    [HELPDESK_KIND.Question]: "Question",
    [HELPDESK_KIND.Contact]: "Contact request",
    [HELPDESK_KIND.Bug]: "Problem",
    [HELPDESK_KIND.Wish]: "Wish",
  },
  de: {
    [HELPDESK_KIND.Question]: "Frage",
    [HELPDESK_KIND.Contact]: "Kontaktwunsch",
    [HELPDESK_KIND.Bug]: "Problem",
    [HELPDESK_KIND.Wish]: "Wunsch",
  },
};

export function helpdeskKindLabel(kind: string, locale: string | undefined): string {
  const labels: Readonly<Record<string, string>> = KIND_LABELS[resolveHelpdeskMailLocale(locale)];
  return labels[kind] ?? kind;
}

function toParagraphRows(message: string): readonly { readonly text: string }[] {
  return message
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((text) => ({ text }));
}

// Line breaks of a text variable survive in the mail, so the message reads as text, not as a table.
function toRunningText(message: string): string {
  return toParagraphRows(message)
    .map(({ text }) => text)
    .join("\n\n");
}

// The notification names only the kind, the app and the inbox link: requests carry personal
// data, and mail, in-app and Telegram are not places that can be shredded or recalled.
type NewRequestStrings = {
  readonly header: string;
  readonly linkIntro: string;
  readonly linkLabel: string;
  readonly title: Readonly<Record<HelpdeskKind, (appName: string) => string>>;
  readonly followUpHeader: string;
  readonly followUpTitle: (appName: string) => string;
};

const NEW_REQUEST_STRINGS: Readonly<Record<HelpdeskMailLocale, NewRequestStrings>> = {
  en: {
    header: "New request",
    linkIntro: "Open it in the admin:",
    linkLabel: "Show request",
    title: {
      [HELPDESK_KIND.Question]: (app) => `New question on ${app}`,
      [HELPDESK_KIND.Contact]: (app) => `New contact request on ${app}`,
      [HELPDESK_KIND.Bug]: (app) => `New problem report on ${app}`,
      [HELPDESK_KIND.Wish]: (app) => `New wish on ${app}`,
    },
    followUpHeader: "New message",
    followUpTitle: (app) => `New message on a request on ${app}`,
  },
  de: {
    header: "Neue Meldung",
    linkIntro: "Im Admin öffnen:",
    linkLabel: "Meldung anzeigen",
    title: {
      [HELPDESK_KIND.Question]: (app) => `Neue Frage auf ${app}`,
      [HELPDESK_KIND.Contact]: (app) => `Neuer Kontaktwunsch auf ${app}`,
      [HELPDESK_KIND.Bug]: (app) => `Neue Problemmeldung auf ${app}`,
      [HELPDESK_KIND.Wish]: (app) => `Neuer Wunsch auf ${app}`,
    },
    followUpHeader: "Neue Nachricht",
    followUpTitle: (app) => `Neue Nachricht zu einer Meldung auf ${app}`,
  },
};

export const HELPDESK_NEW_REQUEST_VARIABLES: TemplateVariables = {
  subject: templateVariable.text({ required: true }),
  header: templateVariable.text({ required: true }),
  intro: templateVariable.text({ required: true }),
  requestUrl: templateVariable.link(),
};

export type NewRequestMailArgs = {
  readonly kind: string;
  readonly appName: string;
  readonly link: string | undefined;
  readonly locale: string | undefined;
  readonly followUp?: boolean;
};

export function helpdeskNewRequestVariables(args: NewRequestMailArgs) {
  const strings = NEW_REQUEST_STRINGS[resolveHelpdeskMailLocale(args.locale)];
  const titles: Readonly<Record<string, (appName: string) => string>> = strings.title;
  const titleOf = args.followUp
    ? strings.followUpTitle
    : (titles[args.kind] ?? strings.title[HELPDESK_KIND.Question]);
  const title = titleOf(args.appName);
  return {
    appName: args.appName,
    header: args.followUp ? strings.followUpHeader : strings.header,
    subject: title,
    intro: title,
    ...(args.link !== undefined && { requestUrl: args.link }),
    inAppTitle: title,
    inAppBody: args.appName,
    telegramTitle: title,
    telegramBody: args.link ?? args.appName,
  };
}

export function helpdeskNewRequestTemplate(): NotificationLocalizedTemplate {
  return Object.fromEntries(
    Object.entries(NEW_REQUEST_STRINGS).map(([locale, t]) => [
      locale,
      {
        body: [
          mailHeading("{header}"),
          mailParagraph("{intro}"),
          mailParagraphWithLink(t.linkIntro, t.linkLabel, "requestUrl", { showIf: "requestUrl" }),
        ].join(""),
        meta: { subject: "{{subject}}", category: "transactional" as const },
      },
    ]),
  );
}

type ConfirmationStrings = {
  readonly subject: string;
  readonly header: string;
  readonly intro: (appName: string) => string;
  readonly quoteIntro: string;
  readonly button: string;
};

const CONFIRMATION_STRINGS: Readonly<Record<HelpdeskMailLocale, ConfirmationStrings>> = {
  en: {
    subject: "We received your report: {{requestSubject}}",
    header: "Thanks for your report",
    intro: (appName) =>
      `Your report reached the team at ${appName}. We will get back to you personally by email.`,
    quoteIntro: "This is what you wrote:",
    button: "View report",
  },
  de: {
    subject: "Deine Meldung ist angekommen: {{requestSubject}}",
    header: "Danke für deine Meldung",
    intro: (appName) =>
      `Deine Meldung ist beim Team von ${appName} angekommen. Wir antworten dir persönlich per E-Mail.`,
    quoteIntro: "Das hast du geschrieben:",
    button: "Meldung ansehen",
  },
};

type AcknowledgementStrings = {
  readonly subject: string;
  readonly header: string;
  readonly intro: (appName: string) => string;
};

const ACKNOWLEDGEMENT_STRINGS: Readonly<Record<HelpdeskMailLocale, AcknowledgementStrings>> = {
  en: {
    subject: "Your message to {{appName}}",
    header: "Thanks for your message",
    intro: (appName) =>
      `We received your message to the ${appName} team and will get back to you personally.`,
  },
  de: {
    subject: "Deine Nachricht an {{appName}}",
    header: "Danke für deine Nachricht",
    intro: (appName) =>
      `Deine Nachricht ist beim ${appName}-Team angekommen, wir melden uns persönlich bei dir.`,
  },
};

export const HELPDESK_CONFIRMATION_VARIABLES: TemplateVariables = {
  appName: templateVariable.text(),
  requestSubject: templateVariable.text({ required: true }),
  requestUrl: templateVariable.link(),
  intro: templateVariable.text({ required: true }),
  quoteIntro: templateVariable.text({ required: true }),
  // Mail texts an operator saved before `message` existed still use the list.
  paragraphs: templateVariable.list({ text: templateVariable.text({ required: true }) }),
  message: templateVariable.text(),
};

export function helpdeskConfirmationVariables(args: {
  readonly appName: string;
  readonly message: string;
  readonly requestSubject: string;
  readonly link: string | undefined;
  readonly locale: string | undefined;
}) {
  const t = CONFIRMATION_STRINGS[resolveHelpdeskMailLocale(args.locale)];
  return {
    appName: args.appName,
    intro: t.intro(args.appName),
    quoteIntro: t.quoteIntro,
    paragraphs: toParagraphRows(args.message),
    message: toRunningText(args.message),
    requestSubject: args.requestSubject,
    ...(args.link !== undefined && { requestUrl: args.link }),
  };
}

// Website senders are unverified addresses: the mail must not echo anything they typed, or the
// form becomes a mail relay. Only the signed-in admin report gets the copy above.
export const HELPDESK_ACKNOWLEDGEMENT_VARIABLES: TemplateVariables = {
  appName: templateVariable.text({ required: true }),
  intro: templateVariable.text({ required: true }),
};

export function helpdeskAcknowledgementVariables(args: {
  readonly appName: string;
  readonly locale: string | undefined;
}) {
  const t = ACKNOWLEDGEMENT_STRINGS[resolveHelpdeskMailLocale(args.locale)];
  return { appName: args.appName, intro: t.intro(args.appName) };
}

export function helpdeskAcknowledgementTemplate(): NotificationLocalizedTemplate {
  return Object.fromEntries(
    Object.entries(ACKNOWLEDGEMENT_STRINGS).map(([locale, t]) => [
      locale,
      {
        body: [mailHeading(t.header), mailParagraph("{intro}")].join(""),
        meta: { subject: t.subject, category: "transactional" as const },
      },
    ]),
  );
}

export function helpdeskConfirmationTemplate(): NotificationLocalizedTemplate {
  return Object.fromEntries(
    Object.entries(CONFIRMATION_STRINGS).map(([locale, t]) => [
      locale,
      {
        body: [
          mailHeading(t.header),
          mailParagraph("{intro}"),
          mailParagraph("{quoteIntro}"),
          mailParagraph(locale === "de" ? "„{message}“" : "“{message}”"),
          mailButton(t.button, "requestUrl", { showIf: "requestUrl" }),
        ].join(""),
        meta: { subject: t.subject, category: "transactional" as const },
      },
    ]),
  );
}

type ReplyStrings = {
  readonly header: string;
  readonly footer: string;
  readonly button: string;
  readonly quoteIntro: (date: string) => string;
};

const REPLY_STRINGS: Readonly<Record<HelpdeskMailLocale, ReplyStrings>> = {
  en: {
    header: "Answer to your report",
    footer: "Do you have a question about this? Just reply to this email.",
    button: "View report",
    quoteIntro: (date) => `Your report from ${date}:`,
  },
  de: {
    header: "Antwort auf deine Meldung",
    footer: "Du hast noch eine Frage dazu? Antworte einfach auf diese E-Mail.",
    button: "Meldung ansehen",
    quoteIntro: (date) => `Deine Meldung vom ${date}:`,
  },
};

export const HELPDESK_REPLY_VARIABLES: TemplateVariables = {
  subject: templateVariable.text({ required: true }),
  requestSubject: templateVariable.text({ required: true }),
  requestUrl: templateVariable.link(),
  // Mail texts an operator saved before `message` existed still use the list.
  paragraphs: templateVariable.list({ text: templateVariable.text({ required: true }) }),
  message: templateVariable.text(),
  signedBy: templateVariable.text({ required: true }),
  quoteIntro: templateVariable.text({ required: true }),
  quote: templateVariable.text({ required: true }),
  footer: templateVariable.text({ required: true }),
};

const THREAD_STRINGS: Readonly<
  Record<
    HelpdeskMailLocale,
    { self: string; team: (appName: string) => string; files: (count: number) => string }
  >
> = {
  en: {
    self: "You",
    team: (appName) => `Team at ${appName}`,
    files: (count) => (count === 1 ? "1 file attached" : `${count} files attached`),
  },
  de: {
    self: "Du",
    team: (appName) => `Team von ${appName}`,
    files: (count) => (count === 1 ? "1 Datei angehängt" : `${count} Dateien angehängt`),
  },
};

/** Who speaks in a thread as the reporter reads it; operators are never named. */
export function helpdeskThreadAuthors(appName: string, locale: string | undefined) {
  const strings = THREAD_STRINGS[resolveHelpdeskMailLocale(locale)];
  return {
    self: strings.self,
    team: strings.team(appName),
    withFiles: (message: string, count: number) =>
      count === 0 ? message : `${message}\n\n${strings.files(count)}`,
  };
}

export function helpdeskReplyVariables(args: {
  readonly requestSubject: string;
  readonly requestMessage: string;
  readonly requestSubmittedAt: Temporal.Instant;
  readonly timeZone: string;
  readonly link: string | undefined;
  readonly replyMessage: string;
  readonly authorName: string;
  readonly appName: string;
  readonly locale: string | undefined;
}) {
  const t = REPLY_STRINGS[resolveHelpdeskMailLocale(args.locale)];
  return {
    appName: args.appName,
    subject: `Re: ${args.requestSubject}`,
    requestSubject: args.requestSubject,
    ...(args.link !== undefined && { requestUrl: args.link }),
    paragraphs: toParagraphRows(args.replyMessage),
    message: toRunningText(args.replyMessage),
    signedBy: helpdeskThreadAuthors(args.appName, args.locale).team,
    quoteIntro: t.quoteIntro(
      formatMailWhen(
        args.requestSubmittedAt,
        resolveHelpdeskMailLocale(args.locale),
        args.timeZone,
      ),
    ),
    quote: truncateText(args.requestMessage.replace(/\s+/g, " "), QUOTE_MAX_CHARS),
    footer: t.footer,
  };
}

export function helpdeskReplyTemplate(): NotificationLocalizedTemplate {
  return Object.fromEntries(
    Object.entries(REPLY_STRINGS).map(([locale, t]) => [
      locale,
      {
        body: [
          mailHeading(t.header),
          mailHeading("{requestSubject}", 3),
          mailParagraph("{message}"),
          mailParagraph("{signedBy}"),
          mailParagraph("{footer}"),
          mailButton(t.button, "requestUrl", { showIf: "requestUrl" }),
          mailParagraph("{quoteIntro}"),
          mailParagraph(locale === "de" ? "„{quote}“" : "“{quote}”"),
        ].join(""),
        meta: { subject: "{{subject}}", category: "transactional" as const },
      },
    ]),
  );
}

type TestStrings = { readonly subject: string; readonly header: string; readonly intro: string };

const TEST_STRINGS: Readonly<Record<HelpdeskMailLocale, TestStrings>> = {
  en: {
    subject: "Test message from {{appName}}",
    header: "Test message",
    intro: "This is a test message of the helpdesk forwarding.",
  },
  de: {
    subject: "Testnachricht von {{appName}}",
    header: "Testnachricht",
    intro: "Das ist eine Testnachricht der Weiterleitung von Meldungen.",
  },
};

export const HELPDESK_TEST_VARIABLES: TemplateVariables = {
  appName: templateVariable.text({ required: true }),
};

export function helpdeskTestVariables(args: {
  readonly appName: string;
  readonly locale: string | undefined;
}) {
  const t = TEST_STRINGS[resolveHelpdeskMailLocale(args.locale)];
  return {
    appName: args.appName,
    telegramTitle: t.subject.replace("{{appName}}", args.appName),
    telegramBody: t.intro,
  };
}

export function helpdeskTestTemplate(): NotificationLocalizedTemplate {
  return Object.fromEntries(
    Object.entries(TEST_STRINGS).map(([locale, t]) => [
      locale,
      {
        body: [mailHeading(t.header), mailParagraph(t.intro)].join(""),
        meta: { subject: t.subject, category: "transactional" as const },
      },
    ]),
  );
}

const REPLY_IN_APP_STRINGS: Readonly<
  Record<HelpdeskMailLocale, (authorName: string) => { title: string; body: string }>
> = {
  en: (authorName) => ({
    title: "Answer to your request",
    body: `${authorName} replied. The answer is in your inbox.`,
  }),
  de: (authorName) => ({
    title: "Antwort auf deine Meldung",
    body: `${authorName} hat geantwortet. Die Antwort liegt in deinem Postfach.`,
  }),
};

export function helpdeskReplyInAppData(args: {
  readonly authorName: string;
  readonly locale: string | undefined;
}): { readonly inAppTitle: string; readonly inAppBody: string } {
  const copy = REPLY_IN_APP_STRINGS[resolveHelpdeskMailLocale(args.locale)](args.authorName);
  return { inAppTitle: copy.title, inAppBody: copy.body };
}

function stringField(data: Readonly<Record<string, unknown>>, key: string): string {
  const value = data[key];
  return typeof value === "string" ? value : "";
}

export function telegramTemplate(data: Readonly<Record<string, unknown>>) {
  return { title: stringField(data, "telegramTitle"), body: stringField(data, "telegramBody") };
}

export function inAppTemplate(data: Readonly<Record<string, unknown>>) {
  return { title: stringField(data, "inAppTitle"), body: stringField(data, "inAppBody") };
}
