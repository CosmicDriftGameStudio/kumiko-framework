import type { Translate } from "@cosmicdrift/kumiko-renderer/headless";
import type { ValidationIssue } from "./layout-types.ts";
import type { MailValidation } from "./mail-types.ts";
import { variableLabelText } from "./used-by-label.ts";

function issueText(t: Translate, issue: ValidationIssue): string {
  const translated = t(issue.i18nKey, issue.params);
  return translated === issue.i18nKey ? issue.code : translated;
}

function missingLabels(t: Translate, validation: MailValidation): string {
  return validation.missingRequired
    .map((name) => variableLabelText(t, name, validation.variables[name]?.label))
    .join(", ");
}

// The footer sentence: missing required placeholders first, then other blocking issues, then
// from when on recipients get this text. It never claims "ready": the publish button also
// depends on there being a change.
export function footerMessage(
  t: Translate,
  validation: MailValidation,
  live: boolean,
): { readonly tone: "bad" | "warn" | "ok"; readonly text: string } {
  if (validation.missingRequired.length > 0) {
    return {
      tone: "bad",
      text: t("documentDesigner.mail.footer.missing", {
        names: missingLabels(t, validation),
      }),
    };
  }
  const blocking = [...validation.issues, ...validation.publishIssues][0];
  if (blocking !== undefined) return { tone: "bad", text: issueText(t, blocking) };
  const since = t(
    live ? "documentDesigner.mail.footer.live" : "documentDesigner.mail.footer.notLive",
  );
  const warning = validation.warnings[0];
  if (warning !== undefined) {
    const translated = t(warning.i18nKey, { detail: warning.detail });
    const text = translated === warning.i18nKey ? warning.code : translated;
    return { tone: "warn", text: `${text} ${since}` };
  }
  return { tone: live ? "ok" : "warn", text: since };
}

const MAIL_META_FIELDS = ["subject", "previewText"] as const;
export type MailMetaField = (typeof MAIL_META_FIELDS)[number];

// The server names the setting and the reason per issue; the field itself shows that sentence.
export function metaFieldMessages(
  t: Translate,
  validation: MailValidation | null,
): Partial<Record<MailMetaField, string>> {
  if (validation === null) return {};
  const messages: Partial<Record<MailMetaField, string>> = {};
  for (const field of MAIL_META_FIELDS) {
    const issue = validation.issues.find((candidate) => candidate.path === `meta.${field}`);
    if (issue !== undefined) messages[field] = issueText(t, issue);
  }
  return messages;
}
