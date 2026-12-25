import { type FeatureRegistrar, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import type { TicketStatus } from "./constants.ts";
import { variable } from "./template-html.ts";

type MailWords = {
  readonly headline: string;
  readonly lead: readonly [string, string];
  readonly button: string;
  readonly chip: string;
  readonly subject: string;
};
type MailKind = {
  readonly name: string;
  /** Index of the progress step this mail stands for. */
  readonly step: 0 | 1 | 2;
  /** The ticket status the mail is rendered with; it is the key of its own step. */
  readonly status: Exclude<TicketStatus, "purged">;
  readonly tone: "accent" | "info" | "success" | "warning";
  readonly withMessage?: true;
  readonly en: MailWords;
  readonly de: MailWords;
};

const TICKET_STEPS = {
  en: { head: ["Ticket", "Subject"], steps: ["Received", "In progress", "Resolved"] },
  de: { head: ["Ticket", "Betreff"], steps: ["Eingegangen", "In Bearbeitung", "Erledigt"] },
} as const;
const OTHER_STEP_KEYS = ["received", "handling", "done"] as const;

// The bar fills from the ticket status, which has no value for every step: each mail puts its status
// under its own step and keeps neutral keys elsewhere, so the mail reaches exactly its step.
function stepKeysOf(mail: MailKind): readonly string[] {
  return OTHER_STEP_KEYS.map((key, index) => (index === mail.step ? mail.status : key));
}
const MAIL_FOOTER_NOTE = {
  en: "Just reply to this email if you have questions.",
  de: "Antworten Sie einfach auf diese E-Mail, wenn Sie Fragen haben.",
} as const;

function mailMeta(locale: "en" | "de", mail: MailKind) {
  return {
    subject: mail[locale].subject,
    headerChip: mail[locale].chip,
    tone: mail.tone,
    footerNote: MAIL_FOOTER_NOTE[locale],
  };
}

function ticketMailBody(locale: "en" | "de", mail: MailKind): string {
  const words = mail[locale];
  const { head, steps } = TICKET_STEPS[locale];
  const stepKeys = stepKeysOf(mail);
  const stepSpans = steps
    .map((label, index) => `<span data-step="${stepKeys[index]}">${label}</span>`)
    .join("");
  const table = `<table><tbody><tr><th><p>${head[0]}</p></th><th><p>${head[1]}</p></th></tr><tr><td><p>${variable("number")}</p></td><td><p>${variable("title")}</p></td></tr></tbody></table>`;
  return [
    `<h2>${words.headline}</h2>`,
    `<p>${words.lead[0]}${variable("number")}${words.lead[1]}</p>`,
    // A reply can go out in any status, so it shows no progress bar that could contradict its text.
    ...(mail.withMessage === true
      ? [`<p>${variable("message")}</p>`]
      : [`<div data-steps="status">${stepSpans}</div>`]),
    table,
    `<p data-if="ticketUrl"><a data-button="" href="{{ticketUrl}}">${words.button}</a></p>`,
  ].join("");
}

export const TICKET_MAILS: readonly MailKind[] = [
  {
    name: "ticket-reply",
    step: 1,
    status: "open",
    tone: "info",
    withMessage: true,
    en: {
      headline: "A message about your ticket",
      lead: ["About your ticket ", " we would like to let you know:"],
      button: "View ticket",
      chip: "Message",
      subject: "Your ticket {{number}}: {{title}}",
    },
    de: {
      headline: "Nachricht zu Ihrem Ticket",
      lead: ["Zu Ihrem Ticket ", " schreiben wir Ihnen:"],
      button: "Ticket ansehen",
      chip: "Nachricht",
      subject: "Ihr Ticket {{number}}: {{title}}",
    },
  },
  {
    name: "ticket-received",
    step: 0,
    status: "open",
    tone: "accent",
    en: {
      headline: "Thank you for your request",
      lead: ["We received your ticket ", "."],
      button: "View ticket",
      chip: "Received",
      subject: "We received ticket {{number}}",
    },
    de: {
      headline: "Danke für Ihre Anfrage",
      lead: ["Wir haben Ihr Ticket ", " erhalten."],
      button: "Ticket ansehen",
      chip: "Eingegangen",
      subject: "Ticket {{number}} ist eingegangen",
    },
  },
  {
    name: "ticket-closed",
    step: 2,
    status: "closed",
    tone: "success",
    en: {
      headline: "All done",
      lead: ["Your ticket ", " is resolved."],
      button: "View ticket",
      chip: "Resolved",
      subject: "Ticket {{number}} is closed",
    },
    de: {
      headline: "Alles erledigt",
      lead: ["Ihr Ticket ", " ist erledigt."],
      button: "Ticket ansehen",
      chip: "Erledigt",
      subject: "Ticket {{number}} ist geschlossen",
    },
  },
  {
    name: "ticket-escalated",
    step: 1,
    status: "open",
    tone: "warning",
    en: {
      headline: "A specialist takes over",
      lead: ["Ticket ", " has been escalated to a senior engineer."],
      button: "View ticket",
      chip: "Escalated",
      subject: "Ticket {{number}} was escalated",
    },
    de: {
      headline: "Ein Spezialist übernimmt",
      lead: ["Ticket ", " wurde an einen Senior-Techniker eskaliert."],
      button: "Ticket ansehen",
      chip: "Eskaliert",
      subject: "Ticket {{number}} wurde eskaliert",
    },
  },
  {
    name: "satisfaction-survey",
    step: 2,
    status: "closed",
    tone: "accent",
    en: {
      headline: "Your feedback counts",
      lead: ["How did we do on ticket ", "? Two questions, one minute."],
      button: "Rate your experience",
      chip: "Survey",
      subject: "How was your support experience?",
    },
    de: {
      headline: "Ihre Meinung zählt",
      lead: ["Wie war unsere Hilfe bei Ticket ", "? Zwei Fragen, eine Minute."],
      button: "Erfahrung bewerten",
      chip: "Umfrage",
      subject: "Wie zufrieden waren Sie mit unserem Support?",
    },
  },
];

export function registerTicketMails(r: FeatureRegistrar<string>): void {
  for (const mail of TICKET_MAILS) {
    r.notification({
      name: mail.name,
      variables: {
        title: templateVariable.text({
          label: "service-desk:mail.variable.title",
          required: true,
          example: "service-desk:mail.example.title",
        }),
        number: templateVariable.text({
          label: "service-desk:mail.variable.number",
          required: true,
          example: "T-1042",
        }),
        status: templateVariable.text({
          label: "service-desk:mail.variable.status",
          // Only the progress bar renders the status, and a reply mail has none.
          required: mail.withMessage !== true,
          // The progress bar matches this value against the step keys, so it is a raw status, not a label.
          example: mail.status,
        }),
        ...(mail.withMessage === true
          ? {
              message: templateVariable.text({
                label: "service-desk:mail.variable.message",
                required: true,
                example: "service-desk:mail.example.message",
              }),
            }
          : {}),
        ticketUrl: templateVariable.link({
          label: "service-desk:mail.variable.ticket-url",
          required: false,
          example: "https://support.nordwind-service.example/tickets/T-1042",
        }),
      },
      record: { entity: "ticket", map: { title: "subject", number: "number", status: "status" } },
      template: {
        en: { body: ticketMailBody("en", mail) },
        de: { body: ticketMailBody("de", mail) },
      },
      meta: {
        en: mailMeta("en", mail),
        de: mailMeta("de", mail),
      },
    });
  }
}
