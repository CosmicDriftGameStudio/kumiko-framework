// @runtime client
import { localeDeBundle } from "./strings";

export type GermanAddress = "informal" | "formal";

export const localeDeFormalOverrides: Readonly<Record<string, string>> = {
  "ai-agent:ui.continuedInForm":
    "Der Vorschlag steht jetzt im Formular. Ändern Sie dort, was Sie wollen. Erst der Knopf im Formular führt ihn aus.",
  "ai-agent:ui.settingsRulesHint":
    "Mehr kommt dazu, wenn Sie bei einem Vorschlag „Künftig ohne Rückfrage ausführen“ wählen. Alles andere legt er Ihnen vorher vor.",
  "kumiko.native.notifications.state.signedUp": "Dafür müssen Sie nichts mehr tun.",
  "kumiko.removedFiles.blocked.field_full":
    "Hier passen höchstens {max} Dateien. Entfernen Sie zuerst eine, sie lässt sich danach hier zurückholen.",
  "kumiko.removedFiles.blocked.field_taken":
    "Hier passt nur eine Datei. Entfernen Sie zuerst die jetzige, sie lässt sich danach hier zurückholen.",
  "errors.file.restoreFieldFull":
    "Hier passt keine weitere Datei. Entfernen Sie zuerst eine, dann lässt sich diese zurückholen.",
  "kumiko.removedFiles.saveFirst": "Speichern Sie zuerst Ihre Änderungen.",
  "kumiko.removedFiles.blocked.field_full_days":
    "Hier passen höchstens {max} Dateien. Entfernen Sie zuerst eine, sie lässt sich danach {days} Tage lang hier zurückholen.",
  "kumiko.removedFiles.blocked.field_taken_days":
    "Hier passt nur eine Datei. Entfernen Sie zuerst die jetzige, sie lässt sich danach {days} Tage lang hier zurückholen.",
  "kumiko.removedFiles.reasonHint":
    "Die Begründung steht im Protokoll, der Dateiname nicht. Nennen Sie zum Beispiel das Datum des Löschverlangens, aber keine Namen, Gesundheits- oder Gehaltsangaben.",
  "kumiko.removedFiles.retained":
    "Dieser Eintrag muss aufbewahrt werden, und seine Belege auch. Löschen Sie nur Dateien, die nicht hierher gehören.",
  "broadcasts.action.probe.done":
    "Probe an Sie abgeschickt. Der Betreff beginnt mit „Probe:“, sie zählt nicht als Versand.",
  "auth.mail.loginLink.subject": "Ihr Anmeldelink",
  "auth.loginLink.reason": "Sie haben den Anmeldelink aus Ihrer E-Mail geöffnet.",
  "auth.loginLink.signingInAs": "Sie melden sich an als {name}",
  "kumiko.field.file-input.not-utf8":
    "{name} ist keine UTF-8-Textdatei und wurde nicht gelesen. Speichern Sie die Datei als UTF-8 (z. B. CSV UTF-8) und wählen Sie sie erneut.",
  "kumiko.native.emailRequest.signUp.intro":
    "Wir schicken Ihnen einen Link, über den Sie Ihr Passwort festlegen.",
  "kumiko.native.mfa.resendTooSoon": "Warten Sie kurz, bevor Sie einen neuen Code anfordern.",
  "kumiko.native.mfa.totpHint": "Öffnen Sie Ihre Authenticator-App und geben Sie den Code ein.",
  "kumiko.native.signIn.accountLockedRetry":
    "Das Konto ist gesperrt. Versuchen Sie es in {minutes} Min. noch einmal.",
  "kumiko.native.notifications.pushGroup": "Auf Ihre Geräte",
  "kumiko.native.notifications.mailAlways": "E-Mails zu Ihrem Zugang und Vertrag kommen immer.",
  "kumiko.native.notifications.tooMany":
    "Sie haben den Test zu oft gestartet. Versuchen Sie es in ein paar Minuten noch einmal.",
  "kumiko.native.notifications.answerFailed": "Ihre Antwort wurde nicht gespeichert",
  "kumiko.native.notifications.plan.noneLead":
    "Kein Gerät von Ihnen kann Mitteilungen empfangen. Unten steht, wie Sie sie einschalten.",
  "kumiko.native.notifications.plan.howToSwitchOn": "So schalten Sie sie ein",
  "kumiko.native.notifications.silent.ios.note":
    "Der Knopf öffnet die Einstellungen von {app}. Den Schlaf-Fokus finden Sie eine Ebene höher unter „Fokus“.",
  "kumiko.native.notifications.silent.android.step1.text":
    "Stellen Sie Klingel- und Benachrichtigungslautstärke hoch und schalten Sie den Lautlos-Modus aus.",
  "kumiko.native.notifications.declined.rejected.lead":
    "{provider} hat die Nachricht abgelehnt. Versuchen Sie es erneut; hilft das nicht, melden Sie sich auf diesem Gerät neu an.",
  "kumiko.native.notifications.declined.too_late.lead":
    "Er kam zu spät, um zu zählen, deshalb wurde nichts gesendet. Versuchen Sie es erneut.",
  "kumiko.native.notifications.pushGroupAlarm": "Alarme auf Ihre Geräte",
  "kumiko.native.notifications.device.alarm.unconfirmedHint":
    "Öffnen Sie dort die App und sagen Sie, ob es geklingelt hat.",
  "kumiko.native.notifications.device.notice.unconfirmedHint":
    "Öffnen Sie dort die App und sagen Sie, ob sie angekommen ist.",
  "kumiko.native.notifications.help.lead":
    "Hilft das nicht, schreiben Sie uns. Wir sehen, ob {provider} den Testalarm angenommen hat.",
  "kumiko.native.signIn.intro": "Melden Sie sich mit Ihrem Konto an.",
  "kumiko.native.emailRequest.sentTitle": "Schauen Sie in Ihre E‑Mails",
  "kumiko.native.changePassword.intro":
    "Danach melden Sie sich überall neu an, auch auf diesem Handy. Bis dahin kommen hier keine Mitteilungen an.",
  "kumiko.native.signIn.incomplete": "Füllen Sie zuerst alle Felder richtig aus.",
  "kumiko.native.changePassword.success":
    "Ihr Passwort ist geändert. Bitte melden Sie sich mit dem neuen an.",
  "kumiko.native.changePassword.tooCommon":
    "Dieses Passwort ist zu verbreitet. Wählen Sie ein anderes.",
  "kumiko.native.signIn.rateLimitedRetry":
    "Zu viele Versuche. Versuchen Sie es in {seconds} Sekunden erneut.",
  "kumiko.native.mfa.hint":
    "Geben Sie den Code aus Ihrer Authenticator-App oder aus der E-Mail ein, die wir Ihnen geschickt haben.",
  "kumiko.native.mfa.recoveryHint":
    "Geben Sie einen der Wiederherstellungscodes ein, die Sie beim Einrichten der Zwei-Faktor-Anmeldung gespeichert haben.",
  "kumiko.native.mfa.wrongCode": "Der Code stimmt nicht. Versuchen Sie es erneut.",
  "kumiko.native.mfa.challengeExpired":
    "Die Anmeldung hat zu lange gedauert. Melden Sie sich erneut an.",
  "kumiko.native.mfa.tooManyAttempts": "Zu viele falsche Codes. Melden Sie sich erneut an.",
  "kumiko.native.mfa.setupHint":
    "Ihr Konto braucht die Zwei-Faktor-Anmeldung. Richten Sie sie einmal im Web ein und melden Sie sich dann hier erneut an.",
  "admin-shell:overview.scope.notice":
    "Sie sehen Daten aller Mandanten. Mandantenübergreifende Abfragen werden im Ereignisprotokoll vermerkt.",
  "billing-foundation.subscription.current": "Sie haben den Tarif {plan}.",
  "billing-foundation.subscription.cancellationReceived":
    "Ihre Kündigung ist am {date} eingegangen.",
  "billing-foundation.subscription.keepsRunning": "Ihr Tarif {plan} läuft weiter.",
  "billing-foundation.subscription.switchAfterWithdraw":
    "Nehmen Sie zuerst die Kündigung zurück, dann können Sie den Tarif wechseln.",
  "billing-foundation.subscription.endedOn": "Ihr Abo ist seit dem {date} beendet.",
  "billing-foundation.subscription.paymentFix":
    "Ändern Sie die Zahlungsart, damit Ihr Tarif {plan} weiterläuft.",
  "billing-foundation.plans.pastDue": "Ihre letzte Zahlung ist fehlgeschlagen.",
  "billing-foundation.errors.planSwitchWithQuantities":
    "Ein Tarifwechsel mit gebuchten Zusatzpositionen ist online nicht möglich. Bitte wenden Sie sich an den Support.",
  "config.secret.channel-whatsapp.verify-token.hint":
    "Beliebiger Text, den Sie auch in den Meta-Webhook-Einstellungen eintragen; beantwortet den Abonnement-Handshake von Meta.",
  "errors.validation.hidden_row_changed":
    "Diese Liste enthält Angaben, die Sie nicht sehen dürfen. Zeilen mit solchen Angaben können Sie nicht verschieben, und die Angaben können Sie nicht ändern.",
  "errors.validation.hidden_row_removed":
    "Eine Zeile enthält Inhalte, die Sie nicht sehen dürfen, und kann daher nicht entfernt werden.",
  "pat.errors.mcpTokenLimitReached":
    "Sie haben bereits {maxTokens} aktive MCP-Tokens. Widerrufen Sie eines, bevor Sie ein neues anlegen.",
  "pat.errors.mcpNotEnabled": "Für Ihr Konto ist MCP nicht freigeschaltet.",
  "pat.errors.mcpLifetimeTooLong":
    "Ein MCP-Token darf höchstens {maxDays} Tage gültig sein. Wählen Sie eine kürzere Laufzeit.",
  "pat.admin.revoke.done":
    "„{name}“ widerrufen. Wird es weiter gebraucht, legen Sie ein neues Token an.",
  "pat.admin.description":
    "Alle Zugriffstokens dieser Firma, mit Inhaber und letzter Nutzung. Widerrufen Sie alle, falls ein Token abgeflossen sein könnte.",
  "kumiko.screen.forbidden": "Sie haben keinen Zugriff auf diese Seite.",
  "kumiko.native.loadFailed":
    "Die App konnte nicht geladen werden. Prüfen Sie, ob der Server läuft.",
  "kumiko.native.signIn.accountLocked":
    "Das Konto ist gesperrt. Versuchen Sie es später noch einmal.",
  "kumiko.native.signIn.rateLimited":
    "Zu viele Versuche. Warten Sie kurz und versuchen Sie es noch einmal.",
  "kumiko.native.session-expired": "Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.",
  "kumiko.field.audio-recorder.microphone-denied":
    "Der Mikrofonzugriff ist ausgeschaltet. Erlauben Sie ihn in den Geräteeinstellungen.",
  "kumiko.native.signIn.unexpected":
    "Die Anmeldung hat nicht geklappt. Prüfen Sie Ihre Internetverbindung und versuchen Sie es noch einmal.",
  "letter-foundation.errors.documentRejected":
    "Das Dokument kann nicht als Brief verschickt werden. Prüfen Sie Seitenformat (A4, Hochformat) und Dateigröße.",
  "letter-foundation.errors.providerBusy":
    "Der Druckdienstleister ist gerade ausgelastet. Versuchen Sie es in ein paar Minuten erneut.",
  "letter-foundation.errors.providerNotConfigured":
    "Der Briefversand ist auf diesem Server nicht eingerichtet. Fragen Sie den Betreiber, den Briefdienstleister einzustellen.",
  "letter-foundation.errors.stateChanged":
    "Der Brief hat sich inzwischen geändert. Laden Sie ihn neu und versuchen Sie es noch einmal.",
  "managed-pages:body.lossy.warning":
    "Diese Seite wurde in Markdown geschrieben. Bei der Umwandlung in den Editor gehen verloren: {features}. Prüfen Sie das Ergebnis vor dem Speichern.",
  "template-resolver.editor.readOnly": "Nur lesbar. Ihre Rolle erlaubt hier keine Änderungen.",
  "templateResolver.errors.patch.textAmbiguous":
    "Der Text {find} kommt {count}-mal im Block vor; verwenden Sie einen längeren Text.",
  "templateResolver.errors.patch.textSpansFormatting":
    "Der Text {find} überspannt einen Formatwechsel im Block; ersetzen Sie jeden formatierten Teil einzeln.",
  "templateResolver.errors.patch.placeholderNotReplaceable":
    "Der Platzhalter {find} lässt sich nicht als Text ersetzen; ändern Sie den Text drumherum mit einer anderen Operation oder entfernen Sie den Block.",
  "templateResolver.errors.collection.slugExists":
    "Ein Eintrag mit dem Kürzel „{detail}“ existiert bereits. Wählen Sie ein anderes.",
  "tenant.errors.cannotRemoveLastTenantAdmin":
    "Das ist der letzte Inhaber des Teams und kann nicht entfernt werden. Machen Sie zuerst eine andere Person zum Inhaber.",
  "tenant.errors.cannotDemoteLastTenantAdmin":
    "Das ist der letzte Inhaber des Teams. Machen Sie zuerst eine andere Person zum Inhaber.",
  "userDataRights.privacyCenter.subtitle":
    "Nehmen Sie Ihre Daten mit, legen Sie Ihr Konto still oder löschen Sie es.",
  "userDataRights.privacyCenter.subtitleWithoutDeletion":
    "Nehmen Sie Ihre Daten mit oder legen Sie Ihr Konto still.",
  "screen:my-mail-accounts.title": "Ihre Postfächer",
  "inboundMail.accounts.reactivateOauth.confirm":
    "Sie werden zur Anmeldeseite des Anbieters weitergeleitet. Nach der Anmeldung ruft das Postfach wieder Mails ab und behält seinen Verlauf.",
  "documentDesigner.editor.mjmlNotice.tenant":
    "Sie sehen das System-Layout. Speichern legt ein eigenes Layout für Ihre Firma an.",
  "documentDesigner.editor.origin.system":
    "Sie sehen das System-Layout. Speichern legt eine Anpassung für Ihre Firma an.",
  "documentDesigner.editor.diff.identical": "Ihr Layout entspricht dem System-Layout.",
  "documentDesigner.mail.testMail.unavailable.noAddress":
    "Für Sie ist keine E-Mail-Adresse hinterlegt, daher kann keine Test-Mail gesendet werden.",
  "documentDesigner.editor.reset.description":
    "Ihr eigenes Layout wird entfernt, danach gilt wieder das System-Layout.",
  "documentDesigner.editor.dirtySwitch.description":
    "Beim Wechsel der Layout-Art gehen Ihre ungespeicherten Änderungen verloren.",
  "documentDesigner.origin.draftBesideActive":
    "Verschickt wird Version {active}, Ihr Entwurf (Version {draft}) ist noch nicht veröffentlicht.",
  "documentDesigner.mail.origin.tenantOnly": "Diese Fassung gibt es nur bei Ihnen.",
  "documentDesigner.mail.origin.system":
    "Sie sehen die Standardfassung. Ändern Sie sie, gilt Ihre eigene Fassung.",
  "documentDesigner.mail.props.senderHintTenant":
    "Die Adresse kommt aus dem E-Mail-Versand Ihrer Firma.",
  "documentDesigner.mail.origin.copyNote":
    "Beim Kopieren einer System-Fassung kommen Bilder und Anhänge nicht mit; laden Sie sie danach neu hoch.",
  "documentDesigner.mail.origin.creating":
    "Neue Fassung für {language}. Sie wird erst mit Speichern angelegt.",
  "documentDesigner.mail.reset.description":
    "Ihre Anpassung dieser Vorlage wird in allen Sprachen entfernt. Danach gilt wieder die Standardfassung.",
  "documentDesigner.mail.discard.description": "Ihre ungespeicherten Änderungen gehen verloren.",
  "documentDesigner.mail.leave.description":
    "Speichern Sie Ihre Änderungen als Entwurf, verwerfen Sie sie oder bleiben Sie auf dieser Seite.",
  "documentDesigner.mail.testMail.ownAddress": "Ihre Adresse",
  "documentDesigner.mail.testMail.hint":
    "Versand über den normalen Zustellweg Ihrer Firma an Ihre eigene Adresse.",
  "documentDesigner.mail.testMail.sent": "Test-Mail an Ihre Adresse gesendet: {subject}",
  "documentDesigner.mail.language.scope":
    "Sie ändern nur die Mail auf {language}. Andere Sprachen behalten ihren eigenen Text.",
  "documentDesigner.mail.footer.missing":
    "„{names}“ fehlt, die Empfänger bekämen es nicht. Fügen Sie es oben über den Knopf „Platzhalter“ wieder ein, vorher geht „Veröffentlichen“ nicht.",
  "documentDesigner.mail.origin.overrides": "Sie verwenden Ihre eigene Fassung.",
  "auth.errors.tenantMismatch":
    "In einem anderen Tab arbeiten Sie inzwischen in einer anderen Verwaltung. Deshalb wurde hier nichts geladen oder gespeichert. Wechseln Sie dort zurück, dann geht es hier weiter. Beim Neuladen öffnet sich die andere Verwaltung, und ungespeicherte Eingaben gehen verloren.",
  "auth.errors.tenantMismatchNamed":
    "Dieser Tab gehört zu {current}. In einem anderen Tab arbeiten Sie inzwischen in einer anderen Verwaltung, deshalb wurde hier nichts geladen oder gespeichert. Wechseln Sie dort zu {current} zurück, dann geht es hier mit Ihren Eingaben weiter. Beim Neuladen gehen sie verloren.",
  "auth.linkedTenant.body":
    "Sie arbeiten gerade in {current}. Zum Öffnen wechseln Sie die Verwaltung.",
  "auth.linkedTenant.bodyUnnamed": "Zum Öffnen wechseln Sie die Verwaltung.",
  "auth.linkedTenant.switchFailed":
    "Der Wechsel hat nicht geklappt. Versuchen Sie es bitte noch einmal.",
  "auth.errors.accountRestricted":
    "Konto nach Art. 18 DSGVO eingeschränkt. Heben Sie die Einschränkung auf, um sich wieder anzumelden.",
  "auth.errors.invalidInviteToken":
    "Diese Einladung ist abgelaufen, wurde zurückgezogen oder schon benutzt. Bitten Sie die Person, die Sie eingeladen hat, um eine neue.",
  "auth.join.intro": "Fragen Sie an, um bei {company} dabei zu sein.",
  "auth.join.done":
    "Danke. Sobald {company} Sie hereinlässt, bekommen Sie eine E-Mail mit Ihrem Zugang.",
  "auth.joinLink.hint": "Wer ihn öffnet, fragt an. Sie entscheiden, wer hereinkommt.",
  "auth.joinLink.shareText": "Tragen Sie sich hier ein, dann lasse ich Sie herein: {url}",
  "auth.errors.invalidJoinLink":
    "Dieser Link funktioniert nicht mehr. Bitte fragen Sie nach einem neuen.",
  "auth.mail.joinRequest.action": "Öffnen Sie die Team-Seite, um die Person hereinzulassen.",
  "tenant.members.joinLink.webOnly": "Den Einladungslink verwalten Sie in der Web-App.",
  "auth.errors.invalidResetToken":
    "Der Link zum Festlegen Ihres Passworts ist abgelaufen oder wurde schon benutzt.",
  "auth.errors.invalidUnlockToken":
    "Der Entsperren-Link ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an.",
  "auth.errors.signupEmailAlreadyRegistered":
    "Für diese E-Mail-Adresse existiert bereits ein Konto. Bitte loggen Sie sich ein oder setzen Sie Ihr Passwort zurück.",
  "auth.forgotPassword.intro":
    "Geben Sie Ihre E-Mail-Adresse ein. Falls ein Konto existiert, schicken wir Ihnen einen Link, mit dem Sie ein neues Passwort festlegen.",
  "auth.forgotPassword.successBody":
    "Falls die E-Mail in unserem System existiert, ist eine Nachricht mit einem Link für ein neues Passwort unterwegs. Bitte schauen Sie in Ihren Posteingang.",
  "auth.forgotPassword.firstSuccessBody":
    "Falls die E-Mail in unserem System existiert, ist eine Nachricht mit einem Link zum Festlegen Ihres Passworts unterwegs. Bitte schauen Sie in Ihren Posteingang.",
  "auth.forgotPassword.firstIntro":
    "Geben Sie Ihre E-Mail-Adresse ein. Falls ein Konto existiert, schicken wir Ihnen einen Link zum Festlegen Ihres Passworts.",
  "auth.inviteAccept.intro": "Sie wurden in einen Arbeitsbereich eingeladen.",
  "auth.inviteAccept.loggedInAs":
    "Sie sind als {email} angemeldet. Klicken Sie auf „Annehmen“, um Mitglied zu werden.",
  "auth.login.resendRateLimited": "Bitte warten Sie kurz und versuchen Sie es erneut.",
  "auth.login.resendSuccess": "Wir haben Ihnen eine neue Bestätigungs-Mail geschickt.",
  "auth.login.sessionEnded": "Ihre Sitzung wurde beendet. Bitte melden Sie sich erneut an.",
  "auth.mail.activation.consentNote":
    "Sie haben zugestimmt, Tipps und Angebote per Mail zu bekommen. Abmelden können Sie sich in jeder dieser Mails.",
  "auth.mail.activation.ignore":
    "Falls Sie sich nicht registriert haben, können Sie diese E-Mail ignorieren. Es wird kein Account erstellt, solange Sie den Link nicht öffnen.",
  "auth.mail.activation.intro":
    "klicken Sie auf den Knopf, um Ihr Konto zu aktivieren. Im nächsten Schritt setzen Sie Ihr Passwort.",
  "auth.mail.initialPassword.expiry":
    "Der Link ist {duration} gültig (bis {when}). Danach fordern Sie über „Passwort vergessen?“ auf der Anmeldeseite einen neuen an.",
  "auth.mail.initialPassword.ignore":
    "Falls Sie dieses Konto nicht erwartet haben, können Sie diese E-Mail ignorieren.",
  "auth.mail.initialPassword.intro": "Über den Knopf legen Sie Ihr Passwort fest:",
  "auth.mail.initialPassword.subject": "Ihr Zugang: Passwort festlegen",
  "auth.mail.initialPassword.appLine": "Für Sie wurde ein Zugang zu {app} angelegt.",
  "auth.mail.initialPassword.subjectApp": "Ihr Zugang zu {app}: Passwort festlegen",
  "auth.mail.invite.ignore":
    "Falls Sie diese Einladung nicht erwartet haben, können Sie diese E-Mail ignorieren.",
  "auth.mail.invite.intro": "Sie wurden in einen Arbeitsbereich eingeladen.",
  "auth.login.codeFromLink": "Code aus Ihrer E-Mail übernommen.",
  "auth.login.codeEnter":
    "Sie haben den Link auf einem anderen Gerät geöffnet. Geben Sie zur Sicherheit den Code aus der E-Mail ein.",
  "auth.mail.loginCode.ignore":
    "Wenn Sie sich nicht anmelden wollten, können Sie diese E-Mail ignorieren. Geben Sie den Code an niemanden weiter.",
  "auth.mail.loginCode.intro": "Mit diesem Code melden Sie sich an:",
  "auth.mail.loginCode.subject": "{code} ist Ihr Anmeldecode",
  "auth.mail.emailChanged.footer":
    "Sie bekommen diese E-Mail, weil diese Adresse bisher zu einem Konto gehörte.",
  "auth.mail.emailChanged.ignore":
    "Wenn Sie das nicht waren, hat jemand anderes Zugriff auf Ihr Konto. Melden Sie sich sofort beim Betreiber der App.",
  "auth.mail.emailChanged.intro":
    "Ihr Konto hat jetzt eine andere E-Mail-Adresse. Mit dieser hier können Sie sich nicht mehr anmelden.",
  "auth.mail.emailChanged.subject": "Ihre E-Mail-Adresse wurde geändert",
  "auth.mail.emailChange.expiry":
    "Der Link ist {duration} gültig (bis {when}). Bis Sie ihn öffnen, gilt weiter die alte Adresse.",
  "auth.mail.emailChange.footer":
    "Sie bekommen diese E-Mail, weil diese Adresse als neue Adresse eines Kontos eingetragen wurde.",
  "auth.mail.emailChange.ignore":
    "Wenn Sie das nicht waren, öffnen Sie den Link nicht. Dann ändert sich nichts.",
  "auth.mail.emailChange.intro":
    "diese Adresse wurde als neue E-Mail-Adresse eines Kontos eingetragen. Klicken Sie auf den Knopf, dann gilt sie ab sofort.",
  "auth.mail.emailChange.subject": "Bestätigen Sie Ihre neue E-Mail-Adresse",
  "auth.mail.reset.ignore":
    "Falls Sie das nicht angefordert haben, können Sie diese E-Mail ignorieren. Ihr Passwort bleibt gleich.",
  "auth.mail.reset.intro": "über den Knopf legen Sie ein neues Passwort fest.",
  "auth.mail.reset.subjectApp": "Neues Passwort für {app} festlegen",
  "auth.mail.unlock.ignore":
    "Sie waren das nicht? Dann hat jemand falsche Passwörter für Ihr Konto eingegeben. Zur Sicherheit: Legen Sie auf der Anmeldeseite über „Passwort vergessen?“ ein neues Passwort fest.",
  "auth.mail.unlock.intro":
    "Ihr Konto wurde nach mehreren fehlgeschlagenen Anmeldeversuchen vorübergehend gesperrt. Klicken Sie auf den Knopf, um es sofort zu entsperren.",
  "auth.mail.verify.ignore":
    "Falls Sie dieses Konto nicht angelegt haben, können Sie diese E-Mail ignorieren.",
  "auth.mail.verify.intro": "bitte bestätigen Sie Ihre E-Mail-Adresse, um Ihr Konto zu aktivieren:",
  "auth.mfa.disable.description":
    "Bestätigen Sie mit einem Code aus Ihrer Authenticator-App oder einem Wiederherstellungscode. Ihr Konto ist danach nur noch durch Ihr Passwort geschützt.",
  "auth.mfa.enable.appHint":
    "Installieren Sie eine Authenticator-App auf Ihrem Handy, zum Beispiel Google Authenticator oder 1Password. Sie zeigt alle 30 Sekunden einen neuen Code mit sechs Ziffern.",
  "auth.mfa.enable.connectHint":
    "Scannen Sie dieses Bild mit der App. Geben Sie dann den Code ein, den die App anzeigt.",
  "auth.mfa.enable.done":
    "Der zweite Schritt ist eingeschaltet. Ab jetzt brauchen Sie beim Anmelden auch den Code aus Ihrer App.",
  "auth.mfa.enable.intro": "Danach reicht Ihr Passwort allein nicht mehr.",
  "auth.mfa.enable.noScan": "Scannen geht nicht? Tippen Sie diesen Schlüssel in die App:",
  "auth.mfa.enable.recoveryHint":
    "Speichern Sie diese Codes an einem sicheren Ort. Sie werden nur dieses eine Mal angezeigt und erlauben Ihnen den Zugriff, falls Sie Ihr Gerät verlieren.",
  "auth.mfa.regenerate.description":
    "Bestätigen Sie mit einem Code aus Ihrer Authenticator-App. Alle bisherigen Wiederherstellungscodes werden sofort ungültig.",
  "auth.mfa.regenerate.newCodesHint":
    "Speichern Sie diese Codes an einem sicheren Ort. Die alten Codes funktionieren ab sofort nicht mehr.",
  "auth.mfa.regenerate.newCodesTitle": "Ihre neuen Wiederherstellungscodes",
  "auth.mfa.errors.resetNeedsOwnMfa":
    "Zum Zurücksetzen braucht Ihr eigenes Konto eine Authenticator-App. Richten Sie sie ein (einen aktiven E-Mail-Code vorher ausschalten) und versuchen Sie es erneut.",
  "auth.mfa.setup.subtitle":
    "Ihr Konto braucht bei der Anmeldung einen zweiten Schritt. Wählen Sie, wie Sie ihn bekommen.",
  "auth.mfa.verify.recoverySubtitle":
    "Geben Sie einen der Wiederherstellungscodes ein, die Sie beim Einrichten gespeichert haben.",
  "auth.mfa.verify.subtitle":
    "Öffnen Sie die Authenticator-App auf Ihrem Handy und geben Sie den 6-stelligen Code ein. Kein Handy zur Hand? Nehmen Sie einen Wiederherstellungscode.",
  "auth.requestUnlock.intro":
    "Geben Sie Ihre E-Mail-Adresse ein. Falls Ihr Konto gesperrt ist, schicken wir Ihnen einen Entsperren-Link. Die Sperre endet auch von selbst. Ein neues Passwort legen Sie auf der Anmeldeseite über „Passwort vergessen?“ fest.",
  "auth.requestUnlock.successBody":
    "Falls die E-Mail in unserem System existiert und gesperrt ist, ist eine Nachricht mit einem Entsperren-Link unterwegs. Bitte schauen Sie in Ihren Posteingang.",
  "auth.resetPassword.intro": "Danach melden Sie sich mit dem neuen Passwort an.",
  "auth.resetPassword.successBody": "Sie können sich jetzt mit Ihrem neuen Passwort anmelden.",
  "auth.signup.intro":
    "Geben Sie Ihre E-Mail-Adresse ein. Wir schicken Ihnen einen Aktivierungs-Link, mit dem Sie Ihr Passwort setzen.",
  "auth.signup.successBody":
    "Wir haben einen Aktivierungs-Link an {email} geschickt. Klicken Sie ihn an, um Ihr Passwort zu setzen und sich einzuloggen.",
  "auth.signupComplete.activated": "Ihr Konto ist jetzt aktiv und Sie sind angemeldet.",
  "auth.signupComplete.activatedMfaPending":
    "Ihr Konto ist aktiv. Melden Sie sich an, um die Bestätigung in zwei Schritten einzurichten.",
  "auth.passkey.errors.invalidChallenge":
    "Die Passkey-Anfrage ist abgelaufen. Bitte versuchen Sie es erneut.",
  "auth.signup.introPasswordless":
    "Geben Sie Ihre E-Mail-Adresse ein. Wir schicken Ihnen einen Link, mit dem Sie Ihr Konto bestätigen.",
  "auth.signup.successBodyPasswordless":
    "Wir haben einen Link an {email} geschickt. Klicken Sie ihn an, um Ihr Konto zu bestätigen und sich einzuloggen.",
  "auth.passkey.mail.added.intro": "Ihrem Konto wurde ein neuer Passkey hinzugefügt: {passkeyName}",
  "auth.passkey.mail.added.ignore":
    "Sie waren das nicht? Melden Sie sich an und prüfen Sie unter Konto & Sicherheit Ihre Geräte und Passkeys. Ändern Sie außerdem Ihr Passwort.",
  "auth.passkey.errors.emailNotVerified":
    "Bestätigen Sie zuerst Ihre E-Mail-Adresse, bevor Sie einen Passkey hinzufügen.",
  "auth.passkey.list.delete.confirm":
    "Passkey „{name}“ löschen? Sie können sich mit diesem Passkey nicht mehr anmelden. Zur Sicherheit werden Sie auf Ihren anderen Geräten abgemeldet.",
  "auth.passkey.list.description":
    "Melden Sie sich ohne Passwort mit Fingerabdruck, Gesicht oder Geräte-PIN an. Mit einem Passkey brauchen Sie bei der Anmeldung keinen zusätzlichen Code.",
  "auth.signupComplete.intro":
    "Wählen Sie ein Passwort mit mindestens 8 Zeichen für Ihren neuen Account.",
  "auth.unlockAccount.errorBody":
    "Dieser Link ist abgelaufen oder wurde schon benutzt. Auf der Anmeldeseite können Sie einen neuen anfordern.",
  "auth.unlockAccount.successBody":
    "Ihr Konto ist wieder entsperrt. Sie können sich jetzt anmelden.",
  "auth.confirmEmailChange.errorBody":
    "Dieser Link ist abgelaufen oder wurde schon benutzt. Ihre alte Adresse gilt weiter. Fordern Sie die Änderung in Ihrem Konto noch einmal an.",
  "auth.confirmEmailChange.retryBody":
    "Die Verbindung ist abgebrochen oder der Server hat nicht geantwortet. Der Link kann noch gültig sein, versuchen Sie es einfach noch einmal.",
  "auth.confirmEmailChange.signInBody":
    "Melden Sie sich in dem Konto an, dessen E-Mail-Adresse Sie ändern wollen, noch mit der alten Adresse. Danach gilt die neue.",
  "auth.confirmEmailChange.successBody":
    "Sie sind angemeldet. Ab jetzt melden Sie sich mit {email} an.",
  "auth.confirmEmailChange.successTitle": "Ihre neue E-Mail-Adresse gilt",
  "auth.verifyEmail.errorBody":
    "Dieser Link ist abgelaufen oder wurde schon benutzt. Melden Sie sich an, dann bieten wir Ihnen einen neuen an.",
  "auth.verifyEmail.successBody":
    "Ihre E-Mail-Adresse ist bestätigt. Sie sind noch nicht angemeldet.",
  "billing-foundation.cancel.effectiveUnknown":
    "Den Wirksamkeitszeitpunkt bestätigen wir Ihnen per E-Mail.",
  "billing-foundation.cancel.emailConfirmation": "Sie erhalten eine Bestätigung per E-Mail.",
  "billing-foundation.cancel.receivedAt": "Ihre Erklärung ist am {date} bei uns eingegangen.",
  "billing-foundation.errors.planDoesNotFit":
    "Sie nutzen {used} {label}, dieser Tarif erlaubt {limit}.",
  "billing-foundation.plans.blockedByStockCap":
    "Sie nutzen {used} {label}, dieser Tarif erlaubt {limit}.",
  "billing-foundation.plans.overLimit":
    "Ihre Nutzung übersteigt die Grenzen Ihres aktuellen Tarifs. Neues anlegen ist gesperrt, bis Sie die Nutzung verringern oder in einen größeren Tarif wechseln.",
  "billing-foundation.consent.cancelAnytime":
    "Sie können jederzeit zum Ende des laufenden Zeitraums kündigen.",
  "billing-foundation.consent.renews.day": "Verlängert sich täglich, bis Sie kündigen.",
  "billing-foundation.consent.renews.month": "Verlängert sich monatlich, bis Sie kündigen.",
  "billing-foundation.consent.renews.week": "Verlängert sich wöchentlich, bis Sie kündigen.",
  "billing-foundation.consent.renews.year": "Verlängert sich jährlich, bis Sie kündigen.",
  "billing-foundation.consent.renewsEvery.day":
    "Verlängert sich alle {count} Tage, bis Sie kündigen.",
  "billing-foundation.consent.renewsEvery.month":
    "Verlängert sich alle {count} Monate, bis Sie kündigen.",
  "billing-foundation.consent.renewsEvery.week":
    "Verlängert sich alle {count} Wochen, bis Sie kündigen.",
  "billing-foundation.consent.renewsEvery.year":
    "Verlängert sich alle {count} Jahre, bis Sie kündigen.",
  "billing-foundation.errors.consentRequired":
    "Bestätigen Sie beide Zustimmungen, bevor Sie fortfahren.",
  "billing-foundation.errors.consentTextOutdated":
    "Der Zustimmungstext hat sich geändert. Laden Sie die Seite neu und bestätigen Sie erneut.",
  "billing-foundation.errors.termsUnavailable":
    "Die AGB sind vorübergehend nicht verfügbar. Bitte versuchen Sie es später erneut.",
  "billing-foundation.plans.cancelScheduled": "Ihr Tarif {plan} endet am {date}.",
  "billing-foundation.plans.subscriptionPending": "Ihr Tarifwechsel wird gerade verarbeitet.",
  "custom-fields.errors.changedMeanwhile":
    "Jemand anderes hat ein Custom-Feld inzwischen geändert. Prüfen Sie die Werte und speichern Sie erneut, um Ihren zu übernehmen.",
  "custom-fields.form.createMode": "Speichern Sie zuerst den Eintrag, um Custom-Felder zu setzen.",
  "dispatcher.errors.network":
    "Netzwerkfehler. Bitte überprüfen Sie Ihre Verbindung und versuchen Sie es erneut.",
  "dispatcher.errors.submit-unanswered":
    "Keine Antwort vom Server. Vielleicht ist es schon angekommen. Lassen Sie das Formular offen und senden Sie es in den nächsten 15 Minuten unverändert noch einmal ab, dann wird es nicht doppelt gespeichert.",
  "errors.access.denied": "Dazu haben Sie keine Berechtigung.",
  "errors.demoReadOnly": "Diese Live-Demo ist schreibgeschützt.",
  "errors.download.urlMissing": "Download nicht verfügbar. Bitte versuchen Sie es erneut.",
  "errors.internal": "Etwas ist schiefgegangen. Bitte versuchen Sie es später erneut.",
  "errors.rate_limited": "Zu viele Anfragen. Bitte versuchen Sie es in Kürze erneut.",
  "errors.rate_limit_unavailable":
    "Die Anfragenbegrenzung ist vorübergehend nicht verfügbar. Bitte versuchen Sie es in Kürze erneut.",
  "folders.section.createMode": "Speichern Sie zuerst den Eintrag, um einen Ordner zu wählen.",
  "gdpr.mail.deletionExecuted.intro":
    "Ihr {app}-Konto und die zugehörigen personenbezogenen Daten wurden am {when} gelöscht. Diese Aktion ist endgültig.",
  "gdpr.mail.deletionExecuted.notYou":
    "Sie waren das nicht? Melden Sie sich sofort beim Betreiber von {app}.",
  "gdpr.mail.deletionExecuted.subject": "{app}: Ihr Konto wurde gelöscht",
  "gdpr.mail.notYou":
    "Nicht selbst angefordert? Dann kann ein Admin das für Sie getan haben. Wenn Sie unsicher sind, prüfen Sie unter Konto & Sicherheit Ihre Anmeldedaten und Geräte.",
  "gdpr.mail.deletionRequested.cancel":
    "Falls Sie das nicht angefordert haben, brechen Sie die Löschung mit dem Knopf unten ab, bevor die Frist abläuft. Prüfen Sie danach unter Konto & Sicherheit Ihre Anmeldedaten und Geräte.",
  "gdpr.mail.deletionRequested.cancelSignIn":
    "Falls Sie das nicht angefordert haben, melden Sie sich an und brechen Sie die Löschung in den Kontoeinstellungen ab, bevor die Frist abläuft. Prüfen Sie danach unter Konto & Sicherheit Ihre Anmeldedaten und Geräte.",
  "gdpr.mail.deletionRequested.intro":
    "wir haben Ihren Antrag zur Löschung Ihres {app}-Kontos erhalten. Ihr Konto und die zugehörigen Daten werden am {when} endgültig gelöscht.",
  "gdpr.mail.deletionRequested.subject": "{app}: Löschung Ihres Kontos angefordert",
  "gdpr.mail.deletionVerification.ignore":
    "Falls Sie das nicht angefordert haben, ignorieren Sie diese E-Mail. Ihr Konto bleibt bestehen.",
  "gdpr.mail.deletionVerification.intro":
    "wir haben eine Anfrage erhalten, Ihr {app}-Konto zu löschen. Wenn sie von Ihnen kommt, bestätigen Sie sie mit dem Knopf unten.",
  "gdpr.mail.deletionVerification.consequences":
    "Nach Ihrer Bestätigung haben Sie mindestens {days} Tage Zeit, die Löschung abzubrechen. Danach werden Ihr Konto und seine Daten endgültig gelöscht.",
  "gdpr.mail.exportFailed.intro":
    "Ihr Datenexport für {app} konnte leider nicht erstellt werden. Bitte fordern Sie den Export erneut an.",
  "gdpr.mail.exportFailed.subject": "{app}: Ihr Datenexport ist fehlgeschlagen",
  "gdpr.mail.exportReady.intro":
    "Ihr Datenexport für {app} ist fertig. Klicken Sie auf den Knopf, um ihn herunterzuladen.",
  "gdpr.mail.exportReady.subject": "{app}: Ihr Datenexport ist bereit",
  "inactivity.mail.warning.after":
    "Auch nach dem Löschantrag können Sie die Löschung bis zum Ende der Wartefrist in den Kontoeinstellungen abbrechen.",
  "inactivity.mail.warning.intro":
    "in Ihrem {app}-Konto {account} hat sich lange niemand angemeldet. Bleibt das so, beantragen wir am {when} die Löschung des Kontos mit allen Daten.",
  "inactivity.mail.warning.keep":
    "Wenn Sie das Konto behalten möchten, melden Sie sich an oder klicken Sie auf den Knopf. Dann beginnt die Frist neu.",
  "inactivity.mail.warning.subject": "{app}: Löschantrag für Ihr Konto {account} am {when}",
  "config.settings.audience.user": "Gilt nur für Sie.",
  "config.settings.extensionSelectorHint":
    "Wählen Sie einen Anbieter. Seine Einstellungen erscheinen darunter und werden mit ihm gespeichert.",
  "kumiko.config.cascade.origin.user": "Von Ihnen gesetzt. Standard ist {value}.",
  "kumiko.config.cascade.originNoDefault.user": "Von Ihnen gesetzt.",
  "kumiko.config.source.user": "Ihr Wert",
  "kumiko.drawer.discard.body": "Ihre Eingaben in diesem Formular gehen verloren.",
  "kumiko.field.reference-created-no-id":
    "Der Eintrag wurde angelegt, aber nicht automatisch ausgewählt. Bitte wählen Sie ihn manuell aus.",
  "kumiko.pwa.install-hint":
    "Installieren Sie diese App auf Ihrem Gerät, dann öffnet sie sich wie jede andere App.",
  "kumiko.pwa.install-hint-ios":
    "Zum Installieren tippen Sie auf Teilen und dann auf „Zum Home-Bildschirm“.",
  "kumiko.form.draft.resume-multiple":
    "Mehrere offene Entwürfe für dieses Formular gefunden. Welchen möchten Sie fortsetzen?",
  "kumiko.form.draft.resume-single":
    "Ein offener Entwurf für dieses Formular gefunden. Möchten Sie ihn fortsetzen?",
  "kumiko.form.unsavedChangesActionConfirm":
    "Ungespeicherte Änderungen in diesem Formular gehen verloren, wenn Sie fortfahren.",
  "kumiko.form.live.changed": "Inzwischen geändert: {fields}. Ihre Eingaben sind noch da.",
  "kumiko.form.live.changedNotSaved":
    "Noch nicht gespeichert. Inzwischen geändert: {fields}. Ihre Eingaben sind noch da.",
  "kumiko.form.live.chooseFirst": "Bitte wählen Sie erst, welcher Wert gilt: {fields}.",
  "kumiko.form.live.deleted":
    "Dieser Eintrag wurde inzwischen gelöscht. Speichern geht nicht mehr, Ihre Eingaben stehen noch hier.",
  "kumiko.form.live.locked":
    "Dieser Eintrag wurde inzwischen gesperrt. Speichern geht nicht mehr, Ihre Eingaben stehen noch hier.",
  "kumiko.form.live.mineApplies": "Beim Speichern gilt Ihr Wert.",
  "notesHistory.section.createMode": "Speichern Sie zuerst den Eintrag, um Notizen anzulegen.",
  "rateLimiting.errors.bucketOutsideTenant":
    "Sie können nur Rate-Limit-Buckets Ihrer eigenen Firma oder Ihres Benutzers einsehen.",
  "screen:my-sessions.title": "Angemeldete Geräte",
  "sessions.mine.description":
    "Geräte, auf denen Sie gerade angemeldet sind. Fremde Geräte melden Sie hier ab.",
  "profile.danger.dialogDescription":
    "Nach Ablauf der Frist werden Ihre Daten endgültig gelöscht. Bis dahin können Sie die Löschung abbrechen.",
  "profile.danger.explainer":
    "Ihr Konto wird nach einer Frist endgültig gelöscht. Bis dahin können Sie die Löschung jederzeit abbrechen.",
  "profile.email.rule":
    "Wir schicken einen Link an die neue Adresse. Sie gilt, sobald Sie ihn öffnen.",
  "profile.email.success":
    "Wir haben Ihnen eine Mail an die neue Adresse geschickt. Klicken Sie den Link darin, dann gilt sie.",
  "profile.errors.emailUnchanged": "Das ist bereits Ihre E-Mail-Adresse.",
  "tags.section.createMode": "Speichern Sie zuerst den Eintrag, um Tags zu setzen.",
  "userDataRights.deletion.cancel.intro":
    "Mit dem Abbrechen wird die geplante Löschung gestoppt und Ihr Konto bleibt bestehen.",
  "userDataRights.deletion.cancel.missingToken":
    "Kein Token im Link gefunden. Bitte öffnen Sie den Link aus der E-Mail erneut.",
  "userDataRights.deletion.cancel.successBody":
    "Ihr Konto bleibt bestehen. Sie können sich wieder anmelden.",
  "userDataRights.deletion.consequences.dateIfToday":
    "Bestätigen Sie heute, wird Ihr Konto am {date} gelöscht. Bis dahin können Sie abbrechen.",
  "userDataRights.deletion.consequences.afterGrace":
    "Ihr Konto wird nach einer Frist gelöscht. Bis dahin können Sie abbrechen.",
  "userDataRights.deletion.consequences.removedAccount":
    "Ihr Name, Ihre E-Mail-Adresse und Ihr Passwort",
  "userDataRights.deletion.consequences.removedSignIn": "Die Anmeldung auf allen Ihren Geräten",
  "userDataRights.deletion.consequences.removedContent":
    "Inhalte, die immer nur Ihnen gehört haben",
  "userDataRights.deletion.consequences.keptShared":
    "Was Sie mit anderen teilen, etwa ein Team und seine Inhalte",
  "userDataRights.deletion.consequences.keptSubscription":
    "Ein bezahltes Abo endet dadurch nicht. Kündigen Sie es zuerst.",
  "userDataRights.deletion.consequences.secondMail":
    "Nach dem Bestätigen kommt eine zweite E-Mail. Darin steht, wie Sie abbrechen.",
  "userDataRights.deletion.consequences.export":
    "Sie möchten etwas mitnehmen? Melden Sie sich vor dem Bestätigen an und fordern Sie eine Kopie Ihrer Daten an.",
  "userDataRights.deletion.consequences.kept": "Es wurde nichts gelöscht. Ihr Konto bleibt.",
  "userDataRights.deletion.confirm.intro": "Lesen Sie vor dem Bestätigen, was dann passiert.",
  "userDataRights.deletion.confirm.invalidToken":
    "Der Link ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an.",
  "userDataRights.deletion.confirm.missingToken":
    "Kein Token im Link gefunden. Bitte öffnen Sie den Link aus der E-Mail erneut.",
  "userDataRights.deletion.confirm.successBody":
    "Ihr Konto wird nach Ablauf der Frist gelöscht. Bis dahin können Sie abbrechen: In der E-Mail, die Sie gerade bekommen, steht wie.",
  "userDataRights.deletion.request.title": "Ihr Konto löschen",
  "userDataRights.deletion.request.intro":
    "Sie bekommen einen Link per E-Mail. Dort sehen Sie, was passiert, und bestätigen. Vorher passiert nichts.",
  "userDataRights.deletion.request.successBody":
    "Falls die E-Mail in unserem System existiert, ist eine Nachricht mit einem Bestätigungs-Link unterwegs. Bitte schauen Sie in Ihren Posteingang.",
  "userDataRights.errors.download.expired":
    "Ihr Download ist abgelaufen. Bitte fordern Sie einen neuen Export an.",
  "userDataRights.errors.download.signedUrlNotSupported":
    "Der Download ist derzeit nicht möglich. Wir wurden bereits informiert, bitte versuchen Sie es später erneut.",
  "userDataRights.errors.download.unavailable":
    "Der Export ist noch nicht fertig oder fehlgeschlagen. Bitte prüfen Sie den Status.",
  "userDataRights.privacyCenter.deletion.dialogDescription":
    "Ihr Konto wird nach einer Frist gelöscht, bis dahin können Sie abbrechen. Gelöscht werden Name, E-Mail-Adresse, Passwort und Inhalte, die immer nur Ihnen gehört haben. Was Sie mit anderen teilen, bleibt. Ein bezahltes Abo endet dadurch nicht. Sie bekommen eine E-Mail, in der steht, wie Sie abbrechen.",
  "userDataRights.privacyCenter.deletion.explainer":
    "Ihr Konto wird nach einer Frist gelöscht, bis dahin können Sie abbrechen. Gelöscht werden Name, E-Mail-Adresse, Passwort und Inhalte, die immer nur Ihnen gehört haben. Was Sie mit anderen teilen, bleibt. Ein bezahltes Abo endet dadurch nicht.",
  "userDataRights.privacyCenter.deletion.short":
    "Ihr Konto wird nach einer Frist gelöscht, bis dahin können Sie abbrechen. Vorher sehen Sie alle Folgen.",
  "userDataRights.privacyCenter.export.failed":
    "Die letzte Export-Erstellung ist fehlgeschlagen. Sie können es erneut versuchen.",
  "userDataRights.privacyCenter.export.intro":
    "Eine Kopie Ihrer Daten als ZIP-Datei. Wir stellen sie im Hintergrund zusammen, dann können Sie sie hier herunterladen.",
  "userDataRights.privacyCenter.export.pending":
    "Ihr Export wird erstellt. Bitte später erneut schauen.",
  "userDataRights.privacyCenter.export.ready": "Ihr Export ist fertig.",
  "userDataRights.privacyCenter.restriction.dialogDescription":
    "Es wird nichts gelöscht. Sie werden sofort abgemeldet und kommen erst wieder hinein, wenn der Support Ihr Konto öffnet. Was Sie mit anderen teilen, läuft weiter.",
  "userDataRights.privacyCenter.restriction.explainer":
    "Für eine Pause, ohne etwas zu löschen: Sie werden abgemeldet und kommen erst wieder hinein, wenn der Support Ihr Konto öffnet. Was Sie mit anderen teilen, läuft weiter.",
  "userDataRights.members.delete.confirm":
    "Das Konto wird nach der Wartefrist gelöscht. Die Person bekommt eine Mail und kann die Löschung bis dahin abbrechen. Ist sie auch in einer anderen Firma Mitglied, geht das nicht; entfernen Sie sie dann nur aus dem Team.",
  "userDataRights.members.errors.memberOfOtherTenants":
    "Die Person ist auch in einer anderen Firma Mitglied, das Konto lässt sich daher nicht löschen. Entfernen Sie sie stattdessen aus dem Team.",
  "userDataRights.members.errors.restrictedMember":
    "Das Konto ist eingeschränkt. Heben Sie die Einschränkung zuerst auf, dann können Sie es löschen.",
  "userDataRights.members.export.confirm":
    "Die Person bekommt eine Mail mit einem Download-Link zu allen Daten, die die App über sie gespeichert hat. Sie selbst sehen die Daten nicht.",
  "userDataRights.members.restrict.confirm":
    "Die Person wird abgemeldet und kann sich nicht mehr anmelden; ihre Daten werden nicht mehr verarbeitet oder geändert, bis Sie die Einschränkung aufheben.",
  "pat.created.hint": "Kopieren Sie den Token jetzt, später sehen Sie ihn nicht mehr.",
  "pat.created.help.token":
    "Behandeln Sie ihn wie ein Passwort: Bewahren Sie ihn in einem Passwortmanager auf und teilen Sie ihn auch nur darüber, nie per Mail oder Chat. Widerrufen können Sie ihn jederzeit unter „Meine Tokens“.",
  "pat.created.help.address":
    "Tragen Sie diese Adresse und den Token in Ihrem KI-Werkzeug ein. Fragt es nach der Art der Anmeldung, wählen Sie „Bearer“.",
  "pat.create.description.mcp":
    "Ein Token ist ein geheimer Schlüssel für ein KI-Werkzeug wie Claude oder n8n. Das Werkzeug meldet sich damit an, ohne Ihr Passwort zu kennen, und handelt in Ihrem Namen. Sie können ihn jederzeit widerrufen.",
  "pat.create.description.api":
    "Ein Token ist ein geheimer Schlüssel für ein Programm oder Skript. Es meldet sich damit an, ohne Ihr Passwort zu kennen, und handelt in Ihrem Namen. Sie können ihn jederzeit widerrufen.",
  "pat.create.description.both":
    "Ein Token ist ein geheimer Schlüssel für ein KI-Werkzeug, ein Programm oder ein Skript. Es meldet sich damit an, ohne Ihr Passwort zu kennen, und handelt in Ihrem Namen. Sie können ihn jederzeit widerrufen.",
  "pat.create.help.name":
    "Daran erkennen Sie ihn später in der Liste, zum Beispiel der Name des Programms.",
  "kumiko.list.empty.hint": "Legen Sie den ersten an, um loszulegen.",
  "kumiko.list.no-results.hint":
    "Prüfen Sie die Schreibweise oder versuchen Sie einen anderen Begriff.",
  "kumiko.form.discard.unsavedBody": "Ihre Änderungen gehen verloren.",
  "kumiko.dashboard.record.missing":
    "Öffnen Sie diese Seite über einen Datensatz, um das Dashboard zu sehen.",
  "kumiko.screen-access-denied.title": "Sie haben keinen Zugriff auf diese Seite.",
  "kumiko.screen-missing.contact":
    "Brauchen Sie sie, fragen Sie die Person, die bei Ihnen die Konten verwaltet.",
  "kumiko.screen-missing.hint":
    "Entweder ist sie für Ihr Konto nicht freigeschaltet oder es gibt sie nicht mehr.",
  "auth.mfa.setup.intro":
    "Scannen Sie den QR-Code mit einer Authenticator-App wie Google Authenticator oder 1Password.",
  "mail-foundation.provider.description":
    "Wer Ihre E-Mails verschickt. Ohne eigenen Mailserver kommen sie von der Adresse dieses Dienstes. Für Ihren eigenen brauchen Sie Adresse, Port, Benutzername, Passwort und eine Absenderadresse.",
  "mail-transport-smtp.settings.description":
    "Die Zugangsdaten bekommen Sie von Ihrem Mail-Anbieter, zum Beispiel Brevo, Postmark, Amazon SES oder Ihrem eigenen Server.",
  "mail-transport-smtp.port.description":
    "Meist 587. Nehmen Sie 465, wenn Ihr Anbieter SSL/TLS verlangt.",
  "mail-transport-smtp.from.description":
    "Das sehen Empfänger als Absender, z. B. status@example.com. Mit Name so: Beispiel Team <status@example.com>. Ihr Anbieter muss die Adresse erlauben.",
  "tier-admin.explainer":
    "Weisen Sie einem Mandanten ein Tier ohne Kauf zu. Die manuelle Zuweisung bleibt bestehen, auch wenn sich die Abrechnung später automatisch aktualisiert.",
  "inboundMail.imap.connect.errors.hostUnreachable":
    "Der IMAP-Server ist nicht erreichbar oder nicht erlaubt. Prüfen Sie den Servernamen.",
  "inboundMail.imap.connect.errors.loginRejected":
    "Der IMAP-Server hat die Anmeldung abgelehnt. Prüfen Sie Benutzername und Passwort.",
  "inboundMail.imap.connect.errors.tlsFailed":
    "Die verschlüsselte Verbindung ist fehlgeschlagen. Prüfen Sie, ob der Port der IMAPS-Port ist (meist 993).",
  "inboundMail.imap.connect.errors.connectFailed":
    "Keine Verbindung zum IMAP-Server. Prüfen Sie Servernamen und Port.",
  "inboundMail.imap.connect.outgoingHint":
    "Antworten gehen von dieser Adresse über Ihren eigenen Mailserver raus, mit demselben Benutzernamen und Passwort. Lassen Sie das Feld leer, wenn der Server wie der IMAP-Server heißt, nur mit smtp. statt imap. Meist 587, auch wenn Ihr Anbieter 465/SSL nennt. Port 465 bedeutet SSL/TLS, jeder andere Port STARTTLS.",
  "inboundMail.imap.connect.errors.smtpHostUnreachable":
    "Empfang ok, Senden geht nicht: Der Postausgangsserver ist nicht erreichbar oder nicht erlaubt. Prüfen Sie seinen Namen.",
  "inboundMail.send.errors.notConfigured":
    "Senden ist für dieses Postfach nicht eingerichtet. Verbinden Sie das Postfach erneut mit seinem Postausgangsserver.",
  "inboundMail.send.errors.loginRejected":
    "Der Postausgangsserver hat die Anmeldung abgelehnt. Prüfen Sie das Passwort des Postfachs.",
  "inboundMail.send.errors.serverUnreachable":
    "Der Postausgangsserver ist nicht erreichbar. Versuchen Sie es später noch einmal.",
  "inboundMail.send.errors.rejected":
    "Der Postausgangsserver hat die Mail abgelehnt. Prüfen Sie die Empfängeradresse.",
  "inboundMail.send.errors.outcomeUnknown":
    "Unklar, ob diese Mail gesendet wurde. Sehen Sie im Ordner Gesendet des Postfachs nach, bevor Sie sie noch einmal senden.",
  "handbook-knowledge:guides.search.placeholder": "Wobei brauchen Sie Hilfe? Zum Beispiel …",
  "handbook-knowledge:guides.search.emptyHint":
    "Probieren Sie andere Wörter oder fragen Sie unten die KI.",
  "handbook-knowledge:guides.context.title": "Passt zu Ihrer letzten Seite: {screen}",
  "handbook-knowledge:guides.ask.text":
    "Die KI kennt dieselben Anleitungen und bereitet den Ablauf vor. Es geht nichts raus, ohne dass Sie es freigeben.",
  "handbook-knowledge:guides.report.text":
    "Sagen Sie uns, was schiefgelaufen ist, dann schauen wir es uns an.",
  "handbook-knowledge:guides.reader.breadcrumbLabel": "Wo Sie sind",
  "handbook-knowledge:guides.reader.aiStarted":
    "Die KI hat einen Vorschlag angelegt. Sie prüfen die Schritte und geben sie frei.",
  "handbook-knowledge:guides.reader.helpful": "Hat Ihnen das geholfen?",
  "handbook-knowledge:guides.reader.thanks": "Danke für Ihre Rückmeldung.",
  "helpdesk:report.field.message.description":
    "Der erste Satz wird der Betreff. Namen und andere persönliche Daten brauchen Sie nicht.",
  "helpdesk:report.field.message.question": "Was möchten Sie wissen?",
  "helpdesk:report.field.message.wish": "Was wünschen Sie sich?",
  "helpdesk:report.success": "Ihre Meldung ist angekommen.",
  "screen:my-requests.title": "Ihre Meldungen",
  "helpdesk:report.field.page": "Die Adresse der Seite, von der Sie kommen, schicken wir mit",
  "helpdesk:report.field.files.description":
    "Konto, App-Version und Browser schicken wir mit. Die Antwort kommt per E-Mail und steht unter „Ihre Meldungen“.",
  "helpdesk:write-back.description":
    "Fehlt noch etwas oder ist etwas unklar? Schreiben Sie uns hier. Wir antworten per E-Mail, und die Antwort steht dann auch hier.",
  "documentDesigner.applyLayout.tooMany":
    "{count} Einträge gewählt, höchstens {max} pro Durchgang. Wählen Sie weniger Vorlagen aus.",
  "documentDesigner.applyLayout.note":
    "Mail-Vorlagen erscheinen hier nicht. Sie brauchen das Bearbeitungsrecht auf jede gewählte Vorlage.",
  "tenant.errors.cannotRemoveSelf":
    "Sie können sich nicht selbst aus dem Team entfernen. Bitten Sie einen anderen Admin.",
  "auth-mfa.screen.auth-mfa-admin-reset.subtitle":
    "Für den Fall, dass die Person den Code für den zweiten Schritt nicht mehr bekommt und keine Wiederherstellungscodes mehr hat. Die Person wird abgemeldet und bekommt eine E-Mail. Danach richtet sie die Bestätigung in zwei Schritten neu ein. Bestätigen Sie mit Ihrem eigenen Passwort und Code.",
  "auth-mfa:entity:__action-form__:field:currentPassword": "Ihr Passwort",
  "auth-mfa:entity:__action-form__:field:mfaCode": "Ihr Code aus der Authenticator-App",
  "templateResolver.errors.template_not_tenant_editable":
    "Diese Vorlage dürfen Sie nicht bearbeiten.",
  "documentDesigner.applyLayout.systemWarning.one":
    "1 System-Vorlage wird zur Anpassung Ihrer Firma. Neue Texte dieser System-Vorlage kommen dann nicht mehr automatisch an.",
  "documentDesigner.applyLayout.systemWarning.other":
    "{count} System-Vorlagen werden zu Anpassungen Ihrer Firma. Neue Texte dieser System-Vorlagen kommen dann nicht mehr automatisch an.",
  "auth.mail.activation.introPasswordless":
    "klicken Sie auf den Knopf, um Ihr Konto zu bestätigen.",
  "auth.passkey.add.codeSent": "Wir haben einen 6-stelligen Code an Ihre E-Mail-Adresse geschickt.",
  "auth.passkey.mail.code.intro":
    "Mit diesem Code bestätigen Sie das Hinzufügen eines Passkeys zu Ihrem Konto:",
  "auth.passkey.mail.code.ignore":
    "Sie waren das nicht? Melden Sie sich an und prüfen Sie unter Konto & Sicherheit Ihre Geräte und Passkeys.",
  "auth.errors.invalidLoginCode":
    "Der Code stimmt nicht oder ist abgelaufen. Prüfen Sie die Ziffern oder fordern Sie einen neuen Code an.",
  "auth.errors.rateLimitedWait": "Zu viele Versuche. Bitte warten Sie {minutes} Minuten.",
  "auth.errors.rateLimitedCountdown":
    "Zu viele Versuche. Bitte warten Sie, bis Sie wieder einen Code anfordern können.",
  "auth.login.codeSpamHint": "Keine E-Mail? Schauen Sie auch im Spam-Ordner nach.",
  "auth.login.codeStartHint": "Ohne Passwort, per Code an Ihre E-Mail",
  "auth.passkey.add.deviceHint":
    "Folgen Sie den Anweisungen Ihres Geräts (Fingerabdruck, Gesicht oder PIN).",
  "auth.mfa.setup.chooseEmailHint": "Bei jeder Anmeldung schicken wir Ihnen einen Code per E-Mail.",
  "auth-mfa.screen.auth-mfa-disable-email.subtitle":
    "Bei der Anmeldung bekommen Sie einen Code per E-Mail. Zum Ausschalten bestätigen Sie zuerst mit einem Code.",
  "auth.signupComplete.introPasswordless":
    "Ein letzter Klick zur Sicherheit, ein Passwort brauchen Sie nicht.",
  "auth.passkey.add.addedHint":
    "Auf diesem Gerät können Sie sich jetzt mit Fingerabdruck, Gesicht oder Geräte-PIN anmelden.",
  "auth.passkey.add.confirmPassword":
    "Geben Sie einmal Ihr Passwort ein, damit nur Sie einen Passkey für Ihr Konto anlegen können.",
  "auth.passkey.add.confirmMail":
    "Geben Sie den Code aus Ihrer E-Mail ein, damit nur Sie einen Passkey für Ihr Konto anlegen können.",
  "auth.passkey.add.confirmPasswordMail":
    "Geben Sie Ihr Passwort und den Code aus Ihrer E-Mail ein, damit nur Sie einen Passkey für Ihr Konto anlegen können.",
  "auth.passkey.add.confirmPasswordMfa":
    "Geben Sie Ihr Passwort und den Code aus Ihrer Authenticator-App ein, damit nur Sie einen Passkey für Ihr Konto anlegen können.",
  "auth.passkey.add.confirmMfa":
    "Geben Sie den Code aus Ihrer Authenticator-App ein, damit nur Sie einen Passkey für Ihr Konto anlegen können.",
  "auth-mfa.screen.auth-mfa-enable.subtitle":
    "Bei der Anmeldung geben Sie zusätzlich einen Code aus einer App auf Ihrem Handy ein, zum Beispiel Google Authenticator oder 1Password.",
  "auth-mfa.screen.auth-mfa-enable.subtitleWithEmail":
    "Bei der Anmeldung geben Sie zusätzlich einen Code aus einer App auf Ihrem Handy ein, zum Beispiel Google Authenticator oder 1Password. Sie brauchen nur eines von beiden: die App oder den Code per E-Mail.",
  "auth-mfa.screen.auth-mfa-enable-email.subtitle":
    "Bei jeder Anmeldung schicken wir Ihnen zusätzlich einen Code per E-Mail. Die einfachste Wahl ohne Authenticator-App. Zum Einschalten bestätigen Sie einmal mit einem Code, den wir Ihnen gleich schicken.",
  "auth.passkey.list.empty": "Noch keine Passkeys.",
  "auth.passkey.list.emptyHint":
    "Mit einem Passkey melden Sie sich mit Fingerabdruck, Gesicht oder PIN an, ohne Passwort. Angelegt wird er im Browser.",
  "account-security:panel.recovery.hint": "Für den Fall, dass Sie an keinen Code kommen.",
  "account-security:panel.passkeys.hint":
    "Anmelden mit Fingerabdruck, Gesicht oder PIN, ohne Passwort.",
  "account-security:panel.mfa.hintOn": "Beim Anmelden braucht es zum Passwort noch einen Code.",
  "account-security:panel.mfa.hintOff":
    "Bisher reicht Ihr Passwort. Mit dem zweiten Schritt braucht es dazu einen Code.",
  "account-security:panel.password.hint": "Damit melden Sie sich an.",
  "auth.passkey.add.nameHelp":
    "Daran erkennen Sie diesen Passkey später in der Liste. Sie können den Vorschlag so lassen.",
  "auth.passkey.add.nextHint": "Danach fragt Ihr Gerät nach Fingerabdruck, Gesicht oder PIN.",
  "auth.mail.loginCode.title": "Ihr Anmeldecode",
  "auth.mfa.mail.code.subject": "{code} ist Ihr Code",
  "auth.mfa.mail.code.title": "Ihr Code",
  "auth.mfa.mail.code.intro": "Ihr Code für die Anmeldung:",
  "auth.mfa.mail.code.ignore":
    "Sie waren das nicht? Geben Sie den Code an niemanden weiter. Prüfen Sie unter Konto & Sicherheit Ihre Anmeldedaten und Geräte.",
  "auth.passkey.mail.code.subject": "{code} ist Ihr Code für den Passkey",
  "auth.passkey.mail.added.ignoreNoPassword":
    "Sie waren das nicht? Melden Sie sich an und prüfen Sie unter Konto & Sicherheit Ihre Geräte und Passkeys.",
  "auth.signupComplete.welcome": "Willkommen! Ihr Konto ist aktiv.",
  "auth.mail.linkFallback":
    "Falls der Knopf nicht funktioniert, kopieren Sie diesen Link in Ihren Browser:",
  "auth.mail.loginCode.footer":
    "Sie bekommen diese E-Mail, weil für diese Adresse ein Anmeldecode angefordert wurde.",
  "auth.mail.activation.footer":
    "Sie bekommen diese E-Mail, weil sich jemand mit dieser Adresse registriert hat.",
  "auth.mfa.mail.code.footer":
    "Sie bekommen diese E-Mail, weil für diese Adresse ein Code für die Bestätigung in zwei Schritten angefordert wurde.",
  "auth.mfa.mail.setupCode.subject":
    "{code} ist Ihr Code zum Einrichten der Bestätigung in zwei Schritten",
  "auth.mfa.mail.setupCode.intro":
    "Mit diesem Code richten Sie die Bestätigung in zwei Schritten ein:",
  "auth.passkey.mail.code.footer":
    "Sie bekommen diese E-Mail, weil für diese Adresse ein Code zum Hinzufügen eines Passkeys angefordert wurde.",
  "auth.passkey.mail.added.footer":
    "Sie bekommen diese E-Mail, weil dem Konto mit dieser Adresse ein Passkey hinzugefügt wurde.",
  "auth.mail.reset.footer":
    "Sie bekommen diese E-Mail, weil für diese Adresse ein neues Passwort angefordert wurde.",
  "auth.mail.initialPassword.footer":
    "Sie bekommen diese E-Mail, weil für diese Adresse ein Konto angelegt wurde.",
  "auth.mail.unlock.footer":
    "Sie bekommen diese E-Mail, weil die Anmeldung beim Konto mit dieser Adresse gesperrt wurde.",
  "auth.mail.verify.footer":
    "Sie bekommen diese E-Mail, weil diese Adresse für ein Konto bestätigt werden muss.",
  "auth.mail.invite.footer": "Sie bekommen diese E-Mail, weil jemand diese Adresse eingeladen hat.",
  "auth.mfa.mail.disableCode.subject":
    "{code} ist Ihr Code zum Ausschalten der Bestätigung in zwei Schritten",
  "auth.mfa.mail.disableCode.intro":
    "Mit diesem Code schalten Sie die Bestätigung in zwei Schritten aus:",
  "account-security:panel.passkeyAdd.nativeHint":
    "Zum Anlegen eines Passkeys öffnen Sie diese Seite im Browser.",
  "billing-foundation.gate.current": "Ihr Tarif",
  "billing-foundation.plans.nativeHint": "Tarif und Abrechnung verwalten Sie im Web.",
  "billing-foundation.consent.checkBoxesFirst": "Haken Sie zuerst alle Punkte an.",
  "billing-foundation.consent.step.paymentDetails":
    "Sie geben beim Zahlungsanbieter Ihre Zahlungsart ein.",
  "billing-foundation.consent.step.planApplies":
    "Der Tarif {plan} gilt, sobald die Bestellung bestätigt ist. Die Rechnungen finden Sie unter Abrechnung.",
  "billing-foundation.cancel.endsOn": "Ihr Tarif {plan} endet dann am {date}.",
  "billing-foundation.cancel.otherOptions": "Sie möchten etwas anderes?",
  "billing-foundation.cancel.extraordinaryHint":
    "Sie schreiben den Grund dazu. Ab wann die Kündigung gilt, bestätigen wir Ihnen per E-Mail.",
  "billing-foundation.cancel.reasonMissing": "Schreiben Sie zuerst den Grund dazu.",
  "billing-foundation.cancel.onlyThisClick":
    "Erst dieser Klick schickt Ihre Erklärung ab. Die Bestätigung kommt per E-Mail.",
  "cap-overview.cards.nativeHint": "Ihre Nutzungsübersicht sehen Sie im Web.",
  "compliance-profiles:profile.catalog.nativeHint":
    "Die verfügbaren Profile vergleichen Sie im Web.",
  "helpdesk:detail.section.notes.nativeHint": "Notizen schreiben Sie im Web.",
  "profile.email.nativeHint": "Ihre E-Mail-Adresse ändern Sie im Web.",
  "profile.password.none":
    "Noch kein Passwort? Melden Sie sich ab und wählen Sie auf der Anmeldeseite „Passwort vergessen“.",
  "profile.password.nativeHint": "Ihr Passwort ändern Sie unter „Konto“ oder im Web.",
  "userDataRights.privacyCenter.export.nativeHint":
    "Den Datenexport beantragen und laden Sie im Web herunter.",
  "errors.freshSignInRequired": "Bitte melden Sie sich zur Sicherheit noch einmal an.",
  "auth.confirm.title": "Kurz bestätigen, dass Sie es sind",
  "auth.confirm.subtitle":
    "Ihre letzte Anmeldung ist schon etwas her. Wir fragen nach, damit niemand an Ihrem offenen Rechner in Ihrem Namen handelt. Angemeldet sind Sie als {email}.",
  "auth.confirm.passkeyHint": "Ihr Gerät fragt nach Fingerabdruck, Gesicht oder PIN.",
  "mail.unsubscribe.alwaysOnMessage":
    "Es wurde nichts geändert. Diese E-Mails schützen Ihr Konto und lassen sich deshalb nicht abschalten.",
  "mail.unsubscribe.scopeWorksElsewhere":
    "Aus Ihren anderen Verwaltungen kommen sie dann nicht mehr.",
  "mail.unsubscribe.scopeWorksElsewhereDone":
    "Aus Ihren anderen Verwaltungen kommen sie nicht mehr.",
  "mail.unsubscribe.scopeMixedElsewhere":
    "In einigen Ihrer anderen Verwaltungen kommen sie dann nicht mehr; in anderen kommen sie weiter, weil das dort für alle festgelegt wurde.",
  "mail.unsubscribe.scopeMixedElsewhereDone":
    "In einigen Ihrer anderen Verwaltungen kommen sie nicht mehr; in anderen kommen sie weiter, weil das dort für alle festgelegt wurde.",
  "mail.unsubscribe.scopeAddress":
    "Gilt für {address}. Sie können es jederzeit in Ihren Einstellungen wieder einschalten.",
  "mail.unsubscribe.forAddress": "Noch sind Sie eingetragen mit {address}.",
  "mail.unsubscribe.keptMessage": "Sie haben nichts geändert. Die E-Mails kommen wie bisher.",
  "mail.footerNote.reasonUrgentDespiteCollected":
    "Sie bekommen diese E-Mail sofort, weil sie dringend ist.",
  "delivery.settings.groupMine": "Was Sie bekommen",
  "delivery.settings.groupMineHint": "Gilt nur für Sie.",
  "delivery.settings.modeHint.collected":
    "Alles Neue dazu kommt zusammen in einer E-Mail, um {times} Uhr. Gibt es nichts Neues, kommt keine E-Mail. Was Sie bis dahin gelesen haben, steht nicht mehr drin. Als dringend gekennzeichnete Mitteilungen kommen weiter sofort.",
  "mail.collected.introOne":
    "1 neue Mitteilung in {workspace}. Was Sie schon gelesen haben oder was erledigt ist, steht hier nicht mehr.",
  "mail.collected.introMany":
    "{count} neue Mitteilungen in {workspace}. Was Sie schon gelesen haben oder was erledigt ist, steht hier nicht mehr.",
  "mail.footerNote.reasonCollected":
    "Sie bekommen diese E-Mail, weil Mitteilungen für Sie gesammelt zu festen Uhrzeiten kommen. In der App steht jede Mitteilung weiter sofort.",
  "mail.footerNote.reasonSubstitute": "Sie bekommen diese E-Mail, weil Sie {name} vertreten.",
  "mail.footerNote.reasonSubstituteNoName":
    "Sie bekommen diese E-Mail, weil Sie jemanden vertreten.",
  "mail.footerNote.reasonWhenUnread":
    "Sie bekommen diese E-Mail, weil Sie die Meldung in der App {minutes} Minuten lang nicht geöffnet haben.",
  "mail.footerNote.reasonDefault":
    "Sie bekommen diese E-Mail, weil sie in Ihren Mitteilungen eingeschaltet ist.",
  "mail.footerNote.reasonLocked":
    "Sie bekommen diese E-Mail, weil Ihr Arbeitsbereich sie eingeschaltet hat. Wenn Sie sie nicht wollen, fragen Sie jemanden mit Admin-Rechten.",
  "mail.footerNote.reasonLockedWhenUnread":
    "Sie bekommen diese E-Mail, weil Sie die Meldung in der App {minutes} Minuten lang nicht geöffnet haben und Ihr Arbeitsbereich diese E-Mails eingeschaltet hat. Wenn Sie das nicht wollen, fragen Sie jemanden mit Admin-Rechten.",
  "delivery.errors.absenceOnlyOwn": "Sie können nur für sich selbst eine Vertretung eintragen.",
  "delivery.errors.absenceOverlap":
    "{name} hat von {from} bis {to} schon eine Vertretung. Beenden Sie sie zuerst oder wählen Sie andere Tage.",
  "delivery.absence.empty.hint":
    "Tragen Sie ein, wer einspringt, wenn jemand weg ist. Am letzten Tag endet sie von selbst.",
  "delivery.errors.modeOrEnabled":
    "Geben Sie entweder „Aktiviert“ oder „Zustellung“ an, nicht beides und nicht keins",
  "delivery.errors.lockedByPolicy":
    "Der Inhaber hat für diese Nachricht eine Untergrenze festgelegt. Sie können nur genau das oder mehr wählen",
  "delivery.category.account-access.label": "Änderungen an Ihrem Zugang",
  "delivery.category.account-access.hint":
    "Ein Hinweis, wenn sich an Ihrer Anmeldung etwas ändert, zum Beispiel das Passwort oder ein Passkey.",
  "delivery.category.contract.hint":
    "Nachrichten zu Ihrem Vertrag, Ihrem Datenexport und zur Löschung Ihres Kontos.",
  "delivery.category.requests.label": "Ihre Anfragen",
  "delivery.category.requests.hint":
    "Bestätigungen und Antworten zu Anfragen, die Sie geschickt haben.",
  "delivery.category.waitlist.hint":
    "Die Bestätigung, nachdem Sie sich auf eine Warteliste eingetragen haben.",
  "delivery.sender.intro":
    "Ihre Mails kommen unter diesem Namen an, Antworten gehen an die Adresse darunter. Die Absenderadresse selbst bleibt dieselbe. Login- und Sicherheitsmails kommen weiter unter dem Namen der App. Nichts ändert sich, bis Sie speichern.",
  "delivery.sender.test.description":
    "Schickt eine Mail nur an Ihre eigene Adresse. Erst speichern: Der Knopf arbeitet mit dem Gespeicherten.",
  "delivery.sender.test.sent":
    "Abgeschickt an Ihre Adresse. Nichts da? Schauen Sie auch im Spam-Ordner nach.",
  "delivery.sender.test.sentReply":
    "Abgeschickt an Ihre Adresse. Antworten Sie darauf: Die Antwort muss bei {value} ankommen. Nichts da? Schauen Sie auch im Spam-Ordner nach.",
  "mail.senderTest.subject": "Test-Mail: So kommen Ihre Mails an",
  "mail.senderTest.intro":
    "Das ist eine Test-Mail, nur an Sie geschickt. Der Name vor der Adresse und die Adresse für Antworten sind die, die Sie für {workspace} gespeichert haben. Sonst hat sie niemand bekommen.",
  "delivery.sender.help.senderName":
    "Steht vor der Absenderadresse, zum Beispiel der Name Ihrer Firma. Leer lassen, dann bleibt der Name der App. Keine Adresse im Namen.",
  "delivery.settings.quietHours.zone": "Uhrzeiten in Ihrer Zeitzone: {zone}.",
  "delivery.settings.nothingToSet": "Zurzeit gibt es hier für Sie nichts einzustellen.",
  "delivery.settings.introBefore": "In der App sehen Sie immer alles, oben rechts bei",
  "delivery.settings.introAfter":
    ". Hier legen Sie nur für sich fest, was zusätzlich aufs Handy oder per E-Mail kommt.",
  "delivery.settings.introAfterNoPhone":
    ". Hier legen Sie nur für sich fest, was zusätzlich per E-Mail kommt.",
  "delivery.settings.introNoInbox":
    "Hier legen Sie nur für sich fest, was aufs Handy oder per E-Mail kommt.",
  "delivery.settings.introMailOnly": "Hier legen Sie nur für sich fest, was per E-Mail kommt.",
  "delivery.settings.scopeIntroTwo": "Sie arbeiten in zwei Verwaltungen.",
  "delivery.settings.scopeIntroMany": "Sie arbeiten in {count} Verwaltungen.",
  "delivery.settings.modeHint.whenUnread":
    "Wenn Sie ihn {minutes} Minuten lang nicht geöffnet haben.",
  "delivery.settings.modeHint.neverPushOff":
    "Keine E-Mail. Handy und Tablet sind auch aus: Das sehen Sie dann nur, wenn Sie in der App nachsehen.",
  "delivery.settings.modeHint.neverAppOnly": "Keine E-Mail. Das sehen Sie nur in der App.",
  "delivery.settings.headingFor": "Ihre Einstellungen bei {name}",
  "delivery.settings.modeHint.neverPushOffNoInbox":
    "Keine E-Mail. Handy und Tablet sind auch aus: Sie bekommen das dann gar nicht mit.",
  "delivery.settings.modeHint.neverNowhere": "Keine E-Mail. Sie bekommen das dann gar nicht mit.",
  "delivery.settings.lockedByYou":
    "Von Ihnen für das Team festgelegt. Ändern können Sie das unter Mitteilungen im Team.",
  "delivery.settings.lockedBy":
    "Festgelegt von {person}. Fragen Sie {person}, wenn Sie das nicht möchten.",
  "delivery.settings.lockedRemoved":
    "Für alle fest vorgegeben. Fragen Sie jemanden mit Admin-Rechten, wenn Sie das nicht möchten.",
  "delivery.settings.lockedUpwards": "Mehr können Sie wählen, weniger nicht.",
  "delivery.settings.lockedLifted": "Wird das aufgehoben, gilt wieder Ihre Wahl „{mode}“.",
  "delivery.settings.marketingNote": "Gilt für Ihr ganzes Konto.",
  "delivery.settings.alwaysIntro": "Das schützt Ihr Konto und lässt sich deshalb nicht abschalten.",
  "delivery.settings.emailBlocked":
    "E-Mails an Ihre Adresse kommen zurück. Prüfen Sie die Adresse in Ihrem Konto.",
  "delivery.settings.emailBlockedIn":
    "E-Mails an Ihre Adresse kommen zurück ({names}). Prüfen Sie die Adresse in Ihrem Konto.",
  "delivery.search.help.reason":
    "Steht mit Ihrem Namen im Prüfprotokoll, zum Beispiel: Anruf, Mail nicht angekommen.",
  "delivery.address.attempts.empty":
    "Zu dieser Adresse ist keine Nachricht gespeichert. Ältere Nachrichten können bereits gelöscht sein. Prüfen Sie die Schreibweise.",
  "delivery.holds.empty.hint":
    "Mit „Versand anhalten“ stoppen Sie wartende Nachrichten, zum Beispiel wenn eine Mail falschen Inhalt hat.",
  "delivery.holds.notice":
    "Anmeldecodes und Sicherheitsmails gehen immer raus. In der App erscheinen Nachrichten weiter. Nachrichten ohne Katalogeintrag werden nur angehalten, wenn Sie sie einzeln wählen.",
  "delivery.holdForm.help.everything":
    "Oder unten eingrenzen: Wählen Sie eine Verwaltung, einen Kanal oder eine Nachricht. Anmeldecodes und Sicherheitsmails gehen immer raus. Nachrichten ohne Katalogeintrag werden nur angehalten, wenn Sie sie einzeln wählen.",
  "delivery.holds.send.confirm":
    "{what}, {where}. Wartende Nachrichten: {waiting}. Jede geht in den nächsten 10 Minuten einmal raus, mit unverändertem Inhalt. Steht ein falscher Betrag drin, nehmen Sie stattdessen „Verwerfen“.",
  "delivery.errors.holdNeedsScope":
    "Wählen Sie eine Verwaltung, einen Kanal oder eine Nachricht aus, oder halten Sie alles an",
  "delivery.team.intro":
    "So sind Mitteilungen für alle bei {workspace} voreingestellt. Neue Mitarbeitende starten damit. Wer selbst etwas gewählt hat, behält es, solange Sie das Ändern erlauben.",
  "channel-push.devices.leadOne":
    "Hier sind Sie angemeldet. Auf Handys und Tablets sehen Sie auch, ob Mitteilungen dort eingeschaltet sind.",
  "channel-push.devices.leadTwo":
    "Hier sind Sie angemeldet. Ein Handy oder Tablet mit eingeschalteten Mitteilungen melden Sie in beiden Verwaltungen ab. Auf Handys und Tablets sehen Sie auch, ob Mitteilungen dort eingeschaltet sind.",
  "channel-push.devices.leadMany":
    "Hier sind Sie angemeldet. Ein Handy oder Tablet mit eingeschalteten Mitteilungen melden Sie in allen Ihren Verwaltungen ab. Auf Handys und Tablets sehen Sie auch, ob Mitteilungen dort eingeschaltet sind.",
  "channel-push.devices.notYou":
    "Das waren nicht Sie? Melden Sie es ab und ändern Sie Ihr Passwort.",
  "channel-push.devices.hintUnknown":
    "Das Gerät hat sich noch nicht gemeldet. Öffnen Sie dort einmal die App.",
  "channel-push.devices.signOutFailed":
    "Das Abmelden hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
  "channel-push.devices.signOutOthersNote":
    "Sie bleiben hier angemeldet. Auf allen anderen Geräten muss man sich neu anmelden.",
  "channel-push.summary.title": "Ihre Handys und Tablets",
  "channel-push.test.body":
    "Das ist ein Test. Wenn Sie das sehen oder hören, erreichen Mitteilungen dieses Gerät.",
  "kumiko.notifications.switchFailed":
    "Diese Mitteilung ließ sich nicht öffnen. Bitte versuchen Sie es noch einmal.",
  "kumiko.notifications.switchBlockedByInput":
    "Diese Mitteilung gehört zu einer anderen Verwaltung. Speichern oder verwerfen Sie zuerst Ihre Eingaben und öffnen Sie sie dann noch einmal.",
  "channel-push.devices.hintUnknownNamed":
    "Das Gerät hat sich noch nicht gemeldet. Öffnen Sie dort einmal {app}.",
  "channel-push.summary.someUnknown":
    "{names}: noch nicht gemeldet. Öffnen Sie dort einmal die App.",
  "channel-push.summary.noPhone": "Sie sind auf keinem Handy oder Tablet angemeldet.",
  "kumiko.native.notifications.alarmNote.ios":
    "Damit Sie ein Alarm nachts weckt: Gerät nicht lautlos stellen und im Schlaf-Fokus dringliche Mitteilungen erlauben.",
  "kumiko.native.notifications.alarmNote.android":
    "Damit Sie ein Alarm nachts weckt: Gerät nicht lautlos stellen und bei „Nicht stören“ Ausnahmen erlauben.",
  "kumiko.native.notifications.intro":
    "In {app} sehen Sie immer alles. Hier legen Sie nur für sich fest, was zusätzlich kommt.",
  "kumiko.native.notifications.silent.ios.step1.text":
    "Am iPhone links, oder im Kontrollzentrum die Glocke. Und stellen Sie die Lautstärke hoch.",
  "kumiko.native.notifications.scopeTwo":
    "Gilt für beide Verwaltungen, einzeln stellen Sie sie am Computer ein.",
  "kumiko.native.notifications.scopeMany":
    "Gilt für alle {count} Verwaltungen, einzeln stellen Sie sie am Computer ein.",
  "kumiko.native.notifications.plan.alarm.lead":
    "Sperren Sie jetzt Ihr Handy und legen Sie es so hin wie nachts.",
  "kumiko.native.notifications.plan.notice.lead":
    "Sperren Sie jetzt Ihr Handy und warten Sie kurz.",
  "kumiko.native.notifications.question.alarm.title": "Hat Ihr {device} geklingelt?",
  "kumiko.native.notifications.question.others.alarm.one":
    "Der Testalarm ging auch an Ihr {devices}. Es fragt Sie dasselbe, wenn Sie dort die App öffnen.",
  "kumiko.native.notifications.question.others.alarm.many":
    "Der Testalarm ging auch an Ihre Geräte {devices}. Sie fragen Sie dasselbe, wenn Sie dort die App öffnen.",
  "kumiko.native.notifications.question.others.notice.one":
    "Die Testmitteilung ging auch an Ihr {devices}. Es fragt Sie dasselbe, wenn Sie dort die App öffnen.",
  "kumiko.native.notifications.question.others.notice.many":
    "Die Testmitteilung ging auch an Ihre Geräte {devices}. Sie fragen Sie dasselbe, wenn Sie dort die App öffnen.",
  "kumiko.native.notifications.silent.android.note":
    "Der Knopf öffnet die Einstellungen von {app}. „Nicht stören“ finden Sie eine Ebene höher unter „Töne und Vibration“.",
  "kumiko.native.notifications.denied.alarm.lead": "Ein Alarm würde Sie nicht wecken.",
  "kumiko.native.notifications.denied.notice.lead":
    "Sie erfahren nichts, solange die App nicht offen ist.",
  "kumiko.native.notifications.denied.hint.ios":
    "Tippen Sie in den Einstellungen auf „Mitteilungen“ und schalten Sie sie ein.",
  "kumiko.native.notifications.denied.hint.android":
    "Tippen Sie in den Einstellungen auf „Benachrichtigungen“ und schalten Sie sie ein.",
  "kumiko.native.notifications.allowed.alarm.lead": "Ob Sie einer weckt, zeigt der Testalarm.",
  "kumiko.native.notifications.allowed.notice.lead":
    "Machen Sie einen Test, dann sehen Sie, ob sie ankommen.",
  "kumiko.field.file-input.unreadable":
    "{name} konnte nicht gelesen werden: Die Datei ist größer als 5 MB oder ließ sich nicht öffnen. Wählen Sie eine kleinere Datei.",
  "kumiko.native.emailRequest.sentSignedIn":
    "Wenn alles passt, ist eine E-Mail an {email} unterwegs. Der Link darin öffnet die Website, dort legen Sie das neue Passwort fest.",
  "kumiko.form.fill.held": "Ihr eigener Text bleibt stehen.",
  "kumiko.mailto.savedOnConfirm":
    "Gespeichert wird die Nachricht, sobald Sie das Abschicken bestätigen.",
  "kumiko.mailto.sentQuestion": "Haben Sie die Nachricht abgeschickt?",
  "ai-pipeline:trial.page.description":
    "Probieren Sie einen KI-Schritt an einem gespeicherten Beispiel aus, bevor Sie etwas live ändern. Der Lauf ändert keine Live-Daten, kostet aber echtes Guthaben beim Anbieter.",
  "ai-pipeline:golden.page.description":
    "Ein Beispiel besteht aus einer Eingabe und dem erwarteten Ergebnis. Im KI-Probelauf können Sie einen KI-Schritt daran ausprobieren.",
  "ai-pipeline:golden.section.note.description":
    "Optional, bis 200 Zeichen. Eine kurze Beschreibung, an der Sie das Beispiel in Listen wiedererkennen. Keine Personendaten eintragen: dieser Text wird nicht verschlüsselt.",
  "agent.high_risk_no_always":
    "Diese Aktion lässt sich nicht rückgängig machen oder hat weitreichende Folgen. Sie braucht jedes Mal Ihre Freigabe.",
  "agent.consequence_no_always":
    "Schritte mit Folgen außerhalb der App bestätigen Sie jedes Mal selbst.",
  "ai-agent:ui.retryReady": "Sie können die Nachricht jetzt erneut senden.",
  "ai-agent:ui.planBulkNote":
    "Schritte, die Geld bewegen oder sich nicht rückgängig machen lassen, geben Sie einzeln frei. Nichts passiert ohne Ihren Klick.",
  "ai-agent:ui.switchDiscardsAttachments":
    "Die angehängten Dateien gehören zu dieser Konversation und gehen beim Wechsel verloren. Ihr Text bleibt erhalten.",
  "ai-agent:ui.setupNeededUser":
    "Der Assistent ist noch nicht eingerichtet. Bitte wenden Sie sich an Ihre Administration.",
  "ai-agent:ui.setupReasonOperator.noKey":
    "Für die gewählte Plattform-Verbindung ist kein API-Schlüssel hinterlegt. Das muss der Betreiber beheben, oder Sie wählen unter Standard-Modelle eine andere Verbindung.",
  "ai-foundation:errors.standard-model-locked-on-platform":
    "Modell und Denkaufwand legt bei einer Plattform-Verbindung der Betreiber fest. Wählen Sie eine eigene Verbindung, um sie zu ändern.",
  "agent.model_cannot_use_tools":
    "Das gewählte KI-Modell kann keine Tools nutzen. Wählen Sie ein Modell mit Tool-Unterstützung.",
  "agent.model_cannot_read_images":
    "Das gewählte KI-Modell kann keine Bilder lesen. Wählen Sie ein Modell mit Bildeingabe.",
  "agent.selection_empty": "Wählen Sie mindestens einen Schritt aus.",
  "errors.file.notPurged":
    "Die Datei ist noch nicht gelöscht. Bitte versuchen Sie es später erneut.",
  "kumiko.list.export-failed": "Der Export ist fehlgeschlagen. Bitte versuchen Sie es erneut.",
  "kumiko.download.failed": "Der Download ist fehlgeschlagen. Bitte versuchen Sie es erneut.",
  "agent.provider_rate_limited":
    "Die KI ist gerade ausgelastet. Bitte versuchen Sie es gleich noch einmal.",
  "agent.provider_unavailable":
    "Die KI ist gerade nicht erreichbar. Bitte versuchen Sie es später noch einmal.",
  "agent.provider_timeout":
    "Die KI hat nicht rechtzeitig geantwortet. Bitte versuchen Sie es noch einmal.",
  "agent.turn_budget_exceeded":
    "Die Antwort hat zu lange gedauert. Bitte versuchen Sie es noch einmal oder formulieren Sie die Frage kürzer.",
  "agent.step_reference_invalid":
    "Ein Schritt bezog sich auf keinen früheren Schritt desselben Plans. Bitte formulieren Sie die Anfrage noch einmal.",
  "ai-agent:ui.composerPlaceholder": "Fragen oder sagen Sie, was zu tun ist",
  "ai-agent:ui.voiceCaptureEmpty":
    "Nichts erkannt. Halten Sie das Mikrofon und sprechen Sie noch einmal.",
  "ai-agent:ui.noAnswer":
    "Dazu habe ich keine Antwort bekommen. Formulieren Sie die Frage bitte anders oder versuchen Sie es noch einmal.",
  "ai-agent:ui.setupReasonOwn.euZdrBlocked":
    "EU/ZDR ist Pflicht, aber die Adresse der gewählten eigenen Verbindung ist kein EU-Endpunkt. Ändern Sie die Adresse unter KI-Anbieter.",
  "agent.selection_dependency":
    "Ein gewählter Schritt baut auf einem abgewählten auf. Wählen Sie beide oder keinen.",
  "ai-agent:ui.setupNeededAdmin":
    "Der Assistent ist noch nicht eingerichtet. Wählen Sie unter Standard-Modelle eine Text-Verbindung.",
  "ai-agent:ui.setupReasonOwn.noKey":
    "Für die gewählte eigene Verbindung ist kein API-Schlüssel hinterlegt. Tragen Sie ihn unter KI-Anbieter ein.",
  "pat.create.help.expiresInDays.year": "Für ein Jahr tragen Sie 365 ein.",
  "pat.create.help.scopes": "Geben Sie nur frei, was das Programm wirklich braucht.",
  "pat.create.error.chooseAccess": "Wählen Sie oben mindestens einen Zugriff aus.",
  "pat.create.noScopes":
    "Ihre Rolle hat keinen Zugriff, den ein Token nutzen könnte, darum können Sie keinen erstellen. Fragen Sie eine Person, die Ihr Team verwaltet.",
  "pat.create.reauthNote":
    "Nach „Token erstellen“ sehen Sie den Token ein einziges Mal, zum Kopieren. Liegt Ihre Anmeldung länger als 5 Minuten zurück, bestätigen Sie vorher kurz, dass Sie es sind.",
  "pat.create.summary.live": "ändert sich mit Ihrer Auswahl",
  "pat.create.summary.ownRights":
    "Er darf nie mehr als Sie selbst. Verlieren Sie ein Recht, verliert er es auch.",
  "pat.create.ends.intro":
    "Er hängt an Ihrem Konto. In diesen Fällen kommt das Programm nicht mehr rein, bis dort ein neuer Token eingetragen ist:",
  "pat.create.ends.reminder": "Wir erinnern Sie {days} Tage vorher per Mail.",
  "pat.create.ends.password":
    "wenn Sie Ihr Passwort oder Ihre Bestätigung in zwei Schritten ändern",
  "pat.create.ends.leave":
    "wenn Sie das Team verlassen. Dann legt jemand anderes im Team einen neuen Token an.",
  "pat.create.ends.revoke": "sofort, wenn Sie ihn unter „Meine Tokens“ widerrufen",
  "pat.created.next.title": "Was Sie jetzt tun",
  "pat.created.next.enterToken":
    "Tragen Sie den Token in Ihrem Programm dort ein, wo es nach „Token“ oder „API-Key“ fragt. Sie wissen nicht, wo das ist? Fragen Sie die Person, von der Sie das Programm haben.",
  "pat.created.next.enterAddress": "Fragt es auch nach einer Adresse, nehmen Sie diese:",
  "pat.created.example.hint":
    "Liest nur Daten und ändert nichts. Legen Sie den Token als geheime Variable API_TOKEN ab, nie im Code.",
  "pat.created.leave.title": "Haben Sie den Token gespeichert?",
  "pat.created.leave.body":
    "Sie haben ihn noch nicht kopiert. Wenn Sie jetzt schließen, sehen Sie ihn nicht wieder.",
  "pat.mail.expiry.subject": "Ihr Token „{name}“ läuft am {date} ab",
  "pat.mail.expiry.body":
    "Danach funktioniert das Programm damit nicht mehr. Erstellen Sie vorher einen neuen Token und tragen Sie ihn dort ein. Brauchen Sie ihn nicht mehr, müssen Sie nichts tun.",
  "pat.mail.expiry.path": "Öffnen Sie in der App „Meine Tokens“, um einen neuen zu erstellen.",
  "auth.linkUnusable.incomplete":
    "Es fehlt ein Stück. Klicken Sie in der E-Mail auf den Knopf, statt den Link zu kopieren.",
  "auth.inviteAccept.incomplete":
    "Es fehlt ein Stück. Klicken Sie in der E-Mail auf den Knopf, statt den Link zu kopieren. Klappt das nicht, bitten Sie die Person, die Sie eingeladen hat, um eine neue Einladung.",
  "auth.verifyEmail.incompleteIntro":
    "Öffnen Sie ihn noch einmal aus der E-Mail. Oder geben Sie Ihre Adresse ein, dann schicken wir Ihnen einen neuen.",
  "auth.verifyEmail.newLinkSent":
    "Wenn die Adresse noch nicht bestätigt ist, liegt gleich ein neuer Link in Ihrem Postfach.",
  "auth.signupComplete.forAddress": "Ihr Konto: {email}",
  "auth.inviteAccept.introInviter": "{inviter} hat Sie in einen Arbeitsbereich eingeladen.",
  "auth.inviteAccept.introCompany": "Sie wurden zu {company} eingeladen.",
  "auth.inviteAccept.introBoth": "{inviter} hat Sie zu {company} eingeladen.",
  "auth.inviteAccept.roleName": "Ihre Rolle: {role}.",
  "auth.inviteAccept.role.Admin": "In dieser Rolle dürfen Sie alles ändern, auch wer Zugriff hat.",
  "auth.inviteAccept.role.TenantAdmin":
    "In dieser Rolle dürfen Sie alles ändern, auch wer Zugriff hat.",
  "auth.inviteAccept.role.Editor":
    "In dieser Rolle dürfen Sie Inhalte anlegen und ändern, aber nicht verwalten, wer Zugriff hat.",
  "auth.inviteAccept.role.User":
    "In dieser Rolle können Sie mitmachen, aber nicht verwalten, wer Zugriff hat.",
  "auth.inviteAccept.role.Member":
    "In dieser Rolle können Sie mitmachen, aber nicht verwalten, wer Zugriff hat.",
  "auth.mail.invite.introInviter": "{inviter} hat Sie in einen Arbeitsbereich eingeladen.",
  "auth.mail.invite.introCompany": "Sie wurden zu {company} eingeladen.",
  "auth.mail.invite.introBoth": "{inviter} hat Sie zu {company} eingeladen.",
  "auth.mail.invite.roleName": "Ihre Rolle: {role}.",
  "auth.mail.invite.role.Admin": "In dieser Rolle dürfen Sie alles ändern, auch wer Zugriff hat.",
  "auth.mail.invite.role.TenantAdmin":
    "In dieser Rolle dürfen Sie alles ändern, auch wer Zugriff hat.",
  "auth.mail.invite.role.Editor":
    "In dieser Rolle dürfen Sie Inhalte anlegen und ändern, aber nicht verwalten, wer Zugriff hat.",
  "auth.mail.invite.role.User":
    "In dieser Rolle können Sie mitmachen, aber nicht verwalten, wer Zugriff hat.",
  "auth.mail.invite.role.Member":
    "In dieser Rolle können Sie mitmachen, aber nicht verwalten, wer Zugriff hat.",
  "auth.inviteAccept.newHint":
    "Wir legen Ihnen ein Konto an. Sie wählen nur noch ein Passwort mit mindestens 8 Zeichen.",
  "auth.inviteAccept.newPassword": "Passwort für Ihr neues Konto",
  "auth.inviteAccept.newHintPasswordless":
    "Klicken Sie auf „Einladung annehmen“, um Ihr Konto anzulegen. Ein Passwort brauchen Sie nicht.",
  "auth.inviteAccept.existingHint": "Geben Sie das Passwort ein, mit dem Sie sich schon anmelden.",
  "auth.inviteAccept.existingHintPasswordless":
    "Wir schicken Ihnen einen Code zum Anmelden per E-Mail.",
  "auth.inviteAccept.failed":
    "Das hat nicht geklappt. Prüfen Sie Ihre Eingaben oder wählen Sie unten die andere Möglichkeit.",
  "auth.login.passkeyHint": "Melden Sie sich mit Fingerabdruck, Gesicht oder Geräte-PIN an.",
  "kumiko.native.notifications.state.readyLead":
    "Ein Alarm kommt hier an. Probieren Sie es unten mit dem Probealarm.",
  "kumiko.native.notifications.state.signUpFailed":
    "Das hat nicht geklappt. Prüfen Sie Ihre Verbindung und versuchen Sie es noch einmal.",
  "kumiko.native.notifications.state.switchedOff": "Sie haben die Alarme ausgeschaltet.",
  "delivery.alarmState.emailTitle": "Alarme erreichen Sie per E-Mail",
  "delivery.alarmState.noneTitle": "Kein Alarm erreicht Sie",
  "delivery.alarmState.phoneTitle": "Alarme erreichen Ihr Handy",
  "delivery.alarmState.pushOff": "Sie haben Alarme fürs Handy ausgeschaltet.",
  "delivery.alarmState.noPhone":
    "Kein Handy von Ihnen ist bereit. Melden Sie sich in der App an und erlauben Sie Mitteilungen.",
  "mail-transport-smtp.settings": "Über Ihren eigenen Mailserver",
  "config:entity:__config-edit__:field:mail-foundation-provider:option:smtp":
    "Über Ihren eigenen Mailserver",
  "mail-foundation.probe.not-configured":
    "Kein E-Mail-Versand eingerichtet. Wählen Sie, wer Ihre E-Mails verschickt, und speichern Sie.",
  "mail-foundation.probe.host-not-found":
    "Mailserver nicht gefunden. Prüfen Sie die Serveradresse und versuchen Sie es noch einmal.",
  "mail-foundation.probe.setup-incomplete":
    "Angaben fehlen oder der Server ist nicht erlaubt. Prüfen Sie Server- und Absenderadresse und speichern Sie.",
  "mail-foundation.probe.setup-failed":
    "Der Versand lässt sich so nicht einrichten. Prüfen Sie Ihre Angaben und speichern Sie neu.",
  "mail-foundation.probe.send-rejected":
    "Der Mailserver hat die Testmail nicht angenommen. Prüfen Sie Benutzername, Passwort, Port und Absenderadresse.",
  "mail-foundation.probe.platform-send-rejected":
    "Die Testmail ging nicht raus. Versuchen Sie es später noch einmal.",
  "mail-foundation.test.description":
    "Schickt eine kurze E-Mail an Ihre eigene Adresse, mit den gespeicherten Angaben.",
  "mail-foundation.test.sent": "Testmail an {value} gesendet. Sehen Sie in Ihrem Postfach nach.",
  "mail-foundation.test.subject": "Testmail: Ihr Mailversand funktioniert",
  "mail-foundation.test.text":
    "Das ist eine Testmail. Wenn Sie sie lesen, funktioniert Ihr Mailversand. Sie müssen nichts tun.",
  "mail-foundation.test.no-recipient":
    "Ihr Konto hat keine E-Mail-Adresse. Tragen Sie eine ein und versuchen Sie es dann noch einmal.",
  "mail.footerNote.reasonMandatory": "Diese E-Mail betrifft Ihr Konto und kommt deshalb immer.",
  "auth.externalIdentity.errors.invalidToken":
    "Die Anmeldung hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
  "auth.externalIdentity.errors.lastSignInMethod":
    "Das ist Ihr einziger Weg zur Anmeldung und kann deshalb nicht entfernt werden.",
  "auth.externalIdentity.errors.originalSignInRequired":
    "Um diese Verknüpfung zu entfernen, melden Sie sich neu so an, wie Sie sich vor dem Hinzufügen angemeldet haben.",
  "auth.externalIdentity.errors.emailNotVerified":
    "Bestätigen Sie zuerst Ihre E-Mail-Adresse, bevor Sie Apple oder Google hinzufügen.",
};

export function germanBundleFor(address: GermanAddress): Readonly<Record<string, string>> {
  if (address === "informal") return localeDeBundle;
  return { ...localeDeBundle, ...localeDeFormalOverrides };
}
