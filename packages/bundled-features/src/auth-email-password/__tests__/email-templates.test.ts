// Expiry formatting and the localized template bodies of the auth mails. Full
// rendering (Handlebars, layout, text part) is covered by the mail flows.

import { describe, expect, test } from "bun:test";
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import {
  mfaEmailCodeLocalizedTemplate,
  mfaEmailDisableCodeLocalizedTemplate,
  mfaEmailSetupCodeLocalizedTemplate,
} from "../../auth-mfa/email-code-mail.ts";
import { tokenMailExpiry } from "../email-templates.ts";
import { loginCodeLocalizedTemplate } from "../login-code-mail.ts";
import {
  AUTH_MAIL_KINDS,
  type AuthMailKind,
  authMailLocalizedTemplate,
} from "../mail-notifications.ts";

registerMailTranslations("de", localeDeBundle);

describe("tokenMailExpiry", () => {
  const timing = {
    issuedAt: "2026-05-03T13:45:00.000Z",
    expiresAt: "2026-05-04T13:45:00.000Z",
  };

  test("de + Europe/Berlin: duration and local time with zone abbreviation", () => {
    const out = tokenMailExpiry({ ...timing, timeZone: "Europe/Berlin" }, "de");
    expect(out.validFor).toBe("1 Tag");
    expect(out.validUntil).toBe("04.05.2026, 15:45 MESZ");
  });

  test("en without timeZone: UTC", () => {
    const out = tokenMailExpiry(timing, "en");
    expect(out.validFor).toBe("1 day");
    expect(out.validUntil).toMatch(/May 4, 2026.*1:45\sPM UTC/);
  });

  test("an invalid timeZone falls back to UTC instead of throwing", () => {
    expect(tokenMailExpiry({ ...timing, timeZone: "Nope/Zone" }, "en").validUntil).toMatch(
      /1:45\sPM UTC/,
    );
  });

  test("duration uses the largest fitting unit", () => {
    const validFor = (expiresAt: string) =>
      tokenMailExpiry({ ...timing, expiresAt }, "en").validFor;
    expect(validFor("2026-05-03T15:45:00.000Z")).toBe("2 hours");
    expect(validFor("2026-05-03T14:15:00.000Z")).toBe("30 minutes");
    expect(validFor("2026-05-03T15:15:00.000Z")).toBe("90 minutes");
    expect(validFor("2026-05-04T13:45:00.004Z")).toBe("1 day");
  });
});

describe("authMailLocalizedTemplate", () => {
  const kinds = Object.keys(AUTH_MAIL_KINDS) as AuthMailKind[];

  test.each(kinds)("%s ships en and de with transactional meta", (kind) => {
    const template = authMailLocalizedTemplate(kind)();
    expect(Object.keys(template)).toEqual(expect.arrayContaining(["en", "de"]));
    for (const entry of Object.values(template)) {
      expect(entry.meta.category).toBe("transactional");
      expect(entry.meta.subject.length).toBeGreaterThan(0);
      // The notice to the old address carries no link at all, so there is nothing to imitate.
      if (kind === "emailChanged") {
        expect(entry.body).not.toContain("actionUrl");
        continue;
      }
      expect(entry.body).toContain('<a data-button href="{{actionUrl}}">');
      expect(entry.body).toContain('<span data-variable="validFor"></span>');
      // The activation link states only its duration, not a deadline.
      if (kind !== "signupActivation") {
        expect(entry.body).toContain('<span data-variable="validUntil"></span>');
      }
      expect(entry.body).toContain('<span data-variable="actionUrl"></span>');
    }
  });

  test("only the activation mail opens with a heading, the same words as its subject, every auth mail says why the recipient got it", () => {
    const activation = authMailLocalizedTemplate("signupActivation")()["en"];
    expect(activation?.body).toStartWith(`<h1>${activation?.meta.subject}</h1>`);
    expect(activation?.meta.footerNote).toContain("someone signed up with this address");
    const reset = authMailLocalizedTemplate("passwordReset")()["en"];
    expect(reset?.body).not.toContain("<h1>");
    expect(reset?.meta.footerNote).toContain("password reset was requested");
  });

  test("only the invite mail carries the sentences about who invites and what the role allows", () => {
    const invite = authMailLocalizedTemplate("invite")()["en"]?.body;
    expect(invite).toContain('data-variable="inviteIntro"');
    expect(invite).toContain('data-if="roleExplanation"');
    expect(authMailLocalizedTemplate("passwordReset")()["en"]?.body).not.toContain("role");
  });

  test("translated text is HTML-escaped, placeholders are not", () => {
    const body = authMailLocalizedTemplate("passwordReset")()["en"]?.body ?? "";
    expect(body).toContain("you can ignore this email. Your password stays the same.");
    expect(body).toContain('<span data-variable="validFor"></span>');
  });
});

// An app without tenant branding or platformBrand has no name to put into a sentence, so an auth
// mail names the app only inside a condition on appName (password mails) or not at all; the mail
// header shows the name when there is one.
const MAILS_NAMING_THE_APP: readonly AuthMailKind[] = ["passwordReset", "initialPassword"];

describe("auth mails without an app name", () => {
  const templates = [
    ...Object.keys(AUTH_MAIL_KINDS)
      .filter((kind) => !MAILS_NAMING_THE_APP.includes(kind as AuthMailKind))
      .map((kind) => authMailLocalizedTemplate(kind as AuthMailKind)()),
    loginCodeLocalizedTemplate(),
    mfaEmailCodeLocalizedTemplate(),
    mfaEmailSetupCodeLocalizedTemplate(),
    mfaEmailDisableCodeLocalizedTemplate(),
  ];

  test("no subject or body asks for the app name, no dangling preposition or double space is left behind", () => {
    for (const template of templates) {
      for (const entry of Object.values(template)) {
        const text = `${entry.meta.subject} ${entry.body}`;
        expect(text).not.toContain("appName");
        expect(text).not.toContain("{app}");
        expect(text).not.toMatch(/ (bei|for|to|für) :/);
        expect(entry.meta.subject).not.toContain("  ");
      }
    }
  });

  test("only the app-naming parts of the password mails have an {app} slot in the German bundle", () => {
    const mailKey = /^auth\.(mail|mfa\.mail|passkey\.mail)\./;
    const appNaming = /^auth\.mail\.(reset|initialPassword)\.(subjectApp|appLine)$/;
    for (const [key, text] of Object.entries(localeDeBundle)) {
      if (mailKey.test(key) && !appNaming.test(key)) expect(text).not.toContain("{app}");
    }
  });

  test.each(MAILS_NAMING_THE_APP)("%s names the app only when there is one", (kind) => {
    for (const entry of Object.values(authMailLocalizedTemplate(kind)())) {
      expect(entry.meta.subject).toMatch(
        /^\{\{#if appName\}\}.+\{\{appName\}\}.*\{\{else\}\}[^{]+\{\{\/if\}\}$/,
      );
      expect(entry.meta.subject).not.toContain("{app}");
      // The reset mail names the app in its subject only; its body names the account.
      if (kind === "passwordReset") {
        expect(entry.body).not.toContain('data-variable="appName"');
        expect(entry.body).toContain('<p data-if="accountEmail">');
        continue;
      }
      const appVariables = entry.body.match(/data-variable="appName"/g) ?? [];
      expect(appVariables).toHaveLength(1);
      expect(entry.body).toMatch(
        /<p data-if="appName">[^<]*<span data-variable="appName"><\/span>[^<]*<\/p>/,
      );
    }
  });

  test("the German password mails name the app in the subject and the first line, du and Sie", () => {
    const de = authMailLocalizedTemplate("initialPassword")()["de"];
    expect(de?.meta.subject).toContain(
      "{{#if appName}}Dein Zugang zu {{appName}}: Passwort festlegen",
    );
    expect(de?.meta.subject).toContain("{{else}}Dein Zugang: Passwort festlegen{{/if}}");
    expect(de?.body).toContain("Für dich wurde ein Zugang zu");
  });
});
