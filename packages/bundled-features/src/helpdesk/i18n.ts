type LocalizedString = { readonly en: string; readonly de: string };

const DELIVERY_FIELD = "helpdesk:entity:helpdesk-delivery:field";
const REQUEST_FIELD = "helpdesk:entity:helpdesk-request:field";
const REPLY_ENTITY_FIELD = "helpdesk:entity:helpdesk-reply:field";
// Option labels of an actionForm select resolve against the renderer's pseudo-entity, not a real one.
const FORM_FIELD = "helpdesk:entity:__action-form__:field";

// A top-level literal: the i18n-keys guard reads no keys out of a function body.
const HELPDESK_I18N: Readonly<Record<string, LocalizedString>> = {
  "helpdesk:feature.label": { en: "Contact", de: "Kontakt" },
  "helpdesk:notify.new-request.label": { en: "New contact request", de: "Neue Meldung" },
  "helpdesk:notify.confirmation.label": {
    en: "Contact confirmation",
    de: "Bestätigung der Meldung",
  },
  "helpdesk:notify.acknowledgement.label": {
    en: "Contact acknowledgement",
    de: "Eingangsbestätigung der Meldung",
  },
  "helpdesk:notify.reply.label": {
    en: "Reply to a contact request",
    de: "Antwort auf eine Meldung",
  },
  "helpdesk:notify.reply-in-app.label": {
    en: "Reply note in the app",
    de: "Hinweis auf eine Antwort in der App",
  },
  "helpdesk:notify.test.label": { en: "Contact test message", de: "Testnachricht Kontakt" },
  "helpdesk:report.submit": {
    en: "Send report",
    de: "Meldung absenden",
  },
  "helpdesk:reply.submit": { en: "Send reply", de: "Antwort senden" },
  "helpdesk:overview.open": { en: "Open requests", de: "Offene Meldungen" },
  "helpdesk:filter.open": { en: "Open", de: "Offen" },
  "helpdesk:config.reply-to.label": { en: "Reply-To address", de: "Antwortadresse" },
  "helpdesk:config.telegram-chat.label": { en: "Chat id or @channel", de: "Chat-ID oder @Kanal" },
  "helpdesk:entity:helpdesk-request:field:kind": { en: "Kind", de: "Art" },
  "helpdesk:entity:helpdesk-request:field:status": { en: "Status", de: "Status" },
  "helpdesk:entity:helpdesk-request:field:source": { en: "Source", de: "Quelle" },
  "helpdesk:entity:helpdesk-request:field:subject": { en: "Subject", de: "Betreff" },
  "helpdesk:entity:helpdesk-request:field:message": { en: "Message", de: "Nachricht" },
  "helpdesk:entity:helpdesk-request:field:name": { en: "Name", de: "Name" },
  "helpdesk:entity:helpdesk-request:field:email": { en: "Email", de: "E-Mail" },
  "helpdesk:entity:helpdesk-request:field:phone": { en: "Phone", de: "Telefon" },
  "helpdesk:entity:helpdesk-request:field:submittedAt": { en: "Received", de: "Eingang" },
  "helpdesk:entity:helpdesk-request:field:answeredAt": { en: "Answered", de: "Beantwortet" },
  "helpdesk:entity:helpdesk-request:field:closedAt": { en: "Closed", de: "Abgeschlossen" },
  "helpdesk:entity:helpdesk-request:field:replyCount": { en: "Replies", de: "Antworten" },
  "helpdesk:report.field.message.description": {
    en: "The first sentence becomes the subject. You do not need names or other personal data.",
    de: "Der erste Satz wird der Betreff. Namen und andere persönliche Daten brauchst du nicht.",
  },
  "helpdesk:report.field.page": {
    en: "The address of the page you come from, we send it along",
    de: "Die Adresse der Seite, von der du kommst, schicken wir mit",
  },
  "helpdesk:my-requests.empty": { en: "No reports yet.", de: "Noch keine Meldungen." },
  "helpdesk:my-requests.answer": { en: "Answer", de: "Antwort" },
  "helpdesk:my-requests.all": { en: "Show all reports", de: "Alle Meldungen anzeigen" },
  "helpdesk:my-requests.col.reported": { en: "Reported on", de: "Gemeldet am" },
  "screen:my-requests.title": {
    en: "Your reports",
    de: "Deine Meldungen",
  },
  "screen:report-page.title": {
    en: "Report a problem",
    de: "Problem melden",
  },
  "helpdesk:report-page.new": { en: "New report", de: "Neue Meldung" },
  "screen:my-request.title": {
    en: "Report a problem",
    de: "Problem melden",
  },
  "helpdesk:my-request.thread": {
    en: "Conversation",
    de: "Verlauf",
  },
  "helpdesk:write-back.description": {
    en: "Something missing or unclear? Write to us here. We answer by email, and the answer appears here too.",
    de: "Fehlt noch etwas oder ist etwas unklar? Schreib uns hier. Wir antworten per E-Mail, und die Antwort steht dann auch hier.",
  },
  "helpdesk:report.field.files.description": {
    en: "Account, app version and browser are sent along. The answer comes by email and appears under “Your reports”.",
    de: "Konto, App-Version und Browser schicken wir mit. Die Antwort kommt per E-Mail und steht unter „Deine Meldungen“.",
  },
  "helpdesk:entity:__write-form-section__:field:requestId": {
    en: "Request",
    de: "Meldung",
  },
  "helpdesk:entity:__write-form-section__:field:message": {
    en: "Write back",
    de: "Zurückschreiben",
  },
  "helpdesk:entity:__write-form-section__:field:fileIds": {
    en: "Files",
    de: "Dateien",
  },
  "screen:write-back.title": { en: "Write back", de: "Zurückschreiben" },
  "helpdesk:write-back.field.message": { en: "Write back", de: "Zurückschreiben" },
  "helpdesk:write-back.submit": {
    en: "Send message",
    de: "Nachricht absenden",
  },
  "helpdesk:write-back.success": {
    en: "Sent. The request is open again, the answer comes by email.",
    de: "Gesendet. Die Meldung ist wieder offen, die Antwort kommt per E-Mail.",
  },
  "helpdesk:config.send-test.description": {
    en: "Now sends a test message to the chat.",
    de: "Schickt jetzt eine Testnachricht an den Chat.",
  },
  "screen:report.title": {
    en: "Report a problem",
    de: "Problem melden",
  },
  "screen:request-list.title": { en: "Requests", de: "Meldungen" },
  "screen:request-detail.title": { en: "Request", de: "Meldung" },
  "screen:reply.title": { en: "Reply", de: "Antworten" },
  "screen:reply-mail.title": { en: "Reply", de: "Antworten" },
  "screen:forwarding.title": { en: "Forwarding of requests", de: "Weiterleitung von Meldungen" },
  "helpdesk:report.success": {
    en: "Your report has arrived.",
    de: "Deine Meldung ist angekommen.",
  },
  "helpdesk:report.field.kind": { en: "Kind", de: "Art" },
  "helpdesk:report.field.phone": { en: "Phone", de: "Telefon" },
  "helpdesk:report.field.subject": {
    en: "Subject (optional)",
    de: "Betreff (freiwillig)",
  },
  "helpdesk:report.field.message": { en: "What happened?", de: "Was ist passiert?" },
  "helpdesk:report.field.message.question": {
    en: "What would you like to know?",
    de: "Was möchtest du wissen?",
  },
  "helpdesk:report.field.message.wish": {
    en: "What would you like?",
    de: "Was wünschst du dir?",
  },
  "helpdesk:report.field.files": { en: "Files", de: "Dateien" },
  [`${FORM_FIELD}:name`]: { en: "Reporter", de: "Absender" },
  [`${FORM_FIELD}:email`]: { en: "Email", de: "E-Mail" },
  [`${FORM_FIELD}:replyTo`]: { en: "Replies go to", de: "Rückantworten an" },
  [`${FORM_FIELD}:requestId`]: { en: "Request", de: "Meldung" },
  [`${FORM_FIELD}:kind:option:question`]: { en: "Question", de: "Frage" },
  [`${FORM_FIELD}:kind:option:bug`]: { en: "Bug", de: "Fehler" },
  [`${FORM_FIELD}:kind:option:wish`]: { en: "Wish", de: "Wunsch" },
  "helpdesk:reply.title": { en: "To {name}", de: "An {name}" },
  "helpdesk:reply.summary.in-app": {
    en: "By email to {email} and in the app. Replies go to {replyTo}.",
    de: "Per E-Mail an {email} und in der App. Rückantworten gehen an {replyTo}.",
  },
  "helpdesk:reply.summary.mail": {
    en: "By email to {email}. Replies go to {replyTo}.",
    de: "Per E-Mail an {email}. Rückantworten gehen an {replyTo}.",
  },
  "helpdesk:reply.section": { en: "Reply", de: "Antwort" },
  "helpdesk:reply.section.description": {
    en: "The request is quoted below in the mail.",
    de: "Die Meldung wird unten in der Mail zitiert.",
  },
  "helpdesk:reply.field.message": { en: "Message", de: "Nachricht" },
  "helpdesk:reply.field.files": { en: "Files", de: "Dateien" },
  "helpdesk:reply.field.mark-done": {
    en: "Mark the request as done afterwards",
    de: "Meldung danach als erledigt markieren",
  },
  "helpdesk:filter.all": { en: "All", de: "Alle" },
  "helpdesk:list.from": { en: "From", de: "Von" },
  "helpdesk:action.open": { en: "Open", de: "Öffnen" },
  "helpdesk:action.mark-done": { en: "Mark as done", de: "Als erledigt markieren" },
  "helpdesk:action.reply": { en: "Reply", de: "Antworten" },
  "helpdesk:detail.attachments": { en: "Attachments", de: "Anhänge" },
  "helpdesk:detail.section.message": { en: "Request", de: "Anliegen" },
  "helpdesk:detail.section.replies": { en: "Replies", de: "Antworten" },
  "helpdesk:detail.section.files": { en: "Files", de: "Dateien" },
  "helpdesk:detail.section.sender": { en: "Sender", de: "Absender" },
  "helpdesk:detail.section.origin": { en: "Origin", de: "Herkunft" },
  "helpdesk:detail.section.delivery": { en: "Delivery", de: "Zustellung" },
  "helpdesk:detail.delivery-log": { en: "Delivery log", de: "Zustellprotokoll" },
  "helpdesk:detail.section.notes": { en: "Notes", de: "Notizen" },
  "helpdesk:detail.section.notes.nativeHint": {
    en: "You write notes on the web.",
    de: "Notizen schreibst du im Web.",
  },
  [`${REQUEST_FIELD}:reporterTenantName`]: { en: "Tenant", de: "Mandant" },
  [`${REQUEST_FIELD}:reporterTenantPlan`]: { en: "Tenant plan", de: "Plan des Mandanten" },
  [`${REQUEST_FIELD}:fileCount`]: { en: "Files", de: "Dateien" },
  [`${REQUEST_FIELD}:origin`]: { en: "Source", de: "Quelle" },
  [`${REQUEST_FIELD}:page`]: { en: "Page", de: "Seite" },
  [`${REQUEST_FIELD}:versionLabel`]: { en: "Version", de: "Version" },
  [`${REQUEST_FIELD}:browser`]: { en: "Browser", de: "Browser" },
  [`${REQUEST_FIELD}:kind:option:question`]: { en: "Question", de: "Frage" },
  [`${REQUEST_FIELD}:kind:option:contact`]: { en: "Contact", de: "Kontakt" },
  [`${REQUEST_FIELD}:kind:option:bug`]: { en: "Bug", de: "Fehler" },
  [`${REQUEST_FIELD}:kind:option:wish`]: { en: "Wish", de: "Wunsch" },
  [`${REQUEST_FIELD}:source:option:website`]: { en: "Website", de: "Website" },
  [`${REQUEST_FIELD}:source:option:admin`]: { en: "Admin", de: "Admin" },
  [`${REQUEST_FIELD}:status:option:open`]: { en: "Open", de: "Offen" },
  [`${REQUEST_FIELD}:status:option:answered`]: { en: "Answered", de: "Beantwortet" },
  [`${REQUEST_FIELD}:status:option:done`]: { en: "Done", de: "Erledigt" },
  [`${REPLY_ENTITY_FIELD}:sentAt`]: { en: "Sent", de: "Gesendet" },
  [`${REPLY_ENTITY_FIELD}:authorName`]: { en: "From", de: "Von" },
  [`${REPLY_ENTITY_FIELD}:message`]: { en: "Message", de: "Nachricht" },
  [`${REPLY_ENTITY_FIELD}:fromReporter`]: {
    en: "From the reporter",
    de: "Von der meldenden Person",
  },
  "helpdesk:forwarding.email": { en: "Email", de: "E-Mail" },
  "helpdesk:forwarding.email.description": {
    en: "Every new request goes by email to all SystemAdmins of this app. Turning it off per person goes through delivery; there is no screen for that yet.",
    de: "Jede neue Meldung geht per Mail an alle SystemAdmins dieser App. Abschalten pro Person geht über die Zustellung, eine Maske dafür gibt es noch nicht.",
  },
  "helpdesk:forwarding.telegram": { en: "Telegram", de: "Telegram" },
  "helpdesk:forwarding.telegram.description": {
    en: "Optional. Requests also go as a message to a Telegram chat or channel.",
    de: "Optional. Meldungen gehen zusätzlich als Nachricht in einen Telegram-Chat oder Kanal.",
  },
  "helpdesk:forwarding.submit": { en: "Save", de: "Speichern" },
  "helpdesk:config.reply-to.description": {
    en: "Used as Reply-To in every answer. Empty means the address of the SystemAdmin who replies.",
    de: "Steht als Reply-To in jeder Antwort. Leer heißt: Adresse des SystemAdmins, der antwortet.",
  },
  "helpdesk:config.telegram-chat.description": {
    en: "Leave empty to not use Telegram.",
    de: "Leer lassen, um Telegram nicht zu nutzen.",
  },
  "helpdesk:config.bot-token.label": { en: "Bot token", de: "Bot-Token" },
  "helpdesk:config.bot-token.description": {
    en: "From @BotFather. Stored encrypted and never shown again.",
    de: "Von @BotFather. Wird verschlüsselt gespeichert und nie wieder angezeigt.",
  },
  "helpdesk:config.send-test.label": { en: "Test message", de: "Testnachricht" },
  "helpdesk:config.send-test.button": { en: "Send test message", de: "Testnachricht senden" },
  "helpdesk:config.send-test.success": {
    en: "Test message sent.",
    de: "Testnachricht gesendet.",
  },
  [`${REQUEST_FIELD}:origin:option:website`]: { en: "Website", de: "Website" },
  [`${REQUEST_FIELD}:origin:option:admin-report`]: {
    en: "Admin, contacted support",
    de: "Admin, Support kontaktiert",
  },
  [`${DELIVERY_FIELD}:channel`]: { en: "Channel", de: "Kanal" },
  [`${DELIVERY_FIELD}:recipient`]: { en: "Recipient", de: "Empfänger" },
  [`${DELIVERY_FIELD}:at`]: { en: "Time", de: "Zeit" },
  [`${DELIVERY_FIELD}:status`]: { en: "Status", de: "Status" },
  [`${DELIVERY_FIELD}:channel:option:email`]: { en: "Email", de: "E-Mail" },
  [`${DELIVERY_FIELD}:channel:option:telegram`]: { en: "Telegram", de: "Telegram" },
  [`${DELIVERY_FIELD}:channel:option:reply-email`]: {
    en: "Reply, email",
    de: "Antwort, E-Mail",
  },
  [`${DELIVERY_FIELD}:channel:option:reply-in-app`]: {
    en: "Reply, in the app",
    de: "Antwort, in der App",
  },
  [`${DELIVERY_FIELD}:status:option:pending`]: { en: "Pending", de: "Ausstehend" },
  [`${DELIVERY_FIELD}:status:option:delivered`]: { en: "Delivered", de: "Zugestellt" },
  [`${DELIVERY_FIELD}:status:option:failed`]: { en: "Failed", de: "Fehlgeschlagen" },
  [`${DELIVERY_FIELD}:status:option:skipped`]: { en: "Skipped", de: "Übersprungen" },
  [`${DELIVERY_FIELD}:status:option:read`]: { en: "Read", de: "Gelesen" },
};

export function createHelpdeskI18n(): Readonly<Record<string, LocalizedString>> {
  return HELPDESK_I18N;
}
