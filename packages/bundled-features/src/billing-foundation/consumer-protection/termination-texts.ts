import type { ContractTerminationDeclarationType, ContractTerminationKind } from "../events.ts";
import { type ConsumerAddressForm, DEFAULT_CONSUMER_ADDRESS_FORM } from "./address-form.ts";
import type { ConsentLocale } from "./consent-text.ts";

// Legal wording shown to the consumer, deliberately inline de/en like the
// consent texts (not the en-only i18n convention).
export type TerminationTexts = {
  readonly declarationTypeLabel: Readonly<Record<ContractTerminationDeclarationType, string>>;
  readonly terminationKindLabel: Readonly<Record<ContractTerminationKind, string>>;
  readonly declarationType: string;
  readonly terminationKind: string;
  readonly receivedAt: string;
  readonly requestId: string;
  readonly name: string;
  readonly email: string;
  readonly customerReference: string;
  readonly contractReference: string;
  readonly contractEndsAt: string;
  readonly account: string;
  readonly plan: string;
  readonly reasonFieldLabel: string;
  readonly receiptSubject: Readonly<Record<ContractTerminationDeclarationType, string>>;
  readonly receiptGreeting: string;
  readonly receiptIntro: string;
  readonly receiptNextSteps: string;
  readonly receiptRevoke: (operatorEmail: string) => string;
  readonly receiptNotMe: string;
  readonly receiptNotMeLink: string;
  readonly operatorSubject: Readonly<Record<ContractTerminationDeclarationType, string>>;
  readonly operatorIntro: string;
  readonly operatorReasons: Readonly<Record<OperatorNoticeReason, string>>;
  readonly noticeReasons: string;
  readonly channel: string;
  readonly channelLabel: Readonly<Record<"public" | "account", string>>;
  readonly tenant: string;
  readonly providerResult: string;
  readonly providerResultLabel: Readonly<Record<"period-end" | "immediately" | "none", string>>;
  readonly page: PageTexts;
};

export type PageTexts = {
  readonly title: string;
  readonly lead: string;
  /** Heading and lead when the page is opened with `?type=withdrawal`. */
  readonly withdrawalTitle: string;
  readonly withdrawalLead: string;
  readonly declarationTypeHeading: string;
  readonly declarationTypeHint: Readonly<Record<ContractTerminationDeclarationType, string>>;
  readonly kindHeading: string;
  readonly extraordinaryHint: string;
  /** Summary of the collapsed optional fields. */
  readonly moreDetails: string;
  /** Lower-case fragment, rendered in parentheses after the reason label. */
  readonly reasonHint: string;
  readonly earliestDate: string;
  readonly nameLabel: string;
  readonly emailLabel: string;
  readonly customerReferenceLabel: string;
  readonly contractReferenceLabel: string;
  readonly contractReferenceHint: string;
  readonly reasonLabel: string;
  readonly reviewButton: string;
  readonly reviewTitle: string;
  readonly reviewLead: string;
  readonly confirmButton: Readonly<Record<ContractTerminationDeclarationType, string>>;
  readonly backButton: string;
  readonly resultTitle: string;
  readonly resultLead: string;
  readonly resultReceivedAt: string;
  readonly resultMailNote: string;
  readonly errorsHeading: string;
  readonly errorName: string;
  readonly errorEmail: string;
  readonly errorReason: string;
  readonly errorChoice: string;
  readonly errorGeneric: string;
  readonly rateLimitedTitle: string;
  readonly rateLimitedBody: string;
  readonly revoke: RevokePageTexts;
};

export type RevokePageTexts = {
  readonly confirmTitle: string;
  readonly confirmLead: string;
  readonly confirmButton: string;
  readonly revokedTitle: string;
  readonly revokedBody: string;
  readonly alreadyRevokedTitle: string;
  readonly alreadyRevokedBody: string;
  readonly tooLateTitle: string;
  readonly tooLateBody: string;
  readonly invalidTitle: string;
  readonly invalidBody: string;
};

export const OPERATOR_NOTICE_REASONS = [
  "unmatched",
  "ambiguous",
  "withdrawal",
  "extraordinary",
  "provider_cannot_cancel",
  "provider_error",
  "no_active_subscription",
  "recording_failed",
  "withdrawal_period_expired",
  "receipt_rate_limited",
  "receipt_not_sent",
  "revoked",
  "revocation_resume_manual",
  "revocation_resume_failed",
] as const;
export type OperatorNoticeReason = (typeof OPERATOR_NOTICE_REASONS)[number];

export const TERMINATION_TEXTS: Readonly<Record<ConsentLocale, TerminationTexts>> = {
  de: {
    declarationTypeLabel: { termination: "Kündigung", withdrawal: "Widerruf" },
    terminationKindLabel: {
      ordinary: "Ordentlich zum nächstmöglichen Zeitpunkt",
      extraordinary: "Außerordentlich (aus wichtigem Grund)",
    },
    declarationType: "Erklärung",
    terminationKind: "Art der Kündigung",
    receivedAt: "Eingegangen am",
    requestId: "Vorgangsnummer",
    name: "Name",
    email: "E-Mail",
    customerReference: "Kundennummer / Referenz",
    contractReference: "Vertrag",
    contractEndsAt: "Vertragsende",
    account: "Konto",
    plan: "Tarif",
    reasonFieldLabel: "Begründung",
    receiptSubject: {
      termination: "Eingangsbestätigung deiner Kündigung",
      withdrawal: "Eingangsbestätigung deines Widerrufs",
    },
    receiptGreeting: "Hallo,",
    receiptIntro:
      "wir bestätigen den Eingang deiner Erklärung mit folgendem Inhalt. Diese E-Mail ist eine Eingangsbestätigung, keine Bestätigung der Wirksamkeit.",
    receiptNextSteps:
      "Wir prüfen deine Erklärung und melden uns, sobald sie bearbeitet ist oder wir Rückfragen haben.",
    receiptRevoke: (operatorEmail) =>
      `Hast du Fragen, hast du diese Erklärung nicht abgegeben oder möchtest du sie zurücknehmen? Schreib uns bitte umgehend an ${operatorEmail}.`,
    receiptNotMe:
      "Möchtest du doch bleiben oder hast du nicht gekündigt? Dann nimm die Kündigung bis zu ihrem Wirksamwerden hier zurück:",
    receiptNotMeLink: "Kündigung zurücknehmen",
    operatorSubject: {
      termination: "Kündigung: Bearbeitung nötig",
      withdrawal: "Widerruf: Bearbeitung nötig",
    },
    operatorIntro: "Es ist eine Erklärung eingegangen, die bearbeitet werden muss.",
    operatorReasons: {
      unmatched: "Kein passender Vertrag zur angegebenen E-Mail gefunden",
      ambiguous: "Die angegebene E-Mail passt zu mehreren Verträgen",
      withdrawal: "Widerruf (nur Erfassung, kein Anbieter-Aufruf über das öffentliche Formular)",
      extraordinary: "Außerordentliche Kündigung, Begründung prüfen",
      provider_cannot_cancel: "Der Zahlungsanbieter unterstützt keine Kündigung per Schnittstelle",
      provider_error: "Die Kündigung beim Zahlungsanbieter ist fehlgeschlagen",
      no_active_subscription: "Keine laufende Subscription beim Anbieter",
      recording_failed: "Die Erklärung konnte nicht gespeichert werden",
      withdrawal_period_expired:
        "Widerruf nach Ablauf der Widerrufsfrist: zum Periodenende gekündigt, Anspruch prüfen",
      receipt_rate_limited:
        "Keine Eingangsbestätigung versendet: Limit pro Empfängeradresse erreicht",
      receipt_not_sent:
        "Keine Eingangsbestätigung versendet: Limit-Prüfung nicht verfügbar (Redis-Fehler oder fehlende Konfiguration)",
      revoked:
        "Die Erklärung wurde vom Postfachinhaber über „Kündigung zurücknehmen“ zurückgenommen",
      revocation_resume_manual:
        "Die Kündigung beim Zahlungsanbieter bitte manuell zurücknehmen (keine Schnittstelle dafür)",
      revocation_resume_failed:
        "Die Kündigung beim Zahlungsanbieter konnte nicht zurückgenommen werden, bitte manuell zurücknehmen",
    },
    noticeReasons: "Grund der Benachrichtigung",
    channel: "Kanal",
    channelLabel: { public: "Öffentliches Formular", account: "Kundenkonto" },
    tenant: "Mandant",
    providerResult: "Kündigung beim Anbieter",
    providerResultLabel: {
      "period-end": "zum Ende des Abrechnungszeitraums veranlasst",
      immediately: "sofort veranlasst",
      none: "nicht veranlasst",
    },
    page: {
      title: "Vertrag kündigen oder widerrufen",
      lead: "Mit diesem Formular erklärst du die Kündigung oder den Widerruf deines Vertrags. Du brauchst dafür kein Kundenkonto.",
      withdrawalTitle: "Vertrag widerrufen",
      withdrawalLead:
        "Mit diesem Formular widerrufst du deinen Vertrag. Du brauchst dafür kein Kundenkonto.",
      declarationTypeHeading: "Was möchtest du erklären?",
      declarationTypeHint: {
        termination: "Du beendest einen laufenden Vertrag.",
        withdrawal: "Du machst einen neu abgeschlossenen Vertrag rückgängig.",
      },
      kindHeading: "Art der Kündigung",
      extraordinaryHint: "Nur wenn es einen wichtigen Grund gibt. Den nennst du in der Begründung.",
      moreDetails: "Weitere Angaben (freiwillig)",
      reasonHint: "nur bei außerordentlicher Kündigung nötig",
      earliestDate:
        "Bei ordentlicher Kündigung endet der Vertrag mit Ablauf des laufenden Abrechnungszeitraums. Das genaue Datum bestätigen wir dir per E-Mail.",
      nameLabel: "Name",
      emailLabel: "E-Mail-Adresse des Kontos",
      customerReferenceLabel: "Kundennummer (optional)",
      contractReferenceLabel: "Vertrag (optional)",
      contractReferenceHint: "Nur nötig, wenn du mehrere Verträge bei uns hast.",
      reasonLabel: "Begründung",
      reviewButton: "Weiter zur Prüfung",
      reviewTitle: "Bitte prüfe deine Angaben",
      reviewLead: "Erst mit dem Klick auf den Button unten wird deine Erklärung abgegeben.",
      confirmButton: { termination: "Jetzt kündigen", withdrawal: "Jetzt widerrufen" },
      backButton: "Angaben ändern",
      resultTitle: "Deine Erklärung ist eingegangen",
      resultLead: "Wir haben deine Erklärung erhalten und senden dir eine Eingangsbestätigung.",
      resultReceivedAt: "Eingegangen am",
      resultMailNote: "Die Eingangsbestätigung geht an die von dir angegebene E-Mail-Adresse.",
      errorsHeading: "Bitte korrigiere deine Angaben",
      errorName: "Bitte gib deinen Namen an.",
      errorEmail: "Bitte gib eine gültige E-Mail-Adresse an.",
      errorReason: "Bei einer außerordentlichen Kündigung ist eine Begründung nötig.",
      errorChoice: "Bitte wähle eine Erklärung und die Art der Kündigung.",
      errorGeneric: "Deine Erklärung konnte nicht verarbeitet werden. Bitte versuch es erneut.",
      rateLimitedTitle: "Zu viele Anfragen",
      rateLimitedBody:
        "Von deiner Adresse kamen zu viele Anfragen. Bitte versuch es später erneut.",
      revoke: {
        confirmTitle: "Kündigung zurücknehmen?",
        confirmLead:
          "Mit dem Klick auf den Button unten nimmst du die Kündigung zurück. Dein Vertrag läuft dann weiter.",
        confirmButton: "Kündigung zurücknehmen",
        revokedTitle: "Die Kündigung ist zurückgenommen",
        revokedBody: "Dein Vertrag läuft weiter. Wir haben den Betreiber informiert.",
        alreadyRevokedTitle: "Schon zurückgenommen",
        alreadyRevokedBody: "Diese Kündigung wurde bereits zurückgenommen.",
        tooLateTitle: "Zu spät für die Rücknahme",
        tooLateBody:
          "Die Kündigung ist bereits wirksam geworden. Bitte schreib dem Betreiber, die Adresse steht in der Eingangsbestätigung.",
        invalidTitle: "Link ungültig",
        invalidBody:
          "Dieser Link ist ungültig oder abgelaufen. Bitte schreib dem Betreiber, die Adresse steht in der Eingangsbestätigung.",
      },
    },
  },
  en: {
    declarationTypeLabel: { termination: "Termination", withdrawal: "Withdrawal" },
    terminationKindLabel: {
      ordinary: "Ordinary, at the earliest possible date",
      extraordinary: "Extraordinary (for good cause)",
    },
    declarationType: "Declaration",
    terminationKind: "Kind of termination",
    receivedAt: "Received on",
    requestId: "Reference number",
    name: "Name",
    email: "Email",
    customerReference: "Customer number / reference",
    contractReference: "Contract",
    contractEndsAt: "Contract ends",
    account: "Account",
    plan: "Plan",
    reasonFieldLabel: "Reason",
    receiptSubject: {
      termination: "Receipt for your termination",
      withdrawal: "Receipt for your withdrawal",
    },
    receiptGreeting: "Hello,",
    receiptIntro:
      "We confirm receipt of your declaration with the following content. This email is a receipt, not a confirmation that the declaration is effective.",
    receiptNextSteps:
      "We will review your declaration and get back to you once it is processed or if we have questions.",
    receiptRevoke: (operatorEmail) =>
      `If you have questions, did not make this declaration or want to take it back, please write to ${operatorEmail} right away.`,
    receiptNotMe:
      "Do you want to stay after all, or did you not cancel? Then take the cancellation back here until it takes effect:",
    receiptNotMeLink: "Take the cancellation back",
    operatorSubject: {
      termination: "Termination: action needed",
      withdrawal: "Withdrawal: action needed",
    },
    operatorIntro: "A declaration arrived that needs your attention.",
    operatorReasons: {
      unmatched: "No contract matches the entered email",
      ambiguous: "The entered email matches several contracts",
      withdrawal: "Withdrawal (recorded only, no provider call from the public form)",
      extraordinary: "Extraordinary termination, review the reason",
      provider_cannot_cancel: "The payment provider does not support cancelling through its API",
      provider_error: "Cancelling at the payment provider failed",
      no_active_subscription: "No running subscription at the provider",
      recording_failed: "The declaration could not be stored",
      withdrawal_period_expired:
        "Withdrawal after the withdrawal period: cancelled at period end, review the claim",
      receipt_rate_limited: "No receipt mail sent: the per-recipient limit was reached",
      receipt_not_sent:
        "No receipt mail sent: the limit check was unavailable (limiter error or missing configuration)",
      revoked: 'The declaration was taken back by the mailbox owner ("Take the cancellation back")',
      revocation_resume_manual:
        "Undo the cancellation at the payment provider manually (no API for it)",
      revocation_resume_failed:
        "Undoing the cancellation at the payment provider failed, undo it manually",
    },
    noticeReasons: "Reason for this notice",
    channel: "Channel",
    channelLabel: { public: "Public form", account: "Customer account" },
    tenant: "Tenant",
    providerResult: "Cancellation at the provider",
    providerResultLabel: {
      "period-end": "requested for the end of the billing period",
      immediately: "requested immediately",
      none: "not requested",
    },
    page: {
      title: "Terminate or withdraw from your contract",
      lead: "Use this form to terminate your contract or withdraw from it. You do not need a customer account.",
      withdrawalTitle: "Withdraw from your contract",
      withdrawalLead:
        "Use this form to withdraw from your contract. You do not need a customer account.",
      declarationTypeHeading: "What do you want to declare?",
      declarationTypeHint: {
        termination: "You end a running contract.",
        withdrawal: "You undo a contract you have only just concluded.",
      },
      kindHeading: "Kind of termination",
      extraordinaryHint: "Only if there is a good cause. State it under reason.",
      moreDetails: "More details (optional)",
      reasonHint: "only needed for an extraordinary termination",
      earliestDate:
        "With an ordinary termination, the contract ends when the current billing period ends. We confirm the exact date by email.",
      nameLabel: "Name",
      emailLabel: "Email address of the account",
      customerReferenceLabel: "Customer number (optional)",
      contractReferenceLabel: "Contract (optional)",
      contractReferenceHint: "Only needed if you have more than one contract with us.",
      reasonLabel: "Reason",
      reviewButton: "Continue to review",
      reviewTitle: "Please check your details",
      reviewLead: "Your declaration is only submitted when you click the button below.",
      confirmButton: { termination: "Cancel now", withdrawal: "Withdraw now" },
      backButton: "Change details",
      resultTitle: "Your declaration was received",
      resultLead: "We received your declaration and are sending you a receipt.",
      resultReceivedAt: "Received on",
      resultMailNote: "The receipt goes to the email address you entered.",
      errorsHeading: "Please correct your details",
      errorName: "Please enter your name.",
      errorEmail: "Please enter a valid email address.",
      errorReason: "An extraordinary termination needs a reason.",
      errorChoice: "Please choose a declaration and the kind of termination.",
      errorGeneric: "Your declaration could not be processed. Please try again.",
      rateLimitedTitle: "Too many requests",
      rateLimitedBody: "Too many requests came from your address. Please try again later.",
      revoke: {
        confirmTitle: "Take the cancellation back?",
        confirmLead:
          "Click the button below to take the cancellation back. Your contract then continues.",
        confirmButton: "Take the cancellation back",
        revokedTitle: "The cancellation was taken back",
        revokedBody: "Your contract continues. We informed the operator.",
        alreadyRevokedTitle: "Already taken back",
        alreadyRevokedBody: "This cancellation was already taken back.",
        tooLateTitle: "Too late to take it back",
        tooLateBody:
          "The cancellation has already taken effect. Please write to the operator, the address is in the receipt.",
        invalidTitle: "Invalid link",
        invalidBody:
          "This link is invalid or has expired. Please write to the operator, the address is in the receipt.",
      },
    },
  },
};

const FORMAL_GERMAN_TERMINATION_TEXTS: TerminationTexts = {
  ...TERMINATION_TEXTS.de,
  receiptSubject: {
    termination: "Eingangsbestätigung Ihrer Kündigung",
    withdrawal: "Eingangsbestätigung Ihres Widerrufs",
  },
  receiptGreeting: "Guten Tag,",
  receiptIntro:
    "wir bestätigen den Eingang Ihrer Erklärung mit folgendem Inhalt. Diese E-Mail ist eine Eingangsbestätigung, keine Bestätigung der Wirksamkeit.",
  receiptNextSteps:
    "Wir prüfen Ihre Erklärung und melden uns, sobald sie bearbeitet ist oder wir Rückfragen haben.",
  receiptRevoke: (operatorEmail) =>
    `Haben Sie Fragen, haben Sie diese Erklärung nicht abgegeben oder möchten Sie sie zurücknehmen? Schreiben Sie uns bitte umgehend an ${operatorEmail}.`,
  receiptNotMe:
    "Möchten Sie doch bleiben oder haben Sie nicht gekündigt? Dann nehmen Sie die Kündigung bis zu ihrem Wirksamwerden hier zurück:",
  page: {
    ...TERMINATION_TEXTS.de.page,
    lead: "Mit diesem Formular erklären Sie die Kündigung oder den Widerruf Ihres Vertrags. Sie brauchen dafür kein Kundenkonto.",
    withdrawalLead:
      "Mit diesem Formular widerrufen Sie Ihren Vertrag. Sie brauchen dafür kein Kundenkonto.",
    declarationTypeHeading: "Was möchten Sie erklären?",
    declarationTypeHint: {
      termination: "Sie beenden einen laufenden Vertrag.",
      withdrawal: "Sie machen einen neu abgeschlossenen Vertrag rückgängig.",
    },
    extraordinaryHint: "Nur wenn es einen wichtigen Grund gibt. Den nennen Sie in der Begründung.",
    earliestDate:
      "Bei ordentlicher Kündigung endet der Vertrag mit Ablauf des laufenden Abrechnungszeitraums. Das genaue Datum bestätigen wir Ihnen per E-Mail.",
    contractReferenceHint: "Nur nötig, wenn Sie mehrere Verträge bei uns haben.",
    reviewTitle: "Bitte prüfen Sie Ihre Angaben",
    reviewLead: "Erst mit dem Klick auf den Button unten wird Ihre Erklärung abgegeben.",
    resultTitle: "Ihre Erklärung ist eingegangen",
    resultLead: "Wir haben Ihre Erklärung erhalten und senden Ihnen eine Eingangsbestätigung.",
    resultMailNote: "Die Eingangsbestätigung geht an die von Ihnen angegebene E-Mail-Adresse.",
    errorsHeading: "Bitte korrigieren Sie Ihre Angaben",
    errorName: "Geben Sie bitte Ihren Namen an.",
    errorEmail: "Geben Sie bitte eine gültige E-Mail-Adresse an.",
    errorChoice: "Wählen Sie bitte eine Erklärung und die Art der Kündigung.",
    errorGeneric: "Ihre Erklärung konnte nicht verarbeitet werden. Bitte versuchen Sie es erneut.",
    rateLimitedBody:
      "Von Ihrer Adresse kamen zu viele Anfragen. Bitte versuchen Sie es später erneut.",
    revoke: {
      ...TERMINATION_TEXTS.de.page.revoke,
      confirmLead:
        "Mit dem Klick auf den Button unten nehmen Sie die Kündigung zurück. Ihr Vertrag läuft dann weiter.",
      revokedBody: "Ihr Vertrag läuft weiter. Wir haben den Betreiber informiert.",
      tooLateBody:
        "Die Kündigung ist bereits wirksam geworden. Bitte schreiben Sie dem Betreiber, die Adresse steht in der Eingangsbestätigung.",
      invalidBody:
        "Dieser Link ist ungültig oder abgelaufen. Bitte schreiben Sie dem Betreiber, die Adresse steht in der Eingangsbestätigung.",
    },
  },
};

/** English has no formal variant; `"formal"` only changes the German wording. */
export function terminationTexts(
  locale: ConsentLocale,
  addressForm: ConsumerAddressForm = DEFAULT_CONSUMER_ADDRESS_FORM,
): TerminationTexts {
  return locale === "de" && addressForm === "formal"
    ? FORMAL_GERMAN_TERMINATION_TEXTS
    : TERMINATION_TEXTS[locale];
}
