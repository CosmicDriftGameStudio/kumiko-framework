export const MAIL_PROBE_KEYS = {
  area: "mail-foundation.probe.area",
  label: "mail-foundation.probe.send-test-mail.label",
  accepted: "mail-foundation.probe.send-test-mail.accepted",
  platformAccepted: "mail-foundation.probe.send-test-mail.platform-accepted",
  notConfigured: "mail-foundation.probe.not-configured",
  noRecipient: "mail-foundation.probe.no-recipient",
  hostNotFound: "mail-foundation.probe.host-not-found",
  setupIncomplete: "mail-foundation.probe.setup-incomplete",
  setupFailed: "mail-foundation.probe.setup-failed",
  sendRejected: "mail-foundation.probe.send-rejected",
  platformSendRejected: "mail-foundation.probe.platform-send-rejected",
  testNoRecipient: "mail-foundation.test.no-recipient",
  testSubject: "mail-foundation.test.subject",
  testText: "mail-foundation.test.text",
} as const;

export const MAIL_FOUNDATION_I18N = {
  "screen:mail-foundation-tenant.title": { en: "Email sending" },
  "mail-foundation:write:send-test:title": { en: "Send test email" },
  "mail-foundation.settings": { en: "Email sending" },
  "mail-foundation.provider": { en: "Send via" },
  "mail-foundation.provider.description": {
    en: "Who sends your emails. Without your own mail server they come from this service's address. For your own server you need its address, port, user name, password and a sender address.",
  },
  "mail-foundation.provider.platformDefault": { en: "Through this service (default)" },
  [MAIL_PROBE_KEYS.area]: { en: "Email" },
  [MAIL_PROBE_KEYS.label]: { en: "Test email to the person who started the check" },
  [MAIL_PROBE_KEYS.accepted]: { en: "Accepted by the mail server" },
  [MAIL_PROBE_KEYS.platformAccepted]: {
    en: "Sent via the platform sender, accepted by its mail server",
  },
  [MAIL_PROBE_KEYS.notConfigured]: {
    en: "No email sending set up. Choose who sends your emails and save.",
  },
  [MAIL_PROBE_KEYS.noRecipient]: {
    en: "No email address known for the person who started the check",
  },
  [MAIL_PROBE_KEYS.hostNotFound]: {
    en: "Mail server not found. Check the server address and try again.",
  },
  [MAIL_PROBE_KEYS.setupIncomplete]: {
    en: "Settings are incomplete or this server is not allowed. Check server address and sender address, then save.",
  },
  [MAIL_PROBE_KEYS.setupFailed]: {
    en: "Email sending could not be set up. Check your entries and save again.",
  },
  [MAIL_PROBE_KEYS.sendRejected]: {
    en: "The mail server did not accept the test email. Check user name, password, port and sender address.",
  },
  [MAIL_PROBE_KEYS.platformSendRejected]: {
    en: "The test email could not be sent. Please try again later.",
  },
  "mail-foundation.test.label": { en: "Test email" },
  "mail-foundation.test.description": {
    en: "Sends a short email to your own address using the saved settings.",
  },
  "mail-foundation.test.button": { en: "Send test email" },
  "mail-foundation.test.sent": { en: "Test email sent to {value}. Check your inbox." },
  [MAIL_PROBE_KEYS.testSubject]: { en: "Test email: your email sending works" },
  [MAIL_PROBE_KEYS.testText]: {
    en: "This is a test email. If you can read it, your email sending works. You do not need to do anything.",
  },
  [MAIL_PROBE_KEYS.testNoRecipient]: {
    en: "Your account has no email address. Add one to your account, then try again.",
  },
} as const;
