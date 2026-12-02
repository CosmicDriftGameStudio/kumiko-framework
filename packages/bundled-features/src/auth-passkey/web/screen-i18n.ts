// Pure (no renderer import): the server registers these keys, the client reuses them.

type LocalizedString = { readonly en: string; readonly de: string };

// Registered on the server for the declarative list screens, reused as client bundle.
export const AUTH_PASSKEY_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:my-passkeys.title": { en: "Passkeys", de: "Passkeys" },
  "screen:passkey-rename.title": { en: "Rename passkey", de: "Passkey umbenennen" },
  "auth.passkey.list.description": {
    en: "Sign in without a password using your fingerprint, face or device PIN.",
    de: "Melde dich ohne Passwort mit Fingerabdruck, Gesicht oder Geräte-PIN an.",
  },
  "auth.passkey.list.empty": { en: "No passkeys yet", de: "Noch keine Passkeys" },
  "auth.passkey.list.col.name": { en: "Name", de: "Name" },
  "auth.passkey.list.col.createdAt": { en: "Added", de: "Angelegt" },
  "auth.passkey.list.col.lastUsedAt": { en: "Last used", de: "Zuletzt benutzt" },
  "auth.passkey.list.rename": { en: "Rename", de: "Umbenennen" },
  "auth.passkey.list.delete": { en: "Delete", de: "Löschen" },
  "auth.passkey.list.delete.confirm": {
    en: "Delete passkey “{name}”? You will no longer be able to sign in with this passkey. For security, you will be signed out on your other devices.",
    de: "Passkey „{name}“ löschen? Du kannst dich mit diesem Passkey nicht mehr anmelden. Zur Sicherheit wirst du auf deinen anderen Geräten abgemeldet.",
  },
  "auth.passkey.list.delete.title": { en: "Delete passkey", de: "Passkey löschen" },
  "auth.passkey.list.delete.done": { en: "Passkey deleted", de: "Passkey gelöscht" },
  "auth.passkey.rename.submit": { en: "Save", de: "Speichern" },
  "auth.passkey.rename.done": { en: "Passkey renamed", de: "Passkey umbenannt" },
  "auth.passkey.field.name": { en: "Name", de: "Name" },
  "auth.passkey.add.title": { en: "Add a passkey", de: "Passkey hinzufügen" },
  "auth.passkey.add.name": { en: "Name", de: "Name" },
  "auth.passkey.add.submit": { en: "Add passkey", de: "Passkey hinzufügen" },
  "auth.passkey.add.nameHint": {
    en: "e.g. My laptop",
    de: "z. B. Mein Laptop",
  },
  "auth.passkey.add.addedHint": {
    en: "On this device you can now sign in with fingerprint, face or device PIN.",
    de: "Auf diesem Gerät kannst du dich jetzt mit Fingerabdruck, Gesicht oder Geräte-PIN anmelden.",
  },
  "auth.passkey.add.confirmPassword": {
    en: "For security, confirm with your password.",
    de: "Bestätige zur Sicherheit mit deinem Passwort.",
  },
  "auth.passkey.add.confirmMail": {
    en: "For security, confirm with the code from your e-mail.",
    de: "Bestätige zur Sicherheit mit dem Code aus deiner E-Mail.",
  },
  "auth.passkey.add.confirmPasswordMail": {
    en: "For security, confirm with your password and the code from your e-mail.",
    de: "Bestätige zur Sicherheit mit deinem Passwort und dem Code aus deiner E-Mail.",
  },
  "auth.passkey.add.confirmPasswordMfa": {
    en: "For security, confirm with your password and the code from your app.",
    de: "Bestätige zur Sicherheit mit deinem Passwort und dem Code aus deiner App.",
  },
  "auth.passkey.add.confirmMfa": {
    en: "For security, confirm with the code from your app.",
    de: "Bestätige zur Sicherheit mit dem Code aus deiner App.",
  },
  "auth.passkey.add.password": { en: "Password (to confirm)", de: "Passwort (zur Bestätigung)" },
  "auth.passkey.add.mfaCode": { en: "Code from your app", de: "Code aus der App" },
  "auth.passkey.add.sendCode": { en: "Send code by e-mail", de: "Code per E-Mail senden" },
  "auth.passkey.add.emailCode": { en: "Code from the e-mail", de: "Code aus der E-Mail" },
  "auth.passkey.add.codeSent": {
    en: "We sent a 6-digit code to your e-mail address.",
    de: "Wir haben einen 6-stelligen Code an deine E-Mail-Adresse geschickt.",
  },
  "auth.passkey.add.success": { en: "Passkey added", de: "Passkey hinzugefügt" },
  "auth.passkey.add.unsupported": {
    en: "This browser does not support passkeys.",
    de: "Dieser Browser unterstützt keine Passkeys.",
  },
  "auth.passkey.add.failed": {
    en: "The passkey could not be added.",
    de: "Der Passkey konnte nicht hinzugefügt werden.",
  },
  "auth.passkey.add.defaultName": { en: "Passkey", de: "Passkey" },
  "auth.passkey.add.deviceHint": {
    en: "Follow your device's instructions (fingerprint, face or PIN).",
    de: "Folge den Anweisungen deines Geräts (Fingerabdruck, Gesicht oder PIN).",
  },
  "auth.passkey.add.another": { en: "Add another passkey", de: "Weiteren Passkey hinzufügen" },
  "auth.passkey.add.fieldRequired": {
    en: "Please fill in this field.",
    de: "Bitte dieses Feld ausfüllen.",
  },
  "auth.passkey.add.codeIncomplete": {
    en: "Please enter all 6 digits.",
    de: "Bitte alle 6 Ziffern eingeben.",
  },
  "auth.passkey.add.codeNotSent": {
    en: "Send the code by e-mail first.",
    de: "Sende zuerst den Code per E-Mail.",
  },
};
