---
status: in-progress
verified: 2026-12-02
next: "PR grün und gemergt (Screens von Marc abgenommen 2026-12-02); danach Pilots TM, show-pony, Studio und Webseiten"
track: framework
---

# Login-Wege: Code per Mail, E-Mail als zweiter Faktor, Passkey

Drei neue Login-Wege, alle optional. Der Dev wählt beim Wiring über Feature-Optionen, eine Laufzeit-Config pro Tenant gibt es dafür nicht.

```ts illustration
composeAuthStack({
  emailPassword: { loginMethods: ["password", "code"] }, // oder nur ["code"]: passwortlos
  mfa: { issuer: "…", factors: ["totp", "email"] },
  passkey: { rpId: "studio.kumiko.rocks", rpName: "Kumiko Studio", origins: ["https://studio.kumiko.rocks"] },
});
```

Nicht in dieser Runde: Login mit Google/Apple/Microsoft. Timeline Murder hat Apple/Google auf App-Ebene; ins Framework kommt das erst, wenn ein zweiter Consumer es braucht (Apple-Regel 4.8, Kontozusammenführung, Datenschutz).

## Sicherheitsregeln

- Ein 6-stelliger Code wird nie global gesucht, sondern gegen eine `requestId` geprüft, die der Client aus der Anfrage zurückbekommt. 10 Minuten gültig, einmal nutzbar, 5 Fehlversuche, danach verbrannt. In Redis liegt nur ein Hash.
- `request-login-code` antwortet für bekannte und unbekannte Adressen gleich (kein Konto-Orakel). Gleiche Redis-Arbeit für unbekannte Adressen.
- Login per Code läuft durch dieselbe Gate-Kette wie der Passwort-Login (Status, Membership, `gateEnforceMfa`, `gateBuildSession`), nicht über `sessionForVerifiedUser`. TOTP gilt also weiter.
- `loginMethods` mit `"code"` und `factors` mit `"email"` lehnt der Boot ab: beides läuft über dasselbe Postfach.
- Ein Passkey-Login verlangt User Verification und gilt als zwei Faktoren; er erfüllt auch `requiredPolicy`.
- Jede Änderung an E-Mail-Faktor, Löschen eines Passkeys und jeder Claim widerruft Sessions und Tokens (`revokeAllUserCredentials`, gleiche Transaktion) und setzt eine Credential-Epoche in Redis: ältere Setup-, Preauth- und Challenge-Tokens und Passkey-Abläufe werden abgelehnt (Stempel in der Transaktion und nochmal nach dem Commit).
- Passkey hinzufügen: bestätigte Adresse und frische Bestätigung (Passwort, falls vorhanden, plus MFA-Code, falls eingerichtet; Konto mit keinem von beiden: Mail-Code), Info-Mail, kein Widerruf anderer Sessions. auth-passkey verlangt `delivery`.
- Code-Login: kein Lockout; ab 10 Fehlcodes in 24 h gilt ein Versuch pro requestId. Mail-Limit je Adresse+IP 3/15 min und je Adresse 10/Stunde; IPs mit erfolgreichem Login dieses Kontos (30 Tage, höchstens 20, als Hash in Redis) zählen nicht gegen das Limit je Adresse, damit Fremde den Besitzer nicht aussperren. Mail-Link: `requestId` in der Query, Code im Fragment, vorbefüllt nur, wenn der Browser die Anfrage selbst gestellt hat.

## Wellen (ein Worktree, ein PR)

1. **Mail-Code-Baustein** in `shared/`, exportiert über `auth-foundation`, damit auch Apps mit eigenem Login (Timeline Murder) ihn nutzen. Neben `single-use-token-store` und `lockout-counter`.
2. Parallel, disjunkte Ordner:
   - **A `auth-email-password`:** Option `loginMethods`, Handler `request-login-code` und `login-with-code`, Mail mit Code und Link, `login-options` meldet die Wege, Login-Screen mit „Code per Mail“.
   - **B `auth-mfa`:** Option `factors`, eigene Entity `user-mfa-email` (Presence-Row, kein Secret, keine Änderung an `user-mfa`), Einrichten per Code-Bestätigung, Challenge schickt den Code, Verify-Screen „Code per Mail senden“.
   - **C `auth-passkey` (neu), Server:** Entity `user-passkey`, Registrieren und Login mit `@simplewebauthn/server`, Challenge in Redis, Optionen `rpId`, `rpName`, `origins`.
3. **Passwortlos und Oberflächen:** `loginMethods` ohne `"password"` in Signup, Invite, Initial-Passwort, Passwort ändern/zurücksetzen, `login-options` und `account-security`. Passkey-Knopf und Autofill im Login, Passkey-Liste in `account-security` (Browser-API nativ, `PublicKeyCredential.parse*FromJSON`). `composeAuthStack`-Optionen und die Boot-Regel.
4. **Recipe und Doku:** Recipe `samples/recipes/auth-login-methods` (alle drei Wege, Integrationstest), Guide `docs/guides/auth-login-methods.md`, Eintrag in `docs/reference/decisions.md`, `changes.json` und Changeset.

Danach einmal Typecheck, betroffene Unit- und Integrationstests, e2e der Login-Screens, advisor, Security-Pass, `pr-review.sh`, ein Push. Abnahme der Screens vor dem Merge. fw-next-Lane, kein Zwischen-Release.

## Pilots (nach dem FW-Merge, gegen next)

- **Timeline Murder:** Code zusätzlich in die vorhandene Link-Mail des `account`-Features, Screen „Code eingeben“ in der App.
- **show-pony:** `loginMethods: ["password", "code"]` als Demo des Framework-Logins per Code.
- **Studio** (`kumiko-studio`): `factors: ["totp", "email"]` und Passkey. Die echte Login-Seite ist `kumiko-platform/apps/studio/src/components/LoginPage.astro` und liest `login-options` nicht; Passkey-Knopf und Autofill dort sind eigene Pilot-Arbeit.
- **Webseiten:** docs.kumiko.rocks und kumiko.rocks (Feature-Seite Auth, Screenshots) über `/kumiko-update-runde`.
